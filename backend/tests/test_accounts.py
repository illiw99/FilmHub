from datetime import timedelta
from urllib.parse import urlsplit
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from app import config
from app.accounts import password_hash, digest
from app.account_models import (
    INITIAL_TEAM,
    INITIAL_ORGANIZATION,
    Organization,
    OrganizationAdmin,
    OrganizationMembership,
    AccountToken,
    Audit,
    LoginSession,
    Membership,
    ProfileAvatar,
    Team,
    User,
    now,
)
from app.db import Base, get_db
from app.main import app
from app.models import Film, Game, PlayPreset, PlaybookOption

ORIGIN = {"Origin": "http://localhost:3000"}


@pytest.fixture
def accounts(tmp_path, monkeypatch):
    from app.accounts import _attempts

    _attempts.clear()
    monkeypatch.setattr(config, "AUTH_MODE", "accounts")
    monkeypatch.setattr(config, "AUTH_COOKIE_SECURE", False)
    monkeypatch.setattr(config, "MEDIA_ROOT", tmp_path)
    monkeypatch.setattr(config, "SMTP_HOST", "")
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine)

    def override():
        with sessions() as db:
            yield db

    app.dependency_overrides[get_db] = override
    with sessions() as db:
        db.add(Organization(id=INITIAL_ORGANIZATION, name="Fixture club"))
        db.flush()
        db.add_all([Team(id=INITIAL_TEAM, name="Initial"), Team(id="other", name="Other")])
        for uid, team, maintainer, role in [
            ("admin", INITIAL_TEAM, True, "coach"),
            ("other", "other", False, "coach"),
            ("player", INITIAL_TEAM, False, "player"),
            ("ops", None, True, None),
        ]:
            db.add(
                User(
                    id=uid,
                    email=uid + "@example.com",
                    name=uid,
                    password_hash=password_hash("correct password"),
                    disabled=False,
                    is_maintainer=maintainer,
                )
            )
            db.flush()
            if team:
                db.add(OrganizationMembership(organization_id=INITIAL_ORGANIZATION, user_id=uid))
                db.add(Membership(id=uid, user_id=uid, team_id=team, role=role))
        db.add(Game(id="other-game", team_id="other", title="Private", opponent=""))
        db.add(
            Film(
                id="other-film",
                team_id="other",
                title="Private",
                filename="other.mp4",
                content_type="video/mp4",
                size_bytes=5,
                status="original",
                game_id="other-game",
            )
        )
        db.commit()
    with TestClient(app) as client:
        yield client, sessions
    app.dependency_overrides.clear()
    engine.dispose()


def login(c, user="admin"):
    return c.post(
        "/auth/login",
        json={"email": user + "@example.com", "password": "correct password"},
        headers=ORIGIN,
    )


def token(response):
    return urlsplit(response.json()["link"]).fragment.split("=", 1)[1]


