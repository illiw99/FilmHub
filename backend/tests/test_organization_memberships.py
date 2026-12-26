"""A club membership is not permission to view any team or manage a club."""

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from test_accounts import ORIGIN, login, token
from test_organizations import delegate, provision, ROOT

from app.account_models import (
    INITIAL_ORGANIZATION,
    INITIAL_TEAM,
    Audit,
    Membership,
    Organization,
    OrganizationAdmin,
    OrganizationMembership,
    Team,
    User,
)
from app.main import app
from app.models import Game, Film, PlayPreset, PlaybookOption

pytest_plugins = ("test_accounts",)


def accept(client, invite):
    return client.post(
        "/auth/accept-invite",
        headers=ORIGIN,
        json={"token": token(invite), "name": "Member", "password": "correct password"},
    )


def test_enroll_then_assign_multiple_teams_then_remove_preserves_account(accounts):
    admin, sessions = accounts
    login(admin)
    org = provision(admin)
    root = "/api/organizations/" + org
    delegate(admin, "player", org)
    with TestClient(app) as club, TestClient(app) as existing:
        login(club, "player")
        login(existing, "other")
        enroll = f"/admin/organizations/{org}/members/other"
        assert club.put(enroll, headers=ORIGIN).status_code == 403
        assert admin.put(enroll).status_code == 403
        assert admin.put(enroll, headers=ORIGIN).status_code == 200
        assert admin.put(enroll, headers=ORIGIN).status_code == 200
        assert admin.put(enroll + "-missing", headers=ORIGIN).status_code == 404
        enrolled = next(u for u in admin.get("/admin/users").json() if u["id"] == "other")
        assert set(enrolled["organization_ids"]) == {org, INITIAL_ORGANIZATION}
        directory = club.get(root).json()
        record = next(u for u in directory["members"] if u["id"] == "other")
        assert not record["is_admin"] and record["memberships"] == []
        assert existing.get(root).status_code == 403
        assert existing.get(root + "/audit").status_code == 403
        assert existing.get("/api/me").json()["team_id"] == "other"
        teams = [
            club.post(root + "/teams", headers=ORIGIN, json={"name": name}).json()["id"]
            for name in ("Women", "Men")
        ]
        ids = []
        for team, role in zip(teams, ("coach", "player")):
            assert (
                existing.put(
                    "/api/me/active-team", headers=ORIGIN, json={"team_id": team}
                ).status_code
                == 403
            )
            result = club.post(
                root + f"/teams/{team}/members/other", headers=ORIGIN, json={"role": role}
            )
            assert result.status_code == 201
            ids.append(result.json()["membership_id"])
        assert club.delete(root + "/members/other", headers=ORIGIN).status_code == 409
        assert existing.delete(root + "/members/other", headers=ORIGIN).status_code == 403
        for team, member in zip(teams, ids):
            assert (
                club.delete(
                    root + f"/teams/{team}/memberships/{member}", headers=ORIGIN
                ).status_code
                == 200
            )
        assert {o["id"] for o in existing.get("/api/me").json()["organizations"]} == {
            org,
            INITIAL_ORGANIZATION,
        }
        assert club.delete(root + "/members/other", headers=ORIGIN).status_code == 200
        assert [o["id"] for o in existing.get("/api/me").json()["organizations"]] == [
            INITIAL_ORGANIZATION
        ]
        assert existing.get("/api/films").json()[0]["id"] == "other-film"
        assert not any(u["id"] == "other" for u in club.get(root).json()["members"])
        assert admin.delete(root + "/members/player", headers=ORIGIN).status_code == 409
        events = [e for e in club.get(root + "/audit").json() if e["target"] == "other"]
        assert sum(e["action"] == "organization.member.add" for e in events) == 1
        assert sum(e["action"] == "organization.member.remove" for e in events) == 1
    with sessions() as db:
        assert db.get(User, "other")
        assert db.get(OrganizationMembership, (org, "other")) is None


