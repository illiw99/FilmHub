"""Multi-team roles, selection, transfers, join codes and access boundaries."""

from datetime import timedelta

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from test_accounts import ORIGIN, login

from app.account_models import (
    INITIAL_TEAM,
    Audit,
    LoginSession,
    Membership,
    TeamJoinCode,
    User,
    now,
)
from app.accounts import digest
from app.main import app

pytest_plugins = ("test_accounts",)


def choose(client, team_id, *, default=False, headers=ORIGIN):
    path = "/api/me/default-team" if default else "/api/me/active-team"
    return client.put(path, json={"team_id": team_id}, headers=headers)


def create(client, name="Women"):
    # Provision through the platform, then explicitly assign the test account.
    uid = client.get("/api/me").json()["user_id"]
    with TestClient(app) as admin:
        login(admin)
        result = admin.post("/admin/teams", json={"name": name}, headers=ORIGIN)
        assert result.status_code == 201
        team_id = result.json()["id"]
        assert (
            admin.post(
                f"/admin/teams/{team_id}/members/{uid}", headers=ORIGIN, json={"role": "manager"}
            ).status_code
            == 201
        )
    return choose(client, team_id).json()


def issue(client, role="coach"):
    result = client.post("/api/team/codes", json={"role": role}, headers=ORIGIN)
    assert result.status_code == 201 and result.headers["cache-control"] == "no-store"
    return result.json()["token"]


def join(client, token):
    return client.post("/api/me/join-team", json={"token": token}, headers=ORIGIN)


def test_account_team_switching_and_defaults_are_distinct(accounts):
    client, sessions = accounts
    login(client, "player")
    assert choose(client, "other").status_code == 403
    assert choose(client, "other", default=True).status_code == 403
    assert choose(client, INITIAL_TEAM, headers={}).status_code == 403
    assert (
        client.post("/api/me/teams", json={"name": "Not allowed"}, headers=ORIGIN).status_code
        == 404
    )
    with TestClient(app) as second:
        login(second, "player")
        team = create(client, "  Women  ")
        assert team["team_name"] == "Women"
        assert team["role"] == "manager" and not team["is_maintainer"]
        assert team["default_team_id"] == INITIAL_TEAM
        assert {(m["role"], m["team_name"]) for m in team["memberships"]} == {
            ("manager", "Women"),
            ("player", "Initial"),
        }
        assert client.get("/admin/users").status_code == 403
        assert client.get("/api/games").json() == []
        game = client.post("/api/games", json={"title": "Team practice"}, headers=ORIGIN).json()
        assert second.get("/api/me").json()["role"] == "player"
        assert second.get("/api/games").json() == []
        assert choose(client, INITIAL_TEAM).json()["role"] == "player"
        assert client.get("/api/games").json() == []
        assert (
            client.put("/api/games/" + game["id"], json={"title": "No"}, headers=ORIGIN).status_code
            == 403
        )
        assert client.get("/api/team/members").status_code == 403
        default = choose(client, team["team_id"], default=True).json()
        assert default["team_id"] == INITIAL_TEAM and default["default_team_id"] == team["team_id"]
        assert second.get("/api/me").json()["team_id"] == INITIAL_TEAM
        assert login(client, "player").json()["team_id"] == team["team_id"]
        assert client.get("/api/games").json()[0]["id"] == game["id"]
        stale = {**ORIGIN, "X-Filmhub-Team": INITIAL_TEAM}
        refused = client.post("/api/games", headers=stale, json={"title": "Stale"})
        assert (
            refused.status_code == 409
            and refused.json()["detail"] == "Active team changed. Reload Film Hub."
        )
        assert len(client.get("/api/games").json()) == 1
        assert choose(client, INITIAL_TEAM, headers=stale).status_code == 409
        assert client.get("/api/me").json()["team_id"] == team["team_id"]
    with sessions() as db:
        assert db.get(User, "player").default_team_id == team["team_id"]


