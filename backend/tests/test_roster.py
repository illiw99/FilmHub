"""Roster labels are independent of logins and never imply a player match."""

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

from app import config, session_trash
from app.account_models import INITIAL_TEAM, AccountToken, Audit, Membership, User
from app.main import app
from app.models import Film, FilmPlayerLink

pytest_plugins = ("test_accounts",)
ROSTER = "/api/roster"


def entry(**fields):
    return {
        "id": str(uuid4()),
        "season": "2026",
        "name": "",
        "number": "12",
        "position": "",
        "active": True,
        "revision": 0,
        **fields,
    }


def put(client, player, headers=HEADERS):
    return client.put(ROSTER + "/" + player["id"], json=player, headers=headers)


def save(client, player):
    response = put(client, player)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def coach(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    return client


def test_season_rosters_support_incomplete_guests_duplicates_and_retries_without_accounts(
    accounts, coach
):
    _, sessions = accounts
    assert coach.get(ROSTER).json() == []
    first = entry()
    saved = save(coach, first)
    assert saved == {**first, "revision": 1}
    assert save(coach, first) == save(coach, saved) == saved
    two = save(coach, entry())
    guest = save(coach, entry(season="", name="Guest", number=""))
    next_season = save(coach, entry(id=first["id"], season="2027", number="23"))
    assert next_season["revision"] == 1
    assert put(coach, {**first, "number": "10"}).status_code == 409
    updated = save(coach, {**saved, "position": "Receiver", "active": False})
    assert updated["revision"] == 2
    assert save(coach, {**updated, "revision": 1}) == updated
    expected = [updated, two, guest, next_season]
    assert sorted(coach.get(ROSTER).json(), key=str) == sorted(expected, key=str)
    with sessions() as db:
        assert set(db.scalars(select(User.id))) == {"admin", "other", "ops", "player"}
        assert set(db.scalars(select(Membership.id))) == {"admin", "other", "player"}
        assert not db.scalars(select(AccountToken)).all()


def expected(label="", player_id=None, season="2026"):
    return {"season": season, "label": label, "player_id": player_id}


def patch(client, film="first", headers=HEADERS, **fields):
    if "player_links" in fields and "expected_players" not in fields:
        fields["expected_players"] = {key: expected() for key in fields["player_links"]}
    return client.patch("/api/films/" + film, json=fields, headers=headers)


def films(client):
    return {f["id"]: f for f in client.get("/api/films").json()}


def change(player, **fields):
    return {
        "film_id": "first",
        "field": "receiver",
        "label": "#12",
        "season": "2026",
        "expected": None,
        "player_id": player,
        **fields,
    }


def match(client, *changes, headers=HEADERS):
    return client.post(ROSTER + "/match", json={"changes": changes}, headers=headers)


def participant(client, kind="participant"):
    response = client.post(
        "/api/fields", json={"label": "Setter " + kind, "kind": kind}, headers=HEADERS
    )
    assert response.status_code == 201
    return response.json()["id"]


def test_bad_entry_and_link_inputs_cannot_mutate_an_existing_play(coach):
    for changes in [
        {"name": " ", "number": ""},
        {"number": "1" * 121},
        {"position": "A\0B"},
        {"name": "A" * 121},
        {"season": "s" * 121},
        {"revision": -1},
        {"revision": True},
        {"active": 1},
        {"account": "player"},
        {"id": "player"},
    ]:
        assert put(coach, entry(**changes)).status_code == 422
    player = entry()
    assert coach.put(ROSTER + "/" + player["id"], json=entry(), headers=HEADERS).status_code == 422
    assert put(coach, player, ORIGIN).status_code == 409
    assert put(coach, player, {**HEADERS, "X-Filmhub-Team": "other"}).status_code == 409
    assert put(coach, player, {"X-Filmhub-Team": INITIAL_TEAM}).status_code == 403
    assert coach.get(ROSTER).json() == []
    active = save(coach, player)["id"]
    inactive = save(coach, entry(active=False))["id"]
    other = save(coach, entry(season="2027"))["id"]
    text = participant(coach, "text")
    original = films(coach)["first"]
    assert patch(coach, player_links={"receiver": active}).status_code == 422
    for links in [
        {"receiver": True},
        {"receiver": "player"},
        {"receiver": inactive},
        {"receiver": other},
        {"receiver": str(uuid4())},
        {"down": active},
        {"scout.receiver": active},
        {"custom:" + text: active},
        {"custom:" + str(uuid4()): None},
    ]:
        assert (
            patch(
                coach, scout={"receiver": "#12"}, custom_fields={text: "Setter"}, player_links=links
            ).status_code
            == 422
        )
    assert patch(coach, headers=ORIGIN, player_links={"receiver": None}).status_code == 409
    assert films(coach)["first"] == original


def test_plain_text_and_multiple_participants_survive_unrelated_edits_and_inactivation(
    accounts, coach
):
    _, sessions = accounts
    with sessions.begin() as db:
        db.get(Film, "first").scout = {"unit": "O", "legacy": "  opaque  ", "receiver": "#12"}
    setter = participant(coach)
    custom = "custom:" + setter
    r = save(coach, entry())
    guest = save(coach, entry(name="Guest", number=""))
    assert films(coach)["first"]["player_links"] == {}
    links = {"receiver": r["id"], "quarterback": guest["id"], custom: r["id"]}
    result = patch(
        coach,
        scout={"quarterback": "Guest"},
        custom_fields={setter: "Twelve"},
        player_links=links,
        expected_players={
            "receiver": expected("#12"),
            "quarterback": expected(),
            custom: expected(),
        },
    )
    assert result.status_code == 200, result.text
    original = result.json()
    assert original["player_links"] == links and original["scout"]["receiver"] == "#12"
    assert films(coach)["first"] == original
    save(coach, {**r, "active": False})
    save(coach, entry(id=r["id"], season="2027", number="23"))
    snapshot = {
        "receiver": expected("#12", r["id"]),
        "quarterback": expected("Guest", guest["id"]),
        custom: expected("Twelve", r["id"]),
    }
    assert patch(coach, player_links=links, expected_players=snapshot).json() == original
    # A legacy edit can neither infer a second identity nor clear unrelated participant fields.
    result = patch(coach, headers=ORIGIN, scout={"motion": "Orbit", "receiver": "#12"})
    assert result.json()["player_links"] == links
    assert result.json()["scout"]["legacy"] == "  opaque  "
    assert patch(coach, headers=ORIGIN, scout={"receiver": "Guest"}).json()["player_links"] == {
        "quarterback": guest["id"],
        custom: r["id"],
    }
    assert (
        patch(
            coach,
            player_links={"receiver": r["id"]},
            expected_players={"receiver": expected("Guest")},
        ).status_code
        == 422
    )
    assert patch(coach, custom_fields={setter: None}).json()["player_links"] == {
        "quarterback": guest["id"]
    }
    assert (
        patch(
            coach,
            player_links={"quarterback": None},
            expected_players={"quarterback": snapshot["quarterback"]},
        ).json()["player_links"]
        == {}
    )
    assert films(coach)["first"]["scout"]["quarterback"] == "Guest"


def test_preview_is_atomic_reversible_retry_safe_and_never_uses_titles(accounts, coach):
    _, sessions = accounts
    setter = participant(coach)
    r = save(coach, entry())["id"]
    q = save(coach, entry())["id"]
    hidden = save(coach, entry(active=False))["id"]
    for play in ("first", "second"):
        assert (
            patch(
                coach, play, title="Same", scout={"receiver": "#12"}, custom_fields={setter: "#12"}
            ).status_code
            == 200
        )
    before = films(coach)
    one = change(r)
    two = change(q, film_id="second")
    for item, status in [
        (one, 422),
        ({**two, "film_id": "Same"}, 404),
        ({**two, "film_id": "other-film"}, 404),
        ({**two, "season": "2027"}, 409),
        ({**two, "label": "12"}, 409),
        ({**two, "expected": r}, 409),
        ({**two, "field": "result"}, 422),
        ({**two, "player_id": hidden}, 409),
        ({**two, "field": "custom:" + str(uuid4())}, 422),
        ({**two, "player_id": str(uuid4())}, 409),
    ]:
        result = match(coach, one, item)
        assert result.status_code == status, result.text
    assert match(coach, one, headers=ORIGIN).status_code == 409
    assert match(coach, one, headers={**HEADERS, "X-Filmhub-Team": "other"}).status_code == 409
    assert match(coach).status_code == 422
    assert match(coach, *([one] * 251)).status_code == 422
    path = config.MEDIA_ROOT / "second.playback.mp4"
    moved = path.rename(path.with_suffix(".missing"))
    assert match(coach, one, two).status_code == 404
    moved.rename(path)
    assert films(coach) == before

    # Only the checked row is confirmed. A repeated request does not emit a second edit.
    custom = change(q, field="custom:" + setter)
    for _ in range(2):
        result = match(coach, one, custom)
        assert result.status_code == 200, result.text
        assert result.json() == [
            {**before["first"], "player_links": {"receiver": r, "custom:" + setter: q}}
        ]
    assert films(coach)["second"] == before["second"]
    with sessions() as db:
        edits = [
            a
            for a in db.scalars(select(Audit).filter_by(action="film.metadata.update"))
            if "player_links.receiver" in a.details["changes"]
        ]
        assert len(edits) == 1
    assert match(coach, one, two).status_code == 409
    assert match(coach, change(q)).status_code == 409
    for _ in range(2):
        result = match(
            coach, change(None, expected=r), change(None, expected=q, field="custom:" + setter)
        )
        assert result.status_code == 200 and result.json() == [before["first"]]
    assert films(coach) == before
    assert [f["id"] for f in match(coach, two, one).json()] == ["second", "first"]
    assert (
        patch(
            coach, player_links={"receiver": q}, expected_players={"receiver": expected("#12", r)}
        ).status_code
        == 200
    )
    assert match(coach, change(None, expected=r)).status_code == 409
    assert films(coach)["first"]["player_links"] == {"receiver": q}


def test_members_read_analysts_tag_only_assigned_seasons_uploaders_denied(coach):
    delegate(coach, "admin")
    player = save(coach, entry())
    save(coach, entry(season=""))
    save(coach, entry(season="2027"))
    payload = {"scout": {"receiver": "#12"}, "player_links": {"receiver": player["id"]}}
    with TestClient(app) as visitor:
        assert visitor.get(ROSTER).status_code == 401
        login(visitor, "player")
        assert len(visitor.get(ROSTER).json()) == 3
        assert patch(visitor, **payload).status_code == 403
        assert put(visitor, entry()).status_code == 403
        grant(coach, "analyst", ["match"])
        response = visitor.get(ROSTER)
        assert "no-store" in response.headers["Cache-Control"]
        assert response.json() == [player]
        assert patch(visitor, **payload).json()["player_links"] == payload["player_links"]
        assert films(visitor)["first"]["player_links"] == payload["player_links"]
        assert patch(visitor, "else", **payload).status_code == 404
        assert put(visitor, entry()).status_code == 403
        assert match(visitor, change(player["id"])).status_code == 403
        grant(coach, "analyst", [], 1)
        assert visitor.get(ROSTER).json() == []
        assert patch(visitor, **payload).status_code == 404
        grant(coach, "upload", ["match"], 2)
        assert visitor.get(ROSTER).status_code == 403
        assert put(visitor, entry()).status_code == 403
        assert match(visitor, change(player["id"])).status_code == 403
        assert patch(visitor, **payload).status_code == 403


def test_season_and_session_changes_clear_links_but_not_raw_labels(coach):
    player = save(coach, entry())["id"]
    for season in ("2027", ""):
        save(coach, entry(id=player, season=season))
    data = {"scout": {"receiver": "#12"}, "player_links": {"receiver": player}}
    assert patch(coach, **data).status_code == 200
    game = "/api/games/match"
    assert coach.put(game, json={"title": "Renamed"}, headers=HEADERS).status_code == 200
    assert films(coach)["first"]["player_links"] == data["player_links"]
    for season in ("2027", "2026"):
        assert (
            coach.put(game, json={"title": "Match", "season": season}, headers=HEADERS).status_code
            == 200
        )
        assert films(coach)["first"]["player_links"] == {}
    assert patch(coach, **data, expected_players={"receiver": expected("#12")}).status_code == 200
    for target in ("stay", "match"):
        changed = coach.post("/api/films/first/game", json={"game_id": target}, headers=HEADERS)
        assert changed.json()["player_links"] == {} and changed.json()["scout"]["receiver"] == "#12"
    for film in ("first", "second"):
        assert (
            patch(
                coach,
                film,
                **data,
                expected_players={"receiver": expected("#12" if film == "first" else "")},
            ).status_code
            == 200
        )
    for target in ("stay", "match"):
        changed = coach.post(
            "/api/films/assign-session",
            json={"game_id": target, "film_ids": ["first", "second"]},
            headers=HEADERS,
        )
        assert all(
            not f["player_links"] and f["scout"]["receiver"] == "#12" for f in changed.json()
        )
    assert films(coach)["first"]["player_links"] == {}
    assert (
        coach.post("/api/films/first/game", json={"game_id": None}, headers=HEADERS).status_code
        == 200
    )
    assert (
        patch(coach, **data, expected_players={"receiver": expected("#12", season="")}).json()[
            "player_links"
        ]
        == data["player_links"]
    )


def test_transfer_copy_move_back_and_trash_never_expose_foreign_assignments(
    accounts, coach, monkeypatch
):
    _, sessions = accounts
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    player = save(coach, entry())
    data = {"scout": {"receiver": "#12"}, "player_links": {"receiver": player["id"]}}
    assert patch(coach, **data).status_code == 200
    restore = trash(coach)
    assert "first" not in films(coach)
    assert match(coach, change(player["id"])).status_code == 404
    assert coach.post(RESTORE, json=restore, headers=ORIGIN).status_code == 200
    assert films(coach)["first"]["player_links"] == data["player_links"]
    with TestClient(app) as other:
        login(other, "other")
        other_headers = {**HEADERS, "X-Filmhub-Team": "other"}
        assert other.get(ROSTER).json() == []
        assert put(other, entry(id=player["id"], season="2027"), other_headers).status_code == 409
        foreign = entry()
        assert put(other, foreign, other_headers).status_code == 200
        assert match(coach, change(foreign["id"], expected=player["id"])).status_code == 409
        assert (
            patch(
                coach,
                player_links={"receiver": foreign["id"]},
                expected_players={"receiver": expected("#12", player["id"])},
            ).status_code
            == 422
        )
        copy = coach.post(TRANSFER, json=COPY, headers=HEADERS)
        assert copy.status_code == 200
        cloned = next(
            f
            for f in films(other).values()
            if f["game_id"] == copy.json()["id"] and f["title"] == "first"
        )
        assert cloned["player_links"] == {} and cloned["scout"]["receiver"] == "#12"
        assert films(coach)["first"]["player_links"] == data["player_links"]
        assert coach.post(TRANSFER, json=MOVE, headers=HEADERS).status_code == 200
        assert films(other)["first"]["player_links"] == {}
        assert "first" not in films(coach)
        with sessions() as db:
            assert not db.scalars(select(FilmPlayerLink)).all()
        delegate(coach, "other")
        assert (
            other.post(
                TRANSFER, json={**MOVE, "destination_team_id": INITIAL_TEAM}, headers=other_headers
            ).status_code
            == 200
        )
        assert films(coach)["first"]["player_links"] == {}
        assert films(coach)["first"]["scout"]["receiver"] == "#12"


def test_whole_team_merge_preserves_roster_seasons_with_their_plays(accounts, coach):
    _, sessions = accounts
    with sessions.begin() as db:
        db.connection().exec_driver_sql("PRAGMA foreign_keys=ON")
    player = save(coach, entry())
    setter = participant(coach)
    data = {
        "scout": {"receiver": "#12"},
        "custom_fields": {setter: "Guest"},
        "player_links": {"receiver": player["id"], "custom:" + setter: player["id"]},
    }
    assert patch(coach, **data).status_code == 200
    assert (
        coach.post(
            f"/admin/teams/{INITIAL_TEAM}/delete",
            json={"destination_team_id": "other"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    assert coach.get(ROSTER).json() == [player]
    assert films(coach)["first"]["player_links"] == data["player_links"]
    assert coach.get(ROSTER, headers=HEADERS).status_code == 409


def test_roster_also_works_in_development_and_trusted_proxy_mode(coach, monkeypatch):
    monkeypatch.setattr(config, "AUTH_MODE", "development")
    player = entry()
    assert put(coach, player, {}).status_code == 200
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "testing")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    headers = {"X-Filmhub-Proxy-Key": "testing", "X-Filmhub-User": "coach"}
    assert coach.get(ROSTER, headers=headers).json() == [{**player, "revision": 1}]
    assert (
        patch(
            coach,
            headers=headers,
            scout={"receiver": "#12"},
            player_links={"receiver": player["id"]},
        ).status_code
        == 200
    )
    assert match(coach, change(None, expected=player["id"]), headers=headers).status_code == 200
    assert put(coach, entry(), {**headers, "X-Filmhub-User": "member"}).status_code == 403


def test_explicit_links_recheck_the_original_label_season_and_player_including_custom_fields(coach):
    first = save(coach, entry())["id"]
    second = save(coach, entry())["id"]
    setter = participant(coach)
    custom = "custom:" + setter
    links = {"receiver": first, custom: second}
    proof = {"receiver": expected("#12"), custom: expected("Guest")}
    assert (
        patch(coach, scout={"receiver": "#12"}, custom_fields={setter: "Guest"}).status_code == 200
    )
    for invalid in (
        {"player_links": links},
        {"player_links": {}, "expected_players": proof},
        {"player_links": links, "expected_players": {"receiver": proof["receiver"]}},
        {
            "player_links": links,
            "expected_players": {**proof, "receiver": {"label": "#12", "season": "2026"}},
        },
    ):
        assert coach.patch("/api/films/first", headers=HEADERS, json=invalid).status_code == 422
    original = films(coach)["first"]

    def stale(**fields):
        result = patch(coach, **fields)
        assert result.status_code == 409 and result.json() == {
            "detail": "Participant changed. Reload the play."
        }

    stale(
        player_links=links,
        expected_players={**proof, custom: expected("Changed")},
        formation="Must not write",
    )
    stale(player_links=links, expected_players={**proof, "receiver": expected("#12", second)})
    stale(
        player_links=links, expected_players={**proof, "receiver": expected("#12", season="2025")}
    )
    assert films(coach)["first"] == original
    edit = {
        "player_links": links,
        "expected_players": proof,
        "custom_fields": {setter: "New player"},
    }
    applied = patch(coach, **edit).json()
    assert applied["player_links"] == links and applied["scout"]["receiver"] == "#12"
    assert patch(coach, **edit).json() == applied
    # Link-only retries must still describe the very same text.
    stale(player_links=links, expected_players=proof)
    stale(player_links={"receiver": None}, expected_players={"receiver": expected("#12", second)})
    stale(player_links={custom: first}, expected_players={custom: expected("New player")})
    assert films(coach)["first"] == applied
    # A legacy edit between a read and save clears attribution and makes a stale retry unsafe.
    assert patch(coach, headers=ORIGIN, scout={"receiver": "#22"}).status_code == 200
    stale(**edit)
    stale(
        player_links={"receiver": first},
        expected_players={"receiver": expected("#12")},
        scout={"receiver": "#12"},
    )
    assert films(coach)["first"]["scout"]["receiver"] == "#22"
    assert films(coach)["first"]["player_links"] == {custom: second}
