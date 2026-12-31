"""Third-party matchups never infer participants or the meaning of logged units."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import delegate
from test_session_transfers import COPY, MOVE, TRANSFER, seed
from test_session_trash import CLOCK, RESTORE, trash
from test_staff import grant
from test_teaching import HEADERS
from test_templates import freeze, save as setup

from app import config, session_trash
from app.account_models import INITIAL_ORGANIZATION, INITIAL_TEAM, Audit
from app.main import app
from app.models import GameMatchup

pytest_plugins = ("test_accounts",)
ROOT = "/api/scouting"
EMPTY = {"opponents": [], "matchups": []}


@pytest.fixture
def coach(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    return client


def opponent(name, *aliases, notes=""):
    return {
        "id": str(uuid4()),
        "name": name,
        "aliases": list(aliases),
        "revision": 0,
        "notes": notes,
    }


def put(client, data, headers=HEADERS):
    return client.put("/api/opponents/" + data["id"], json=data, headers=headers)


def save(client, data):
    response = put(client, data)
    assert response.status_code == 200, response.text
    return response.json()


def pair(client):
    return save(client, opponent("Saints", "SAI")), save(client, opponent("Panthers", "PAN"))


def matchup(home, away, **values):
    return {
        "game_id": "match",
        "home_team": "SAI",
        "away_team": "PAN",
        "home_id": home["id"],
        "away_id": away["id"],
        "offense_id": home["id"],
        "revision": 0,
        **values,
    }


def link(client, data, headers=HEADERS):
    return client.put("/api/games/" + data["game_id"] + "/matchup", json=data, headers=headers)


def test_confirmed_units_follow_participants_across_reversed_fixtures(coach):
    assert coach.get(ROOT).json() == EMPTY
    saints, panthers = pair(coach)
    assert coach.get(ROOT).json()["matchups"] == []
    data = matchup(saints, panthers)
    saved = {**data, "revision": 1}
    assert link(coach, data).json() == link(coach, data).json() == saved
    assert coach.get(ROOT).json()["matchups"] == [saved]
    reverse = {"session_type": "scout", "home_team": "Panthers", "away_team": "Saints"}
    assert coach.put("/api/games/match", json=reverse, headers=HEADERS).is_success
    assert coach.get(ROOT).json()["matchups"] == [
        {
            **saved,
            "home_id": panthers["id"],
            "away_id": saints["id"],
            "home_team": "Panthers",
            "away_team": "Saints",
            "revision": 2,
        }
    ]
    assert link(coach, saved).status_code == 409


def test_exact_unicode_aliases_renames_and_retries_preserve_identity_not_notes_in_history(
    coach, accounts
):
    _, sessions = accounts
    data = opponent("Straße Nord", "Équipe", "SAI", notes="private scouting note")
    saints = save(coach, data)
    assert saints == {**data, "revision": 1}
    assert save(coach, data) == save(coach, saints) == saints
    for collision in [
        opponent("STRASSE   NORD"),
        opponent("Other", "e\u0301quipe"),
        opponent("sai"),
    ]:
        assert put(coach, collision).status_code == 409
    panthers = save(coach, opponent("Straße Nord II", "PAN"))
    assert coach.get(ROOT).json()["matchups"] == []
    confirmed = link(coach, matchup(saints, panthers)).json()
    new = {**saints, "name": "Saints"}
    renamed = save(coach, new)
    assert renamed == {**new, "aliases": [*new["aliases"], data["name"]], "revision": 2}
    assert save(coach, new) == renamed
    assert put(coach, {**saints, "notes": "stale"}).status_code == 409
    assert put(coach, opponent(data["name"])).status_code == 409
    assert put(coach, {**renamed, "aliases": []}).status_code == 409
    # The coach may explicitly release an unreferenced alias on a later edit.
    renamed = save(coach, {**renamed, "aliases": ["SAI"]})
    assert renamed["aliases"] == ["SAI"]
    assert save(coach, opponent("Équipe"))["id"] != saints["id"]
    assert coach.get(ROOT).json()["matchups"] == [confirmed]
    with sessions() as db:
        history = db.scalars(select(Audit).where(Audit.target.in_([saints["id"], "match"]))).all()
        assert sorted(event.action for event in history) == [
            "game_matchups.create",
            "opponents.create",
            "opponents.update",
            "opponents.update",
        ]
        for event in history:
            assert event.organization_id == INITIAL_ORGANIZATION and event.team_id == INITIAL_TEAM
            assert data["notes"] not in str(event.details)


def test_bounds_duplicate_labels_and_unknown_participants_fail_without_changes(coach):
    data = opponent("Scout")
    assert (
        coach.put("/api/opponents/" + str(uuid4()), headers=HEADERS, json=data).status_code == 422
    )
    for patch in (
        {"name": ""},
        {"name": "x" * 121},
        {"name": "bad\0name"},
        {"revision": True},
        {"notes": "x" * 4001},
        {"notes": "invalid\0"},
        {"aliases": ["abc", "ABC"]},
        {"aliases": ["sCoUT"]},
        {"aliases": [str(i) for i in range(41)]},
        {"team_id": "other"},
    ):
        assert put(coach, {**data, **patch}).status_code == 422
    assert coach.get(ROOT).json() == EMPTY
    saints, panthers = pair(coach)
    with TestClient(app) as visitor:
        login(visitor, "other")
        other = {**ORIGIN, "X-Filmhub-Team": "other"}
        foreign = put(visitor, opponent("Saints", "SAI", notes="foreign"), other).json()
        assert foreign["id"] != saints["id"]
        assert put(coach, foreign).status_code == 404
        assert put(coach, {**data, "id": foreign["id"]}).status_code == 409
        assert link(coach, matchup(foreign, panthers)).status_code == 404
        assert link(visitor, matchup(saints, panthers), other).status_code == 404
    body = matchup(saints, panthers)
    for patch, status in (
        ({"away_id": saints["id"]}, 422),
        ({"offense_id": str(uuid4())}, 422),
        ({"offense_id": "home"}, 422),
        ({"home_id": None}, 422),
        ({"away_id": str(uuid4())}, 404),
        ({"home_id": panthers["id"], "away_id": saints["id"]}, 422),
        ({"home_team": "Saints"}, 409),
        ({"revision": 99}, 409),
        ({"game_id": "other-game"}, 404),
        ({"game_id": "stay", "home_team": "", "away_team": ""}, 422),
        ({"revision": False}, 422),
    ):
        assert link(coach, {**body, **patch}).status_code == status
    assert coach.get(ROOT).json()["matchups"] == []
    assert "foreign" not in coach.get(ROOT).text


def test_two_fixtures_share_a_perspective_and_unrelated_legacy_edits_do_not_revive_links(coach):
    saints, panthers = pair(coach)
    original = matchup(saints, panthers)
    first = link(coach, original).json()
    game = {"session_type": "scout", "home_team": " pan  ", "away_team": "Saints"}
    created = coach.post("/api/games", headers=HEADERS, json=game).json()
    reverse = matchup(
        panthers,
        saints,
        game_id=created["id"],
        home_team="pan",
        away_team="Saints",
        offense_id=saints["id"],
    )
    second = link(coach, reverse).json()
    rows = coach.get(ROOT).json()["matchups"]
    assert len(rows) == 2 and first in rows and second in rows
    assert first["offense_id"] == second["offense_id"] == saints["id"]
    assert coach.put("/api/games/match", headers=HEADERS, json={"title": "Edited"}).is_success
    assert first in coach.get(ROOT).json()["matchups"]
    for home, revision in [("Third", 2), ("SAI", 3)]:
        assert coach.put(
            "/api/games/match", headers=HEADERS, json={"home_team": home, "away_team": "PAN"}
        ).is_success
        assert {
            **original,
            "revision": revision,
            "home_team": home,
            "home_id": None,
            "away_id": None,
            "offense_id": None,
        } in coach.get(ROOT).json()["matchups"]
    assert link(coach, first).status_code == 409
    changed = {**original, "revision": 3, "offense_id": None}
    assert link(coach, changed).json() == {**changed, "revision": 4}
    update = {**changed, "revision": 4, "offense_id": panthers["id"]}
    assert link(coach, update).json() == link(coach, update).json() == {**update, "revision": 5}
    assert link(coach, changed).status_code == 409
    assert coach.put(
        "/api/games/match", headers=HEADERS, json={"session_type": "training"}
    ).is_success
    assert coach.get(ROOT).json()["matchups"] == [second]


def test_generic_sessions_require_null_units_even_after_setup_changes_and_trash(coach, monkeypatch):
    saints, panthers = pair(coach)
    data = matchup(saints, panthers)
    first = link(coach, data).json()
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    restore = trash(coach)
    assert coach.get(ROOT).json()["matchups"] == []
    assert link(coach, first).status_code == 404
    assert put(coach, {**saints, "aliases": []}).status_code == 409
    setup(coach, 0, football=False)
    assert coach.post(RESTORE, json=restore, headers=HEADERS).is_success
    cleared = {**first, "offense_id": None, "revision": 2}
    assert coach.get(ROOT).json()["matchups"] == [cleared]
    assert link(coach, {**first, "revision": 2}).status_code == 422
    setup(coach, 1, football=True)
    assert coach.get(ROOT).json()["matchups"] == [cleared]
    assert link(coach, {**first, "revision": 2}).is_success
    freeze(coach, 2, "2026", football=True)
    setup(coach, 3, football=False)
    assert coach.get(ROOT).json()["matchups"] == [{**first, "revision": 3}]
    for season in ("2027", "2026"):
        assert coach.put(
            "/api/games/match", headers=HEADERS, json={"season": season, "title": "Edited"}
        ).is_success
        assert coach.get(ROOT).json()["matchups"][0]["offense_id"] is None
    assert link(coach, {**first, "revision": 5}).is_success
    assert coach.put(
        "/api/games/match", headers=HEADERS, json={"season": "2028", "title": "Edited"}
    ).is_success
    setup(coach, 4, football=True)
    assert link(coach, {**first, "revision": 7}).is_success
    freeze(coach, 5, "2028", football=False)
    assert coach.get(ROOT).json()["matchups"][0]["offense_id"] is None


def test_roles_rechecks_and_assigned_only_directory_redact_unrelated_labels_and_notes(coach):
    delegate(coach, "admin")
    home = save(coach, opponent("Saints", "SAI", "Hidden label", notes="Sensitive note"))
    away = save(coach, opponent("Panthers", "PAN"))
    third = save(coach, opponent("Elsewhere", "Else"))
    confirmed = link(coach, matchup(home, away)).json()
    elsewhere = {"home_team": "Hidden label", "away_team": "Else", "session_type": "scout"}
    assert coach.put("/api/games/stay", json=elsewhere, headers=HEADERS).is_success
    assert link(
        coach, matchup(home, third, game_id="stay", home_team="Hidden label", away_team="Else")
    ).is_success
    assert put(coach, home, {}).status_code == 403
    for headers in (ORIGIN, {**ORIGIN, "X-Filmhub-Team": "other"}):
        assert put(coach, home, headers).status_code == 409
        assert link(coach, confirmed, headers).status_code == 409
    assert coach.get(ROOT, headers={**ORIGIN, "X-Filmhub-Team": "other"}).status_code == 409
    with TestClient(app) as viewer:
        assert viewer.get(ROOT).status_code == 401
        login(viewer, "player")
        assert viewer.get(ROOT).json() == coach.get(ROOT).json()
        assert put(viewer, home).status_code == link(viewer, confirmed).status_code == 403
        grant(coach, "analyst", ["match"])
        response = viewer.get(ROOT)
        assert "no-store" in response.headers["Cache-Control"]
        assert response.json() == {
            "matchups": [confirmed],
            "opponents": [away, {**home, "notes": "", "aliases": ["SAI"]}],
        }
        assert put(viewer, home).status_code == link(viewer, confirmed).status_code == 403
        grant(coach, "analyst", [], 1)
        assert viewer.get(ROOT).json() == EMPTY
        grant(coach, "upload", ["match"], 2)
        assert viewer.get(ROOT).status_code == 403
        assert put(viewer, home).status_code == link(viewer, confirmed).status_code == 403
        login(viewer, "ops")
        assert viewer.get(ROOT).status_code == 403


def test_session_transfers_never_include_directory_or_matchup_links(coach, accounts):
    _, sessions = accounts
    home, away = pair(coach)
    confirmed = link(coach, matchup(home, away)).json()
    with TestClient(app) as visitor:
        login(visitor, "other")
        for action in (COPY, MOVE):
            assert coach.post(TRANSFER, json=action, headers=HEADERS).is_success
            assert visitor.get(ROOT).json() == EMPTY
            assert coach.get(ROOT).json()["matchups"] == ([confirmed] if action == COPY else [])
        assert coach.get(ROOT).json()["opponents"] == [away, home]
        with sessions() as db:
            assert db.get(GameMatchup, "match") is None
        delegate(coach, "other")
        assert visitor.post(
            TRANSFER, json={**MOVE, "destination_team_id": INITIAL_TEAM}, headers=ORIGIN
        ).is_success
        assert coach.get(ROOT).json()["matchups"] == []


def test_whole_team_merge_needs_unambiguous_names_and_respects_new_mapping(coach):
    home, away = pair(coach)
    confirmed = link(coach, matchup(home, away)).json()
    other = {**ORIGIN, "X-Filmhub-Team": "other"}
    with TestClient(app) as visitor:
        login(visitor, "other")
        conflict = put(visitor, opponent("Unrelated", "sai"), other).json()
        setup(visitor, 0, football=False)
        path, target = f"/admin/teams/{INITIAL_TEAM}/delete", {"destination_team_id": "other"}
        assert coach.post(path, headers=HEADERS, json=target).status_code == 409
        assert coach.get(ROOT).json()["matchups"] == [confirmed]
        assert visitor.get(ROOT).json()["opponents"] == [conflict]
        assert put(visitor, {**conflict, "aliases": []}, other).is_success
        assert coach.post(path, headers=HEADERS, json=target).is_success
        after = visitor.get(ROOT).json()
        assert after["matchups"] == [{**confirmed, "offense_id": None, "revision": 2}]
        assert home in after["opponents"] and away in after["opponents"]
        assert coach.get(ROOT, headers=HEADERS).status_code == 409
        setup(visitor, 1, football=True)
        assert visitor.get(ROOT).json() == after


def test_development_and_proxy_roles(coach, monkeypatch):
    monkeypatch.setattr(config, "AUTH_MODE", "development")
    home = put(coach, opponent("Saints", "SAI"), {}).json()
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "fixture")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    headers = {"X-Filmhub-Proxy-Key": "fixture", "X-Filmhub-User": "viewer"}
    assert coach.get(ROOT, headers=headers).json()["opponents"] == [home]
    assert put(coach, opponent("Panthers", "PAN"), headers).status_code == 403
    as_coach = {**headers, "X-Filmhub-User": "coach"}
    away = put(coach, opponent("Panthers", "PAN"), as_coach).json()
    match = matchup(home, away)
    assert link(coach, match, headers).status_code == 403
    assert link(coach, match, as_coach).is_success