def test_assignment_is_additive_and_role_removal_is_scoped(accounts):
    admin, sessions = accounts
    login(admin)
    path = "/admin/teams/other/members/player"
    with TestClient(app) as player:
        login(player, "player")
        assert player.post(path, headers=ORIGIN, json={"role": "coach"}).status_code == 403
        assert admin.post(path, headers=ORIGIN, json={"role": "maintainer"}).status_code == 422
        result = admin.post(path, headers=ORIGIN, json={"role": "coach"})
        assert result.status_code == 201
        assert admin.post(path, headers=ORIGIN, json={"role": "manager"}).status_code == 409
        assert (
            admin.patch("/admin/users/player", headers=ORIGIN, json={"role": "manager"}).status_code
            == 409
        )
        member_id = result.json()["membership_id"]
        endpoint = "/admin/teams/other/memberships/" + member_id
        assert player.get("/api/me").json()["role"] == "player"
        assert choose(player, "other").json()["role"] == "coach"
        assert player.get("/api/films").json()[0]["id"] == "other-film"
        assert player.get("/api/team/members").status_code == 200
        assert choose(player, "other", default=True).status_code == 200
        assert admin.patch(endpoint, headers=ORIGIN, json={"role": "player"}).status_code == 200
        assert player.post("/api/games", json={"title": "No"}, headers=ORIGIN).status_code == 403
        assert (
            admin.delete(endpoint.replace("other", INITIAL_TEAM), headers=ORIGIN).status_code == 404
        )
        assert admin.delete(endpoint, headers=ORIGIN).status_code == 200
        me = player.get("/api/me").json()
        assert me["team_id"] == me["default_team_id"] == INITIAL_TEAM
        assert player.get("/api/films").json() == []
        assert choose(player, "other").status_code == 403
        assert (
            admin.delete(
                f"/admin/teams/{INITIAL_TEAM}/memberships/player", headers=ORIGIN
            ).status_code
            == 200
        )
        assert player.get("/api/me").json()["memberships"] == []
        assert player.get("/api/games").status_code == 403
        assert create(player)["role"] == "manager"
    with sessions() as db:
        assert db.scalar(
            select(Audit).where(Audit.action == "memberships.delete", Audit.target == member_id)
        )


def test_manager_code_is_private_single_use_and_cannot_promote_existing_members(accounts):
    manager, sessions = accounts
    login(manager, "player")
    team = create(manager)
    assert (
        manager.post("/api/team/codes", json={"role": "manager"}, headers=ORIGIN).status_code == 422
    )
    for route in ["invitations", "members"]:
        payload = {
            "role": "manager",
            "team_id": team["team_id"],
            "email": "manager@example.com",
            "password": "correct password",
        }
        assert manager.post(f"/api/team/{route}", headers=ORIGIN, json=payload).status_code == 403
    code = issue(manager)
    with sessions() as db:
        assert db.get(TeamJoinCode, digest(code))
        assert code not in str([item.details for item in db.scalars(select(Audit))])
    assert join(manager, code).status_code == 409
    assert manager.get("/api/me").json()["role"] == "manager"
    with TestClient(app) as other:
        login(other, "other")
        assert (
            other.post(
                "/auth/reset-password",
                headers=ORIGIN,
                json={"token": code, "password": "irrelevant password"},
            ).status_code
            == 400
        )
        assert (
            other.post(
                "/api/me/join-team", headers=ORIGIN, json={"token": code, "role": "manager"}
            ).status_code
            == 422
        )
        result = join(other, code)
        assert result.status_code == 200
        assert result.json()["role"] == "coach" and result.json()["default_team_id"] == "other"
        assert join(other, code).status_code == 400
        assert (
            other.post("/api/team/codes", json={"role": "player"}, headers=ORIGIN).status_code
            == 403
        )
        roster = manager.get("/api/team/members").json()
        assert len(roster) == 2 and all(set(m) == {"membership_id", "name", "role"} for m in roster)
        paths = {m["role"]: "/api/team/members/" + m["membership_id"] for m in roster}
        assert manager.delete(paths["manager"], headers=ORIGIN).status_code == 403
        assert (
            manager.patch(paths["coach"], headers=ORIGIN, json={"role": "manager"}).status_code
            == 422
        )
        assert (
            manager.patch(paths["coach"], headers=ORIGIN, json={"role": "player"}).status_code
            == 200
        )
        assert other.get("/api/me").json()["role"] == "player"
        assert manager.delete("/api/team/members/admin", headers=ORIGIN).status_code == 404
        assert manager.delete(paths["coach"], headers=ORIGIN).status_code == 200
        assert other.get("/api/me").json()["team_id"] == "other"
        expired = issue(manager, "player")
        with sessions.begin() as db:
            db.get(TeamJoinCode, digest(expired)).expires_at = now() - timedelta(seconds=1)
        assert join(other, expired).status_code == 400


