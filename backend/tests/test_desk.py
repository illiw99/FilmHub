"""Private workspaces belong to one account on one currently authorized team."""

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_filter_presets import FILTERS
from test_organizations import delegate
from test_session_transfers import COPY, MOVE, TRANSFER, seed
from test_session_trash import CLOCK, RESTORE, trash
from test_staff import grant
from test_team_memberships import choose

from app import config, session_trash
from app.account_models import INITIAL_TEAM, Audit, PersonalDesk
from app.main import app
from app.models import PlayField

pytest_plugins = ("test_accounts",)
PATH = "/api/me/desk"
HEADERS = {**ORIGIN, "X-Filmhub-Team": INITIAL_TEAM}
EMPTY = {
    "owner": "admin",
    "team_id": INITIAL_TEAM,
    "revision": 0,
    "layouts": [],
    "active": None,
    "filters": None,
    "last": None,
}
MEETING = {"id": "meeting", "name": "Private meeting", "columns": ["Notes", "Tags"], "wide": True}
SCOUT = {"id": "scout", "name": "Compact", "columns": ["Formation", "D# Call"], "wide": False}
MY_FILTERS = {**FILTERS, "sessions": ["match"], "custom_fields": {}}


def save(client, previous, **changes):
    headers = {**ORIGIN, "X-Filmhub-Team": previous["team_id"]}
    payload = {key: previous[key] for key in ("owner", "team_id", "revision")}
    result = client.put(PATH, json={**payload, **changes}, headers=headers)
    assert result.status_code == 200, result.text
    expected = {**previous, **changes}
    if expected != previous:
        expected["revision"] += 1
    assert result.json() == expected
    return expected


def test_private_layouts_filters_last_and_offline_concurrency(accounts):
    client, sessions = accounts
    seed(sessions)
    assert client.get(PATH).status_code == 401
    login(client)
    first = client.get(PATH)
    assert first.json() == EMPTY
    assert "no-store" in first.headers["Cache-Control"]
    first = save(client, EMPTY, layouts=[MEETING, SCOUT], active="meeting", filters=MY_FILTERS)
    with TestClient(app) as device:
        login(device)
        assert device.get(PATH).json() == first
        latest = save(device, first, last="first")
        stale = client.put(PATH, json={**first, "last": "second"}, headers=HEADERS)
        assert stale.status_code == 409 and "Private meeting" not in stale.text
        assert client.get(PATH).json() == latest
        latest = save(client, latest, active="scout")
        save(client, latest, active="scout")
        reset = save(client, latest, active=None)
        assert device.get(PATH).json() == reset
        save(device, reset, last=None, filters=None, layouts=[])
    with sessions() as db:
        assert not any(
            "Private meeting" in str(event.details) or MY_FILTERS["query"] in str(event.details)
            for event in db.scalars(select(Audit))
        )
    assert client.get("/api/filter-presets").json() == []