@pytest.mark.parametrize("platform", [True, False])
def test_org_only_invitation_has_no_implicit_team_and_reissue_is_isolated(accounts, platform):
    admin, sessions = accounts
    login(admin)
    org = provision(admin)
    root = "/api/organizations/" + org
    delegate(admin, "player", org)
    with TestClient(app) as club, TestClient(app) as invitee:
        login(club, "player")
        sender = admin if platform else club
        path = "/admin/invitations" if platform else root + "/invitations"
        payload = {
            "email": "unassigned@example.test",
            **({"organization_id": org, "team_id": None} if platform else {}),
        }
        other = admin.post(ROOT + "/invitations", headers=ORIGIN, json={"email": payload["email"]})
        assert other.status_code == 201
        assert (
            sender.post(path, headers=ORIGIN, json={**payload, "role": "manager"}).status_code
            == 422
        )
        first = sender.post(path, headers=ORIGIN, json=payload)
        latest = sender.post(path, headers=ORIGIN, json=payload)
        assert first.status_code == latest.status_code == 201
        assert latest.json()["organization_id"] == org
        assert latest.json()["role"] is None and latest.json()["team_id"] is None
        assert token(latest) not in club.get(root).text
        assert token(latest) not in club.get(root + "/audit").text
        assert (
            club.delete(root + "/invitations/" + other.json()["id"], headers=ORIGIN).status_code
            == 404
        )
        assert [row["id"] for row in club.get(root).json()["invitations"]] == [latest.json()["id"]]
        assert [row["id"] for row in admin.get(ROOT).json()["invitations"]] == [other.json()["id"]]
        assert accept(invitee, first).status_code == 400
        created = accept(invitee, latest)
        assert created.status_code == 200
        me = created.json()
        assert me["team_id"] is None and me["default_team_id"] is None and me["memberships"] == []
        assert me["role"] is None and invitee.get("/api/me").json()["role"] is None
        assert (
            invitee.post(
                "/auth/login",
                headers=ORIGIN,
                json={"email": payload["email"], "password": "correct password"},
            ).json()["role"]
            is None
        )
        assert not me["is_maintainer"] and [
            (c["id"], c["is_admin"]) for c in me["organizations"]
        ] == [(org, False)]
        assert invitee.get("/api/films").status_code == 403
        assert invitee.get(root).status_code == 403
        assert accept(invitee, latest).status_code == 400
        assert accept(invitee, other).status_code == 409
        assert not club.get(root).json()["invitations"]
        cancel = sender.post(path, headers=ORIGIN, json={**payload, "email": "cancel@example.test"})
        assert sender.delete(path + "/" + cancel.json()["id"], headers=ORIGIN).status_code == 200
        assert accept(invitee, cancel).status_code == 400
        actions = [e["action"] for e in club.get(root + "/audit").json()]
        assert {
            "invitation.issue",
            "invitation.cancel",
            "invitation.accept",
            "organization.member.add",
        } <= set(actions)
        assert club.get(root).status_code == 200
        team = club.post(root + "/teams", headers=ORIGIN, json={"name": "Youth"}).json()["id"]
        assert (
            club.post(
                root + f"/teams/{team}/members/" + me["user_id"],
                headers=ORIGIN,
                json={"role": "player"},
            ).status_code
            == 201
        )
        assert invitee.get("/api/me").json()["team_id"] == team


def test_platform_creation_and_legacy_assignments_add_club_before_team(accounts):
    admin, _ = accounts
    login(admin)
    org = provision(admin)
    target = admin.post(
        "/admin/teams", headers=ORIGIN, json={"name": "Academy", "organization_id": org}
    ).json()["id"]
    payload = {
        "email": "new@example.com",
        "password": "correct password",
        "team_id": None,
        "organization_id": org,
    }
    assert (
        admin.post("/admin/users", json={**payload, "team_id": "other"}, headers=ORIGIN).status_code
        == 404
    )
    assert (
        admin.post(
            "/admin/invitations",
            json={"email": "new@example.com", "organization_id": org, "team_id": "other"},
            headers=ORIGIN,
        ).status_code
        == 404
    )
    created = admin.post("/admin/users", headers=ORIGIN, json=payload)
    assert created.status_code == 201
    assert created.json()["organization_ids"] == [org] and not created.json()["memberships"]
    account = created.json()["id"]
    assert (
        admin.post(
            "/admin/teams/other/members/" + account, headers=ORIGIN, json={"role": "player"}
        ).status_code
        == 201
    )
    moved = admin.patch(
        "/admin/users/" + account, headers=ORIGIN, json={"team_id": target, "role": "coach"}
    )
    assert moved.status_code == 200 and set(moved.json()["organization_ids"]) == {
        org,
        INITIAL_ORGANIZATION,
    }
    delegate(admin, "other")
    with TestClient(app) as manager, TestClient(app) as joining:
        login(manager, "other")
        code = manager.post("/api/team/codes", headers=ORIGIN, json={"role": "player"}).json()[
            "token"
        ]
        login(joining, "ops")
        assert (
            joining.post("/api/me/join-team", headers=ORIGIN, json={"token": code}).status_code
            == 200
        )
        assert joining.get("/api/me").json()["organizations"][0]["id"] == INITIAL_ORGANIZATION


