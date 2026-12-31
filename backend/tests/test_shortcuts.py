"""Private pads are preferences, never grants or portable links to another team."""

from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select
from test_accounts import login
from test_desk import EMPTY, HEADERS, PATH, save
from test_organizations import delegate
from test_play_fields import create_field
from test_session_transfers import seed
from test_staff import grant
from test_team_memberships import choose
from test_templates import freeze

from app.account_models import INITIAL_TEAM, Audit
from app.main import app

pytest_plugins = ("test_accounts",)


def shortcut(key, field, value):
    return {"key": key, "field": field, "value": value}


def test_canonical_shortcut_values_survive_other_edits_and_reset_is_private(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    drill = create_field(client)
    number = create_field(client, label="Tempo", kind="number", options=[])["id"]
    flag = create_field(client, label="Won", kind="checkbox", options=[])["id"]
    text = create_field(client, label="Plan", kind="text", options=[])["id"]
    choice = drill["options"][0]["id"]
    personal = "Private play call"
    pad = [
        shortcut("1", "down", "0"),
        shortcut("2", "formation", "Trips"),
        shortcut("3", "motion", "Jet"),
        shortcut("4", "unit", "O"),
        shortcut("5", "custom:" + drill["id"], choice),
        shortcut("6", "custom:" + number, "-0.75"),
        shortcut("7", "custom:" + flag, "false"),
        shortcut("8", "custom:" + text, personal),
        shortcut("9", "distance", "0"),
    ]
    first = save(client, EMPTY, shortcuts=pad)
    delegate(client, "admin")
    assert choose(client, "other").status_code == 200
    assert client.get(PATH).json() == {**EMPTY, "team_id": "other"}
    assert choose(client, INITIAL_TEAM).status_code == 200
    assert client.get(PATH).json() == first
    with TestClient(app) as device:
        login(device)
        assert device.get(PATH).json() == first
        latest = save(device, first, last="first")
        assert client.put(PATH, headers=HEADERS, json={**first, "shortcuts": []}).status_code == 409
        login(device, "player")
        assert device.get(PATH).json() == {**EMPTY, "owner": "player"}
        assert device.put(PATH, headers=HEADERS, json=latest).status_code == 409
    freeze(client, 0, "2026", fields={drill["id"]: {"options": {choice: {"retired": True}}}})
    assert (
        client.patch(
            "/api/films/first", headers=HEADERS, json={"custom_fields": {drill["id"]: choice}}
        ).status_code
        == 422
    )
    assert (
        client.patch(
            "/api/films/else", headers=HEADERS, json={"custom_fields": {drill["id"]: choice}}
        ).status_code
        == 200
    )
    assert client.get(PATH).json() == latest
    reset = client.put(PATH, headers=HEADERS, json={**latest, "shortcuts": []})
    assert reset.status_code == 200
    assert reset.json() == client.get(PATH).json() == {**EMPTY, "revision": 3, "last": "first"}
    with sessions() as db:
        assert all(personal not in str(a.details) for a in db.scalars(select(Audit)))


def test_invalid_shortcut_keys_values_and_foreign_fields_are_atomic(accounts):
    client, _ = accounts
    login(client, "other")
    foreign = create_field(client)["id"]
    login(client)
    drill = create_field(client)
    number = "custom:" + create_field(client, label="Tempo", kind="number", options=[])["id"]
    checkbox = "custom:" + create_field(client, label="Won", kind="checkbox", options=[])["id"]
    valid = shortcut("1", "result", "Catch")
    for action in [
        shortcut("1", "motion", "Jet"),
        shortcut("0", "result", "Catch"),
        shortcut("a", "result", "Catch"),
        shortcut("2", "tags", "Review"),
        shortcut("2", "title", "Bad"),
        shortcut("2", "pass_outcome", "incomplete"),
        shortcut("2", "player_links", "x"),
        shortcut("2", "unit", "Not a unit"),
        shortcut("2", "side", "Top"),
        shortcut("2", "down", "-1"),
        shortcut("2", "down", "5"),
        shortcut("2", "distance", "3.5"),
        shortcut("2", "distance", "2147483648"),
        shortcut("2", "formation", " "),
        shortcut("2", "comment", "x" * 121),
        shortcut("2", "custom:" + foreign, "anything"),
        shortcut("2", "custom:" + str(uuid4()), "unknown"),
        shortcut("2", "custom:" + drill["id"], drill["options"][0]["label"]),
        *[
            shortcut("2", number, v)
            for v in ("1.0", "-", "NaN", "1e-9999", "9007199254740992", "10%", "1,5", 1)
        ],
        *[shortcut("2", checkbox, v) for v in ("1", "TRUE", "no", False)],
    ]:
        response = client.put(PATH, headers=HEADERS, json={**EMPTY, "shortcuts": [valid, action]})
        assert response.status_code == 422, action
    assert client.get(PATH).json() == EMPTY
    save(
        client,
        EMPTY,
        shortcuts=[
            valid,
            shortcut("2", number, "0"),
            shortcut("3", number, "1e-7"),
            shortcut("4", number, "0.000001"),
        ],
    )


def test_only_active_editors_can_set_or_see_shortcuts(accounts):
    manager, sessions = accounts
    seed(sessions)
    login(manager)
    delegate(manager, "admin")
    pad = [shortcut("1", "motion", "Jet")]
    empty = {**EMPTY, "owner": "player"}
    with TestClient(app) as member:
        login(member, "player")
        assert (
            member.put(PATH, json={**empty, "shortcuts": pad}, headers=HEADERS).status_code == 403
        )
        grant(manager, "analyst", ["match"])
        saved = save(member, empty, shortcuts=pad)
        grant(manager, "member", [], 1)
        assert member.get(PATH).json() == {**empty, "revision": saved["revision"]}
        revised = save(member, {**empty, "revision": saved["revision"]}, last="first")
        assert (
            member.put(PATH, json={**revised, "shortcuts": pad}, headers=HEADERS).status_code == 403
        )
        grant(manager, "analyst", ["match"], 2)
        # A new grant invalidates the previous last-play link and its revision.
        assert member.get(PATH).json() == {
            **saved,
            "revision": revised["revision"] + 1,
            "last": None,
        }
        grant(manager, "upload", ["match"], 3)
        assert member.get(PATH).status_code == 403
