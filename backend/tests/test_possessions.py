"""Possessions follow session order. A receiver link alone never means a target."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import delegate
from test_roster import change, entry, match, patch, save as register
from test_session_transfers import COPY, MOVE, TRANSFER, seed
from test_session_trash import CLOCK, RESTORE, trash
from test_staff import grant
from test_teaching import HEADERS
from test_templates import freeze, save as setup

from app import config, session_trash
from app.account_models import INITIAL_ORGANIZATION, INITIAL_TEAM, Audit
from app.main import app

pytest_plugins = ("test_accounts",)
ROOT = "/api/games/match/possessions"


@pytest.fixture
def coach(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    return client


def row(film_id="first", **values):
    return {
        "film_id": film_id,
        "drive": "",
        "to_goal": None,
        "gain": None,
        "points": None,
        "outcome": "",
        "target_id": None,
        **values,
    }


def get(client, url=ROOT):
    response = client.get(url)
    assert response.status_code == 200, response.text
    return response.json()


def put(client, data, url=ROOT, headers=HEADERS):
    return client.put(url, json=data, headers=headers)


def save(client, data, url=ROOT):
    result = put(client, data, url)
    assert result.status_code == 200, result.text
    return result.json()


def test_sparse_drives_preserve_zero_and_order(coach):
    initial = get(coach)
    assert initial == {
        "revision": 0,
        "football": True,
        "observed": [
            {
                "receiver_id": None,
                "receiver": "",
                "unit": "O",
                "pass_outcome": "complete",
                "result": "",
            }
        ]
        * 2,
        "film_ids": ["first", "second"],
        "plays": [],
        "red_zone": None,
    }
    assert save(coach, {**initial, "plays": [row()]}) == initial
    plays = [
        row(drive="First", to_goal=12, gain=-4),
        row("second", drive="First", to_goal=16, gain=0, points=0, outcome="Turnover"),
    ]
    submitted = {**initial, "plays": plays[::-1], "red_zone": 0}
    expected = {**submitted, "revision": 1, "plays": plays}
    assert save(coach, submitted) == save(coach, submitted) == save(coach, expected) == expected
    assert get(coach) == expected
    assert put(coach, {**initial, "red_zone": 5}).status_code == 409
    assert save(coach, {**initial, "revision": 1}) == {**initial, "revision": 2}


def linked(coach):
    player = register(coach, entry())["id"]
    for film, result in [("first", "Catch"), ("second", "Drop")]:
        assert patch(
            coach, film, scout={"receiver": "#12"}, result=result, player_links={"receiver": player}
        ).is_success
    return player


def test_confirmed_receivers_survive_only_unchanged_eligible_passes(coach):
    player = linked(coach)
    initial = get(coach)
    assert initial["plays"] == []
    first = row(drive="Drive A", target_id=player)
    second = row("second", target_id=player)
    saved = save(coach, {**initial, "plays": [first, second]})
    assert get(coach) == saved
    assert patch(coach, "second", comment="unrelated").is_success
    assert get(coach) == saved
    for result in ["Sack", "Run", "Run TD", "Spike", "Throwaway", "Throw Away", "Throw-Away"]:
        assert patch(coach, "second", result=result, pass_outcome="incomplete").is_success
        now = get(coach)
        assert now["plays"] == [first]
        assert put(coach, {**now, "plays": [first, second]}).status_code == 422
    assert patch(coach, "second", result="Drop").is_success
    assert get(coach)["plays"] == [first]
    assert put(coach, saved).status_code == 409
    newer = save(coach, {**get(coach), "plays": [first, second]})
    for unit in ["D", "", "O"]:
        assert patch(coach, "second", scout={"unit": unit}).is_success
        assert get(coach)["plays"] == [first]
        if unit != "O":
            assert put(coach, {**get(coach), "plays": [first, second]}).status_code == 422
    assert put(coach, newer).status_code == 409
    assert patch(coach, scout={"receiver": "#13"}).is_success
    assert get(coach)["plays"] == [row(drive="Drive A")]
    assert get(coach)["observed"][0]["receiver_id"] is None
    assert patch(coach, "second", scout={"receiver": ""}).is_success
    assert player not in coach.get(ROOT).text


def test_validation_is_strict_bounded_and_atomic(coach, accounts):
    initial = get(coach)
    good = row("second", to_goal=0, points=1000, gain=-1000, drive="A" * 60, outcome="X" * 120)
    for bad in [
        row(drive="x" * 61),
        row(outcome="x" * 121),
        row(outcome="no\0"),
        row(target_id=str(uuid4())),
        row(gain=1001),
        row(gain=-1001),
        row(to_goal=-1),
        row(gain="2"),
        row(points=False),
        row(points=0.1),
        row(points=-1),
        row(minutes=1),
        row("second"),
        row("else"),
    ]:
        result = put(coach, {**initial, "plays": [good, bad]})
        assert result.status_code == 422
    for extra in [
        {"revision": True},
        {"unknown": 1},
        {"red_zone": -1},
        {"red_zone": 1001},
        {"red_zone": False},
        {"film_ids": ["first", "first"]},
        {"film_ids": [str(i) for i in range(5001)]},
    ]:
        assert put(coach, {**initial, **extra}).status_code == 422
    for ids in [[], ["second"], ["second", "first"], ["first", "else"], ["first", "other-film"]]:
        assert put(coach, {**initial, "film_ids": ids}).status_code == 409
    assert get(coach) == initial
    valid = {**initial, "plays": [good], "red_zone": 1000}
    assert save(coach, valid) == save(coach, valid) == {**valid, "revision": 1}
    _, sessions = accounts
    with sessions() as db:
        event = db.scalars(select(Audit).filter_by(action="possessions.update")).one()
        assert event.team_id == INITIAL_TEAM and event.organization_id == INITIAL_ORGANIZATION
        assert event.target == "match" and event.details == {"revision": 1, "play_count": 1}


def test_roster_undo_season_change_and_bulk_edit_invalidate_only_affected_targets(coach):
    player = linked(coach)
    tagged = [row(target_id=player), row("second", target_id=player, drive="1")]
    current = save(coach, {**get(coach), "plays": tagged})
    assert match(coach, change(None, expected=player)).is_success
    assert get(coach)["plays"] == tagged[1:]
    assert match(coach, change(player)).is_success
    assert get(coach)["plays"] == tagged[1:]
    assert put(coach, current).status_code == 409
    current = save(coach, {**get(coach), "plays": tagged})
    url = "/api/games/match/breakdown"
    rows = [{"film_id": "second", "expected": {"result": "Drop"}, "changes": {"result": "Inc"}}]
    for commit in [False, True]:
        result = coach.post(url, headers=HEADERS, json={"commit": commit, "rows": rows})
        assert result.is_success and not result.json()["errors"]
        assert get(coach)["plays"] == ([tagged[0], row("second", drive="1")] if commit else tagged)
    for season in ["2027", "2026"]:
        assert coach.put(
            "/api/games/match", headers=HEADERS, json={"season": season, "title": "Edited"}
        ).is_success
    assert get(coach)["plays"] == [row("second", drive="1")]
    assert put(coach, current).status_code == 409
    assert put(coach, {**get(coach), "plays": tagged}).status_code == 422


def test_order_trash_restore_reassignment_and_deletion_cannot_rebind_a_stale_sheet(
    coach, monkeypatch
):
    entries = [row(drive="A", gain=-4), row("second", drive="B", points=0)]
    initial = save(coach, {**get(coach), "red_zone": 10, "plays": entries})
    for reverse in [True, False]:
        ids = initial["film_ids"][::-1] if reverse else initial["film_ids"]
        assert coach.post(
            "/api/plays/order", headers=HEADERS, json={"game_id": "match", "film_ids": ids}
        ).is_success
        assert get(coach)["plays"] == (entries[::-1] if reverse else entries)
        assert put(coach, {**initial, "red_zone": 9}).status_code == 409
    latest = get(coach)
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    restore = trash(coach)
    assert coach.get(ROOT).status_code == put(coach, latest).status_code == 404
    assert coach.post(RESTORE, headers=HEADERS, json=restore).is_success
    assert get(coach) == {**latest, "revision": latest["revision"] + 2}
    assert put(coach, latest).status_code == 409
    assert coach.post("/api/films/first/game", json={"game_id": "stay"}, headers=HEADERS).is_success
    assert get(coach, ROOT.replace("match", "stay"))["plays"] == []
    assert coach.post(
        "/api/films/assign-session",
        json={"game_id": "match", "film_ids": ["first"]},
        headers=HEADERS,
    ).is_success
    assert get(coach)["plays"] == entries[1:]
    assert coach.delete("/api/films/second", headers=HEADERS).is_success
    remaining = get(coach)
    assert remaining["film_ids"] == ["first"] and remaining["plays"] == []


def test_generic_teams_can_log_optional_possessions_but_not_football_targets(coach, monkeypatch):
    player = linked(coach)
    tagged = row(drive="A", target_id=player)
    saved = save(coach, {**get(coach), "plays": [tagged]})
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    restore = trash(coach)
    setup(coach, 0, football=False)
    assert coach.post(RESTORE, headers=HEADERS, json=restore).is_success
    generic = get(coach)
    assert generic["plays"] == [row(drive="A")]
    assert put(coach, {**generic, "plays": [tagged]}).status_code == 422
    labels = [row(drive="Rally", gain=0), row("second", drive="Training", outcome="Out", points=0)]
    generic = save(coach, {**generic, "plays": labels})
    setup(coach, 1, football=True)
    assert get(coach)["plays"] == labels
    assert put(coach, saved).status_code == 409
    assert put(coach, {**generic, "plays": [tagged]}).status_code == 409
    renewed = save(coach, {**get(coach), "plays": [tagged]})
    freeze(coach, 2, "2026", football=True)
    setup(coach, 3, football=False)
    assert get(coach) == renewed


def test_authorized_readers_stats_editors_and_coach_only_threshold(coach):
    delegate(coach, "admin")
    current = save(coach, {**get(coach), "red_zone": 12})
    elsewhere = ROOT.replace("match", "stay")
    stale = {**ORIGIN, "X-Filmhub-Team": "other"}
    assert coach.get(ROOT, headers=stale).status_code == 409
    assert (
        put(coach, current, headers=stale).status_code
        == put(coach, current, headers=ORIGIN).status_code
        == 409
    )
    with TestClient(app) as visitor:
        assert visitor.get(ROOT).status_code == 401
        login(visitor, "player")
        assert get(visitor) == current
        assert put(visitor, current).status_code == 403
        grant(coach, "analyst", ["match"])
        assert "no-store" in visitor.get(ROOT).headers["Cache-Control"]
        assert (
            visitor.get(elsewhere).status_code
            == put(visitor, current, elsewhere).status_code
            == 404
        )
        assert put(visitor, {**current, "red_zone": None}).status_code == 403
        saved = save(visitor, {**current, "plays": [row(drive="A")]})
        assert get(coach) == saved
        grant(coach, "analyst", [], 1)
        assert visitor.get(ROOT).status_code == put(visitor, saved).status_code == 404
        grant(coach, "upload", ["match"], 2)
        assert visitor.get(ROOT).status_code == put(visitor, saved).status_code == 403
        login(visitor, "other")
        assert (
            visitor.get(ROOT).status_code == put(visitor, saved, headers=stale).status_code == 404
        )
        login(visitor, "ops")
        assert visitor.get(ROOT).status_code == 403


def test_session_transfers_reset_private_team_rules_and_confirmations(coach):
    player = linked(coach)
    data = save(
        coach, {**get(coach), "red_zone": 8, "plays": [row(drive="Private", target_id=player)]}
    )
    with TestClient(app) as visitor:
        login(visitor, "other")
        for action in (COPY, MOVE):
            response = coach.post(TRANSFER, json=action, headers=HEADERS)
            assert response.is_success
            transferred = get(visitor, ROOT.replace("match", response.json()["id"]))
            assert len(transferred["film_ids"]) == 2 and transferred["plays"] == []
            assert transferred["red_zone"] is None
            if action == COPY:
                assert get(coach) == data
            else:
                assert coach.get(ROOT).status_code == 404
        delegate(coach, "other")
        assert visitor.post(
            TRANSFER, json={**MOVE, "destination_team_id": INITIAL_TEAM}, headers=ORIGIN
        ).is_success
        assert get(coach)["plays"] == []
        assert put(coach, data).status_code == 409


def test_whole_team_merge_preserves_drives_and_clears_unsupported_targets(coach):
    player = linked(coach)
    saved = save(coach, {**get(coach), "red_zone": 10, "plays": [row(drive="A", target_id=player)]})
    with TestClient(app) as visitor:
        login(visitor, "other")
        setup(visitor, 0, football=False)
        path = f"/admin/teams/{INITIAL_TEAM}/delete"
        assert coach.post(path, headers=HEADERS, json={"destination_team_id": "other"}).is_success
        merged = get(visitor)
        assert merged == {
            **saved,
            "football": False,
            "observed": [],
            "revision": saved["revision"] + 1,
            "plays": [row(drive="A")],
        }
        setup(visitor, 1, football=True)
        # The roster links stay on a whole-team merge, the old confirmation does not.
        refreshed = get(visitor)
        assert refreshed["observed"][0]["receiver_id"] == player
        assert refreshed["plays"] == [row(drive="A")]


def test_development_proxy_grants(coach, monkeypatch):
    monkeypatch.setattr(config, "AUTH_MODE", "development")
    current = put(coach, {**get(coach), "red_zone": 12}, headers={}).json()
    assert current["red_zone"] == 12
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "fixture")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    headers = {"X-Filmhub-Proxy-Key": "fixture", "X-Filmhub-User": "viewer"}
    assert coach.get(ROOT, headers=headers).json() == current
    assert put(coach, current, headers=headers).status_code == 403
    assert put(coach, current, headers={**headers, "X-Filmhub-User": "coach"}).is_success


def test_stale_report_with_new_sheet_revision_cannot_confirm_the_wrong_observation(coach):
    player = linked(coach)
    earlier = get(coach)
    assert earlier["observed"][0] == {
        "receiver_id": player,
        "receiver": "#12",
        "unit": "O",
        "result": "Catch",
        "pass_outcome": None,
    }
    assert patch(coach, result="Drop").is_success
    current = get(coach)
    assert current["observed"][0]["result"] == "Drop"
    proposed = {**current, "plays": [row(target_id=player)]}
    for key, value in [
        ("receiver_id", None),
        ("receiver", "#13"),
        ("unit", "D"),
        ("pass_outcome", "incomplete"),
        ("result", "Catch"),
    ]:
        observed = [{**current["observed"][0], key: value}, current["observed"][1]]
        assert put(coach, {**proposed, "observed": observed}).status_code == 409
    assert put(coach, {**proposed, "football": False}).status_code == 409
    assert put(coach, {**proposed, "observed": []}).status_code == 409
    assert get(coach) == current
    accepted = save(coach, proposed)
    assert accepted == save(coach, proposed)
    assert put(coach, {**proposed, "observed": earlier["observed"]}).status_code == 409
    assert get(coach) == accepted