@pytest.mark.parametrize("record", ["game", "film", "preset", "option"])
def test_team_delete_requires_no_user_data(accounts, record):
    admin, sessions = accounts
    login(admin)
    with sessions.begin() as db:
        obj = {
            "game": Game(id="x", title="Training"),
            "film": Film(
                id="x",
                title="Clip",
                filename="clip.mp4",
                size_bytes=1,
                content_type="video/mp4",
                status="deleting",
            ),
            "preset": PlayPreset(id="x", unit="O", name="A", fields={}),
            "option": PlaybookOption(id="x", field="motion", value="Test"),
        }[record]
        obj.team_id = INITIAL_TEAM
        db.add(obj)
    assert admin.delete(ROOT + "/teams/" + INITIAL_TEAM, headers=ORIGIN).status_code == 409
    assert (
        admin.delete("/admin/organizations/" + INITIAL_ORGANIZATION, headers=ORIGIN).status_code
        == 409
    )
    with sessions() as db:
        assert db.get(Team, INITIAL_TEAM) and db.get(type(obj), "x")


def test_delete_team_and_organization_preserves_accounts_and_other_sessions(accounts):
    admin, sessions = accounts
    login(admin)
    org = provision(admin)
    root = "/api/organizations/" + org
    delegate(admin, "player", org)
    with TestClient(app) as club, TestClient(app) as manager, TestClient(app) as second:
        login(club, "player")
        team = club.post(root + "/teams", headers=ORIGIN, json={"name": "Temporary"}).json()["id"]
        path = root + "/teams/" + team
        assert (
            admin.post(
                f"/admin/teams/{team}/members/other", headers=ORIGIN, json={"role": "coach"}
            ).status_code
            == 201
        )
        login(manager, "other")
        login(second, "other")
        assert (
            manager.put("/api/me/active-team", headers=ORIGIN, json={"team_id": team}).status_code
            == 200
        )
        assert (
            manager.put("/api/me/default-team", headers=ORIGIN, json={"team_id": team}).status_code
            == 200
        )
        assert (
            club.put("/api/me/active-team", headers=ORIGIN, json={"team_id": team}).status_code
            == 200
        )
        code = club.post("/api/team/codes", headers=ORIGIN, json={"role": "coach"}).json()["token"]
        invited = club.post(
            root + "/invitations",
            headers=ORIGIN,
            json={"email": "temp@example.com", "team_id": team},
        )
        unaffiliated = club.post(
            root + "/invitations", headers=ORIGIN, json={"email": "club@example.com"}
        )
        assert manager.delete(path, headers=ORIGIN).status_code == 403
        assert club.delete(path).status_code == 403
        assert club.delete(root + "/teams/" + INITIAL_TEAM, headers=ORIGIN).status_code == 404
        assert club.delete(path, headers=ORIGIN).status_code == 200
        assert accept(club, invited).status_code == 400
        assert (
            club.post("/api/me/join-team", headers=ORIGIN, json={"token": code}).status_code == 400
        )
        assert manager.get("/api/me").json()["team_id"] == "other"
        assert manager.get("/api/me").json()["default_team_id"] == "other"
        assert second.get("/api/me").json()["team_id"] == "other"
        assert {c["id"] for c in manager.get("/api/me").json()["organizations"]} == {
            org,
            INITIAL_ORGANIZATION,
        }
        assert club.delete("/admin/organizations/" + org, headers=ORIGIN).status_code == 403
        assert admin.delete("/admin/organizations/" + org, headers=ORIGIN).status_code == 200
        assert accept(club, unaffiliated).status_code == 400
        assert club.get(root).status_code == 404
        assert [c["id"] for c in manager.get("/api/me").json()["organizations"]] == [
            INITIAL_ORGANIZATION
        ]
    with sessions() as db:
        assert db.get(Organization, org) is None and db.get(Team, team) is None
        assert db.get(OrganizationMembership, (org, "other")) is None
        assert db.get(OrganizationAdmin, (org, "player")) is None
        assert db.get(User, "other") and db.get(Membership, "other")
        assert db.scalar(select(Audit).filter_by(organization_id=org, action="organization.delete"))
        assert db.scalar(select(Audit).filter_by(organization_id=org, action="team.delete"))


