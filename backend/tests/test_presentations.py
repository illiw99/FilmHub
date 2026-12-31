"""Private teaching cues never enter the read-only projection or the film library."""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import delegate
from test_session_transfers import MOVE, TRANSFER, seed
from test_session_trash import CLOCK, RESTORE, trash
from test_teaching import HEADERS, PATH, board, save, remove
from test_team_memberships import choose

from app import presentations, session_trash
from app.account_models import INITIAL_TEAM, Audit
from app.main import app
from app.presentation_models import Presentation, TeachingCue

pytest_plugins = ("test_accounts",)
START = "/api/presentations"
SECRET = "Ask why the defender moved"
BLUE = {"color": "#0000ff", "points": [{"x": 0.0, "y": 1.0}, {"x": 0.7, "y": 0.25}]}
RED = {"color": "#ff0022", "points": [{"x": 0.2, "y": 0.1}, {"x": 0.98, "y": 0.92}]}
PREP = {"owner": "admin", "prompt": SECRET, "layers": [BLUE, RED], "revision": 0}
EMPTY = {**PREP, "prompt": "", "layers": []}


def cue_path(lesson, index=0):
    return f"{PATH}/{lesson['id']}/items/{lesson['items'][index]['id']}/cue"


def begin(lesson, index=0):
    return {
        "board_id": lesson["id"],
        "item_id": lesson["items"][index]["id"],
        "board_revision": lesson["revision"],
        "minutes": 15,
    }


def start(client, lesson, index=0):
    response = client.post(START, json=begin(lesson, index), headers=HEADERS)
    assert response.status_code == 200, response.text
    return response.json()


def command(state, action, **values):
    return {"expected": state["revision"], "action": action, "command_id": str(uuid4()), **values}


def apply(client, state, action, **values):
    response = client.post(
        f"{START}/{state['id']}/commands", json=command(state, action, **values), headers=HEADERS
    )
    assert response.status_code == 200, response.text
    updated = response.json()
    assert updated["revision"] == state["revision"] + 1
    return updated


def private(state):
    return START + "/" + state["id"]


def public(state):
    return "/api/projection/" + state["id"]