def test_stale_cookie_team_switch_and_owner_cannot_cross_private_desks(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    personal = save(
        client, EMPTY, layouts=[MEETING], active="meeting", last="first", filters=MY_FILTERS
    )
    assert client.put(PATH, json=personal, headers=ORIGIN).status_code == 409
    assert (
        client.put(PATH, json=personal, headers={"X-Filmhub-Team": INITIAL_TEAM}).status_code == 403
    )
    delegate(client, "admin")
    assert choose(client, "other").status_code == 200
    empty = {**EMPTY, "team_id": "other"}
    assert client.get(PATH).json() == empty
    assert client.get(PATH, headers=HEADERS).status_code == 409
    assert client.put(PATH, json=personal, headers=HEADERS).status_code == 409
    other_headers = {**ORIGIN, "X-Filmhub-Team": "other"}
    assert client.put(PATH, json=EMPTY, headers=other_headers).status_code == 409
    other = save(client, empty, layouts=[SCOUT], active="scout", last="other-film")
    assert choose(client, INITIAL_TEAM).status_code == 200
    assert client.get(PATH).json() == personal
    login(client, "player")
    assert client.get(PATH + "?owner=admin").json() == {**EMPTY, "owner": "player"}
    assert (
        client.put(PATH, json={**EMPTY, "layouts": [MEETING]}, headers=HEADERS).status_code == 409
    )
    assert client.get(PATH).json() == {**EMPTY, "owner": "player"}
    login(client)
    assert client.get(PATH).json() == personal
    assert choose(client, "other").status_code == 200
    assert client.get(PATH).json() == other
    login(client, "ops")
    assert client.get(PATH).status_code == 403
    assert client.put(PATH, json=personal, headers=HEADERS).status_code in (403, 409)


def test_layout_validation_and_unauthorized_links_are_atomic(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    for key in ("owner", "team_id", "revision"):
        assert (
            client.put(
                PATH, json={k: v for k, v in EMPTY.items() if k != key}, headers=HEADERS
            ).status_code
            == 422
        )
    for changes in [
        {"revision": False},
        {"revision": -1},
        {"extra": "no"},
        {"active": "missing"},
        {"layouts": [MEETING, {**SCOUT, "id": MEETING["id"]}]},
        {"layouts": [MEETING, {**SCOUT, "name": "  PRIVATE   meeting "}]},
        {"layouts": [{**MEETING, "name": "Straße"}, {**SCOUT, "name": "STRASSE"}]},
        {"layouts": [{**MEETING, "name": "Café"}, {**SCOUT, "name": "Cafe\u0301"}]},
        {"layouts": [{**MEETING, "name": " "}]},
        {"layouts": [{**MEETING, "id": "bad/id"}]},
        {"layouts": [{**MEETING, "wide": 1}]},
        {"layouts": [{**MEETING, "columns": ["Play"]}]},
        {"layouts": [{**MEETING, "columns": ["Actions"]}]},
        {"layouts": [{**MEETING, "columns": ["Notes", "Notes"]}]},
        {"layouts": [{**MEETING, "columns": ["custom:missing"]}]},
        {"layouts": [{**MEETING, "id": str(i), "name": str(i)} for i in range(31)]},
        {"filters": {**MY_FILTERS, "sessions": ["match", "other-game"]}},
        {"filters": {**MY_FILTERS, "sessions": ["match", "match"]}},
        {"filters": {**MY_FILTERS, "sessions": ["bad\x00id"]}},
        {"last": "other-film"},
        {"last": "unknown"},
    ]:
        result = client.put(PATH, json={**EMPTY, **changes}, headers=HEADERS)
        assert result.status_code == 422, (changes, result.text)
    assert client.get(PATH).json() == EMPTY
    current = save(client, EMPTY, layouts=[MEETING], active="meeting", last="second")
    assert client.put(PATH, json={**current, "layouts": []}, headers=HEADERS).status_code == 422
    assert client.get(PATH).json() == current
    save(client, current, active=None, layouts=[])


def test_custom_columns_and_typed_filters_revalidate_without_broadening(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)

    def field(name, kind):
        response = client.post("/api/fields", json={"label": name, "kind": kind}, headers=ORIGIN)
        assert response.status_code == 201
        return response.json()["id"]

    number, checked = field("Tempo", "number"), field("Ready", "checkbox")
    with TestClient(app) as other:
        login(other, "other")
        foreign = other.post(
            "/api/fields", json={"label": "Tempo", "kind": "number"}, headers=ORIGIN
        ).json()["id"]
    layout = {**SCOUT, "columns": ["custom:" + checked, "Tags", "custom:" + number]}
    filters = {**MY_FILTERS, "custom_fields": {checked: False, number: 0}}
    initial = save(client, EMPTY, layouts=[layout], active="scout", filters=filters)
    values = client.get(PATH).json()["filters"]["custom_fields"]
    assert values[checked] is False and type(values[number]) is int and values[number] == 0
    for change in [
        {"layouts": [{**layout, "columns": ["custom:" + foreign]}]},
        {"filters": {**filters, "custom_fields": {foreign: 1}}},
        {"filters": {**filters, "custom_fields": {checked: 0}}},
        {"filters": {**filters, "custom_fields": {number: False}}},
    ]:
        assert client.put(PATH, json={**initial, **change}, headers=HEADERS).status_code == 422
    # Simulate a definition no longer available on this team.
    with sessions.begin() as db:
        db.delete(db.get(PlayField, checked))
    restored = client.get(PATH).json()
    assert restored["filters"] is None
    assert restored["layouts"] == [{**layout, "columns": ["Tags", "custom:" + number]}]
    assert restored["active"] == "scout"
    save(client, restored, last="first")


def test_analyst_scoping_revocation_and_upload_only_denial(accounts):
    manager, sessions = accounts
    seed(sessions)
    login(manager)
    delegate(manager, "admin")
    with TestClient(app) as actor:
        login(actor, "player")
        filters = {**MY_FILTERS, "sessions": ["", "match", "stay"]}
        previous = save(
            actor, {**EMPTY, "owner": "player"}, layouts=[MEETING], last="else", filters=filters
        )
        grant(manager, "analyst", ["match"])
        desk = actor.get(PATH).json()
        assert desk["last"] is None and desk["revision"] > previous["revision"]
        assert desk["layouts"] == [MEETING] and desk["filters"] == MY_FILTERS
        assert actor.put(PATH, json=previous, headers=HEADERS).status_code == 409
        for change in [
            {"filters": filters},
            {"filters": {**filters, "sessions": [""]}},
            {"last": "else"},
            {"last": "other-film"},
        ]:
            assert actor.put(PATH, json={**desk, **change}, headers=HEADERS).status_code == 422
        saved = save(actor, desk, last="first")
        assert actor.get("/api/filter-presets").status_code == 403
        grant(manager, "analyst", [], 1)
        inaccessible = actor.get(PATH).json()
        assert inaccessible["last"] is inaccessible["filters"] is None
        grant(manager, "upload", ["match"], 2)
        assert actor.get(PATH).status_code == 403
        assert actor.put(PATH, json=saved, headers=HEADERS).status_code == 403
        grant(manager, "member", [], 3)
        assert actor.get(PATH).json()["last"] is None


def test_copy_move_trash_restore_reassignment_and_deletion(accounts, monkeypatch):
    client, sessions = accounts
    seed(sessions)
    login(client)
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    original = save(client, EMPTY, layouts=[SCOUT], last="first", filters=MY_FILTERS)
    assert client.post(TRANSFER, json=COPY, headers=ORIGIN).status_code == 200
    assert client.get(PATH).json() == original
    restore = trash(client)
    hidden = client.get(PATH).json()
    assert hidden["last"] is hidden["filters"] is None
    assert client.post(RESTORE, json=restore, headers=ORIGIN).status_code == 200
    restored = client.get(PATH).json()
    assert restored["last"] is None
    save(client, restored, last="first")
    assert client.post(TRANSFER, json=MOVE, headers=ORIGIN).status_code == 200
    moved = client.get(PATH).json()
    assert moved["last"] is moved["filters"] is None
    save(client, moved, last="else")
    assert (
        client.post("/api/films/else/game", json={"game_id": None}, headers=ORIGIN).status_code
        == 200
    )
    ungrouped = client.get(PATH).json()
    assert ungrouped["last"] is None
    save(client, ungrouped, last="else")
    assert client.delete("/api/films/else", headers=ORIGIN).status_code == 202
    deleted = client.get(PATH).json()
    assert deleted["last"] is None and deleted["layouts"] == [SCOUT]
    assert client.put(PATH, json={**deleted, "last": "else"}, headers=HEADERS).status_code == 422
    delegate(client, "admin")
    assert choose(client, "other").status_code == 200
    assert client.get(PATH).json() == {**EMPTY, "team_id": "other"}


def test_merge_keeps_destination_desk_only(accounts):
    client, sessions = accounts
    seed(sessions)
    with sessions.begin() as db:
        db.connection().exec_driver_sql("PRAGMA foreign_keys=ON")
    login(client)
    delegate(client, "admin")
    save(client, EMPTY, layouts=[MEETING], last="first")
    assert choose(client, "other").status_code == 200
    destination = save(client, {**EMPTY, "team_id": "other"}, layouts=[SCOUT], last="other-film")
    result = client.post(
        "/admin/teams/" + INITIAL_TEAM + "/delete",
        json={"destination_team_id": "other"},
        headers=ORIGIN,
    )
    assert result.status_code == 200, result.text
    assert client.get(PATH).json() == destination
    with sessions() as db:
        assert db.get(PersonalDesk, ("admin", INITIAL_TEAM)) is None


@pytest.mark.parametrize("mode", ["development", "proxy"])
def test_external_clients_keep_browser_only_preferences(accounts, monkeypatch, mode):
    client, _ = accounts
    monkeypatch.setattr(config, "AUTH_MODE", mode)
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "test-key")
    headers = {**HEADERS, "X-Filmhub-Proxy-Key": "test-key", "X-Filmhub-User": "coach"}
    assert client.get(PATH, headers=headers).status_code == 403
    assert client.put(PATH, json=EMPTY, headers=headers).status_code == 403