def test_membership_tags_permissions_validation_transfer_and_audit(accounts):
    c, sessions = accounts
    path = f"/admin/teams/{INITIAL_TEAM}/members/player/tags"
    payload = {"tags": ["  Captain ", "Defense"], "version": 0, "membership_id": "player"}
    assert c.put(path, json=payload, headers=ORIGIN).status_code == 401
    login(c, "other")
    assert c.put(path, json=payload, headers=ORIGIN).status_code == 403
    assert c.get("/admin/users").status_code == 403
    c.post("/auth/logout", headers=ORIGIN)
    login(c, "player")
    assert c.put(path, json=payload, headers=ORIGIN).status_code == 403
    c.post("/auth/logout", headers=ORIGIN)
    login(c)
    assert (
        c.put("/admin/teams/other/members/player/tags", json=payload, headers=ORIGIN).status_code
        == 404
    )
    for tags in [["x", " X "], [""], ["a,b"], ["x" * 41], ["x"] * 21]:
        assert (
            c.put(
                path, json={"tags": tags, "version": 0, "membership_id": "player"}, headers=ORIGIN
            ).status_code
            == 422
        )
    result = c.put(path, json=payload, headers=ORIGIN)
    assert result.json() == {"tags": ["Captain", "Defense"], "tags_version": 1}
    roster = {u["id"]: u for u in c.get("/admin/users").json()}
    assert roster["player"]["tags"] == ["Captain", "Defense"]
    assert roster["player"]["membership_id"] == "player"
    assert roster["other"]["tags"] == []
    assert (
        c.put(
            path,
            json={"tags": ["wrong"], "version": 1, "membership_id": "replacement"},
            headers=ORIGIN,
        ).status_code
        == 409
    )
    assert (
        c.put(
            path, json={"tags": ["stale"], "version": 0, "membership_id": "player"}, headers=ORIGIN
        ).status_code
        == 409
    )
    assert (
        c.put(
            path,
            json={"tags": ["Captain", "Defense"], "version": 1, "membership_id": "player"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    with sessions() as db:
        events = db.scalars(select(Audit).where(Audit.action == "membership.tags.update")).all()
        assert len(events) == 1
        assert events[0].team_id == INITIAL_TEAM
        assert events[0].details["changes"]["tags"] == {
            "before": [],
            "after": ["Captain", "Defense"],
        }
    assert (
        c.patch("/admin/users/player", json={"team_id": "other"}, headers=ORIGIN).status_code == 200
    )
    roster = {u["id"]: u for u in c.get("/admin/users").json()}
    assert roster["player"]["tags"] == []
    assert roster["player"]["tags_version"] == 2
    assert (
        c.put(
            path, json={"tags": ["old"], "version": 1, "membership_id": "player"}, headers=ORIGIN
        ).status_code
        == 404
    )
    with sessions() as db:
        event = db.scalar(select(Audit).where(Audit.action == "membership.assign"))
        assert event.details["removed_tags"] == ["Captain", "Defense"]


def test_tags_are_bound_to_each_membership(accounts):
    c, sessions = accounts
    with sessions() as db:
        db.add(Membership(id="player-other", user_id="player", team_id="other", role="coach"))
        db.commit()
    login(c)
    first = f"/admin/teams/{INITIAL_TEAM}/members/player/tags"
    second = "/admin/teams/other/members/player/tags"
    assert (
        c.put(
            first, json={"tags": ["One"], "version": 0, "membership_id": "player"}, headers=ORIGIN
        ).status_code
        == 200
    )
    assert (
        c.put(
            second,
            json={"tags": ["Two"], "version": 0, "membership_id": "player-other"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    with sessions() as db:
        assert db.get(Membership, "player").tags == ["One"]
        assert db.get(Membership, "player-other").tags == ["Two"]
    assert (
        c.patch("/admin/users/player", json={"team_id": "other"}, headers=ORIGIN).status_code == 409
    )


def test_replaced_membership_rejects_missing_or_stale_identity(accounts):
    c, sessions = accounts
    login(c)
    path = f"/admin/teams/{INITIAL_TEAM}/members/player/tags"
    with sessions() as db:
        db.delete(db.get(Membership, "player"))
        db.flush()
        db.add(
            Membership(
                id="new-membership",
                user_id="player",
                team_id=INITIAL_TEAM,
                role="player",
                tags=["Current"],
                tags_version=0,
            )
        )
        db.commit()
    base = {"tags": ["Stale"], "version": 0}
    for payload, expected in [
        (base, 422),
        ({**base, "membership_id": None}, 422),
        ({**base, "membership_id": ""}, 422),
        ({**base, "membership_id": "player"}, 409),
    ]:
        assert c.put(path, json=payload, headers=ORIGIN).status_code == expected
    with sessions() as db:
        membership = db.get(Membership, "new-membership")
        assert membership.tags == ["Current"] and membership.tags_version == 0
        assert db.scalars(select(Audit).where(Audit.action == "membership.tags.update")).all() == []
    assert (
        c.put(path, json={**base, "membership_id": "new-membership"}, headers=ORIGIN).status_code
        == 200
    )
    with sessions() as db:
        membership = db.get(Membership, "new-membership")
        assert membership.tags == ["Stale"] and membership.tags_version == 1


def test_auth_csrf_cookie_logout(accounts):
    c, s = accounts
    assert c.get("/api/films").status_code == 401
    assert (
        c.post(
            "/auth/login", json={"email": "admin@example.com", "password": "correct password"}
        ).status_code
        == 403
    )
    result = login(c)
    assert result.status_code == 200
    assert (
        "HttpOnly" in result.headers["set-cookie"]
        and "SameSite=lax" in result.headers["set-cookie"]
    )
    assert c.get("/api/me").json()["is_maintainer"]
    assert (
        c.post(
            "/api/games", json={"title": "X"}, headers={"Origin": "https://evil.test"}
        ).status_code
        == 403
    )
    assert c.post("/auth/logout", headers=ORIGIN).status_code == 200
    assert c.get("/api/me").status_code == 401


def test_excerpt_management_is_limited_to_own_team_coaches(accounts):
    client, _ = accounts
    login(client, "other")
    url = "/api/films/other-film/clips"
    payload = {"title": "Look", "start_seconds": 0, "end_seconds": 2}
    clip = client.post(url, json=payload, headers=ORIGIN).json()
    item = f"{url}/{clip['id']}"
    for user, status in [("admin", 404), ("player", 403)]:
        client.post("/auth/logout", headers=ORIGIN)
        login(client, user)
        assert client.put(item, json=payload, headers=ORIGIN).status_code == status
        assert client.delete(item, headers=ORIGIN).status_code == status


def test_team_isolation_every_route_and_new_ownership(accounts):
    c, s = accounts
    login(c)
    assert c.get("/api/me").json()["team_name"] == "Initial"
    assert c.get("/api/films").json() == []
    assert c.get("/api/games").json() == []
    for path in ["video", "clips", "comments"]:
        assert c.get("/api/films/other-film/" + path).status_code == 404
    for path, payload in [
        ("game", {"game_id": None}),
        ("clips", {"title": "X", "start_seconds": 0, "end_seconds": 2}),
        ("comments", {"body": "X"}),
        ("retry", {}),
    ]:
        assert (
            c.post("/api/films/other-film/" + path, json=payload, headers=ORIGIN).status_code == 404
        )
    assert c.delete("/api/films/other-film", headers=ORIGIN).status_code == 404
    assert (
        c.post(
            "/api/plays/order",
            json={"game_id": "other-game", "film_ids": ["other-film"]},
            headers=ORIGIN,
        ).status_code
        == 404
    )
    assert (
        c.post(
            "/api/plays/order", json={"game_id": None, "film_ids": ["other-film"]}, headers=ORIGIN
        ).status_code
        == 409
    )
    assert (
        c.post(
            "/api/films",
            data={"title": "Bad", "game_id": "other-game"},
            files={"video": ("x.mp4", b"123", "video/mp4")},
            headers=ORIGIN,
        ).status_code
        == 404
    )
    game = c.post("/api/games", json={"title": "Mine"}, headers=ORIGIN).json()
    film = c.post(
        "/api/films",
        data={"title": "Mine"},
        files={"video": ("x.mp4", b"123", "video/mp4")},
        headers=ORIGIN,
    ).json()
    assert (
        c.post(
            "/api/films/" + film["id"] + "/game", json={"game_id": "other-game"}, headers=ORIGIN
        ).status_code
        == 404
    )
    with s() as db:
        assert db.get(Game, game["id"]).team_id == INITIAL_TEAM
        assert db.get(Film, film["id"]).team_id == INITIAL_TEAM
    login(c, "other")
    assert c.get("/api/me").json()["team_name"] == "Other"
    assert [f["id"] for f in c.get("/api/films").json()] == ["other-film"]
    login(c, "ops")
    identity = c.get("/api/me")
    assert identity.status_code == 200
    assert identity.json()["is_maintainer"] and identity.json()["team_name"] is None
    assert c.get("/admin/users").status_code == 200
    assert c.get("/api/films").status_code == 403


def test_invitation_single_use_expiry_cancel_and_secrets(accounts):
    c, s = accounts
    login(c)
    invite = c.post(
        "/admin/invitations", json={"email": "NEW@example.com", "role": "player"}, headers=ORIGIN
    )
    assert invite.status_code == 201
    raw = token(invite)
    with s() as db:
        stored = db.get(AccountToken, invite.json()["id"])
        assert stored.digest == digest(raw) and stored.email == "new@example.com"
    payload = {"token": raw, "name": "New player", "password": "new secure password"}
    assert c.post("/auth/accept-invite", json=payload, headers=ORIGIN).status_code == 200
    with s() as db:
        created = db.scalar(select(User).where(User.email == "new@example.com"))
        events = db.scalars(select(Audit).where(Audit.actor == created.id)).all()
        assert {"users.create", "memberships.create", "invitation.accept"} <= {
            event.action for event in events
        }
        assert all(event.actor_name == "New player" for event in events)
        details = str([event.details for event in events])
        assert (
            raw not in details and digest(raw) not in details and "password" not in details.lower()
        )
    assert c.post("/auth/accept-invite", json=payload, headers=ORIGIN).status_code == 400
    assert c.post("/api/games", json={"title": "No"}, headers=ORIGIN).status_code == 403
    assert c.get("/admin/users").status_code == 403
    login(c)
    revoked = c.post("/admin/invitations", json={"email": "cancel@example.com"}, headers=ORIGIN)
    c.delete("/admin/invitations/" + revoked.json()["id"], headers=ORIGIN)
    assert (
        c.post(
            "/auth/accept-invite", json={**payload, "token": token(revoked)}, headers=ORIGIN
        ).status_code
        == 400
    )
    invalid_legacy = c.post(
        "/admin/invitations", json={"email": "valid@example.com"}, headers=ORIGIN
    )
    with s() as db:
        db.get(AccountToken, invalid_legacy.json()["id"]).email = "bad@legacy"
        db.commit()
    assert (
        c.post(
            "/auth/accept-invite", json={**payload, "token": token(invalid_legacy)}, headers=ORIGIN
        ).status_code
        == 400
    )
    expired = c.post("/admin/invitations", json={"email": "expire@example.com"}, headers=ORIGIN)
    with s() as db:
        db.get(AccountToken, expired.json()["id"]).expires_at = now() - timedelta(seconds=1)
        db.commit()
    assert (
        c.post(
            "/auth/accept-invite", json={**payload, "token": token(expired)}, headers=ORIGIN
        ).status_code
        == 400
    )
    assert raw not in str(c.get("/admin/invitations").json()) + str(c.get("/admin/audit").json())


def test_reset_disable_session_revoke_last_maintainer(accounts):
    c, s = accounts
    login(c)
    reset = c.post("/admin/users/player/reset-password", headers=ORIGIN)
    raw = token(reset)
    assert (
        c.post(
            "/auth/forgot-password", json={"email": "missing@example.com"}, headers=ORIGIN
        ).json()
        == c.post(
            "/auth/forgot-password", json={"email": "player@example.com"}, headers=ORIGIN
        ).json()
    )
    assert (
        c.post(
            "/auth/reset-password",
            json={"token": raw, "password": "replacement password"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    assert (
        c.post(
            "/auth/reset-password",
            json={"token": raw, "password": "replacement password"},
            headers=ORIGIN,
        ).status_code
        == 400
    )
    assert (
        c.patch("/admin/users/ops", json={"is_maintainer": False}, headers=ORIGIN).status_code
        == 200
    )
    assert c.patch("/admin/users/admin", json={"disabled": True}, headers=ORIGIN).status_code == 409
    assert (
        c.patch("/admin/users/player", json={"disabled": True}, headers=ORIGIN).status_code == 200
    )
    assert c.post("/admin/users/admin/revoke-sessions", headers=ORIGIN).status_code == 200
    assert c.get("/api/me").status_code == 401
    assert login(c, "player").status_code == 401
    login(c)
    assert c.get("/admin/diagnostics").status_code == 200
    assert c.delete("/admin/audit").status_code == 405


def test_throttle_and_expired_sessions(accounts):
    c, s = accounts
    login(c)
    with s() as db:
        session = db.scalar(select(LoginSession))
        session.expires_at = now() - timedelta(seconds=1)
        db.commit()
    assert c.get("/api/me").status_code == 401
    for _ in range(10):
        assert (
            c.post(
                "/auth/login",
                json={"email": "admin@example.com", "password": "wrong"},
                headers=ORIGIN,
            ).status_code
            == 401
        )
    assert login(c).status_code == 429


def test_idle_deadline_is_persisted_sliding_and_boundary_enforced(accounts, monkeypatch):
    from app import accounts as account_routes

    c, sessions = accounts
    baseline = now()
    monkeypatch.setattr(account_routes, "now", lambda: baseline)
    assert login(c).status_code == 200
    cookie = c.cookies.get("filmhub_session")
    with sessions() as db:
        session = db.scalar(select(LoginSession))
        absolute_deadline = session.expires_at
        initial_idle_deadline = session.idle_expires_at
    assert initial_idle_deadline.replace(tzinfo=baseline.tzinfo) == baseline + timedelta(minutes=30)

    # Background reads authenticate but never extend the idle deadline.
    monkeypatch.setattr(account_routes, "now", lambda: baseline + timedelta(minutes=5))
    assert c.get("/api/me").status_code == 200
    assert c.get("/auth/session").json() == {"mode": "accounts", "authenticated": True}
    with sessions() as db:
        stored_idle = db.scalar(select(LoginSession)).idle_expires_at
        assert stored_idle == initial_idle_deadline

    assert c.post("/auth/activity").status_code == 403  # CSRF is still required.
    refreshed = c.post("/auth/activity", headers=ORIGIN)
    assert refreshed.status_code == 200
    assert refreshed.json()["idle_expires_at"].startswith(
        (baseline + timedelta(minutes=35)).isoformat()[:19]
    )
    with sessions() as db:
        session = db.scalar(select(LoginSession))
        assert session.expires_at == absolute_deadline
        assert session.idle_expires_at.replace(tzinfo=baseline.tzinfo) == baseline + timedelta(
            minutes=35
        )

    # A new browser client with the persisted cookie gets the same server deadline.
    with TestClient(app) as restarted_browser:
        restarted_browser.cookies.set("filmhub_session", cookie)
        assert restarted_browser.get("/api/me").status_code == 200
        assert restarted_browser.post("/auth/activity", headers=ORIGIN).status_code == 200

    # The deadline is strict: at the boundary, neither activity nor APIs revive it.
    monkeypatch.setattr(account_routes, "now", lambda: baseline + timedelta(minutes=65))
    assert c.post("/auth/activity", headers=ORIGIN).status_code == 401
    assert c.get("/api/me").status_code == 401


def test_secure_cookie_default(accounts, monkeypatch):
    c, s = accounts
    monkeypatch.setattr(config, "AUTH_COOKIE_SECURE", True)
    response = login(c)
    assert "Secure" in response.headers["set-cookie"]


def test_shared_proxy_logins_logout_and_account_failure_limit(accounts):
    c, s = accounts
    # More than the former peer limit of 30, all through the same proxy peer.
    for _ in range(35):
        assert login(c).status_code == 200
        assert c.post("/auth/logout", headers=ORIGIN).status_code == 200
    for _ in range(10):
        assert (
            c.post(
                "/auth/login",
                json={"email": " ADMIN@example.com ", "password": "wrong"},
                headers=ORIGIN,
            ).status_code
            == 401
        )
    assert login(c).status_code == 429
    # Account lockout does not lock another team member behind that proxy.
    assert login(c, "player").status_code == 200
    assert c.post("/auth/logout", headers=ORIGIN).status_code == 200
    assert login(c, "player").status_code == 200
    assert c.post("/auth/logout", headers=ORIGIN).status_code == 200


def test_disabled_user_sessions_reset_and_detailed_audit(accounts):
    c, s = accounts
    assert login(c, "player").status_code == 200
    player_cookie = c.cookies.get("filmhub_session")
    login(c)
    reset = c.post("/admin/users/player/reset-password", headers=ORIGIN)
    assert (
        c.patch(
            "/admin/users/player", json={"disabled": True, "role": "coach"}, headers=ORIGIN
        ).status_code
        == 200
    )
    assert (
        c.post(
            "/auth/reset-password",
            json={"token": token(reset), "password": "replacement password"},
            headers=ORIGIN,
        ).status_code
        == 400
    )
    with TestClient(app) as player:
        player.cookies.set("filmhub_session", player_cookie)
        assert player.get("/api/me").status_code == 401
    assert (
        c.patch("/admin/users/ops", json={"is_maintainer": False}, headers=ORIGIN).status_code
        == 200
    )
    events = c.get("/admin/audit").json()
    assert any(e["action"] == "user.disable" and e["target"] == "player" for e in events)
    assert any(
        e["action"] == "role.change.player.coach"
        and e["target"] == "player"
        and e["team_id"] == INITIAL_TEAM
        for e in events
    )
    assert any(e["action"] == "maintainer.revoke" and e["target"] == "ops" for e in events)
    assert c.post("/auth/logout", headers=ORIGIN).status_code == 200
    login(c)
    assert any(
        e["action"] == "logout" and e["actor"] == "admin" for e in c.get("/admin/audit").json()
    )


def test_film_audit_preserves_person_changes_and_deleted_play(accounts):
    from app import worker

    c, sessions = accounts
    login(c)
    response = c.post(
        "/api/films",
        data={"title": "Final play"},
        files={"video": ("final.mp4", b"footage", "video/mp4")},
        headers=ORIGIN,
    )
    assert response.status_code == 201
    film = response.json()
    url = "/api/films/" + film["id"]
    assert (
        c.patch(
            url, json={"down": 0, "comment": "PAT attempt", "tags": ["PAT"]}, headers=ORIGIN
        ).status_code
        == 200
    )
    assert (
        c.patch(url, json={"down": 0, "comment": " PAT attempt "}, headers=ORIGIN).status_code
        == 200
    )
    assert c.patch(url, json={"comment": "Good decision"}, headers=ORIGIN).status_code == 200
    assert c.delete(url, headers=ORIGIN).status_code == 202
    assert c.delete(url, headers=ORIGIN).status_code == 202
    assert worker.process_next(sessions)
    assert c.get("/api/films").json() == []
    # Snapshot names and play titles remain useful after later account changes/deletion.
    with sessions() as db:
        db.get(User, "admin").name = "Renamed coach"
        db.commit()
    events = [
        e
        for e in c.get("/admin/audit").json()
        if e["target"] == film["id"]
        and e["action"] in {"film.upload", "film.metadata.update", "film.delete"}
    ]
    assert len(events) == 4
    assert all(
        e["actor"] == "admin"
        and e["actor_name"] == "admin"
        and e["team_id"] == INITIAL_TEAM
        and e["created_at"]
        for e in events
    )
    assert all(e["details"]["title"] == "Final play" for e in events)
    uploaded = next(e for e in events if e["action"] == "film.upload")
    assert uploaded["details"]["original_filename"] == "final.mp4"
    assert uploaded["details"]["size_bytes"] == 7
    changes = [e["details"]["changes"] for e in events if e["action"] == "film.metadata.update"]
    assert {"comment": {"before": "PAT attempt", "after": "Good decision"}} in changes
    assert any(
        change["down"] == {"before": None, "after": 0} for change in changes if "down" in change
    )
    deleted = next(e for e in events if e["action"] == "film.delete")
    assert deleted["details"]["status"] == "deletion_requested"
    assert deleted["details"]["size_bytes"] == 7


def test_film_audit_rejected_actions_and_access(accounts):
    c, sessions = accounts
    login(c)
    film = c.post(
        "/api/films",
        data={"title": "Mine"},
        files={"video": ("x.mp4", b"123", "video/mp4")},
        headers=ORIGIN,
    ).json()
    url = "/api/films/" + film["id"]
    assert c.patch(url, json={"down": 9}, headers=ORIGIN).status_code == 422
    assert c.patch("/api/films/other-film", json={"down": 1}, headers=ORIGIN).status_code == 404
    assert c.delete("/api/films/other-film", headers=ORIGIN).status_code == 404
    assert (
        c.post(
            "/api/films",
            data={"title": "Bad"},
            files={"video": ("bad.txt", b"123", "text/plain")},
            headers=ORIGIN,
        ).status_code
        == 415
    )
    login(c, "player")
    assert c.get("/admin/audit").status_code == 403
    assert c.patch(url, json={"down": 1}, headers=ORIGIN).status_code == 403
    assert c.delete(url, headers=ORIGIN).status_code == 403
    assert (
        c.post(
            "/api/films",
            data={"title": "No"},
            files={"video": ("x.mp4", b"123", "video/mp4")},
            headers=ORIGIN,
        ).status_code
        == 403
    )
    login(c, "other")
    assert c.get("/admin/audit").status_code == 403
    with sessions() as db:
        events = db.scalars(select(Audit).where(Audit.action.like("film.%"))).all()
        assert len(events) == 1 and events[0].action == "film.upload"
        assert events[0].actor == "admin" and events[0].target == film["id"]


@pytest.mark.parametrize("operation", ["upload", "metadata", "delete"])
def test_film_operation_rolls_back_if_audit_fails(accounts, monkeypatch, operation):
    import app.main as main
    from app import film_metadata

    c, sessions = accounts
    login(c)
    film = c.post(
        "/api/films",
        data={"title": "Saved"},
        files={"video": ("x.mp4", b"123", "video/mp4")},
        headers=ORIGIN,
    ).json()
    url = "/api/films/" + film["id"]
    audit_module = film_metadata if operation == "metadata" else main
    original_audit = audit_module.audit

    def failed_audit(*args, **kwargs):
        original_audit(*args, **kwargs)
        raise RuntimeError("Audit storage failed")

    monkeypatch.setattr(audit_module, "audit", failed_audit)
    with pytest.raises(RuntimeError, match="Audit storage failed"):
        if operation == "upload":
            c.post(
                "/api/films",
                data={"title": "Rejected"},
                files={"video": ("y.mp4", b"456", "video/mp4")},
                headers=ORIGIN,
            )
        elif operation == "metadata":
            c.patch(url, json={"comment": "Rejected change"}, headers=ORIGIN)
        else:
            c.delete(url, headers=ORIGIN)
    with sessions() as db:
        assert len(db.scalars(select(Audit).where(Audit.action.like("film.%"))).all()) == 1
        assert len(db.scalars(select(Film).where(Film.team_id == INITIAL_TEAM)).all()) == 1
        saved = db.get(Film, film["id"])
        assert saved.comment == "" and saved.status == "queued"
    assert len(list(config.MEDIA_ROOT.glob("*.mp4"))) == 1


def test_metadata_audit_refreshes_previously_loaded_values(accounts):
    c, sessions = accounts
    login(c)
    film = c.post(
        "/api/films",
        data={"title": "Play"},
        files={"video": ("x.mp4", b"123", "video/mp4")},
        headers=ORIGIN,
    ).json()
    url = "/api/films/" + film["id"]
    with sessions() as stale:
        previously_loaded = stale.get(Film, film["id"])
        assert previously_loaded.comment == ""
        with sessions() as other:
            other.get(Film, film["id"]).comment = "Latest saved value"
            other.commit()
        original_override = app.dependency_overrides[get_db]

        def reuse_session():
            yield stale

        app.dependency_overrides[get_db] = reuse_session
        try:
            assert c.patch(url, json={"comment": "New value"}, headers=ORIGIN).status_code == 200
        finally:
            app.dependency_overrides[get_db] = original_override
    with sessions() as db:
        event = db.scalar(select(Audit).where(Audit.action == "film.metadata.update"))
        assert event.details["changes"]["comment"] == {
            "before": "Latest saved value",
            "after": "New value",
        }


def test_smtp_uses_verified_tls_and_generic_failure(monkeypatch):
    import smtplib
    import ssl
    from app.accounts import deliver

    calls = []

    class SMTP:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def starttls(self, *, context):
            assert context.check_hostname
            assert context.verify_mode == ssl.CERT_REQUIRED
            calls.append("verified TLS")

        def send_message(self, message):
            calls.append("sent")

    monkeypatch.setattr(config, "SMTP_HOST", "smtp.example.test")
    monkeypatch.setattr(config, "SMTP_STARTTLS", True)
    monkeypatch.setattr(config, "SMTP_USERNAME", "")
    monkeypatch.setattr(smtplib, "SMTP", SMTP)
    assert deliver("player@example.test", "https://film.example.test/#invite=test", "Invitation")
    assert calls == ["verified TLS", "sent"]

    def failed(*args, **kwargs):
        raise OSError("private upstream detail")

    monkeypatch.setattr(smtplib, "SMTP", failed)
    assert deliver("player@example.test", "https://film.example.test/#reset=test", "Reset") is False


def test_sessions_and_bulk_assignment_team_isolation(accounts):
    c, sessions = accounts
    login(c)
    own = c.post("/api/games", json={}, headers=ORIGIN).json()["id"]
    film = c.post(
        "/api/films",
        data={"title": "Own"},
        files={"video": ("x.mp4", b"123", "video/mp4")},
        headers=ORIGIN,
    ).json()["id"]
    assert (
        c.put("/api/games/other-game", json={"title": "Changed"}, headers=ORIGIN).status_code == 404
    )
    url = "/api/films/assign-session"
    assert (
        c.post(url, json={"game_id": "other-game", "film_ids": [film]}, headers=ORIGIN).status_code
        == 404
    )
    assert (
        c.post(
            url, json={"game_id": own, "film_ids": [film, "other-film"]}, headers=ORIGIN
        ).status_code
        == 404
    )
    with sessions() as db:
        assert db.get(Film, film).game_id is None
        assert db.get(Film, "other-film").game_id == "other-game"
        assert db.get(Game, "other-game").title == "Private"
    login(c, "player")
    assert c.put("/api/games/" + own, json={}, headers=ORIGIN).status_code == 403
    assert c.post(url, json={"game_id": own, "film_ids": [film]}, headers=ORIGIN).status_code == 403


def test_play_metadata_coach_and_team_access(accounts):
    c, sessions = accounts
    login(c)
    assert c.patch("/api/films/other-film", json={"down": 1}, headers=ORIGIN).status_code == 404
    film = c.post(
        "/api/films",
        data={"title": "Mine"},
        files={"video": ("x.mp4", b"123", "video/mp4")},
        headers=ORIGIN,
    ).json()
    url = "/api/films/" + film["id"]
    assert c.patch(url, json={"down": 2, "scout": {"unit": "O"}}, headers=ORIGIN).status_code == 200
    login(c, "player")
    assert c.patch(url, json={"scout": {"unit": "D"}}, headers=ORIGIN).status_code == 403
    assert c.get("/api/films").json()[0]["down"] == 2
    login(c, "other")
    assert c.patch(url, json={"scout": {"receiver": "Other"}}, headers=ORIGIN).status_code == 404
    with sessions() as db:
        assert db.get(Film, film["id"]).scout == {"unit": "O"}
        assert db.get(Film, film["id"]).down == 2
        assert db.get(Film, "other-film").down is None


def test_maintainer_manages_teams_memberships_and_invitations(accounts):
    client, _ = accounts
    login(client)
    teams = "/admin/teams"
    assert client.post(teams, json={"name": "  "}, headers=ORIGIN).status_code == 422
    team = client.post(teams, json={"name": "U18"}, headers=ORIGIN).json()
    assert (
        client.patch(teams + "/" + team["id"], json={"name": "Youth"}, headers=ORIGIN).status_code
        == 200
    )
    assert {**team, "organization_id": INITIAL_ORGANIZATION, "name": "Youth"} in client.get(
        teams
    ).json()
    invite = client.post(
        "/admin/invitations",
        json={"email": "new@example.com", "team_id": team["id"]},
        headers=ORIGIN,
    ).json()
    assert invite["team_id"] == team["id"]
    change = client.patch(
        "/admin/users/player", json={"team_id": team["id"]}, headers=ORIGIN
    ).json()
    assert change["role"] == "player" and change["team_id"] == team["id"]
    client.post("/auth/logout", headers=ORIGIN)
    login(client, "player")
    assert client.get("/api/me").json()["team_name"] == "Youth"
    assert client.get(teams).status_code == 403
    assert client.post(teams, json={"name": "No"}, headers=ORIGIN).status_code == 403
    assert client.get("/api/films/other-film/clips").status_code == 404


@pytest.mark.parametrize("field", ["motion", "season"])
def test_playbook_options_are_team_scoped_and_coach_managed(accounts, field):
    client, _ = accounts
    list_url = "/api/playbook-options" + ("?field=season" if field == "season" else "")
    assert client.get(list_url).status_code == 401
    assert login(client, "admin").status_code == 200
    option = client.post(
        "/api/playbook-options", json={"field": field, "value": "Orbit"}, headers=ORIGIN
    ).json()
    client.post("/auth/logout", headers=ORIGIN)
    login(client, "player")
    assert client.get(list_url).json() == [option]
    assert (
        client.post(
            "/api/playbook-options", json={"field": field, "value": "Shift"}, headers=ORIGIN
        ).status_code
        == 403
    )
    assert client.delete("/api/playbook-options/" + option["id"], headers=ORIGIN).status_code == 403
    client.post("/auth/logout", headers=ORIGIN)
    login(client, "other")
    assert client.get(list_url).json() == []
    assert client.delete("/api/playbook-options/" + option["id"], headers=ORIGIN).status_code == 404


def test_maintainer_creates_email_member_without_invitation(accounts):
    client, sessions = accounts
    payload = {
        "email": "New.Member@Example.com",
        "password": "a secure password",
        "team_id": "other",
        "role": "coach",
    }
    assert client.post("/admin/users", json=payload, headers=ORIGIN).status_code == 401
    for existing in ("player", "other"):
        login(client, existing)
        assert client.post("/admin/users", json=payload, headers=ORIGIN).status_code == 403
        client.post("/auth/logout", headers=ORIGIN)
    login(client)
    assert client.post("/admin/users", json=payload).status_code == 403
    pending = client.post(
        "/admin/invitations", json={"email": payload["email"], "team_id": "other"}, headers=ORIGIN
    )
    assert pending.status_code == 201
    for field, value, status in [
        ("email", "bad name", 422),
        ("email", "broken@example", 422),
        ("email", "@example.com", 422),
        ("email", "broken@@example.com", 422),
        ("email", "broken@example..com", 422),
        ("password", "short", 422),
        ("role", "maintainer", 422),
        ("team_id", "missing", 404),
    ]:
        invalid = {**payload, field: value}
        assert client.post("/admin/users", json=invalid, headers=ORIGIN).status_code == status
    invalid_secret = "short"
    validation = client.post(
        "/admin/users", json={**payload, "password": invalid_secret}, headers=ORIGIN
    )
    assert validation.status_code == 422 and invalid_secret not in validation.text
    created = client.post("/admin/users", json=payload, headers=ORIGIN)
    assert created.status_code == 201
    user = created.json()
    assert user["email"] == "new.member@example.com"
    assert user["name"] == ""
    assert user["first_name"] is user["last_name"] is None
    assert user["team_id"] == "other" and user["role"] == "coach"
    assert not user["is_maintainer"]
    assert client.get("/api/me").json()["is_maintainer"]
    assert client.post("/admin/users", json=payload, headers=ORIGIN).status_code == 409
    assert (
        client.post(
            "/admin/users", json={**payload, "email": "NEW.MEMBER@EXAMPLE.COM"}, headers=ORIGIN
        ).status_code
        == 409
    )
    with sessions() as db:
        stored = db.get(User, user["id"])
        assert stored.name == ""
        assert stored.password_hash != payload["password"]
        assert db.get(AccountToken, pending.json()["id"]).used
        events = db.scalars(select(Audit).where(Audit.action == "user.create")).all()
        assert len(events) == 1
        assert events[0].target == user["id"] and events[0].team_id == "other"
        assert payload["password"] not in str(events[0].details)
    assert (
        client.post(
            "/auth/accept-invite",
            json={"token": token(pending), "name": "New", "password": "another password"},
            headers=ORIGIN,
        ).status_code
        == 400
    )
    client.post("/auth/logout", headers=ORIGIN)
    response = client.post(
        "/auth/login",
        json={"email": "NEW.MEMBER@EXAMPLE.COM", "password": payload["password"]},
        headers=ORIGIN,
    )
    assert response.status_code == 200
    assert response.json()["team_id"] == "other"
    assert response.json()["role"] == "coach"
    assert client.get("/admin/users").status_code == 403


def test_unnamed_member_keeps_login_private_and_can_complete_profile(accounts):
    admin, _ = accounts
    login(admin)
    credentials = {"email": "new.person@example.test", "password": "test member password"}
    created = admin.post(
        "/admin/users", json={**credentials, "team_id": "other", "role": "coach"}, headers=ORIGIN
    ).json()
    uid = created["id"]
    label = "#" + uid[:8].upper()
    members = admin.get(f"/api/organizations/{INITIAL_ORGANIZATION}").json()["members"]
    assert next(m["name"] for m in members if m["id"] == uid) == label
    assert credentials["email"] not in str(members)
    # A maintainer can change another field without creating a fictitious name.
    edited = admin.patch(
        f"/admin/users/{uid}/profile",
        headers=ORIGIN,
        json={
            "expected_actor_id": "admin",
            "expected_name": "",
            "expected_email": credentials["email"],
            "expected_profile": {},
            "jersey_number": "07",
        },
    )
    assert edited.json()["name"] == "" and edited.json()["jersey_number"] == "07"
    with TestClient(app) as member:
        signed_in = member.post("/auth/login", json=credentials, headers=ORIGIN).json()
        assert signed_in["username"] == "" and signed_in["email"] == credentials["email"]
        roster = member.get("/api/team/members").json()
        assert any(person["name"] == label for person in roster)
        assert credentials["email"] not in str(roster)
        comments = "/api/films/other-film/comments"
        first = member.post(comments, json={"body": "Hello"}, headers=ORIGIN)
        assert first.json()["author"] == label
        drawing = member.post(
            "/api/films/other-film/drawings",
            json={
                "time_us": 0,
                "schema_version": 1,
                "shapes": [
                    {
                        "id": "1",
                        "type": "text",
                        "color": "#00ff00",
                        "width": 0.01,
                        "points": [{"x": 0.1, "y": 0.5}],
                        "text": "Watch",
                    }
                ],
            },
            headers=ORIGIN,
        ).json()
        assert drawing["author"] == drawing["shapes"][0]["author"] == label
        changed = member.patch(
            "/api/me",
            json={"email": "changed@example.test", "current_password": credentials["password"]},
            headers=ORIGIN,
        )
        assert changed.json()["username"] == ""
        named = member.patch(
            "/api/me", json={"first_name": "Sam", "last_name": "Lee"}, headers=ORIGIN
        )
        assert named.json()["username"] == "Sam Lee"
        second = member.post(comments, json={"body": "Again"}, headers=ORIGIN)
        assert second.json()["author"] == "Sam Lee"
        assert [row["author"] for row in member.get(comments).json()] == ["Sam Lee", label]


def test_legacy_username_converts_to_email_without_losing_membership(accounts):
    client, sessions = accounts
    with sessions() as db:
        db.add(
            User(
                id="legacy",
                email="oldname",
                name="Member",
                password_hash=password_hash("correct password"),
                disabled=False,
                is_maintainer=False,
            )
        )
        db.flush()
        db.add(
            Membership(
                id="legacy-membership",
                user_id="legacy",
                team_id="other",
                role="player",
                tags=["Captain"],
            )
        )
        db.commit()
    login(client)
    reset = client.post("/admin/users/legacy/reset-password", headers=ORIGIN)
    assert (
        client.put(
            "/admin/users/legacy/email", json={"email": "admin@example.com"}, headers=ORIGIN
        ).status_code
        == 409
    )
    response = client.put(
        "/admin/users/legacy/email", json={"email": "Real@Example.com"}, headers=ORIGIN
    )
    assert response.status_code == 200
    assert response.json()["email"] == "real@example.com"
    assert response.json()["membership_id"] == "legacy-membership"
    assert response.json()["tags"] == ["Captain"]
    assert (
        client.put(
            "/admin/users/legacy/email", json={"email": "other@example.com"}, headers=ORIGIN
        ).status_code
        == 409
    )
    assert (
        client.post(
            "/auth/reset-password",
            json={"token": token(reset), "password": "replacement password"},
            headers=ORIGIN,
        ).status_code
        == 400
    )
    client.post("/auth/logout", headers=ORIGIN)
    assert (
        client.post(
            "/auth/login", json={"email": "oldname", "password": "correct password"}, headers=ORIGIN
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/auth/login",
            json={"email": "real@example.com", "password": "correct password"},
            headers=ORIGIN,
        ).status_code
        == 200
    )


def test_invitation_email_delivery_and_manual_fallback(accounts, monkeypatch):
    client, sessions = accounts
    login(client)
    deliveries = []

    def deliver(email, link, subject):
        deliveries.append((email, link, subject))
        return email == "sent@example.com"

    monkeypatch.setattr("app.accounts.deliver", deliver)
    sent = client.post(
        "/admin/invitations", json={"email": "sent@example.com", "team_id": "other"}, headers=ORIGIN
    )
    assert sent.status_code == 201 and sent.json()["delivered"] is True
    assert deliveries[-1][0] == "sent@example.com"
    assert deliveries[-1][1] == sent.json()["link"]
    fallback = client.post(
        "/admin/invitations",
        json={"email": "manual@example.com", "team_id": "other"},
        headers=ORIGIN,
    )
    assert fallback.status_code == 201 and fallback.json()["delivered"] is False
    accepted = client.post(
        "/auth/accept-invite",
        json={"token": token(sent), "name": "Member", "password": "a secure password"},
        headers=ORIGIN,
    )
    assert accepted.status_code == 200 and accepted.json()["email"] == "sent@example.com"
    assert (
        client.post(
            "/auth/accept-invite",
            json={"token": token(sent), "name": "Member", "password": "a secure password"},
            headers=ORIGIN,
        ).status_code
        == 400
    )


def test_delete_team_transfers_library_members_and_invalidates_invites(accounts):
    client, sessions = accounts
    login(client)
    with sessions() as db:
        db.connection().exec_driver_sql("PRAGMA foreign_keys=ON")
        db.add(PlayPreset(id="preset", team_id="other", unit="O", name="Run", fields={}))
        db.add(PlaybookOption(id="option", team_id="other", field="motion", value="Orbit"))
        db.get(Membership, "other").tags = ["A"]
        db.commit()
    invitation = client.post(
        "/admin/invitations",
        json={"email": "new@example.com", "team_id": "other", "role": "player"},
        headers=ORIGIN,
    ).json()
    assert (
        client.post(
            "/admin/teams/other/delete",
            json={"destination_team_id": "other"},
            headers=ORIGIN,
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/admin/teams/other/delete",
            json={"destination_team_id": "missing"},
            headers=ORIGIN,
        ).status_code
        == 404
    )
    response = client.post(
        "/admin/teams/other/delete",
        json={"destination_team_id": INITIAL_TEAM},
        headers=ORIGIN,
    )
    assert response.status_code == 200
    with sessions() as db:
        assert db.get(Team, "other") is None
        assert db.get(Film, "other-film").team_id == INITIAL_TEAM
        assert db.get(Film, "other-film").filename == "other.mp4"
        assert db.get(Film, "other-film").game_id == "other-game"
        assert db.get(Game, "other-game").team_id == INITIAL_TEAM
        assert db.get(Membership, "other").team_id == INITIAL_TEAM
        assert db.get(Membership, "other").role == "coach"
        assert db.get(Membership, "other").tags == ["A"]
        assert db.get(PlayPreset, "preset").team_id == INITIAL_TEAM
        assert db.get(PlaybookOption, "option").team_id == INITIAL_TEAM
        assert db.get(AccountToken, invitation["id"]) is None
        event = db.scalar(select(Audit).where(Audit.action == "team.delete"))
        assert event.target == "other" and event.team_id == "other"
        assert event.details["destination_team_id"] == INITIAL_TEAM
    client.post("/auth/logout", headers=ORIGIN)
    assert login(client, "other").status_code == 200
    assert client.get("/api/me").json()["team_id"] == INITIAL_TEAM
    assert (
        client.post(
            "/admin/teams/other/delete",
            json={"destination_team_id": INITIAL_TEAM},
            headers=ORIGIN,
        ).status_code
        == 403
    )


def test_delete_team_merges_matching_playbook_choices(accounts):
    client, sessions = accounts
    login(client)
    with sessions() as db:
        db.add(PlaybookOption(id="a", team_id="other", field="motion", value="Orbit"))
        db.add(PlaybookOption(id="b", team_id=INITIAL_TEAM, field="motion", value="orbit"))
        db.commit()
    response = client.post(
        "/admin/teams/other/delete",
        json={"destination_team_id": INITIAL_TEAM},
        headers=ORIGIN,
    )
    assert response.status_code == 200
    with sessions() as db:
        assert db.get(Team, "other") is None
        assert db.get(PlaybookOption, "a") is None
        assert db.get(PlaybookOption, "b").team_id == INITIAL_TEAM


def test_initial_team_can_transfer_and_default_account_operations_continue(accounts):
    client, sessions = accounts
    login(client)
    response = client.post(
        f"/admin/teams/{INITIAL_TEAM}/delete",
        json={"destination_team_id": "other"},
        headers=ORIGIN,
    )
    assert response.status_code == 200
    assert client.get("/api/me").json()["team_id"] == "other"
    assert client.post("/admin/users/player/reset-password", headers=ORIGIN).status_code == 200
    assert (
        client.post("/admin/invitations", json={"email": "new@example.com"}, headers=ORIGIN).json()[
            "team_id"
        ]
        == "other"
    )
    assert (
        client.post(
            "/admin/teams/other/delete", json={"destination_team_id": "other"}, headers=ORIGIN
        ).status_code
        == 422
    )
    with sessions() as db:
        assert db.get(Team, INITIAL_TEAM) is None
        assert db.get(Membership, "admin").team_id == "other"


def test_manager_team_account_creation_and_invitation_are_team_scoped(accounts, monkeypatch):
    client, sessions = accounts
    with sessions.begin() as db:
        db.add(OrganizationAdmin(organization_id=INITIAL_ORGANIZATION, user_id="other"))
    monkeypatch.setattr("app.accounts.deliver", lambda *args: False)
    login(client, "other")
    payload = {
        "email": "member@example.com",
        "password": "a secure password",
        "team_id": "other",
        "role": "coach",
    }
    assert client.post("/api/team/members", json=payload).status_code == 403
    assert (
        client.post(
            "/api/team/invitations", json={"email": "invite@example.com", "team_id": "other"}
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/team/members", json={**payload, "role": "maintainer"}, headers=ORIGIN
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/team/members", json={**payload, "team_id": INITIAL_TEAM}, headers=ORIGIN
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/team/invitations",
            json={"email": "invite@example.com", "team_id": INITIAL_TEAM},
            headers=ORIGIN,
        ).status_code
        == 403
    )
    assert client.get("/admin/users").status_code == 403
    assert client.get("/admin/audit").status_code == 403
    assert (
        client.post(
            "/api/team/members", json={**payload, "email": "player@example.com"}, headers=ORIGIN
        ).status_code
        == 409
    )
    created = client.post(
        "/api/team/members", json={**payload, "is_maintainer": True}, headers=ORIGIN
    )
    assert created.status_code == 201
    assert created.json()["team_id"] == "other" and created.json()["role"] == "coach"
    assert created.json()["is_maintainer"] is False
    assert created.json()["name"] == ""
    assert client.get("/api/me").json()["username"] == "other"
    invitation = client.post(
        "/api/team/invitations",
        json={"email": "invite@example.com", "team_id": "other", "role": "player"},
        headers=ORIGIN,
    )
    assert invitation.status_code == 201 and invitation.json()["delivered"] is False
    assert invitation.json()["team_id"] == "other"
    client.post("/auth/logout", headers=ORIGIN)
    assert (
        client.post(
            "/auth/login",
            json={"email": payload["email"], "password": payload["password"]},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    assert client.get("/api/me").json()["team_id"] == "other"
    client.post("/auth/logout", headers=ORIGIN)
    assert (
        client.post(
            "/auth/accept-invite",
            json={"token": token(invitation), "name": "Invited", "password": "a secure password"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    assert client.get("/api/me").json()["team_id"] == "other"
    assert client.post("/api/team/members", json=payload, headers=ORIGIN).status_code == 403
    assert (
        client.post(
            "/api/team/invitations",
            json={"email": "another@example.com", "team_id": "other"},
            headers=ORIGIN,
        ).status_code
        == 403
    )


def test_manager_invites_never_cancel_other_teams_invites(accounts, monkeypatch):
    client, sessions = accounts
    with sessions.begin() as db:
        db.add(OrganizationAdmin(organization_id=INITIAL_ORGANIZATION, user_id="other"))
    monkeypatch.setattr("app.accounts.deliver", lambda *args: False)
    login(client)
    first = client.post(
        "/admin/invitations",
        json={"email": "shared@example.com", "team_id": INITIAL_TEAM},
        headers=ORIGIN,
    )
    expired = client.post(
        "/admin/invitations",
        json={"email": "expired@example.com", "team_id": INITIAL_TEAM},
        headers=ORIGIN,
    )
    with sessions() as db:
        db.get(AccountToken, expired.json()["id"]).expires_at = now() - timedelta(seconds=1)
        db.commit()
    client.post("/auth/logout", headers=ORIGIN)
    login(client, "other")
    expired_creation = client.post(
        "/api/team/members",
        json={"email": "expired@example.com", "password": "a secure password", "team_id": "other"},
        headers=ORIGIN,
    )
    assert expired_creation.status_code == 201
    second = client.post(
        "/api/team/invitations",
        json={"email": "shared@example.com", "team_id": "other"},
        headers=ORIGIN,
    )
    assert second.status_code == 201
    with sessions() as db:
        assert db.get(AccountToken, first.json()["id"]).used is False
        assert db.get(AccountToken, second.json()["id"]).used is False
    assert (
        client.post(
            "/api/team/members",
            json={
                "email": "shared@example.com",
                "password": "a secure password",
                "team_id": "other",
                "role": "player",
            },
            headers=ORIGIN,
        ).status_code
        == 409
    )
    assert client.get("/api/team/invitations").status_code == 405
    assert (
        client.delete("/admin/invitations/" + first.json()["id"], headers=ORIGIN).status_code == 403
    )
    assert (
        client.delete("/api/team/invitations/" + first.json()["id"], headers=ORIGIN).status_code
        == 404
    )
    client.post("/auth/logout", headers=ORIGIN)
    assert (
        client.post(
            "/auth/accept-invite",
            json={"token": token(first), "name": "Member", "password": "a secure password"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    assert client.get("/api/me").json()["team_id"] == INITIAL_TEAM
    monkeypatch.setattr(config, "AUTH_MODE", "development")
    assert (
        client.post(
            "/api/team/invitations",
            json={"email": "dev@example.com", "team_id": INITIAL_TEAM},
            headers=ORIGIN,
        ).status_code
        == 403
    )


def test_audit_captures_transactional_team_changes(accounts):
    c, sessions = accounts
    assert login(c).status_code == 200
    game = c.post("/api/games", json={"title": "First", "week": 2}, headers=ORIGIN).json()
    assert (
        c.put(
            "/api/games/" + game["id"], json={"title": "Second", "week": 3}, headers=ORIGIN
        ).status_code
        == 200
    )
    option = c.post(
        "/api/playbook-options", json={"field": "result", "value": "Catch"}, headers=ORIGIN
    ).json()
    assert c.delete("/api/playbook-options/" + option["id"], headers=ORIGIN).status_code == 204
    with sessions() as db:
        events = db.scalars(select(Audit).where(Audit.target.in_([game["id"], option["id"]]))).all()
        by_action = {e.action: e for e in events}
        assert by_action["games.create"].target == game["id"]
        assert by_action["games.create"].details["changes"]["week"] == {"before": None, "after": 2}
        assert by_action["games.update"].details["changes"]["week"] == {"before": 2, "after": 3}
        assert by_action["games.update"].details["changes"]["title"] == {
            "before": "First",
            "after": "Second",
        }
        assert by_action["playbook_options.delete"].details["changes"]["value"]["before"] == "Catch"
        assert all(
            e.actor == "admin"
            and e.actor_name == "admin"
            and e.team_id == INITIAL_TEAM
            and e.created_at
            for e in events
        )


def test_session_season_canonicalization_records_only_the_final_values(accounts):
    client, sessions = accounts
    login(client)
    for value in ("FLAM 26/27", "FLAM 27/28"):
        response = client.post(
            "/api/playbook-options", json={"field": "season", "value": value}, headers=ORIGIN
        )
        assert response.status_code == 200
    game = client.post(
        "/api/games", json={"title": "Final", "season": "flam 26/27"}, headers=ORIGIN
    ).json()
    assert game["season"] == "FLAM 26/27"
    edited = client.put(
        "/api/games/" + game["id"], json={**game, "season": "Flam 27/28"}, headers=ORIGIN
    ).json()
    assert edited["season"] == "FLAM 27/28"
    with sessions() as db:
        events = db.scalars(
            select(Audit).where(Audit.target == game["id"]).order_by(Audit.action)
        ).all()
        assert [(event.action, event.details["changes"]["season"]) for event in events] == [
            ("games.create", {"before": None, "after": "FLAM 26/27"}),
            ("games.update", {"before": "FLAM 26/27", "after": "FLAM 27/28"}),
        ]


def test_audit_records_roll_back_with_changes(accounts):
    from app.accounts import Identity
    from app.main import ensure_choice

    c, sessions = accounts
    with sessions() as db:
        db.info["audit_identity"] = Identity(
            username="admin", role="coach", mode="accounts", user_id="admin", team_id=INITIAL_TEAM
        )
        db.info["team_id"] = INITIAL_TEAM
        choice_id = ensure_choice(db, "season", "Discarded").id
        db.add(Game(id="rollback-test", title="Discarded"))
        db.flush()
        db.rollback()
    with sessions() as db:
        assert db.get(PlaybookOption, choice_id) is None
        assert db.scalar(select(Audit).where(Audit.target == choice_id)) is None
        assert db.get(Game, "rollback-test") is None
        assert db.scalar(select(Audit).where(Audit.target == "rollback-test")) is None


def test_audit_captures_expired_attribute_before_value(accounts):
    from app.accounts import Identity

    _, sessions = accounts
    with sessions() as db:
        db.info["audit_identity"] = Identity(
            username="admin", role="coach", mode="accounts", user_id="admin", team_id=INITIAL_TEAM
        )
        db.info["team_id"] = INITIAL_TEAM
        game = Game(id="expired-game", title="Original")
        db.add(game)
        db.commit()
        game.title = "Updated"
        db.commit()
        event = db.scalar(
            select(Audit).where(Audit.target == "expired-game", Audit.action == "games.update")
        )
        assert event.details["changes"]["title"] == {"before": "Original", "after": "Updated"}


def test_bootstrap_cli_audits_creation_without_credentials(tmp_path):
    import os
    import subprocess
    import sys

    path = tmp_path / "bootstrap.db"
    url = f"sqlite:///{path}"
    engine = create_engine(url)
    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine)() as db:
        db.add(Organization(id=INITIAL_ORGANIZATION, name="Fixture club"))
        db.add(Team(id=INITIAL_TEAM, name="Initial"))
        db.commit()
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "app.accounts",
            "bootstrap",
            "--email",
            "boot@example.com",
            "--name",
            "Bootstrap",
        ],
        input="long secret password\n",
        text=True,
        capture_output=True,
        env={**os.environ, "DATABASE_URL": url},
    )
    assert result.returncode == 0, result.stderr
    with sessionmaker(bind=engine)() as db:
        user = db.scalar(select(User).where(User.email == "boot@example.com"))
        events = db.scalars(select(Audit).where(Audit.actor == user.id)).all()
        assert {"users.create", "maintainer.bootstrap"} == {e.action for e in events}
        assert user.is_maintainer and user.default_team_id is None
        assert db.scalar(select(Membership).filter_by(user_id=user.id)) is None
        assert all(e.team_id is None and e.organization_id is None for e in events)
        assert all(e.actor_name == "Bootstrap" for e in events)
        assert "password" not in str([e.details for e in events]).lower()
        assert user.password_hash not in str([e.details for e in events])
    engine.dispose()


def test_profile_login_change_preserves_identity_and_revokes_other_access(accounts):
    client, sessions = accounts
    login(client)
    reset = client.post("/admin/users/player/reset-password", headers=ORIGIN)
    assert reset.status_code == 200
    with sessions.begin() as db:
        db.add(ProfileAvatar(account_id="player", version="photo", image=b"fixture"))
        db.add(
            AccountToken(
                id="new-address-reset",
                digest=digest("stale-link"),
                kind="reset",
                email="new@example.test",
                team_id=INITIAL_TEAM,
                role="player",
                expires_at=now() + timedelta(hours=1),
            )
        )
    login(client, "player")
    previous = client.get("/api/me").json()
    with TestClient(app) as other:
        assert login(other, "player").status_code == 200
        update = {
            "name": "  New Name ",
            "email": " New@Example.Test ",
            "current_password": "correct password",
            "expected_user_id": "player",
        }
        result = client.patch("/api/me", json=update, headers=ORIGIN)
        assert result.status_code == 200
        assert result.json() == {
            **previous,
            "email": "new@example.test",
            "username": "New Name",
            "avatar_version": "photo",
        }
        assert client.get("/api/me").json() == result.json()
        assert other.get("/api/me").status_code == 401
        assert login(other, "player").status_code == 401
        assert (
            other.post(
                "/auth/login",
                json={"email": "NEW@example.test", "password": "correct password"},
                headers=ORIGIN,
            ).status_code
            == 200
        )
    for secret in [token(reset), "stale-link"]:
        assert (
            client.post(
                "/auth/reset-password",
                json={"token": secret, "password": "new dummy password"},
                headers=ORIGIN,
            ).status_code
            == 400
        )
    with sessions() as db:
        event = db.scalar(
            select(Audit).where(Audit.action == "users.update", Audit.actor == "player")
        )
        assert set(event.details["changes"]) == {"email", "name"}
        assert "correct password" not in str(event.details)
        assert db.get(Membership, "player").team_id == INITIAL_TEAM


def test_profile_rejects_bad_requests_without_mutation(accounts, monkeypatch):
    client, sessions = accounts
    path = "/api/me"
    assert client.patch(path, json={"name": "Test"}, headers=ORIGIN).status_code == 401
    login(client)
    invited = client.post(
        "/admin/invitations",
        json={"email": "invited@example.com", "team_id": "other"},
        headers=ORIGIN,
    )
    assert invited.status_code == 201
    login(client, "player")
    original = client.get(path).json()
    update = {
        "name": "Changed",
        "email": "new@example.test",
        "current_password": "correct password",
    }
    assert client.patch(path, json=update).status_code == 403
    for invalid, status in [
        ({}, 422),
        ({"name": "   "}, 422),
        ({"name": "X" * 121}, 422),
        ({"name": "A\nB"}, 422),
        ({"name": None}, 422),
        ({"name": "Changed", "role": "coach"}, 422),
        ({"email": "not-a-login"}, 422),
        ({"email": "a..b@example.com"}, 422),
        ({"email": "new@example.test"}, 400),
        ({**update, "current_password": "wrong"}, 400),
        ({**update, "current_password": "x" * 1025}, 422),
        ({**update, "expected_user_id": "admin"}, 409),
        ({**update, "email": "OTHER@EXAMPLE.COM"}, 409),
        ({**update, "email": "Invited@example.com"}, 409),
    ]:
        result = client.patch(path, json=invalid, headers=ORIGIN)
        assert result.status_code == status
        assert "correct password" not in result.text and "xxxx" not in result.text
    assert client.get(path).json() == original
    with sessions() as db:
        assert not db.get(AccountToken, invited.json()["id"]).used
        assert not db.scalar(select(Audit).where(Audit.action == "users.update"))
    for mode in ["proxy", "development"]:
        monkeypatch.setattr(config, "AUTH_MODE", mode)
        assert client.patch(path, json=update, headers=ORIGIN).status_code == 404


def test_profile_name_change_preserves_legacy_login_and_no_team_access(accounts):
    client, sessions = accounts
    with sessions.begin() as db:
        db.get(User, "ops").email = "legacy-user"
    credentials = {"email": "legacy-user", "password": "correct password"}
    assert client.post("/auth/login", json=credentials, headers=ORIGIN).status_code == 200
    reset = client.post("/admin/users/ops/reset-password", headers=ORIGIN)
    with TestClient(app) as other:
        assert other.post("/auth/login", json=credentials, headers=ORIGIN).status_code == 200
        result = client.patch("/api/me", json={"name": "  Anna Müller  "}, headers=ORIGIN)
        assert result.status_code == 200
        assert result.json()["username"] == "Anna Müller"
        assert result.json()["email"] == "legacy-user"
        assert result.json()["team_id"] is None and result.json()["is_maintainer"]
        assert other.get("/api/me").json() == result.json()
        assert (
            other.post(
                "/auth/reset-password",
                json={"token": token(reset), "password": "another dummy password"},
                headers=ORIGIN,
            ).status_code
            == 200
        )


def test_profile_and_password_change_share_reauthentication_limit(accounts):
    client, _ = accounts
    login(client, "player")
    for _ in range(10):
        assert (
            client.patch(
                "/api/me",
                json={"email": "new@example.test", "current_password": "bad"},
                headers=ORIGIN,
            ).status_code
            == 400
        )
    assert (
        client.patch(
            "/api/me", json={"email": "new@example.test", "current_password": "bad"}, headers=ORIGIN
        ).status_code
        == 429
    )
    assert (
        client.post(
            "/auth/change-password",
            json={"current_password": "bad", "password": "new dummy password"},
            headers=ORIGIN,
        ).status_code
        == 429
    )


def test_profile_change_cannot_issue_reset_to_released_address(accounts, monkeypatch):
    from app import accounts as auth

    client, sessions = accounts
    login(client)
    monkeypatch.setattr(config, "SMTP_HOST", "fixture.invalid")
    delivered = []
    monkeypatch.setattr(auth, "deliver", lambda *args: delivered.append(args))
    original_lock = auth.lock_registration_emails

    def race(db, *emails):
        # Simulate another transaction winning the claim after the initial lookup.
        with sessions.begin() as other:
            account = other.get(User, "player")
            account.email = "updated@example.test"
        original_lock(db, *emails)

    monkeypatch.setattr(auth, "lock_registration_emails", race)
    response = client.post(
        "/auth/forgot-password", json={"email": "player@example.com"}, headers=ORIGIN
    )
    assert response.status_code == 200
    assert not delivered
    with sessions() as db:
        assert not db.scalar(select(AccountToken).where(AccountToken.kind == "reset"))


def test_change_password_verifies_current_revokes_other_sessions_and_audits(accounts):
    c, sessions = accounts
    assert login(c).status_code == 200
    with sessions() as db:
        db.add(
            LoginSession(
                digest=digest("other-session"),
                user_id="admin",
                expires_at=now() + timedelta(days=1),
                idle_expires_at=now() + timedelta(hours=1),
            )
        )
        db.add(
            AccountToken(
                id="pending-reset",
                digest=digest("reset-secret"),
                kind="reset",
                email="admin@example.com",
                team_id=INITIAL_TEAM,
                role="coach",
                expires_at=now() + timedelta(hours=1),
                used=False,
            )
        )
        db.commit()
    endpoint = "/auth/change-password"
    assert (
        c.post(
            endpoint,
            json={"current_password": "wrong", "password": "new secure password"},
            headers=ORIGIN,
        ).status_code
        == 400
    )
    assert (
        c.post(
            endpoint,
            json={"current_password": "correct password", "password": "short"},
            headers=ORIGIN,
        ).status_code
        == 422
    )
    assert (
        c.post(
            endpoint,
            json={"current_password": "correct password", "password": "new secure password"},
            headers={"Origin": "https://evil.example"},
        ).status_code
        == 403
    )
    assert (
        c.post(
            endpoint,
            json={"current_password": "correct password", "password": "new secure password"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    assert c.get("/api/me").status_code == 200
    with sessions() as db:
        assert db.get(LoginSession, digest("other-session")) is None
        assert db.get(AccountToken, "pending-reset").used is True
        event = db.scalar(select(Audit).where(Audit.action == "password.change"))
        assert event.actor == "admin" and event.actor_name == "admin" and event.target == "admin"
        assert not event.details
    assert login(c).status_code == 401
    assert (
        c.post(
            "/auth/login",
            json={"email": "admin@example.com", "password": "new secure password"},
            headers=ORIGIN,
        ).status_code
        == 200
    )


def test_deleting_film_rejects_discussion_and_excerpt_writes_without_auditing_them(accounts):
    client, sessions = accounts
    assert login(client).status_code == 200
    film = client.post(
        "/api/films",
        data={"title": "Play 1"},
        files={"video": ("play.mp4", b"fixture", "video/mp4")},
        headers=ORIGIN,
    ).json()
    path = "/api/films/" + film["id"]
    clips = path + "/clips"
    comments = path + "/comments"
    excerpt = {"title": "Release", "start_seconds": 0, "end_seconds": 2}
    clip = client.post(clips, json=excerpt, headers=ORIGIN).json()
    assert login(client, "player").status_code == 200
    comment = client.post(comments, json={"body": "Which read?"}, headers=ORIGIN).json()
    assert comment["can_delete"]
    assert login(client).status_code == 200
    assert client.delete(path, headers=ORIGIN).status_code == 202

    clip_path = f"{clips}/{clip['id']}"
    comment_path = f"{comments}/{comment['id']}"
    assert client.post(clips, json=excerpt, headers=ORIGIN).status_code == 409
    assert (
        client.put(clip_path, json={**excerpt, "title": "Changed"}, headers=ORIGIN).status_code
        == 409
    )
    assert client.delete(clip_path, headers=ORIGIN).status_code == 409
    assert login(client, "player").status_code == 200
    assert client.post(clips, json=excerpt, headers=ORIGIN).status_code == 403
    response = client.post(comments, json={"body": "Late feedback"}, headers=ORIGIN)
    assert response.status_code == 409
    assert response.json()["detail"] == "Film is being deleted."
    assert client.delete(comment_path, headers=ORIGIN).status_code == 409
    assert client.get(comments).json() == [comment]
    assert client.get(clips).json() == [clip]

    assert login(client, "other").status_code == 200
    assert client.post(clips, json=excerpt, headers=ORIGIN).status_code == 404
    assert client.post(comments, json={"body": "Private?"}, headers=ORIGIN).status_code == 404
    assert client.delete(comment_path, headers=ORIGIN).status_code == 404
    assert client.delete(clip_path, headers=ORIGIN).status_code == 404
    with sessions() as db:
        events = db.scalars(
            select(Audit).where(Audit.action.like("comments.%") | Audit.action.like("clips.%"))
        )
        assert sorted((event.action, event.target) for event in events) == [
            ("clips.create", clip["id"]),
            ("comments.create", comment["id"]),
        ]


def test_team_comments_record_real_author_and_audit(accounts):
    c, sessions = accounts
    assert login(c, "other").status_code == 200
    url = "/api/films/other-film/comments"
    first = c.post(url, json={"body": "First", "author": "forged"}, headers=ORIGIN)
    second = c.post(url, json={"body": "Second"}, headers=ORIGIN)
    assert first.status_code == second.status_code == 201
    assert first.json()["author"] == "other"
    assert [row["body"] for row in c.get(url).json()] == ["Second", "First"]
    with sessions() as db:
        event = db.scalar(
            select(Audit).where(
                Audit.target == first.json()["id"], Audit.action == "comments.create"
            )
        )
        assert event.actor == "other" and event.actor_name == "other" and event.team_id == "other"
        assert event.details["changes"]["body"]["after"] == "First"
    c.post("/auth/logout", headers=ORIGIN)
    login(c, "admin")
    assert c.get(url).status_code == 404
    assert c.post(url, json={"body": "Not allowed"}, headers=ORIGIN).status_code == 404


def test_comments_have_stable_order_for_identical_timestamps(accounts):
    from app.models import Comment

    c, sessions = accounts
    login(c, "other")
    timestamp = now()
    with sessions.begin() as db:
        for key in ["a", "c", "b"]:
            db.add(
                Comment(
                    id=key, film_id="other-film", author="Coach", body=key, created_at=timestamp
                )
            )
    for _ in range(2):
        rows = c.get("/api/films/other-film/comments").json()
        assert [row["id"] for row in rows] == ["c", "b", "a"]


def test_comment_delete_uses_account_identity_and_team_scope(accounts):
    from app.models import Comment

    c, sessions = accounts
    with sessions() as db:
        db.add(
            Film(
                id="film",
                team_id=INITIAL_TEAM,
                title="Team",
                filename="x.mp4",
                content_type="video/mp4",
                size_bytes=1,
                status="original",
            )
        )
        db.add(
            User(
                id="same-name",
                email="same@example.com",
                name="player",
                password_hash=password_hash("correct password"),
                disabled=False,
                is_maintainer=False,
            )
        )
        db.add(
            Membership(id="same-member", user_id="same-name", team_id=INITIAL_TEAM, role="player")
        )
        db.add(
            User(
                id="maint-player",
                email="maint@example.com",
                name="Maintainer",
                password_hash=password_hash("correct password"),
                disabled=False,
                is_maintainer=True,
            )
        )
        db.add(
            Membership(
                id="maint-member", user_id="maint-player", team_id=INITIAL_TEAM, role="player"
            )
        )
        db.add(Comment(id="legacy", film_id="film", author="player", body="old"))
        db.commit()

    login(c, "player")
    url = "/api/films/film/comments"
    created = c.post(url, json={"body": "mine"}, headers=ORIGIN)
    assert created.status_code == 201 and created.json()["can_delete"]
    comment_id = created.json()["id"]
    mine, legacy = c.get(url).json()
    assert mine == created.json()
    assert legacy["id"] == "legacy" and legacy["can_delete"] is False
    assert c.delete(url + "/legacy", headers=ORIGIN).status_code == 403

    c.post("/auth/logout", headers=ORIGIN)
    c.post(
        "/auth/login",
        json={"email": "same@example.com", "password": "correct password"},
        headers=ORIGIN,
    )
    assert not next(item for item in c.get(url).json() if item["id"] == comment_id)["can_delete"]
    assert c.delete(url + "/" + comment_id, headers=ORIGIN).status_code == 403
    assert (
        c.delete("/api/films/other-film/comments/" + comment_id, headers=ORIGIN).status_code == 404
    )

    c.post("/auth/logout", headers=ORIGIN)
    login(c, "other")
    assert c.get(url).status_code == 404
    assert c.delete(url + "/" + comment_id, headers=ORIGIN).status_code == 404

    c.post("/auth/logout", headers=ORIGIN)
    c.post(
        "/auth/login",
        json={"email": "maint@example.com", "password": "correct password"},
        headers=ORIGIN,
    )
    assert c.delete(url + "/legacy", headers=ORIGIN).status_code == 403

    c.post("/auth/logout", headers=ORIGIN)
    login(c, "player")
    assert c.delete(url + "/" + comment_id, headers=ORIGIN).status_code == 204
    assert c.delete(url + "/" + comment_id, headers=ORIGIN).status_code == 404

    own = c.post(url, json={"body": "coach may remove"}, headers=ORIGIN).json()
    c.post("/auth/logout", headers=ORIGIN)
    login(c, "admin")
    assert c.delete(url + "/" + own["id"], headers=ORIGIN).status_code == 204


def test_maintainer_profile_requires_access_fresh_identity_and_private_validation(accounts):
    client, sessions = accounts
    url = "/admin/users/player/profile"
    fields = {
        "expected_actor_id": "admin",
        "expected_name": "player",
        "expected_email": "player@example.com",
        "name": "  New Name  ",
    }

    def edit(**changes):
        return client.patch(url, json={**fields, **changes}, headers=ORIGIN)

    assert edit().status_code == 401
    for role in ["player", "other"]:
        login(client, role)
        assert edit().status_code == 403
    login(client)
    assert client.patch(url, json=fields).status_code == 403
    for invalid in [
        {"is_maintainer": True},
        {"name": "   "},
        {"name": "Member\nName"},
        {"name": "a" * 121},
        {"new_password": "too short"},
        {"email": "invalid"},
    ]:
        response = edit(**invalid, current_password="not exposed")
        assert response.status_code == 422 and "not exposed" not in response.text
    for stale in [
        {"expected_actor_id": "ops"},
        {"expected_email": "stale@example.com"},
        {"expected_name": "Stale"},
    ]:
        assert edit(**stale).status_code == 409
    assert edit(email="changed@example.com").status_code == 400
    assert (
        edit(new_password="another securely long password", current_password="wrong").status_code
        == 400
    )
    assert edit(email="OPS@example.com", current_password="correct password").status_code == 409
    assert client.post(
        "/admin/invitations",
        json={"email": "invited@example.com", "team_id": INITIAL_TEAM},
        headers=ORIGIN,
    ).is_success
    assert edit(email="Invited@example.com", current_password="correct password").status_code == 409
    with sessions() as db:
        target = db.get(User, "player")
        assert (target.name, target.email, target.is_maintainer) == (
            "player",
            "player@example.com",
            False,
        )

    with TestClient(app) as player:
        login(player, "player")
        assert edit().json()["name"] == "New Name"
        assert player.get("/api/me").json()["username"] == "New Name"
        assert edit().status_code == 409


def test_maintainer_changes_login_and_password_atomically_and_revokes_old_access(accounts):
    client, sessions = accounts
    login(client)
    with TestClient(app) as member:
        login(member, "player")
        reset = token(client.post("/admin/users/player/reset-password", headers=ORIGIN))
        new_password = "member's private password"
        fields = {
            "expected_actor_id": "admin",
            "expected_name": "player",
            "expected_email": "player@example.com",
            "email": "  Receiver@Example.com ",
            "name": "Receiver",
            "current_password": "correct password",
            "new_password": new_password,
        }
        response = client.patch("/admin/users/player/profile", json=fields, headers=ORIGIN)
        assert response.status_code == 200
        assert response.json()["name"] == "Receiver"
        assert response.json()["email"] == "receiver@example.com"
        assert "password" not in response.text
        assert member.get("/api/me").status_code == 401
        assert client.get("/api/me").status_code == 200
        assert (
            member.post(
                "/auth/reset-password",
                json={"token": reset, "password": "unusable password"},
                headers=ORIGIN,
            ).status_code
            == 400
        )
        assert login(member, "player").status_code == 401
        assert login(member, "receiver").status_code == 401
        assert (
            member.post(
                "/auth/login",
                json={"email": "receiver@example.com", "password": new_password},
                headers=ORIGIN,
            ).status_code
            == 200
        )
    with sessions() as db:
        target = db.get(User, "player")
        audit = db.scalars(select(Audit).filter_by(actor="admin", target="player")).all()
        assert {event.action for event in audit} >= {"users.update", "user.password.change"}
        for event in audit:
            assert all(
                value not in str(event.details)
                for value in [target.password_hash, new_password, fields["current_password"], reset]
            )
        assert db.get(Membership, "player").role == "player"


def test_maintainer_self_edit_verifies_own_password_and_keeps_only_current_session(accounts):
    client, sessions = accounts
    with sessions.begin() as db:
        db.get(User, "admin").password_hash = password_hash("different admin password")

    def admin_login(c):
        return c.post(
            "/auth/login",
            json={"email": "admin@example.com", "password": "different admin password"},
            headers=ORIGIN,
        )

    assert admin_login(client).status_code == 200
    changes = {
        "expected_actor_id": "admin",
        "expected_name": "player",
        "expected_email": "player@example.com",
        "new_password": "replaced secret",
    }
    for password, expected in [("correct password", 400), ("different admin password", 200)]:
        response = client.patch(
            "/admin/users/player/profile",
            json={**changes, "current_password": password},
            headers=ORIGIN,
        )
        assert response.status_code == expected
    with TestClient(app) as other:
        assert admin_login(other).status_code == 200
        response = client.patch(
            "/admin/users/admin/profile",
            json={
                **changes,
                "expected_name": "admin",
                "expected_email": "admin@example.com",
                "name": "Admin Name",
                "email": "new@example.com",
                "current_password": "different admin password",
            },
            headers=ORIGIN,
        )
        assert response.status_code == 200
        assert client.get("/api/me").json()["email"] == "new@example.com"
        assert other.get("/api/me").status_code == 401
        assert client.get("/admin/users").status_code == 200


def test_maintainer_edits_legacy_name_without_forcing_login_conversion(accounts):
    client, sessions = accounts
    with sessions.begin() as db:
        db.get(User, "player").email = "username"
    login(client, "ops")
    fields = {
        "expected_actor_id": "ops",
        "expected_name": "player",
        "expected_email": "username",
        "name": "Real Name",
    }
    url = "/admin/users/player/profile"
    assert client.patch(url, json=fields, headers=ORIGIN).json()["email"] == "username"
    response = client.patch(
        url,
        json={
            **fields,
            "expected_name": "Real Name",
            "email": "player@example.com",
            "current_password": "correct password",
        },
        headers=ORIGIN,
    )
    assert response.status_code == 200
    assert login(client, "player").json()["username"] == "Real Name"


def test_personal_details_preserve_multi_part_names_and_login_identity(accounts):
    client, sessions = accounts
    login(client, "player")
    initial = client.get("/api/me").json()
    assert initial["first_name"] is None and initial["last_name"] is None
    data = {
        "first_name": "  María José  ",
        "last_name": " de la Cruz ",
        "jersey_number": "00",
        "position": "  QB / Safety  ",
    }
    updated = client.patch("/api/me", json=data, headers=ORIGIN)
    assert updated.status_code == 200
    profile = updated.json()
    assert profile["username"] == "María José de la Cruz"
    assert profile["first_name"] == "María José"
    assert profile["last_name"] == "de la Cruz"
    assert profile["position"] == "QB / Safety"
    assert profile["jersey_number"] == "00"
    assert profile["email"] == initial["email"]
    assert client.get("/api/me").json() == profile
    assert login(client, "player").json() == profile
    assert client.get("/admin/users").status_code == 403
    with sessions() as db:
        user = db.get(User, "player")
        assert user.name == profile["username"]
        event = db.scalar(select(Audit).filter_by(action="users.update", actor="player"))
        assert event.actor_name == "player"
        assert event.details["changes"]["name"]["after"] == user.name
        assert event.details["changes"]["jersey_number"]["after"] == "00"
    update = client.patch("/api/me", json={"position": "", "jersey_number": ""}, headers=ORIGIN)
    assert update.json() == {**profile, "position": None, "jersey_number": None}
    update = client.patch("/api/me", json={"first_name": "光", "last_name": ""}, headers=ORIGIN)
    assert update.json()["username"] == "光" and update.json()["last_name"] == ""
    # Legacy clients may still update just the old display name.
    legacy = client.patch("/api/me", json={"name": "Historical Name"}, headers=ORIGIN).json()
    assert legacy["username"] == "Historical Name"
    assert legacy["first_name"] is None and legacy["last_name"] is None


def test_personal_details_validation_is_atomic(accounts):
    client, _ = accounts
    previous = login(client, "player").json()
    for payload in [
        {"first_name": "One"},
        {"last_name": "One"},
        {"first_name": "  ", "last_name": "Family"},
        {"first_name": "A", "last_name": None},
        {"first_name": "A" * 100, "last_name": "B" * 20},
        {"first_name": "Ada", "last_name": "Lovelace", "name": "Other"},
        {"jersey_number": 12},
        {"jersey_number": "1234"},
        {"jersey_number": "-7"},
        {"jersey_number": "XX"},
        {"position": "QB\nWR"},
        {"position": "a" * 61},
        {"position": "QB", "is_maintainer": True},
    ]:
        result = client.patch("/api/me", json=payload, headers=ORIGIN)
        assert result.status_code == 422, payload
        assert client.get("/api/me").json() == previous


def test_maintainer_personal_details_guard_same_name_and_attribute_conflicts(accounts):
    client, sessions = accounts
    login(client)

    def roster():
        return next(u for u in client.get("/admin/users").json() if u["id"] == "other")

    def snapshot(user):
        return {key: user[key] for key in ("first_name", "last_name", "position", "jersey_number")}

    url = "/admin/users/other/profile"
    fields = {
        "expected_actor_id": "admin",
        "expected_name": "other",
        "expected_email": "other@example.com",
        "first_name": "Mary Ann",
        "last_name": "Lee",
        "jersey_number": "07",
        "position": "Receiver",
    }
    assert client.patch(url, json=fields, headers=ORIGIN).status_code == 409
    fields["expected_profile"] = snapshot(roster())
    result = client.patch(url, json=fields, headers=ORIGIN)
    assert result.status_code == 200
    saved = roster()
    assert saved["name"] == "Mary Ann Lee"
    assert snapshot(saved) == snapshot(result.json())
    assert saved["role"] == "coach" and saved["team_id"] == "other"
    fields.update(expected_name=saved["name"], expected_profile=snapshot(saved))
    with TestClient(app) as owner:
        assert snapshot(login(owner, "other").json()) == snapshot(saved)
        assert owner.patch(
            "/api/me", json={"first_name": "Mary", "last_name": "Ann Lee"}, headers=ORIGIN
        ).is_success
        assert client.patch(url, json=fields, headers=ORIGIN).status_code == 409
        fields["expected_profile"] = snapshot(roster())
        assert owner.patch("/api/me", json={"position": "Safety"}, headers=ORIGIN).is_success
        assert client.patch(url, json=fields, headers=ORIGIN).status_code == 409
        assert owner.get("/api/me").json()["position"] == "Safety"
    with sessions() as db:
        assert db.get(User, "other").name == "Mary Ann Lee"