@pytest.fixture
def lesson(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    return save(client, board("first", "second", "first", "else"))


def test_private_reveals_repeated_occurrences_clock_and_command_retries(
    accounts, lesson, monkeypatch
):
    client, sessions = accounts
    timestamp = presentations.now()
    monkeypatch.setattr(presentations, "now", lambda: timestamp)
    drawings = client.get("/api/films/first/drawings").json()
    path = cue_path(lesson)
    assert client.get(path).json() == EMPTY
    for _ in range(2):
        response = client.put(path, json=PREP, headers=HEADERS)
        assert response.status_code == 200 and response.json() == {**PREP, "revision": 1}
    assert client.get(cue_path(lesson, 2)).json() == EMPTY
    assert (
        client.put(
            cue_path(lesson, 2), json={**PREP, "prompt": "Again", "layers": [RED]}, headers=HEADERS
        ).status_code
        == 200
    )
    state = start(client, lesson)
    assert state["prompt"] == SECRET and state["layer_count"] == 2
    assert state["remaining"] == 900 and state["layers"] == []
    with TestClient(app) as projection:
        login(projection)

        def frame():
            response = projection.get(public(state))
            assert response.status_code == 200, response.text
            assert "no-store" in response.headers["Cache-Control"]
            assert SECRET not in response.text
            assert set(response.json()) == {
                "id",
                "revision",
                "film_id",
                "playing",
                "time",
                "layers",
            }
            return response.json()

        assert frame()["layers"] == []
        assert projection.get(private(state)).status_code == 404
        assert projection.post(private(state) + "/end", headers=HEADERS).status_code == 404
        assert (
            projection.post(
                private(state) + "/commands", headers=HEADERS, json=command(state, "next")
            ).status_code
            == 404
        )
        state = apply(client, state, "play", time=2.5)
        timestamp += timedelta(seconds=2)
        assert frame()["playing"] and frame()["time"] == 4.5
        state = apply(client, state, "reveal")
        assert frame()["layers"] == [BLUE] and not frame()["playing"]
        assert state["time"] == 4.5 and state["remaining"] == 898
        state = apply(client, state, "reveal")
        assert frame()["layers"] == [BLUE, RED]
        state = apply(client, state, "reset")
        assert frame()["layers"] == [] and state["time"] == 4.5
        state = apply(client, state, "seek", time=1.5)
        assert frame()["time"] == 1.5
        advance = command(state, "next")
        endpoint = private(state) + "/commands"
        for _ in range(2):
            confirmed = client.post(endpoint, json=advance, headers=HEADERS)
            assert confirmed.status_code == 200
            assert confirmed.json()["item_id"] == lesson["items"][1]["id"]
            assert confirmed.json()["revision"] == state["revision"] + 1
        assert frame()["film_id"] == "second" and frame()["time"] == 0
        state = apply(client, confirmed.json(), "next")
        assert state["prompt"] == "Again" and state["layer_count"] == 1 and not frame()["layers"]
        assert client.post(endpoint, json=advance, headers=HEADERS).json() == state
        assert (
            client.post(
                endpoint, json={**advance, "expected": state["revision"]}, headers=HEADERS
            ).status_code
            == 409
        )
        state = apply(client, state, "reveal")
        assert frame()["layers"] == [RED]
        state = apply(client, state, "previous")
        assert not frame()["layers"]
        assert client.post(endpoint, json=command(state, "end"), headers=HEADERS).status_code == 204
        assert projection.get(public(state)).status_code == 404
        assert client.get(private(state)).status_code == 404
    assert client.get("/api/films/first/drawings").json() == drawings
    assert client.get(PATH).json() == [lesson]
    assert SECRET not in client.get("/api/me").text
    with sessions() as db:
        assert all(
            SECRET not in str(a.details) and RED["color"] not in str(a.details)
            for a in db.scalars(select(Audit))
        )


def test_cues_reject_stale_accounts_unbound_sources_other_teams_and_other_coaches(
    accounts, lesson, monkeypatch
):
    from app import config

    client, _ = accounts
    path = cue_path(lesson)
    state = start(client, lesson)
    assert client.put(path, json=PREP, headers=HEADERS).status_code == 200
    assert client.get(public(state)).status_code == 404
    assert client.put(path, json={**PREP, "prompt": "Stale"}, headers=HEADERS).status_code == 409
    assert client.put(path, json={**PREP, "owner": "player"}, headers=HEADERS).status_code == 409
    assert client.put(path, json=PREP, headers=ORIGIN).status_code == 409
    assert client.post(START, json=begin(lesson), headers=ORIGIN).status_code == 409
    assert (
        client.post(START, json=begin(lesson), headers={"X-Filmhub-Team": INITIAL_TEAM}).status_code
        == 403
    )
    another = save(client, board("first", name="Other"))
    for parent in (another, save(client, board("match", kind="collection"))):
        path_wrong = cue_path(parent).replace(parent["items"][0]["id"], lesson["items"][0]["id"])
        assert client.get(path_wrong).status_code == 404
        assert client.put(path_wrong, json=PREP, headers=HEADERS).status_code == 404
        assert (
            client.post(
                START, json={**begin(lesson), "board_id": parent["id"]}, headers=HEADERS
            ).status_code
            == 404
        )
    assert client.get(cue_path(parent)).status_code == 404
    assert client.post(START, json=begin(parent), headers=HEADERS).status_code == 404
    state = start(client, lesson)
    with TestClient(app) as visitor:
        assert visitor.get(public(state)).status_code == 401
        for user in ("player", "ops"):
            login(visitor, user)
            for url in (path, public(state), private(state)):
                assert visitor.get(url).status_code == 403
            headers = HEADERS if user == "player" else ORIGIN
            assert visitor.post(START, json=begin(lesson), headers=headers).status_code == 403
        login(visitor, "other")
        assert visitor.get(path).status_code == 404
        assert visitor.get(public(state)).status_code == 404
        assert visitor.put(path, json=PREP, headers=HEADERS).status_code == 409
        login(visitor, "player")
        grant = delegate(client, "player")
        assert visitor.get(path).json() == {**EMPTY, "owner": "player"}
        assert visitor.get(public(state)).status_code == 404
        assert visitor.get(private(state)).status_code == 404
        assert visitor.put(path, json=PREP, headers=HEADERS).status_code == 409
        assert (
            visitor.put(
                path, json={**PREP, "owner": "player", "prompt": "Personal note"}, headers=HEADERS
            ).status_code
            == 200
        )
        other = start(visitor, lesson)
        assert other["prompt"] == "Personal note" and client.get(path).json()["prompt"] == SECRET
        assert client.delete(grant, headers=ORIGIN).status_code == 200
        assert visitor.get(private(other)).status_code == 403
        delegate(client, "player")
        assert visitor.get(public(other)).status_code == 404
        assert client.get(private(state)).status_code == 200
    for mode in ("development", "proxy"):
        monkeypatch.setattr(config, "AUTH_MODE", mode)
        monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "testing")
        monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
        headers = {**HEADERS, "X-Filmhub-Proxy-Key": "testing", "X-Filmhub-User": "coach"}
        assert client.get(path, headers=headers).status_code == 403
        assert client.post(START, json=begin(lesson), headers=headers).status_code == 403


