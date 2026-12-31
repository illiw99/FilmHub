"""Team defaults control presentation. Existing grants still decide API access."""

import json

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import ROOT, delegate
from test_session_transfers import COPY, MOVE, TRANSFER, seed
from test_staff import grant, upload
from test_team_memberships import choose

from app import config
from app.account_models import INITIAL_ORGANIZATION, INITIAL_TEAM, Audit
from app.main import app

pytest_plugins = ("test_accounts",)
PATH = "/api/workspaces"
ME = "/api/me"
DEFAULTS = {
    "revision": 0,
    "coach": {
        "start": "sessions",
        "tools": ["clips", "breakdown", "stats", "comments", "upload", "videos", "export"],
    },
    "analyst": {
        "start": "sessions",
        "tools": ["clips", "breakdown", "stats", "comments", "export"],
    },
    "player": {"start": "sessions", "tools": ["clips", "breakdown", "stats", "comments", "export"]},
}
SETTINGS = {
    "revision": 0,
    "coach": {"start": "videos", "tools": ["videos"]},
    "analyst": {"start": "breakdown", "tools": ["clips", "breakdown", "comments", "export"]},
    "player": {"start": "clips", "tools": ["clips", "stats"]},
}


def save(manager, settings=SETTINGS):
    response = manager.put(PATH, json=settings, headers=ORIGIN)
    assert response.status_code == 200, response.text
    expected = {**settings, "revision": settings["revision"] + 1}
    assert response.json() == manager.get(PATH).json() == expected
    return expected


def test_manager_only_defaults_validation_and_audit(accounts):
    client, sessions = accounts
    assert client.get(PATH).status_code == 401
    assert login(client).json()["workspace"] == {"revision": 0, **DEFAULTS["coach"]}
    # A coach who also maintains the platform still lacks the manager grant.
    assert client.get(PATH).status_code == 403
    assert client.put(PATH, json=SETTINGS, headers=ORIGIN).status_code == 403
    delegate(client, "admin")
    response = client.get(PATH)
    assert response.json() == DEFAULTS
    assert "no-store" in response.headers["Cache-Control"]
    assert client.put(PATH, json=SETTINGS).status_code == 403
    stale = {**ORIGIN, "X-Filmhub-Team": "other"}
    assert client.put(PATH, json=SETTINGS, headers=stale).status_code == 409
    for changed in [
        {"revision": False},
        {"revision": -1},
        {"team_id": "other"},
        {"coach": {"start": "videos", "tools": ["upload"]}},
        {"coach": {"start": "sessions", "tools": ["clips", "clips"]}},
        {"coach": {"start": "stats", "tools": ["stats"]}},
        {"coach": {"start": "sessions", "tools": ["unknown"]}},
        {"analyst": {"start": "breakdown", "tools": ["breakdown"]}},
        {"analyst": {"start": "breakdown", "tools": ["clips"]}},
        {"analyst": {"start": "sessions", "tools": ["upload"]}},
        {"player": {"start": "clips", "tools": []}},
        {"player": {"start": "videos", "tools": ["videos"]}},
        {"player": {**SETTINGS["player"], "can_edit_stats": True}},
    ]:
        assert client.put(PATH, json={**SETTINGS, **changed}, headers=ORIGIN).status_code == 422
    for repeated in ['"revision": 0', '"start": "clips"']:
        body = json.dumps(SETTINGS).replace(repeated, f"{repeated}, {repeated}")
        assert (
            client.put(
                PATH, content=body, headers={**ORIGIN, "Content-Type": "application/json"}
            ).status_code
            == 422
        )
    assert client.get(PATH).json() == DEFAULTS
    saved = save(client)
    assert client.put(PATH, json=SETTINGS, headers=ORIGIN).status_code == 409
    assert client.put(PATH, json=saved, headers=ORIGIN).json() == saved
    with sessions() as db:
        event = db.scalars(select(Audit).filter_by(action="team.workspaces")).one()
        assert event.actor == "admin" and event.team_id == INITIAL_TEAM
        assert event.organization_id == INITIAL_ORGANIZATION
        assert event.details["changes"] == {
            "revision": {"before": 0, "after": 1},
            **{
                f"{role}.{key}": {"before": DEFAULTS[role][key], "after": SETTINGS[role][key]}
                for role in ("coach", "analyst", "player")
                for key in ("start", "tools")
            },
        }
    scoped = client.get(ROOT + "/audit").json()
    assert next(item for item in scoped if item["action"] == "team.workspaces")["details"] == {}
    save(client, {**saved, "player": {**saved["player"], "start": "sessions"}})
    latest = next(
        item for item in client.get("/admin/audit").json() if item["action"] == "team.workspaces"
    )
    assert latest["details"]["changes"] == {
        "revision": {"before": 1, "after": 2},
        "player.start": {"before": "clips", "after": "sessions"},
    }