def test_last_club_can_be_removed_and_teamless_reset_still_works(accounts):
    admin, sessions = accounts
    login(admin, "ops")
    reset = admin.post("/admin/users/player/reset-password", headers=ORIGIN)
    with sessions.begin() as db:
        db.delete(db.get(Film, "other-film"))
        db.flush()
        db.delete(db.get(Game, "other-game"))
    for team in [INITIAL_TEAM, "other"]:
        assert admin.delete(ROOT + "/teams/" + team, headers=ORIGIN).status_code == 200
    assert (
        admin.delete("/admin/organizations/" + INITIAL_ORGANIZATION, headers=ORIGIN).status_code
        == 200
    )
    assert admin.get("/admin/teams").json() == admin.get("/admin/organizations").json() == []
    assert (
        admin.post(
            "/auth/reset-password",
            headers=ORIGIN,
            json={"token": token(reset), "password": "another correct password"},
        ).status_code
        == 200
    )
    assert admin.post("/admin/users/player/reset-password", headers=ORIGIN).status_code == 200
    new = provision(admin)
    assert (
        admin.post(
            "/admin/teams", headers=ORIGIN, json={"name": "First team", "organization_id": new}
        ).status_code
        == 201
    )
    assert admin.get("/api/me").json()["team_id"] is None


def test_platform_invites_require_explicit_scope_without_an_active_team(accounts):
    admin, _ = accounts
    assert login(admin, "ops").json()["team_id"] is None
    invite = "/admin/invitations"
    payload = {"email": "unscoped@example.org", "role": "coach"}
    # Even on a one-club installation, there is no default team for this actor.
    assert admin.post(invite, headers=ORIGIN, json=payload).status_code == 422
    org = provision(admin)
    assert (
        admin.patch("/admin/teams/other", headers=ORIGIN, json={"organization_id": org}).status_code
        == 200
    )
    for scope in (
        {},
        {"team_id": None},
        {"organization_id": None},
        {"team_id": None, "organization_id": None},
    ):
        assert admin.post(invite, headers=ORIGIN, json={**payload, **scope}).status_code == 422
    assert admin.get(invite).json() == []
    assert "invitation.issue" not in admin.get("/admin/audit").text
    # Recovery and teamless account creation cannot silently attach a team either.
    assert (
        admin.post(
            "/admin/users", headers=ORIGIN, json={**payload, "password": "test password"}
        ).status_code
        == 422
    )
    assert (
        admin.patch("/admin/users/ops", headers=ORIGIN, json={"role": "coach"}).status_code == 422
    )
    assert admin.get("/api/me").json()["memberships"] == []
    explicit = admin.post(invite, headers=ORIGIN, json={**payload, "team_id": "other"})
    assert explicit.status_code == 201
    assert explicit.json()["team_id"] == "other" and explicit.json()["organization_id"] == org


def test_legacy_invitation_uses_only_active_team_and_never_treats_null_as_omitted(accounts):
    admin, _ = accounts
    assert login(admin).json()["team_id"] == INITIAL_TEAM
    path = "/admin/invitations"
    payload = {"email": "explicit@example.org"}
    for explicit_null in (
        {"organization_id": None},
        {"team_id": None},
        {"organization_id": None, "team_id": None},
    ):
        assert (
            admin.post(path, headers=ORIGIN, json={**payload, **explicit_null}).status_code == 422
        )
    assert admin.get(path).json() == []
    club = admin.post(
        path, headers=ORIGIN, json={**payload, "organization_id": INITIAL_ORGANIZATION}
    )
    assert club.status_code == 201 and club.json()["team_id"] is None
    legacy = admin.post(path, headers=ORIGIN, json={"email": "legacy@example.org"})
    assert legacy.status_code == 201 and legacy.json()["team_id"] == INITIAL_TEAM