def test_bad_cues_and_commands_never_echo_private_input_or_mutate_state(accounts, lesson):
    client, _ = accounts
    path = cue_path(lesson)
    for fields in [
        {"revision": True},
        {"revision": -1},
        {"prompt": SECRET * 100},
        {"prompt": SECRET + "\0"},
        {"layers": [BLUE] * 21},
        {"layers": [{**BLUE, "author": SECRET}]},
        {"layers": [{**BLUE, "color": "blue"}]},
        {"layers": [{**BLUE, "points": [{"x": 0, "y": 0}] * 251}]},
        {"layers": [{**BLUE, "points": [{"x": 0, "y": 0}]}]},
        {"layers": [{**BLUE, "points": [{"x": 0.1, "y": 1.1}] * 2}]},
    ]:
        response = client.put(path, json={**PREP, **fields}, headers=HEADERS)
        assert response.status_code == 422 and SECRET not in response.text
    assert client.get(path).json() == EMPTY
    for minutes in (0, 181, True, 0.5):
        assert (
            client.post(
                START, json={**begin(lesson), "minutes": minutes}, headers=HEADERS
            ).status_code
            == 422
        )
    assert (
        client.post(START, json={**begin(lesson), "board_revision": 2}, headers=HEADERS).status_code
        == 409
    )
    state = start(client, lesson)
    for payload in [
        command(state, "previous"),
        command(state, "reveal"),
        command(state, "seek"),
        command(state, "seek", time=-1),
        command(state, "seek", time=86401),
        command(state, "seek", time=True),
        command(state, "finished"),
        command(state, "finished", time=0),
        command(state, "next", time=1),
        command(state, "pause", command_id="bad-id"),
        command(state, "rewind"),
        command(state, "next", film_id="else"),
        command(state, "end", expected=True),
    ]:
        assert (
            client.post(private(state) + "/commands", headers=HEADERS, json=payload).status_code
            == 422
        )
    assert client.get(private(state)).json()["revision"] == 1
    assert (
        client.post(
            private(state) + "/commands", headers=HEADERS, json=command(state, "end", expected=2)
        ).status_code
        == 409
    )
    assert client.post(private(state) + "/end", headers=HEADERS).status_code == 204
    assert client.get(public(state)).status_code == 404


