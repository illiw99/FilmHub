"""Access follows current club grants; a stats edit is not a coach grant."""

from fastapi.testclient import TestClient
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import delegate, provision, ROOT
from test_team_memberships import choose

from app.account_models import INITIAL_ORGANIZATION, INITIAL_TEAM, Membership, User
from app.main import app
from app.models import Film

pytest_plugins = ("test_accounts",)
TEAM = ROOT + "/teams/"
STATS = {"members_can_edit_stats": True}
PLAY = "/api/films/other-film"


def test_club_managers_can_select_unassigned_teams_and_lose_only_inherited_access(accounts):
    admin, sessions = accounts
    login(admin)
    path = delegate(admin)
    org = provision(admin)
    private = admin.post(
        "/admin/teams", json={"organization_id": org, "name": "Other"}, headers=ORIGIN
    ).json()["id"]
    with TestClient(app) as club:
        me = login(club, "player").json()
        assert {team["team_id"]: team["role"] for team in me["memberships"]} == {
            INITIAL_TEAM: "manager",
            "other": "manager",
        }
        assert me["can_edit_stats"] and not me["is_maintainer"]
        assert choose(club, private).status_code == 403
        assert choose(club, "other", default=True).status_code == 200
        assert login(club, "player").json()["team_id"] == "other"
        assert club.patch(PLAY, json={"down": 3}, headers=ORIGIN).status_code == 200
        assert club.get("/api/team/members").json() == [
            {"name": "other", "membership_id": "other", "role": "coach"}
        ]
        assert (
            club.post(
                "/api/team/members",
                json={
                    "password": "a secure password",
                    "email": "new@example.test",
                    "team_id": "other",
                },
                headers=ORIGIN,
            ).status_code
            == 201
        )
        assert (
            club.patch("/api/team/settings", json=STATS, headers=ORIGIN).json()[
                "members_can_edit_stats"
            ]
            is True
        )
        assert club.get("/api/me").json()["memberships"][1]["members_can_edit_stats"] is True
        assert club.get("/admin/users").status_code == 403
        assert admin.delete(path, headers=ORIGIN).status_code == 200
        old = {**ORIGIN, "X-Filmhub-Team": "other"}
        assert club.patch(PLAY, json={"down": 1}, headers=old).status_code == 409
        profile = club.get("/api/me").json()
        assert profile["team_id"] == profile["default_team_id"] == INITIAL_TEAM
        assert profile["role"] == "player" and not profile["can_edit_stats"]
        assert choose(club, "other").status_code == 403
        assert club.get(PLAY + "/comments").status_code == 404
        assert club.get(ROOT).status_code == 403
    with sessions() as db:
        assert db.get(User, "player").default_team_id == INITIAL_TEAM
        assert db.scalar(select(Membership).filter_by(user_id="player", team_id="other")) is None
        assert db.get(Film, "other-film").down == 3


def test_member_stat_edit_is_team_specific_and_cannot_change_other_resources(accounts):
    admin, sessions = accounts
    login(admin)
    assert (
        admin.post(
            "/admin/teams/other/members/player", headers=ORIGIN, json={"role": "player"}
        ).status_code
        == 201
    )
    with TestClient(app) as member, TestClient(app) as coach:
        login(member, "player")
        login(coach, "other")
        assert choose(member, "other").json()["can_edit_stats"] is False
        assert member.patch(PLAY, json={"down": 1}, headers=ORIGIN).status_code == 403
        assert member.patch(TEAM + "other", json=STATS, headers=ORIGIN).status_code == 403
        assert coach.patch("/api/team/settings", json=STATS, headers=ORIGIN).status_code == 403
        assert coach.get("/api/me").json()["can_edit_stats"] is True
        assert coach.patch(PLAY, json={"distance": 3}, headers=ORIGIN).status_code == 200
        for invalid in [None, "true", 1]:
            assert (
                admin.patch(
                    TEAM + "other", json={"members_can_edit_stats": invalid}, headers=ORIGIN
                ).status_code
                == 422
            )
        assert admin.patch(TEAM + "other", json=STATS, headers=ORIGIN).status_code == 200
        assert (
            admin.patch(TEAM + "other", json={"color": "#000000"}, headers=ORIGIN).json()[
                "members_can_edit_stats"
            ]
            is True
        )
        assert member.get("/api/me").json()["can_edit_stats"] is True
        assert member.get("/api/playbook-options").status_code == 200
        assert member.get("/api/playbook").status_code == 200
        data = {
            "formation": "Spread",
            "scout": {"unit": "O"},
            "down": 2,
            "tags": ["review"],
            "comment": "Cover 2",
        }
        result = member.patch(PLAY, json=data, headers=ORIGIN)
        assert result.status_code == 200
        for key, value in data.items():
            assert result.json()[key] == value
        assert (
            member.patch(PLAY, json={"title": "Not allowed", "down": 4}, headers=ORIGIN).status_code
            == 403
        )
        assert member.delete(PLAY, headers=ORIGIN).status_code == 403
        note = coach.post(PLAY + "/comments", headers=ORIGIN, json={"body": "By coach"}).json()
        assert member.delete(PLAY + "/comments/" + note["id"], headers=ORIGIN).status_code == 403
        for endpoint in [
            "/api/playbook-options",
            "/api/games",
            PLAY + "/drawings",
            "/api/films",
            "/api/team/codes",
        ]:
            assert member.post(endpoint, headers=ORIGIN, json={}).status_code == 403
        assert choose(member, INITIAL_TEAM).json()["can_edit_stats"] is False
        assert member.patch(PLAY, json=data, headers=ORIGIN).status_code == 403
        assert choose(member, "other").json()["can_edit_stats"] is True
        assert (
            admin.patch(
                TEAM + "other", json={"members_can_edit_stats": False}, headers=ORIGIN
            ).status_code
            == 200
        )
        assert member.patch(PLAY, json=data, headers=ORIGIN).status_code == 403
        audit = admin.get(ROOT + "/audit").json()
        changes = [
            r["details"]["changes"]["members_can_edit_stats"]
            for r in audit
            if "members_can_edit_stats" in r["details"].get("changes", {})
        ]
        assert changes == [{"before": True, "after": False}, {"before": False, "after": True}]
    with sessions() as db:
        assert db.get(Film, "other-film").down == 2


def test_self_grant_and_revoke_report_selection_changes(accounts):
    admin, _ = accounts
    assert login(admin, "ops").json()["team_id"] is None
    path = f"/admin/organizations/{INITIAL_ORGANIZATION}/admins/ops"
    result = admin.put(path, headers={**ORIGIN, "X-Filmhub-Team": ""})
    assert result.json() == {"ok": True, "active_team_id": INITIAL_TEAM}
    assert admin.put(path, headers=ORIGIN).json() == {"ok": True}
    assert choose(admin, "other").status_code == 200
    assert admin.delete(path, headers={**ORIGIN, "X-Filmhub-Team": "other"}).json() == {
        "ok": True,
        "active_team_id": None,
    }
    assert admin.get("/api/films").status_code == 403
    assert admin.get("/admin/teams").status_code == 200
