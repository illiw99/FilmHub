"""Platform, organization and team authority are independent."""

from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image
import pytest
from sqlalchemy import select
from test_accounts import ORIGIN, login, token

from app.account_models import (
    INITIAL_ORGANIZATION,
    INITIAL_TEAM,
    Audit,
    Membership,
    OrganizationAdmin,
    Team,
    User,
)
from app.main import app

pytest_plugins = ("test_accounts",)
ROOT = "/api/organizations/" + INITIAL_ORGANIZATION


def provision(admin, name="Another club"):
    response = admin.post("/admin/organizations", headers=ORIGIN, json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def delegate(admin, user="player", org=INITIAL_ORGANIZATION):
    path = f"/admin/organizations/{org}/admins/{user}"
    assert admin.put(path, headers=ORIGIN).status_code == 200
    return path


def test_platform_owner_can_operate_without_any_team_and_provision_teamless_admin(accounts):
    admin, sessions = accounts
    assert login(admin, "ops").json()["memberships"] == []
    assert admin.get("/api/games").status_code == 403
    assert admin.get("/admin/audit").status_code == 200
    assert admin.post("/admin/organizations", json={"name": "Club"}).status_code == 403
    assert (
        admin.post("/admin/organizations", headers=ORIGIN, json={"name": "  "}).status_code == 422
    )
    org = provision(admin)
    root = "/api/organizations/" + org
    payload = {"email": "owner@example.com", "password": "correct password", "team_id": None}
    assert (
        admin.post("/admin/users", json={**payload, "role": "manager"}, headers=ORIGIN).status_code
        == 422
    )
    account = admin.post("/admin/users", json=payload, headers=ORIGIN)
    assert account.status_code == 201
    user = account.json()
    assert user["memberships"] == [] and not user["is_maintainer"]
    assert user["name"] == ""
    path = delegate(admin, user["id"], org)
    assert admin.put(path, headers=ORIGIN).status_code == 200
    assert [
        row["admin_ids"] for row in admin.get("/admin/organizations").json() if row["id"] == org
    ] == [[user["id"]]]
    with TestClient(app) as club:
        me = login(club, "owner").json()
        assert me["team_id"] is None and me["memberships"] == []
        assert [(o["id"], o["is_admin"]) for o in me["organizations"]] == [(org, True)]
        for endpoint in [
            "/admin/audit",
            "/admin/organizations",
            "/admin/users",
            "/api/games",
            "/api/films",
            ROOT,
            ROOT + "/audit",
        ]:
            assert club.get(endpoint).status_code == 403
        assert club.put(path, headers=ORIGIN).status_code == 403
        created = club.post(
            root + "/teams", headers=ORIGIN, json={"name": "  Herren  ", "color": "#0123aB"}
        )
        assert created.status_code == 201
        team = created.json()
        assert (
            team["organization_id"] == org
            and team["name"] == "Herren"
            and team["color"] == "#0123aB"
        )
        assert team["active_team_id"] == team["id"]
        assert club.get("/api/me").json()["team_id"] == team["id"]
        assert club.get("/api/me").json()["role"] == "manager"
        assert club.get("/api/films").json() == []
        assert (
            club.post(
                root + f"/teams/{team['id']}/members/{user['id']}",
                headers=ORIGIN,
                json={"role": "manager"},
            ).status_code
            == 422
        )
        assert (
            club.post(
                root + f"/teams/{team['id']}/members/other",
                headers=ORIGIN,
                json={"role": "coach"},
            ).status_code
            == 404
        )
        assert club.get(root).json()["members"] == [
            dict(
                id=user["id"],
                name="#" + user["id"][:8].upper(),
                is_admin=True,
                disabled=False,
                memberships=[],
            )
        ]
        assert admin.delete(path, headers=ORIGIN).status_code == 200
        assert club.get(root).status_code == 403
        assert club.get(root + "/audit").status_code == 403
        assert [
            (item["id"], item["is_admin"]) for item in club.get("/api/me").json()["organizations"]
        ] == [(org, False)]
    assert admin.get("/api/me").json()["memberships"] == []
    with sessions() as db:
        assert db.get(OrganizationAdmin, (org, user["id"])) is None
        assert db.get(Team, team["id"]).name == "Herren"


def test_club_membership_and_invitation_admin_never_grants_global_rights(accounts):
    admin, sessions = accounts
    login(admin)
    delegate(admin)
    with TestClient(app) as club, TestClient(app) as manager:
        login(club, "player")
        assert club.get("/api/films/other-film/clips").status_code == 404
        assert (
            club.post("/api/games", headers=ORIGIN, json={"title": "Manager access"}).status_code
            == 201
        )
        assert club.get("/admin/users").status_code == 403
        assert (
            club.patch(
                ROOT + f"/teams/{INITIAL_TEAM}/memberships/player",
                headers=ORIGIN,
                json={"role": "manager"},
            ).status_code
            == 422
        )
        second = club.post(ROOT + "/teams", headers=ORIGIN, json={"name": "Damen"}).json()["id"]
        target = ROOT + f"/teams/{second}"
        assert (
            club.patch(target, headers=ORIGIN, json={"name": "Ladies"}).json()["name"] == "Ladies"
        )
        assignment = club.post(target + "/members/other", headers=ORIGIN, json={"role": "player"})
        assert assignment.status_code == 201
        member = target + "/memberships/" + assignment.json()["membership_id"]
        assert club.patch(member, headers=ORIGIN, json={"role": "coach"}).status_code == 200
        directory = club.get(ROOT).json()
        candidate = next(row for row in directory["members"] if row["id"] == "other")
        assert "email" not in candidate and "is_maintainer" not in candidate
        assert {(m["role"], m["team_id"]) for m in candidate["memberships"]} == {
            ("coach", second),
            ("coach", "other"),
        }
        assert club.delete(member, headers=ORIGIN).status_code == 200
        assert (
            club.post(target + "/members/ops", headers=ORIGIN, json={"role": "coach"}).status_code
            == 404
        )
        for role in ["maintainer", "organization_admin", "manager"]:
            assert (
                club.post(
                    ROOT + "/invitations",
                    headers=ORIGIN,
                    json={"team_id": second, "email": "new@example.com", "role": role},
                ).status_code
                == 422
            )
        invite = club.post(
            ROOT + "/invitations",
            headers=ORIGIN,
            json={"team_id": second, "email": "new@example.com", "role": "coach"},
        )
        assert invite.status_code == 201 and invite.json()["role"] == "coach"
        assert token(invite) not in club.get(ROOT).text
        assert token(invite) not in club.get(ROOT + "/audit").text
        result = manager.post(
            "/auth/accept-invite",
            headers=ORIGIN,
            json={"token": token(invite), "name": "Coach", "password": "correct password"},
        )
        assert result.status_code == 200
        assert result.json()["role"] == "coach" and not result.json()["is_maintainer"]
        assert not result.json()["organizations"][0]["is_admin"]
        assert manager.get(ROOT).status_code == 403
        assert manager.get(ROOT + "/audit").status_code == 403
        assert manager.get("/api/team/members").status_code == 200
        assert manager.post("/api/me/teams", headers=ORIGIN, json={"name": "No"}).status_code == 404
        assert manager.post(ROOT + "/teams", headers=ORIGIN, json={"name": "No"}).status_code == 403
        assert manager.post("/admin/teams", headers=ORIGIN, json={"name": "No"}).status_code == 403
        assert (
            manager.patch("/api/team/settings", headers=ORIGIN, json={"name": "No"}).status_code
            == 403
        )
        assert (
            club.put("/api/me/active-team", headers=ORIGIN, json={"team_id": second}).status_code
            == 200
        )
        assert (
            club.patch(
                "/api/team/settings", headers=ORIGIN, json={"name": "Women", "color": "#cc0011"}
            ).status_code
            == 200
        )
        assert (
            club.patch(
                "/api/team/settings", headers=ORIGIN, json={"organization_id": "foreign"}
            ).status_code
            == 422
        )
        assert (
            club.patch("/api/team/settings", headers=ORIGIN, json={"color": "red"}).status_code
            == 422
        )
        assert manager.get("/api/me").json()["memberships"][0]["color"] == "#cc0011"
        second_invite = club.post(
            ROOT + "/invitations",
            headers=ORIGIN,
            json={"team_id": second, "email": "cancel@example.com"},
        )
        assert (
            club.delete(
                ROOT + "/invitations/" + second_invite.json()["id"], headers=ORIGIN
            ).status_code
            == 200
        )
        assert (
            manager.post(
                "/auth/accept-invite",
                headers=ORIGIN,
                json={
                    "token": token(second_invite),
                    "name": "Member",
                    "password": "correct password",
                },
            ).status_code
            == 400
        )


def test_coach_read_only_roster_and_no_onboarding_or_team_settings(accounts):
    client, _ = accounts
    login(client, "other")
    roster = client.get("/api/team/members")
    assert roster.status_code == 200
    assert roster.json() == [{"name": "other", "membership_id": "other", "role": "coach"}]
    for path in ["members", "invitations", "codes"]:
        assert (
            client.post(
                "/api/team/" + path,
                headers=ORIGIN,
                json={
                    "team_id": "other",
                    "email": "new@example.com",
                    "password": "correct password",
                    "role": "player",
                },
            ).status_code
            == 403
        )
    assert (
        client.patch("/api/team/settings", headers=ORIGIN, json={"name": "No"}).status_code == 403
    )
    assert client.delete("/api/team/members/other", headers=ORIGIN).status_code == 403
    assert (
        client.post("/api/games", headers=ORIGIN, json={"title": "Authorized"}).status_code == 201
    )


def test_club_transfer_keeps_old_history_private_and_rejects_stale_credentials(accounts):
    admin, sessions = accounts
    login(admin)
    org = provision(admin)
    new_root = "/api/organizations/" + org
    delegate(admin)
    delegate(admin, "other", org)
    with TestClient(app) as club, TestClient(app) as other:
        login(club, "player")
        login(other, "other")
        # Issue on behalf of the old club, without assigning a manager to a team.
        assert (
            club.put("/api/me/active-team", headers=ORIGIN, json={"team_id": "other"}).status_code
            == 200
        )
        code = club.post("/api/team/codes", headers=ORIGIN, json={"role": "coach"}).json()["token"]
        pending = club.post(
            ROOT + "/invitations",
            headers=ORIGIN,
            json={"team_id": "other", "email": "draft@example.com"},
        )
        assert pending.status_code == 201
        before = other.post("/api/games", headers=ORIGIN, json={"title": "Sensitive team A"}).json()
        assert (
            admin.patch(
                "/admin/teams/other", headers=ORIGIN, json={"organization_id": org}
            ).status_code
            == 200
        )
        assert (
            club.post("/api/me/join-team", headers=ORIGIN, json={"token": code}).status_code == 400
        )
        assert (
            club.post(
                "/auth/accept-invite",
                headers=ORIGIN,
                json={"token": token(pending), "name": "New", "password": "correct password"},
            ).status_code
            == 400
        )
        after = other.post("/api/games", headers=ORIGIN, json={"title": "Sensitive team B"}).json()
        assert "draft@example.com" not in other.get(new_root).text
        assert club.get(new_root).status_code == 403
        assert club.get(new_root + "/audit").status_code == 403
        assert other.get(ROOT).status_code == 403
        former = next(row for row in club.get(ROOT).json()["members"] if row["id"] == "other")
        assert former["memberships"] == [] and not former["is_admin"]
        assert (
            club.patch(ROOT + "/teams/other", headers=ORIGIN, json={"name": "Hijack"}).status_code
            == 404
        )
        assert (
            club.post(
                ROOT + "/invitations",
                headers=ORIGIN,
                json={"team_id": "other", "email": "new@example.com"},
            ).status_code
            == 404
        )
        assert (
            club.delete(ROOT + "/teams/other/memberships/other", headers=ORIGIN).status_code == 404
        )
        assert (
            admin.post(
                "/admin/teams/other/delete",
                headers=ORIGIN,
                json={"destination_team_id": INITIAL_TEAM},
            ).status_code
            == 409
        )
        old = club.get(ROOT + "/audit")
        new = other.get(new_root + "/audit")
        assert old.status_code == new.status_code == 200
        assert before["id"] in old.text and after["id"] not in old.text
        assert after["id"] in new.text and before["id"] not in new.text
        for page, expected in [(old, INITIAL_ORGANIZATION), (new, org)]:
            assert all(event["organization_id"] == expected for event in page.json())
            assert not {"login", "user.create", "users.update", "users.create"} & {
                e["action"] for e in page.json()
            }
            assert "Sensitive team" not in page.text and "draft@example.com" not in page.text
            assert code not in page.text and token(pending) not in page.text
        assert admin.get("/admin/audit", params={"organization_id": org}).json()
        all_events = admin.get("/admin/audit")
        assert before["id"] in all_events.text and after["id"] in all_events.text
        assert "Sensitive team A" in all_events.text and "Sensitive team B" in all_events.text
        assert "login" in all_events.text
        assert admin.get("/api/films/other-film/clips").status_code == 404
        assert other.get("/api/films/other-film/clips").status_code == 200


@pytest.mark.parametrize(
    "operation", ["remove", "demote", "disable", "transfer", "legacy_role", "org_remove"]
)
def test_team_membership_changes_are_independent_of_club_management(accounts, operation):
    admin, sessions = accounts
    login(admin)
    path = delegate(admin, "other")
    endpoint = "/admin/teams/other/memberships/other"
    assert admin.patch(endpoint, headers=ORIGIN, json={"role": "manager"}).status_code == 422
    if operation == "remove":
        response = admin.delete(endpoint, headers=ORIGIN)
    elif operation == "org_remove":
        response = admin.delete(ROOT + "/teams/other/memberships/other", headers=ORIGIN)
    elif operation == "demote":
        response = admin.patch(endpoint, headers=ORIGIN, json={"role": "player"})
    else:
        response = admin.patch(
            "/admin/users/other",
            headers=ORIGIN,
            json={
                "disable": {"disabled": True},
                "transfer": {"team_id": INITIAL_TEAM},
                "legacy_role": {"role": "player"},
            }[operation],
        )
    assert response.status_code == 200
    with sessions() as db:
        assert db.get(OrganizationAdmin, (INITIAL_ORGANIZATION, "other"))
    with TestClient(app) as club:
        if operation == "disable":
            assert login(club, "other").status_code == 401
            assert (
                admin.patch(
                    "/admin/users/other", headers=ORIGIN, json={"disabled": False}
                ).status_code
                == 200
            )
        assert login(club, "other").json()["role"] == "manager"
        assert admin.delete(path, headers=ORIGIN).status_code == 200
        assert club.get("/api/me").json()["role"] != "manager"
        assert club.get(ROOT).status_code == 403


def test_logos_are_private_normalized_and_scoped(accounts):
    admin, sessions = accounts
    login(admin)
    org = provision(admin)
    other_root = "/api/organizations/" + org
    assert (
        admin.patch("/admin/teams/other", headers=ORIGIN, json={"organization_id": org}).status_code
        == 200
    )
    delegate(admin, "other", org)
    output = BytesIO()
    Image.new("RGB", (20, 30), "green").save(output, format="PNG")
    data = output.getvalue()
    headers = {**ORIGIN, "Content-Type": "image/png"}
    assert admin.put(ROOT + "/logo", headers=headers, content=b"not an image").status_code == 422
    uploaded = admin.put(ROOT + "/logo", headers=headers, content=data)
    assert uploaded.status_code == 200
    version = uploaded.json()["logo_version"]
    assert admin.get(ROOT + "/logo?v=stale").status_code == 404
    with TestClient(app) as member, TestClient(app) as manager:
        login(member, "player")
        login(manager, "other")
        logo = member.get(ROOT + "/logo?v=" + version)
        assert logo.status_code == 200 and logo.headers["cache-control"] == "private, no-store"
        assert Image.open(BytesIO(logo.content)).size == (20, 30)
        assert member.put(ROOT + "/logo", headers=headers, content=data).status_code == 403
        # A team move preserves the account's independent old club affiliation.
        assert manager.get(ROOT + "/logo").status_code == 200
        assert admin.delete(ROOT + "/members/other", headers=ORIGIN).status_code == 200
        assert manager.get(ROOT + "/logo").status_code == 403
        assert manager.put(other_root + "/logo", headers=headers, content=data).status_code == 200
        team_logo = other_root + "/teams/other/logo"
        assert manager.put(team_logo, headers=headers, content=data).status_code == 200
        assert member.get(team_logo).status_code == 403
        assert manager.get(team_logo).status_code == 200
        assert manager.delete(team_logo, headers=ORIGIN).json() == {"logo_version": None}
        assert manager.get(team_logo).status_code == 404
    assert admin.delete(ROOT + "/logo", headers=ORIGIN).status_code == 200
    with sessions() as db:
        assert db.scalar(
            select(Audit).filter_by(
                action="organization.logo.update", organization_id=INITIAL_ORGANIZATION
            )
        )


def test_logos_keep_the_whole_mark_and_strip_metadata(accounts):
    client, _ = accounts
    login(client)
    for endpoint, fmt, rotation in [
        (ROOT + "/logo", "PNG", 1),
        (ROOT + "/teams/other/logo", "WEBP", 1),
        (ROOT + "/teams/other/logo", "JPEG", 6),
    ]:
        # Distinct ends on a transparent wordmark expose clipping and rotation errors.
        image = Image.new("RGBA", (1024, 256))
        image.paste("red", (0, 0, 64, 256))
        image.paste("blue", (960, 0, 1024, 256))
        exif = Image.Exif()
        exif[274] = rotation
        exif[305] = "private metadata"
        output = BytesIO()
        if fmt == "JPEG":
            image = image.convert("RGB")
        image.save(output, format=fmt, exif=exif)
        headers = {**ORIGIN, "Content-Type": "image/" + fmt.lower()}
        assert client.put(endpoint, headers=headers, content=output.getvalue()).status_code == 200
        result = client.get(endpoint)
        assert result.headers["content-type"] == "image/png"
        with Image.open(BytesIO(result.content)) as saved:
            assert saved.mode == "RGBA" and not saved.info
            assert saved.size == ((128, 512) if rotation == 6 else (512, 128))
            assert saved.getpixel((4, 4))[0] > 240
            assert saved.getpixel((saved.width - 5, saved.height - 5))[2] > 240
            if fmt != "JPEG":
                assert saved.getpixel((256, 64))[3] == 0


def test_rejected_logo_does_not_replace_a_valid_one(accounts, monkeypatch):
    from app import avatars

    client, _ = accounts
    login(client)
    url = ROOT + "/teams/other/logo"
    headers = {**ORIGIN, "Content-Type": "image/png"}
    output = BytesIO()
    image = Image.new("RGBA", (30, 60), "red")
    image.save(output, format="PNG")
    original = output.getvalue()
    assert client.put(url, headers=headers, content=original).status_code == 200
    before = client.get(url).content
    assert Image.open(BytesIO(before)).size == (30, 60)
    animated = BytesIO()
    image.save(animated, format="PNG", save_all=True, append_images=[Image.new("RGBA", image.size)])
    assert client.put(url, headers=headers, content=animated.getvalue()).status_code == 422
    assert (
        client.put(
            url, headers={**ORIGIN, "Content-Type": "image/svg+xml"}, content=b"<svg/>"
        ).status_code
        == 415
    )
    monkeypatch.setattr(avatars, "MAX_PIXELS", 100)
    assert client.put(url, headers=headers, content=original).status_code == 422
    monkeypatch.setattr(avatars, "MAX_BYTES", len(original) - 1)
    assert client.put(url, headers=headers, content=original).status_code == 413
    assert client.get(url).content == before


def test_audit_filters_precede_the_limit_and_keep_global_actions_out_of_clubs(accounts):
    from app.accounts import audit

    admin, sessions = accounts
    login(admin)
    delegate(admin)
    with sessions.begin() as db:
        audit(db, "admin", "user.password.change", "user-secret", INITIAL_TEAM)
        audit(
            db,
            "system:worker",
            "film.cleanup",
            "old-play",
            INITIAL_TEAM,
            details={"filename": "private footage"},
        )
        db.flush()
        for i in range(510):
            audit(db, "admin", "team.switch", "team-target-" + str(i), INITIAL_TEAM)
    platform = admin.get("/admin/audit?platform_only=true")
    assert platform.status_code == 200
    assert "user-secret" in platform.text and "team-target-" not in platform.text
    assert all(item["organization_id"] is None for item in platform.json())
    assert (
        len(admin.get("/admin/audit", params={"organization_id": INITIAL_ORGANIZATION}).json())
        == 500
    )
    assert (
        admin.get(
            "/admin/audit", params={"platform_only": True, "organization_id": INITIAL_ORGANIZATION}
        ).status_code
        == 422
    )
    with sessions() as db:
        assert (
            db.scalar(select(Audit).filter_by(target="old-play")).organization_id
            == INITIAL_ORGANIZATION
        )
    with TestClient(app) as club:
        login(club, "player")
        assert club.get("/admin/audit?platform_only=true").status_code == 403
        history = club.get(ROOT + "/audit?platform_only=true")
        assert len(history.json()) == 500
        assert "user-secret" not in history.text


def test_history_survives_team_deletion_and_excludes_other_club_transfer_details(accounts):
    admin, sessions = accounts
    login(admin)
    delegate(admin)
    org = provision(admin)
    other_root = "/api/organizations/" + org
    team = admin.post(
        "/admin/teams", json={"name": "Youth", "organization_id": org}, headers=ORIGIN
    ).json()
    with sessions.begin() as db:
        db.get(Membership, "other").tags = ["Private first club tags"]
    assert (
        admin.patch(
            "/admin/users/other", headers=ORIGIN, json={"team_id": team["id"], "role": "player"}
        ).status_code
        == 200
    )
    assert (
        admin.post(
            "/admin/teams/other/delete", headers=ORIGIN, json={"destination_team_id": INITIAL_TEAM}
        ).status_code
        == 200
    )
    first = admin.get(ROOT + "/audit").json()
    assert any(event["action"] == "team.delete" and event["team_id"] == "other" for event in first)
    assert any(
        event["action"] == "membership.depart" and event["team_id"] == "other" for event in first
    )
    second = admin.get(other_root + "/audit")
    assert "Private first club tags" not in second.text and "coach" not in second.text
    assert "Private first club tags" in admin.get("/admin/audit").text


@pytest.mark.parametrize("route", ["/admin/teams", ROOT + "/teams"])
def test_team_brand_history_has_one_snapshot_per_change(accounts, route):
    admin, sessions = accounts
    login(admin)
    delegate(admin)
    with TestClient(app) as club:
        login(club, "player")
        actor = admin if route.startswith("/admin") else club
        actor_id = "admin" if actor is admin else "player"
        result = actor.post(route, headers=ORIGIN, json={"name": "Clubs", "color": "#010203"})
        assert result.status_code == 201
        key = result.json()["id"]
        url = route + "/" + key
        assert (
            actor.patch(
                url, headers=ORIGIN, json={"name": "Clubs Women", "color": "#ABCDEF"}
            ).status_code
            == 200
        )
        assert actor.patch(url, headers=ORIGIN, json={"color": None}).status_code == 200
        assert (
            actor.patch(
                url, headers=ORIGIN, json={"name": "Clubs Women", "color": None}
            ).status_code
            == 200
        )
        assert actor.delete(ROOT + "/teams/" + key + "/logo", headers=ORIGIN).status_code == 200
        # The actor's display name is captured at write time, not join time.
        with sessions.begin() as db:
            db.get(User, actor_id).name = "Later name"
        for client, path in [(admin, "/admin/audit"), (club, ROOT + "/audit")]:
            events = [event for event in client.get(path).json() if event["team_id"] == key]
            assert [event["action"] for event in events] == [
                "team.brand",
                "team.rename",
                "team.create",
            ]
            assert all(event["actor_name"] == event["actor"] == actor_id for event in events)
            assert all(event["organization_id"] == INITIAL_ORGANIZATION for event in events)
            assert events[2]["details"]["changes"] == {
                "name": {"before": None, "after": "Clubs"},
                "color": {"before": None, "after": "#010203"},
            }
            assert events[1]["details"]["changes"] == {
                "name": {"before": "Clubs", "after": "Clubs Women"},
                "color": {"before": "#010203", "after": "#ABCDEF"},
            }
            assert events[0]["details"]["changes"] == {
                "color": {"before": "#ABCDEF", "after": None}
            }
        assert (
            admin.post(
                "/admin/teams/" + key + "/delete",
                headers=ORIGIN,
                json={"destination_team_id": INITIAL_TEAM},
            ).status_code
            == 200
        )
        records = [item for item in admin.get("/admin/audit").json() if item["team_id"] == key]
        assert len(records) == 4
        assert records[0]["action"] == "team.delete"
        assert records[0]["details"] == {
            "destination_team_id": INITIAL_TEAM,
            "changes": {"name": {"before": "Clubs Women", "after": None}},
        }
        assert (
            next(row for row in records if row["action"] == "team.create")["actor_name"] == actor_id
        )
        assert all(
            row["actor_name"] == actor_id
            for row in admin.get("/admin/audit?platform_only=true").json()
            if row["actor"] == actor_id and row["action"] == "login"
        )