def test_workspace_follows_effective_role_without_granting_or_removing_rights(accounts):
    manager, sessions = accounts
    seed(sessions)
    login(manager)
    delegate(manager, "admin")
    save(manager)
    coach = {"revision": 1, **SETTINGS["coach"]}
    member = {"revision": 1, **SETTINGS["player"]}
    analyst = {"revision": 1, **SETTINGS["analyst"]}
    assert manager.get(ME).json()["workspace"] == coach
    # A hidden upload tool doesn't take away a coach's existing server permissions.
    assert upload(manager, content=b"coach").status_code == 201
    path = "/api/films/first"
    with TestClient(app) as player:
        assert login(player, "player").json()["workspace"] == member
        assert player.get(PATH).status_code == 403
        assert player.put(PATH, json=SETTINGS, headers=ORIGIN).status_code == 403
        assert upload(player).status_code == 403
        assert player.patch(path, json={"down": 3}, headers=ORIGIN).status_code == 403
        grant(manager, "analyst", ["match"])
        current = player.get(ME).json()
        assert current["workspace"] == analyst and current["can_edit_stats"]
        assert current["role"] == "player"
        assert all("workspace" not in entry for entry in current["memberships"])
        assert player.get(PATH).status_code == 403
        assert player.patch(path, json={"down": 3}, headers=ORIGIN).status_code == 200
        assert player.patch(path, json={"title": "Changed"}, headers=ORIGIN).status_code == 403
        assert (
            player.post(path + "/comments", json={"body": "No"}, headers=ORIGIN).status_code == 403
        )
        assert player.get("/api/films/else/video").status_code == 404
        assert upload(player).status_code == 403
        assert (
            player.patch(ME, json={"name": "Scout"}, headers=ORIGIN).json()["workspace"] == analyst
        )
        grant(manager, "upload", ["match"], 1)
        assert player.get(ME).json()["workspace"] is None
        assert player.get(PATH).status_code == player.get("/api/films").status_code == 403
        grant(manager, "member", [], 2)
        assert player.get(ME).json()["workspace"] == member
        change = manager.patch("/api/team/members/player", json={"role": "coach"}, headers=ORIGIN)
        assert change.status_code == 200, change.text
        assert player.get(ME).json()["workspace"] == coach
        assert player.get(PATH).status_code == 403
        assert upload(player, content=b"new coach").status_code == 201


def test_active_team_and_role_resolve_independently_on_each_account_response(accounts):
    manager, _ = accounts
    login(manager)
    delegate(manager, "admin")
    save(manager)
    assert (
        manager.post(
            "/admin/teams/other/members/player", json={"role": "coach"}, headers=ORIGIN
        ).status_code
        == 201
    )
    assert choose(manager, "other").json()["workspace"] == {"revision": 0, **DEFAULTS["coach"]}
    assert manager.get(PATH).json() == DEFAULTS
    hidden = {"start": "sessions", "tools": []}
    save(manager, {**DEFAULTS, "coach": hidden})
    expected = {"revision": 1, **hidden}
    with TestClient(app) as player:
        first = {"revision": 1, **SETTINGS["player"]}
        assert login(player, "player").json()["workspace"] == first
        assert choose(player, "other", default=True).json()["workspace"] == first
        assert choose(player, "other").json()["workspace"] == expected
        assert player.get(ME).json()["role"] == "coach"
        assert choose(player, INITIAL_TEAM).json()["workspace"] == first
        assert login(player, "player").json()["workspace"] == expected
        assert login(player, "ops").json()["workspace"] is None
        assert player.get(PATH).status_code == 403
    # Both teams are on revision one. A stale tab must still fail closed.
    stale = {**ORIGIN, "X-Filmhub-Team": INITIAL_TEAM}
    assert manager.put(PATH, headers=stale, json={**DEFAULTS, "revision": 1}).status_code == 409
    assert manager.get(ME).json()["workspace"] == expected


def test_transfers_trash_restore_and_merge_keep_destination_defaults(accounts):
    manager, sessions = accounts
    seed(sessions)
    login(manager)
    delegate(manager, "admin")
    source = save(manager)
    assert choose(manager, "other").status_code == 200
    destination = save(manager, {**DEFAULTS, "player": {"start": "sessions", "tools": []}})
    assert choose(manager, INITIAL_TEAM).status_code == 200
    for action in (COPY, MOVE):
        assert manager.post(TRANSFER, json=action, headers=ORIGIN).status_code == 200
        assert manager.get(PATH).json() == source
        assert choose(manager, "other").status_code == 200
        assert manager.get(PATH).json() == destination
        assert choose(manager, INITIAL_TEAM).status_code == 200
    path = ROOT + "/teams/" + INITIAL_TEAM
    assert manager.post(path + "/trash", headers=ORIGIN).status_code == 200
    assert manager.get(PATH).json() == destination
    assert manager.post(path + "/restore", headers=ORIGIN).status_code == 200
    assert choose(manager, INITIAL_TEAM).status_code == 200
    assert manager.get(PATH).json() == source
    merged = manager.post(
        "/admin/teams/" + INITIAL_TEAM + "/delete",
        headers=ORIGIN,
        json={"destination_team_id": "other"},
    )
    assert merged.status_code == 200, merged.text
    assert manager.get(PATH).json() == destination
    assert manager.get(ME).json()["team_id"] == "other"


@pytest.mark.parametrize("mode", ["development", "proxy"])
def test_non_account_modes_keep_the_existing_workspace(accounts, monkeypatch, mode):
    client, _ = accounts
    monkeypatch.setattr(config, "AUTH_MODE", mode)
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "test-key")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    headers = {**ORIGIN, "X-Filmhub-Proxy-Key": "test-key", "X-Filmhub-User": "coach"}
    assert client.get(ME, headers=headers).json()["workspace"] is None
    assert client.get(PATH, headers=headers).status_code == 403
    assert client.put(PATH, headers=headers, json=SETTINGS).status_code == 403