@pytest.mark.parametrize("role", ["player", "coach"])
def test_club_admin_can_explicitly_join_as_player_or_coach_without_self_granting_manager(
    accounts, role
):
    admin, _ = accounts
    login(admin)
    account = admin.post(
        "/admin/users",
        headers=ORIGIN,
        json={"email": "club@example.com", "password": "correct password", "team_id": None},
    ).json()["id"]
    delegate(admin, account)
    foreign = provision(admin)
    foreign_team = admin.post(
        "/admin/teams", headers=ORIGIN, json={"name": "Private", "organization_id": foreign}
    ).json()["id"]
    with TestClient(app) as club:
        me = login(club, "club").json()
        assert me["team_id"] == INITIAL_TEAM and me["role"] == "manager" and not me["is_maintainer"]
        assert club.get("/api/films").json() == []
        assert (
            club.post(
                ROOT + f"/teams/{foreign_team}/members/{account}",
                headers=ORIGIN,
                json={"role": role},
            ).status_code
            == 404
        )
        assert (
            club.post(
                f"/api/organizations/{foreign}/teams/{foreign_team}/members/{account}",
                headers=ORIGIN,
                json={"role": role},
            ).status_code
            == 403
        )
        path = ROOT + "/teams/other"
        add = path + "/members/" + account
        assert club.post(add, headers=ORIGIN, json={"role": "manager"}).status_code == 422
        assert (
            club.put("/api/me/active-team", headers=ORIGIN, json={"team_id": "other"}).status_code
            == 200
        )
        result = club.post(add, headers=ORIGIN, json={"role": role})
        assert result.status_code == 201
        key = result.json()["membership_id"]
        change = path + "/memberships/" + key
        assert club.get("/api/me").json()["role"] == "manager"
        assert (
            next(m for m in club.get("/api/team/members").json() if m["membership_id"] == key)[
                "role"
            ]
            == role
        )
        assert club.get("/api/films").json()[0]["id"] == "other-film"
        assert club.patch(change, headers=ORIGIN, json={"role": "manager"}).status_code == 422
        for to_role in ("player", "coach"):
            assert club.patch(change, headers=ORIGIN, json={"role": to_role}).status_code == 200
            assert (
                club.post("/api/games", headers=ORIGIN, json={"title": "Test"}).status_code == 201
            )
        assert club.delete(change, headers=ORIGIN).status_code == 200
        assert club.get("/api/me").json()["role"] == "manager"
        assert club.get("/api/films").json()[0]["id"] == "other-film"
        assert club.get("/api/me").json()["organizations"][0]["is_admin"]
        history = club.get(ROOT + "/audit").json()
        own = [e for e in history if e["actor"] == account and e["team_id"] == "other"]
        assert any(e["action"] == "membership.assign" and e["target"] == account for e in own)
        assert any(
            e["action"] == "memberships.update"
            and e["target"] == key
            and e["details"]["changes"]["role"] == {"before": "player", "after": "coach"}
            for e in own
        )
        assert any(e["action"] == "memberships.delete" and e["target"] == key for e in own)
        assert not any(
            e["action"].startswith("memberships.") and "manager" in str(e["details"]) for e in own
        )


def test_only_platform_can_grant_or_revoke_club_management(accounts):
    admin, _ = accounts
    login(admin)
    path = delegate(admin)
    member = ROOT + f"/teams/{INITIAL_TEAM}/memberships/player"
    with TestClient(app) as club:
        login(club, "player")
        assert club.put(path, headers=ORIGIN).status_code == 403
        assert club.delete(path, headers=ORIGIN).status_code == 403
        assert club.patch(member, headers=ORIGIN, json={"role": "manager"}).status_code == 422
        assert admin.delete(path, headers=ORIGIN).status_code == 200
        assert club.get("/api/me").json()["role"] == "player"
        assert club.get(ROOT).status_code == 403
        assert (
            club.post("/api/games", headers=ORIGIN, json={"title": "Not allowed"}).status_code
            == 403
        )


def test_standalone_accounts_have_no_implicit_player_role_or_film_rights(accounts):
    admin, _ = accounts
    maintainer = login(admin, "ops").json()
    assert maintainer["is_maintainer"] and maintainer["role"] is None
    assert admin.get("/api/me").json()["role"] is None
    assert admin.get("/api/films").status_code == 403
    created = admin.post(
        "/admin/users",
        headers=ORIGIN,
        json={"email": "standalone@example.com", "password": "correct password", "team_id": None},
    )
    assert created.status_code == 201
    assert created.json()["role"] is None and created.json()["organization_ids"] == []
    with TestClient(app) as standalone:
        profile = login(standalone, "standalone").json()
        assert profile == standalone.get("/api/me").json()
        assert profile["role"] is None and profile["team_id"] is None
        assert profile["memberships"] == profile["organizations"] == []
        assert not profile["is_maintainer"]
        assert standalone.get("/auth/session").json() == {"mode": "accounts", "authenticated": True}
        assert (
            standalone.patch("/api/me", headers=ORIGIN, json={"name": "Test User"}).json()["role"]
            is None
        )
        for path in ["/api/films", "/api/games", "/api/team/members", "/admin/teams", ROOT]:
            assert standalone.get(path).status_code == 403
        assert (
            admin.put(
                f"/admin/organizations/{INITIAL_ORGANIZATION}/members/" + profile["user_id"],
                headers=ORIGIN,
            ).status_code
            == 200
        )
        assert standalone.get("/api/me").json()["role"] is None
        assert (
            admin.post(
                ROOT + f"/teams/{INITIAL_TEAM}/members/" + profile["user_id"],
                headers=ORIGIN,
                json={"role": "player"},
            ).status_code
            == 201
        )
        assert standalone.get("/api/me").json()["role"] == "player"
        assert standalone.get("/api/films").status_code == 200