def test_trash_restore_reorder_and_cross_team_move_cannot_revive_broadcast_or_import_cue(
    accounts, lesson, monkeypatch
):
    client, sessions = accounts
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    delegate(client, "admin")
    assert client.put(cue_path(lesson), json=PREP, headers=HEADERS).status_code == 200
    state = start(client, lesson)
    restore = trash(client)
    assert client.get(public(state)).status_code == 404
    assert client.get(cue_path(lesson)).status_code == 404
    assert client.post(START, json=begin(lesson), headers=HEADERS).status_code == 404
    assert client.post(RESTORE, json=restore, headers=ORIGIN).status_code == 200
    assert client.get(public(state)).status_code == 404
    state = start(client, lesson)
    changed = save(client, {**lesson, "items": list(reversed(lesson["items"]))})
    assert client.get(private(state)).status_code == 404
    assert client.get(cue_path(changed, 3)).json()["prompt"] == SECRET
    assert client.get(cue_path(changed, 1)).json() == EMPTY
    state = start(client, changed, 3)
    assert client.post(TRANSFER, json=MOVE, headers=ORIGIN).status_code == 200
    assert client.get(public(state)).status_code == 404
    assert client.get(cue_path(changed, 3)).status_code == 404
    assert choose(client, "other").status_code == 200
    moved = save(client, board("first"), {**ORIGIN, "X-Filmhub-Team": "other"})
    assert client.get(cue_path(moved)).json() == EMPTY
    with sessions() as db:
        assert not db.scalars(select(TeachingCue)).all()


def test_expiry_counts_separately_from_clock_and_switch_logout_are_final(
    accounts, lesson, monkeypatch
):
    client, sessions = accounts
    delegate(client, "admin")
    timestamp = presentations.now()
    monkeypatch.setattr(presentations, "now", lambda: timestamp)
    state = start(client, lesson)
    timestamp += timedelta(minutes=16)
    assert client.get(private(state)).json()["remaining"] == 0
    with sessions.begin() as db:
        db.get(Presentation, state["id"]).expires_at = timestamp
    assert client.get(public(state)).status_code == 404
    state = start(client, lesson)
    with TestClient(app) as audience:
        login(audience)
        assert audience.get(public(state)).status_code == 200
        assert choose(client, "other").status_code == 200
        assert choose(client, INITIAL_TEAM).status_code == 200
        assert audience.get(public(state)).status_code == 404
        state = start(client, lesson)
        assert client.post("/auth/logout", headers=ORIGIN).status_code == 200
        assert audience.get(public(state)).status_code == 404
        login(client)
        assert client.get(private(state)).status_code == 404


def test_removing_an_item_or_board_discards_its_cues_without_touching_other_items(accounts, lesson):
    client, sessions = accounts
    for at in (0, 2):
        assert client.put(cue_path(lesson, at), headers=HEADERS, json=PREP).status_code == 200
    state = start(client, lesson)
    changed = save(client, {**lesson, "items": lesson["items"][1:]})
    assert client.get(public(state)).status_code == 404
    assert client.get(cue_path(lesson)).status_code == 404
    with sessions() as db:
        assert db.scalars(select(TeachingCue.item_id)).all() == [lesson["items"][2]["id"]]
    state = start(client, changed)
    assert remove(client, changed).status_code == 204
    assert client.get(public(state)).status_code == 404
    with sessions() as db:
        assert not db.scalars(select(TeachingCue)).all()


def test_access_and_credential_changes_retire_still_signed_in_presentations(accounts, lesson):
    admin, _ = accounts
    delegate(admin, "admin")

    def assign(role):
        response = admin.patch("/api/team/members/player", json={"role": role}, headers=ORIGIN)
        assert response.status_code == 200

    assign("coach")
    with TestClient(app) as coach:
        login(coach, "player")
        state = start(coach, lesson)
        assign("player")
        assign("coach")
        assert coach.get(public(state)).status_code == 404
        state = start(coach, lesson)
        response = coach.post(
            "/auth/change-password",
            json={"current_password": "correct password", "password": "updated test password"},
            headers=ORIGIN,
        )
        assert response.status_code == 200
        assert coach.get("/api/me").status_code == 200
        assert coach.get(public(state)).status_code == 404


def test_a_missing_file_stops_projection_and_does_not_prevent_end(accounts, lesson):
    from app import config

    client, _ = accounts
    state = start(client, lesson)
    path = config.MEDIA_ROOT / "first.webm"
    path.rename(path.with_suffix(".missing"))
    assert client.get("/api/films/first/video").status_code == 404
    assert client.get(public(state)).status_code == 404
    assert client.get(private(state)).status_code == 404
    assert client.get(cue_path(lesson)).status_code == 404
    assert client.post(private(state) + "/end", headers=HEADERS).status_code == 204
    path.with_suffix(".missing").rename(path)
    assert client.get(public(state)).status_code == 404