@pytest.mark.parametrize("event", ["demotion", "disable", "transfer", "merge"])
def test_unused_codes_never_follow_or_outlive_manager_authority(accounts, event):
    admin, sessions = accounts
    login(admin)
    path = "/admin/teams/other/memberships/other"
    assert admin.patch(path, headers=ORIGIN, json={"role": "manager"}).status_code == 200
    assert (
        admin.post(
            "/admin/teams/other/members/admin", json={"role": "manager"}, headers=ORIGIN
        ).status_code
        == 201
    )
    with TestClient(app) as other:
        login(other, "other")
        code = issue(other)
    if event == "demotion":
        for role in ["coach", "manager"]:
            assert admin.patch(path, headers=ORIGIN, json={"role": role}).status_code == 200
    elif event == "disable":
        for disabled in [True, False]:
            assert (
                admin.patch(
                    "/admin/users/other", headers=ORIGIN, json={"disabled": disabled}
                ).status_code
                == 200
            )
    elif event == "transfer":
        assert (
            admin.patch(
                "/admin/users/other", headers=ORIGIN, json={"team_id": INITIAL_TEAM}
            ).status_code
            == 200
        )
    else:
        assert (
            admin.post(
                f"/admin/teams/{INITIAL_TEAM}/members/other",
                headers=ORIGIN,
                json={"role": "player"},
            ).status_code
            == 201
        )
        assert (
            admin.post(
                "/admin/teams/other/delete",
                headers=ORIGIN,
                json={"destination_team_id": INITIAL_TEAM},
            ).status_code
            == 200
        )
        with sessions() as db:
            assert db.scalar(select(Membership).filter_by(user_id="other")).role == "player"
    assert join(admin, code).status_code == 400


@pytest.mark.parametrize("first", ["assignment", "create", "join", "reassign"])
def test_first_team_pins_sessions_opened_without_membership(accounts, first):
    admin, sessions = accounts
    login(admin)
    path = f"/admin/teams/{INITIAL_TEAM}/members/ops"
    with TestClient(app) as a, TestClient(app) as b:
        for device in (a, b):
            assert login(device, "ops").json()["team_id"] is None
        if first == "reassign":
            original = admin.post(path, headers=ORIGIN, json={"role": "player"}).json()
            assert (
                admin.delete(
                    f"/admin/teams/{INITIAL_TEAM}/memberships/{original['membership_id']}",
                    headers=ORIGIN,
                ).status_code
                == 200
            )
            assert b.get("/api/me").json()["team_id"] is None
        if first == "create":
            initial = create(a)["team_id"]
        elif first == "join":
            initial = create(admin)["team_id"]
            assert join(a, issue(admin)).json()["team_id"] == initial
        else:
            assert admin.post(path, headers=ORIGIN, json={"role": "player"}).status_code == 201
            initial = INITIAL_TEAM
        with sessions() as db:
            assert db.scalars(
                select(LoginSession.active_team_id).filter_by(user_id="ops")
            ).all() == [initial, initial]
        assert (
            admin.post(
                "/admin/teams/other/members/ops", headers=ORIGIN, json={"role": "coach"}
            ).status_code
            == 201
        )
        assert choose(a, "other", default=True).json()["team_id"] == initial
        assert b.get("/api/me").json()["team_id"] == initial
        assert login(a, "ops").json()["team_id"] == "other"


def test_legacy_unpinned_session_uses_old_default_not_another_devices_selection(accounts):
    admin, sessions = accounts
    login(admin)
    assert (
        admin.post(
            "/admin/teams/other/members/player", headers=ORIGIN, json={"role": "coach"}
        ).status_code
        == 201
    )
    with TestClient(app) as a, TestClient(app) as b:
        login(a, "player")
        login(b, "player")
        with sessions.begin() as db:
            for session in db.scalars(select(LoginSession).filter_by(user_id="player")):
                session.active_team_id = None
        assert choose(a, "other").json()["team_id"] == "other"
        assert choose(a, "other", default=True).json()["team_id"] == "other"
        assert b.get("/api/me").json()["team_id"] == INITIAL_TEAM
