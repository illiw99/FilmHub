"""Disposable PostgreSQL integration test for onboarding races."""

import os
from uuid import uuid4
from urllib.parse import urlparse
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select, text
from sqlalchemy.orm import sessionmaker

from test_accounts import ORIGIN, token
from app import accounts, config
from app.account_models import (
    AccountToken,
    Membership,
    Team,
    User,
    Organization,
    OrganizationMembership,
    INITIAL_ORGANIZATION,
)
from app.accounts import password_hash
from app.db import Base, get_db
from app.main import app

INITIAL_TEAM = "00000000-0000-0000-0000-000000000001"
LOOPBACK = "127.0.0.1"
TEST_PASSWORD = "dummy-test-password"
pytestmark = pytest.mark.skipif(
    not os.environ.get("FILMHUB_CONCURRENCY_TEST_DATABASE_URL"),
    reason="Set FILMHUB_CONCURRENCY_TEST_DATABASE_URL to an isolated loopback PostgreSQL test database",
)


@pytest.fixture
def app_clients(monkeypatch, tmp_path):
    from app.accounts import _attempts

    _attempts.clear()
    url = os.environ["FILMHUB_CONCURRENCY_TEST_DATABASE_URL"]
    parsed = urlparse(url)
    assert parsed.hostname == LOOPBACK and parsed.path.rsplit("/", 1)[-1].startswith("email_review")
    schema = "filmhub_test_" + uuid4().hex
    admin_engine = create_engine(url)
    with admin_engine.begin() as conn:
        conn.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_engine(url, connect_args={"options": f"-csearch_path={schema}"})
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine)
    monkeypatch.setattr(config, "AUTH_MODE", "accounts")
    monkeypatch.setattr(config, "AUTH_COOKIE_SECURE", False)
    monkeypatch.setattr(config, "MEDIA_ROOT", tmp_path)
    monkeypatch.setattr(config, "SMTP_HOST", "")

    def db_override():
        with sessions() as db:
            yield db

    app.dependency_overrides[get_db] = db_override
    with sessions.begin() as db:
        db.add(Organization(id=INITIAL_ORGANIZATION, name="Fixture organization"))
        db.flush()
        db.add_all(
            [Team(id=INITIAL_TEAM, name="Fixture team A"), Team(id="other", name="Fixture team B")]
        )
        db.flush()
        for uid, team, admin in [
            ("owner", INITIAL_TEAM, True),
            ("coach1", INITIAL_TEAM, False),
            ("coach2", "other", False),
        ]:
            db.add(
                User(
                    id=uid,
                    email=f"{uid}@example.test",
                    name=uid,
                    password_hash=password_hash(TEST_PASSWORD),
                    is_maintainer=admin,
                    disabled=False,
                )
            )
            db.flush()
            db.add(OrganizationMembership(organization_id=INITIAL_ORGANIZATION, user_id=uid))
            db.add(Membership(id=uid, user_id=uid, team_id=team, role="coach"))
    try:
        with (
            TestClient(app, raise_server_exceptions=False) as admin,
            TestClient(app, raise_server_exceptions=False) as coach1,
            TestClient(app, raise_server_exceptions=False) as coach2,
            TestClient(app, raise_server_exceptions=False) as invitee,
        ):
            for name, client in [("owner", admin), ("coach1", coach1), ("coach2", coach2)]:
                assert (
                    client.post(
                        "/auth/login",
                        json={"email": f"{name}@example.test", "password": TEST_PASSWORD},
                        headers=ORIGIN,
                    ).status_code
                    == 200
                )
            yield engine, sessions, admin, coach1, coach2, invitee
    finally:
        app.dependency_overrides.pop(get_db, None)
        engine.dispose()
        with admin_engine.begin() as conn:
            conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        admin_engine.dispose()


def appoint(admin, *user_ids):
    for uid in user_ids:
        path = f"/admin/organizations/{INITIAL_ORGANIZATION}/admins/{uid}"
        assert admin.put(path, headers=ORIGIN).status_code == 200


def test_direct_creation_concurrent_with_invite_acceptance(app_clients):
    engine, sessions, admin, coach1, coach2, invitee = app_clients
    email = "invitee@example.test"
    invited = admin.post(
        "/admin/invitations", json={"email": email, "team_id": INITIAL_TEAM}, headers=ORIGIN
    )
    assert invited.status_code == 201
    token_locked = threading.Event()
    new_user_flushed = threading.Event()

    @event.listens_for(engine, "after_cursor_execute")
    def synchronize(conn, cursor, statement, params, context, many):
        normalized = " ".join(statement.lower().split())
        if normalized.startswith("update account_tokens") and "account_tokens.id =" in normalized:
            token_locked.set()
            new_user_flushed.wait(2)
        elif normalized.startswith("insert into users"):
            new_user_flushed.set()

    with ThreadPoolExecutor(2) as pool:
        accept = pool.submit(
            invitee.post,
            "/auth/accept-invite",
            json={"token": token(invited), "name": "Invitee", "password": TEST_PASSWORD},
            headers=ORIGIN,
        )
        assert token_locked.wait(5)
        direct = pool.submit(
            admin.post,
            "/admin/users",
            json={"email": email, "team_id": INITIAL_TEAM, "password": TEST_PASSWORD},
            headers=ORIGIN,
        )
        results = [accept.result(15).status_code, direct.result(15).status_code]
    assert set(results) in ({200, 409}, {201, 400}, {201, 409}), results
    with sessions() as db:
        assert len(db.scalars(select(User).where(User.email == email)).all()) == 1


def test_concurrent_same_email_invite_acceptance(app_clients, monkeypatch):
    engine, sessions, admin, coach1, coach2, invitee = app_clients
    appoint(admin, "coach1", "coach2")
    email = "shared@example.test"
    invitations = [
        client.post("/api/team/invitations", json={"email": email, "team_id": team}, headers=ORIGIN)
        for client, team in [(coach1, INITIAL_TEAM), (coach2, "other")]
    ]
    assert all(inv.status_code == 201 for inv in invitations)
    assert invitations[0].json()["id"] != invitations[1].json()["id"]
    ready = threading.Barrier(2)

    def synchronized_hash(password):
        # Both endpoints have passed the preexisting-user check when hashing begins.
        try:
            ready.wait(timeout=2)
        except threading.BrokenBarrierError:
            pass
        return password_hash(password)

    monkeypatch.setattr("app.accounts.password_hash", synchronized_hash)
    with ThreadPoolExecutor(2) as pool, TestClient(app, raise_server_exceptions=False) as second:
        futures = [
            pool.submit(
                client.post,
                "/auth/accept-invite",
                json={"token": token(inv), "name": "Invitee", "password": TEST_PASSWORD},
                headers=ORIGIN,
            )
            for client, inv in zip([invitee, second], invitations)
        ]
        results = sorted(future.result(15).status_code for future in futures)
    assert results == [200, 409], results
    with sessions() as db:
        assert len(db.scalars(select(User).where(User.email == email)).all()) == 1


def test_concurrent_reset_and_legacy_conversion(app_clients):
    engine, sessions, admin, coach1, coach2, invitee = app_clients
    with sessions.begin() as db:
        db.add(
            User(
                id="legacy",
                email="legacy-name",
                name="Legacy",
                password_hash=password_hash(TEST_PASSWORD),
                is_maintainer=False,
                disabled=False,
            )
        )
        db.flush()
        db.add(
            Membership(
                id="legacy", user_id="legacy", team_id="other", role="player", tags=["Fixture"]
            )
        )
    reset = admin.post("/admin/users/legacy/reset-password", headers=ORIGIN)
    assert reset.status_code == 200
    token_locked = threading.Event()
    account_locked = threading.Event()

    @event.listens_for(engine, "after_cursor_execute")
    def synchronize(conn, cursor, statement, params, context, many):
        normalized = " ".join(statement.lower().split())
        if normalized.startswith("update account_tokens") and "account_tokens.id =" in normalized:
            token_locked.set()
            account_locked.wait(2)
        elif (
            normalized.startswith("select users.")
            and "users.id =" in normalized
            and "for update" in normalized
        ):
            account_locked.set()

    with ThreadPoolExecutor(2) as pool:
        resetting = pool.submit(
            invitee.post,
            "/auth/reset-password",
            json={"token": token(reset), "password": "new-fixture-password"},
            headers=ORIGIN,
        )
        assert token_locked.wait(5)
        converting = pool.submit(
            admin.put,
            "/admin/users/legacy/email",
            json={"email": "legacy@example.test"},
            headers=ORIGIN,
        )
        assert converting.result(15).status_code == 200
        assert resetting.result(15).status_code in (200, 400)
    with sessions() as db:
        assert db.get(User, "legacy").email == "legacy@example.test"
        assert db.get(Membership, "legacy").tags == ["Fixture"]


def test_concurrent_coach_onboarding_and_team_transfer(app_clients):
    engine, sessions, admin, coach1, coach2, invitee = app_clients
    appoint(admin, "coach2")
    membership_locked = threading.Event()
    teams_locked = threading.Event()

    @event.listens_for(engine, "after_cursor_execute")
    def synchronize(conn, cursor, statement, params, context, many):
        normalized = " ".join(statement.lower().split())
        if (
            normalized.startswith("select organization_admins.")
            and "organization_admins.user_id =" in normalized
            and "for share" in normalized
        ):
            membership_locked.set()
            teams_locked.wait(2)
        elif (
            normalized.startswith("select teams.")
            and "teams.id in" in normalized
            and "for update" in normalized
        ):
            teams_locked.set()

    with ThreadPoolExecutor(2) as pool:
        invite = pool.submit(
            coach2.post,
            "/api/team/invitations",
            json={"email": "new@example.test", "team_id": "other"},
            headers=ORIGIN,
        )
        assert membership_locked.wait(5)
        transfer = pool.submit(
            admin.post,
            "/admin/teams/other/delete",
            json={"destination_team_id": INITIAL_TEAM},
            headers=ORIGIN,
        )
        assert invite.result(15).status_code in (201, 403, 409)
        assert transfer.result(15).status_code == 200
    with sessions() as db:
        assert db.get(Team, "other") is None
        assert not db.scalars(select(AccountToken).where(AccountToken.team_id == "other")).all()


@pytest.mark.parametrize("operation", ["direct", "invite", "accept"])
def test_maintainer_onboarding_and_invite_acceptance_do_not_deadlock_team_transfer(
    app_clients, operation
):
    engine, sessions, admin, coach1, coach2, invitee = app_clients
    email = f"{operation}@example.test"
    previous = admin.post(
        "/admin/invitations", json={"email": email, "team_id": "other"}, headers=ORIGIN
    )
    assert previous.status_code == 201
    token_locked = threading.Event()
    teams_locked = threading.Event()

    @event.listens_for(engine, "after_cursor_execute")
    def synchronize(conn, cursor, statement, params, context, many):
        normalized = " ".join(statement.lower().split())
        if (
            (normalized.startswith("select account_tokens.id") and "for update" in normalized)
            or (
                normalized.startswith("update account_tokens")
                and "account_tokens.id =" in normalized
            )
            or (operation == "invite" and normalized.startswith("update account_tokens"))
        ):
            token_locked.set()
            teams_locked.wait(2)
        elif (
            normalized.startswith("select teams.")
            and "teams.id in" in normalized
            and "for update" in normalized
        ):
            teams_locked.set()

    with ThreadPoolExecutor(2) as pool:
        if operation == "direct":
            onboarding = pool.submit(
                admin.post,
                "/admin/users",
                json={"email": email, "team_id": "other", "password": TEST_PASSWORD},
                headers=ORIGIN,
            )
        elif operation == "invite":
            onboarding = pool.submit(
                admin.post,
                "/admin/invitations",
                json={"email": email, "team_id": "other"},
                headers=ORIGIN,
            )
        else:
            onboarding = pool.submit(
                invitee.post,
                "/auth/accept-invite",
                json={"token": token(previous), "name": "Invitee", "password": TEST_PASSWORD},
                headers=ORIGIN,
            )
        assert token_locked.wait(5)
        transfer = pool.submit(
            admin.post,
            "/admin/teams/other/delete",
            json={"destination_team_id": INITIAL_TEAM},
            headers=ORIGIN,
        )
        assert onboarding.result(15).status_code in (200, 201, 400, 403, 404, 409)
        assert transfer.result(15).status_code == 200
    with sessions() as db:
        assert db.get(Team, "other") is None
        assert not db.scalars(select(AccountToken).where(AccountToken.team_id == "other")).all()


def test_foreign_pending_invite_and_direct_creation_are_consistent(app_clients, monkeypatch):
    engine, sessions, admin, coach1, coach2, invitee = app_clients
    appoint(admin, "coach1", "coach2")
    email = "shared-concurrent@example.test"
    passed_initial_checks = threading.Event()
    invitation_finished = threading.Event()

    def hold_password_hash(password):
        passed_initial_checks.set()
        invitation_finished.wait(2)
        return password_hash(password)

    monkeypatch.setattr("app.accounts.password_hash", hold_password_hash)
    with ThreadPoolExecutor(2) as pool:
        direct = pool.submit(
            coach2.post,
            "/api/team/members",
            json={"email": email, "team_id": "other", "password": TEST_PASSWORD},
            headers=ORIGIN,
        )
        assert passed_initial_checks.wait(5)
        invitation = pool.submit(
            coach1.post,
            "/api/team/invitations",
            json={"email": email, "team_id": INITIAL_TEAM},
            headers=ORIGIN,
        )
        try:
            invited = invitation.result(1)
        except TimeoutError:
            invitation_finished.set()
            invited = invitation.result(10)
        finally:
            invitation_finished.set()
        created = direct.result(10)
    assert sorted([invited.status_code, created.status_code]) == [201, 409], (
        invited.status_code,
        created.status_code,
    )


def test_legacy_login_cannot_outlive_identifier_conversion(app_clients, monkeypatch):
    _, sessions, admin, _, _, invitee = app_clients
    with sessions.begin() as db:
        db.add(
            User(
                id="legacy",
                email="legacy-name",
                name="Legacy",
                password_hash=password_hash(TEST_PASSWORD),
                is_maintainer=False,
                disabled=False,
            )
        )
        db.flush()
        db.add(Membership(id="legacy", user_id="legacy", team_id="other", role="player"))
    verifying = threading.Event()
    conversion_finished = threading.Event()
    real_verify = accounts.verify

    def verify_after_conversion(password, encoded):
        verifying.set()
        conversion_finished.wait(2)
        return real_verify(password, encoded)

    monkeypatch.setattr(accounts, "verify", verify_after_conversion)
    with ThreadPoolExecutor(2) as pool:
        login = pool.submit(
            invitee.post,
            "/auth/login",
            json={"email": "legacy-name", "password": TEST_PASSWORD},
            headers=ORIGIN,
        )
        assert verifying.wait(5)
        convert = pool.submit(
            admin.put,
            "/admin/users/legacy/email",
            json={"email": "member@example.test"},
            headers=ORIGIN,
        )
        try:
            conversion = convert.result(1)
        except TimeoutError:
            conversion_finished.set()
            conversion = convert.result(10)
        finally:
            conversion_finished.set()
        assert conversion.status_code == 200
        login_result = login.result(10)
        me = invitee.get("/api/me")
        assert me.status_code == 401, (login_result.status_code, me.status_code)


def test_maintainer_photo_create_and_stale_writes_use_returned_version(app_clients):
    from test_avatars import photo

    _, _, admin, member, _, _ = app_clients
    url = "/admin/users/coach1/avatar"
    headers = {**ORIGIN, "Content-Type": "image/png"}
    params = {"expected_actor_id": "owner", "version": "none"}
    created = admin.put(url, params=params, headers=headers, content=photo())
    assert created.status_code == 200
    assert admin.put(url, params=params, headers=headers, content=photo()).status_code == 409
    params["version"] = created.json()["avatar_version"]
    replaced = admin.put(url, params=params, headers=headers, content=photo())
    assert replaced.status_code == 200
    assert member.get("/api/me").json()["avatar_version"] == replaced.json()["avatar_version"]
    assert admin.delete(url, params=params, headers=ORIGIN).status_code == 409
    params["version"] = replaced.json()["avatar_version"]
    assert admin.delete(url, params=params, headers=ORIGIN).status_code == 204


def test_one_team_code_can_only_be_redeemed_by_one_account(app_clients):
    _, sessions, admin, coach1, coach2, _ = app_clients
    team_id = admin.post("/admin/teams", json={"name": "New"}, headers=ORIGIN).json()["id"]
    appoint(admin, "owner")
    assert (
        admin.put("/api/me/active-team", json={"team_id": team_id}, headers=ORIGIN).status_code
        == 200
    )
    code = admin.post("/api/team/codes", json={"role": "player"}, headers=ORIGIN).json()["token"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [
            pool.submit(client.post, "/api/me/join-team", json={"token": code}, headers=ORIGIN)
            for client in (coach1, coach2)
        ]
        assert sorted(result.result(10).status_code for result in results) == [200, 400]
    with sessions() as db:
        assert (
            len(db.scalars(select(Membership).filter_by(team_id=team_id, role="player")).all()) == 1
        )


def test_organization_migration_postgresql():
    from test_migrations import verify_organization_migration
    from sqlalchemy.engine import make_url

    url = os.environ["FILMHUB_CONCURRENCY_TEST_DATABASE_URL"]
    parsed = urlparse(url)
    assert parsed.hostname == LOOPBACK and parsed.path.rsplit("/", 1)[-1].startswith("email_review")
    schema = "filmhub_migration_" + uuid4().hex
    sandbox = create_engine(url)
    with sandbox.begin() as db:
        db.execute(text(f'CREATE SCHEMA "{schema}"'))
    try:
        scoped = make_url(url).update_query_dict({"options": f"-csearch_path={schema}"})
        verify_organization_migration(scoped.render_as_string(hide_password=False))
    finally:
        with sandbox.begin() as db:
            db.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        sandbox.dispose()


def test_manager_revocation_while_film_write_waits_revalidates_grant(app_clients):
    engine, sessions, admin, member, _, _ = app_clients
    appoint(admin, "coach1")
    assert (
        member.put("/api/me/active-team", headers=ORIGIN, json={"team_id": "other"}).status_code
        == 200
    )
    waiting = threading.Event()
    proceed = threading.Event()

    @event.listens_for(engine, "before_cursor_execute")
    def pause_writer(conn, cursor, statement, params, context, many):
        sql = " ".join(statement.lower().split())
        if sql.startswith("select teams.") and "for key share" in sql:
            waiting.set()
            proceed.wait(5)

    with ThreadPoolExecutor(1) as pool:
        write = pool.submit(member.post, "/api/games", headers=ORIGIN, json={"title": "Blocked"})
        try:
            assert waiting.wait(5)
            path = f"/admin/organizations/{INITIAL_ORGANIZATION}/admins/coach1"
            assert admin.delete(path, headers=ORIGIN).status_code == 200
        finally:
            proceed.set()
        assert write.result(10).status_code == 403
    from app.models import Game

    with sessions() as db:
        assert not db.scalar(select(Game.id))
    assert member.get("/api/me").json()["role"] == "coach"


def test_club_member_assignment_and_removal_are_serialized(app_clients):
    _, sessions, admin, _, _, _ = app_clients
    org = admin.post("/admin/organizations", headers=ORIGIN, json={"name": "Race"}).json()["id"]
    root = "/api/organizations/" + org
    team = admin.post(root + "/teams", headers=ORIGIN, json={"name": "League"}).json()["id"]
    assert (
        admin.put(f"/admin/organizations/{org}/members/coach1", headers=ORIGIN).status_code == 200
    )
    barrier = threading.Barrier(2)

    def assign():
        barrier.wait(5)
        return admin.post(
            root + f"/teams/{team}/members/coach1", json={"role": "player"}, headers=ORIGIN
        ).status_code

    def remove():
        barrier.wait(5)
        return admin.delete(root + "/members/coach1", headers=ORIGIN).status_code

    with ThreadPoolExecutor(2) as pool:
        a, b = pool.submit(assign), pool.submit(remove)
        assert (a.result(10), b.result(10)) in [(201, 409), (404, 200)]
    with sessions() as db:
        club_member = db.get(OrganizationMembership, (org, "coach1")) is not None
        team_member = (
            db.scalar(select(Membership.id).filter_by(team_id=team, user_id="coach1")) is not None
        )
        assert club_member == team_member


def test_empty_club_deletion_with_foreign_keys_and_teamless_reset(app_clients):
    _, sessions, admin, member, _, _ = app_clients
    root = "/api/organizations/" + INITIAL_ORGANIZATION
    reset = admin.post("/admin/users/coach1/reset-password", headers=ORIGIN)
    assert reset.status_code == 200
    assert (
        admin.put(
            "/admin/organizations/" + INITIAL_ORGANIZATION + "/admins/coach1", headers=ORIGIN
        ).status_code
        == 200
    )
    pending = admin.post(root + "/invitations", headers=ORIGIN, json={"email": "new@example.com"})
    assert pending.status_code == 201
    for team in [INITIAL_TEAM, "other"]:
        assert admin.delete(root + "/teams/" + team, headers=ORIGIN).status_code == 200
    assert member.get("/api/me").json()["organizations"][0]["is_admin"]
    assert (
        admin.delete("/admin/organizations/" + INITIAL_ORGANIZATION, headers=ORIGIN).status_code
        == 200
    )
    assert member.get("/api/me").json()["organizations"] == []
    assert (
        member.post(
            "/auth/reset-password",
            headers=ORIGIN,
            json={"token": token(reset), "password": "another test password"},
        ).status_code
        == 200
    )
    with sessions() as db:
        assert db.get(User, "coach1").default_team_id is None
        assert db.get(AccountToken, pending.json()["id"]) is None


def test_deletion_before_a_pending_film_write_returns_a_stale_team_conflict(app_clients):
    engine, sessions, admin, _, manager, _ = app_clients
    waiting = threading.Event()
    proceed = threading.Event()

    @event.listens_for(engine, "before_cursor_execute")
    def pause_writer(conn, cursor, statement, params, context, many):
        sql = " ".join(statement.lower().split())
        if sql.startswith("select teams.") and "for key share" in sql:
            waiting.set()
            proceed.wait(5)

    with ThreadPoolExecutor(1) as pool:
        write = pool.submit(
            manager.post, "/api/games", headers=ORIGIN, json={"title": "Interrupted"}
        )
        try:
            assert waiting.wait(5)
            deleted = admin.delete(
                f"/api/organizations/{INITIAL_ORGANIZATION}/teams/other", headers=ORIGIN
            )
            assert deleted.status_code == 200
        finally:
            proceed.set()
        result = write.result(10)
        assert (
            result.status_code == 409
            and result.json()["detail"] == "Active team changed. Reload Film Hub."
        )
    with sessions() as db:
        assert db.get(Team, "other") is None


def test_team_trash_is_exclusive_with_restore_and_worker_cleanup(app_clients, monkeypatch):
    from datetime import timedelta
    from app import config, worker, team_trash
    from app.account_models import now, Audit
    from app.models import Film, Game

    _, sessions, admin, _, manager, _ = app_clients
    root = f"/api/organizations/{INITIAL_ORGANIZATION}/teams/other"
    game = manager.post("/api/games", headers=ORIGIN, json={"title": "To retain"}).json()
    with sessions.begin() as db:
        db.add(
            Film(
                id="owned",
                team_id="other",
                game_id=game["id"],
                title="One",
                filename="owned.mp4",
                size_bytes=1,
                content_type="video/mp4",
                status="original",
            )
        )
    (config.MEDIA_ROOT / "owned.mp4").write_bytes(b"video")
    with ThreadPoolExecutor(2) as pool:
        results = [pool.submit(admin.post, root + "/trash", headers=ORIGIN) for _ in range(2)]
        assert sorted(f.result(10).status_code for f in results) == [200, 409]
    assert manager.get("/api/films").status_code == 403
    assert not worker.process_next(sessions)
    with ThreadPoolExecutor(2) as pool:
        results = [pool.submit(admin.post, root + "/restore", headers=ORIGIN) for _ in range(2)]
        assert sorted(f.result(10).status_code for f in results) == [200, 409]
    assert manager.get("/api/films/owned/video").content == b"video"
    assert admin.post(root + "/trash", headers=ORIGIN).status_code == 200
    monkeypatch.setattr(team_trash, "now", lambda: now() + timedelta(days=31))
    with ThreadPoolExecutor(2) as pool:
        restore = pool.submit(admin.post, root + "/restore", headers=ORIGIN)
        purge = pool.submit(worker.process_next, sessions)
        assert restore.result(10).status_code in (404, 410)
        if not purge.result(10):
            # SKIP LOCKED intentionally leaves the competing team for the next poll.
            assert worker.process_next(sessions)
    with sessions() as db:
        assert db.get(Team, "other") is None
        assert db.get(Film, "owned") is None
        assert db.get(Game, game["id"]) is None
        assert (
            len(db.scalars(select(Audit).filter_by(action="team.purge", team_id="other")).all())
            == 1
        )
    assert not (config.MEDIA_ROOT / "owned.mp4").exists()


def test_session_move_serializes_with_source_writes_and_copies_children(app_clients):
    from app.models import Comment, Film, Game

    engine, sessions, admin, coach, destination, _ = app_clients
    with sessions.begin() as db:
        db.add(Game(id="film-room", team_id=INITIAL_TEAM, title="Team film"))
        db.flush()
        db.add(
            Film(
                id="play",
                team_id=INITIAL_TEAM,
                game_id="film-room",
                filename="play.mp4",
                title="Snap",
                content_type="video/mp4",
                size_bytes=5,
                status="original",
            )
        )
        db.flush()
        db.add(Comment(id="old", film_id="play", author="Coach", body="Before"))
    (config.MEDIA_ROOT / "play.mp4").write_bytes(b"video")
    path = "/api/games/film-room/transfer"
    request = {"destination_team_id": "other", "action": "copy"}
    copied = admin.post(path, headers=ORIGIN, json=request)
    assert copied.status_code == 200
    with sessions() as db:
        clone = db.scalar(select(Film).filter_by(game_id=copied.json()["id"]))
        assert clone.team_id == "other" and clone.id != "play"
        assert db.scalar(select(Comment.body).filter_by(film_id=clone.id)) == "Before"

    moving = threading.Event()
    writer_waiting = threading.Event()

    @event.listens_for(engine, "before_cursor_execute")
    def pause_move(conn, cursor, statement, params, context, many):
        sql = " ".join(statement.lower().split())
        if sql.startswith("update games set team_id"):
            moving.set()
            assert writer_waiting.wait(5)
        elif sql.startswith("select teams.") and "for key share" in sql:
            writer_waiting.set()

    with ThreadPoolExecutor(2) as pool:
        move = pool.submit(admin.post, path, headers=ORIGIN, json={**request, "action": "move"})
        assert moving.wait(5)
        write = pool.submit(
            coach.post, "/api/films/play/comments", headers=ORIGIN, json={"body": "Too late"}
        )
        assert move.result(10).status_code == 200
        assert write.result(10).status_code == 404
    assert [row["body"] for row in destination.get("/api/films/play/comments").json()] == ["Before"]
    assert admin.post(path, headers=ORIGIN, json=request).status_code == 404


def test_manager_enrollment_and_concurrent_revocation_do_not_deadlock(app_clients):
    engine, _, admin, manager, _, _ = app_clients
    appoint(admin, "coach1")
    grant_held = threading.Event()
    revoking = threading.Event()

    @event.listens_for(engine, "after_cursor_execute")
    def pause_enrollment(conn, cursor, statement, params, context, many):
        sql = " ".join(statement.lower().split())
        if sql.startswith("select organization_admins.") and "for share" in sql:
            grant_held.set()
            assert revoking.wait(5)

    @event.listens_for(engine, "before_cursor_execute")
    def observe_revoke(conn, cursor, statement, params, context, many):
        if statement.lower().startswith("delete from organization_admins"):
            revoking.set()

    with ThreadPoolExecutor(2) as pool:
        payload = {"team_id": INITIAL_TEAM, "email": "new@example.test", "password": TEST_PASSWORD}
        enrollment = pool.submit(manager.post, "/api/team/members", headers=ORIGIN, json=payload)
        assert grant_held.wait(5)
        path = f"/admin/organizations/{INITIAL_ORGANIZATION}/admins/coach1"
        removal = pool.submit(admin.delete, path, headers=ORIGIN)
        assert enrollment.result(10).status_code == 201
        assert removal.result(10).status_code == 200
    assert manager.post("/api/team/members", headers=ORIGIN, json=payload).status_code == 403


def test_concurrent_duplicate_uploads_create_one_file_row_and_audit(app_clients):
    from app.account_models import Audit
    from app.models import Film

    engine, sessions, admin, coach, _, _ = app_clients
    ready = threading.Barrier(2)

    @event.listens_for(engine, "before_cursor_execute")
    def synchronize(conn, cursor, statement, params, context, many):
        if "pg_advisory_xact_lock(72410651)" in statement:
            ready.wait(timeout=5)

    def upload(client):
        return client.post(
            "/api/films",
            files={"video": ("video.webm", b"fixture", "video/webm")},
            data={"title": "Play", "skip_duplicates": "true"},
            headers=ORIGIN,
        )

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(upload, [admin, coach]))
    assert sorted(result.status_code for result in results) == [200, 201]
    with sessions() as db:
        film = db.scalars(select(Film)).one()
        record = db.scalars(select(Audit).filter_by(action="film.upload")).one()
        assert {result.json()["id"] for result in results} == {film.id} == {record.target}
        assert list(config.MEDIA_ROOT.iterdir()) == [config.MEDIA_ROOT / film.filename]


def test_session_trash_serializes_upload_transfer_and_expiry(app_clients, monkeypatch):
    from datetime import timedelta
    from app import session_trash, worker
    from app.account_models import now
    from app.models import Film, Game

    engine, sessions, admin, coach, _, _ = app_clients
    game = coach.post("/api/games", headers=ORIGIN, json={"title": "Team practice"}).json()
    path = "/api/games/" + game["id"]
    payload = {field: game[field] for field in ("id", "title", "season", "week", "played_on")}
    trashing = threading.Event()
    upload_waiting = threading.Event()
    move_waiting = threading.Event()

    @event.listens_for(engine, "before_cursor_execute")
    def pause_trash(conn, cursor, statement, params, context, many):
        sql = " ".join(statement.lower().split())
        if sql.startswith("update games set deleted_at"):
            trashing.set()
            assert upload_waiting.wait(5)
            assert move_waiting.wait(5)
        elif sql.startswith("select teams.") and "for key share" in sql:
            upload_waiting.set()
        elif (
            sql.startswith("select teams.id ")
            and "for update" in sql
            and "order by teams.id" in sql
        ):
            move_waiting.set()

    with ThreadPoolExecutor(3) as pool:
        trash = pool.submit(
            coach.post, path + "/trash", headers=ORIGIN, json={**payload, "film_ids": []}
        )
        assert trashing.wait(5)
        upload = pool.submit(
            admin.post,
            "/api/films",
            headers=ORIGIN,
            data={"game_id": game["id"], "title": "New"},
            files={"video": ("play.mp4", b"new", "video/mp4")},
        )
        move = pool.submit(
            admin.post,
            path + "/transfer",
            headers=ORIGIN,
            json={"destination_team_id": "other", "action": "move"},
        )
        assert trash.result(10).status_code == 200
        assert upload.result(10).status_code == 404
        assert move.result(10).status_code == 404
    assert not list(config.MEDIA_ROOT.iterdir())
    assert not admin.get("/api/games").json()
    row = admin.get("/api/games/trash").json()[0]
    assert (
        admin.post(
            path + "/restore", headers=ORIGIN, json={"deleted_at": row["deleted_at"]}
        ).status_code
        == 200
    )
    film = coach.post(
        "/api/films",
        headers=ORIGIN,
        data={"game_id": game["id"], "title": "New"},
        files={"video": ("play.mp4", b"new", "video/mp4")},
    ).json()
    assert (
        coach.post(path + "/trash", headers=ORIGIN, json={**payload, "film_ids": []}).status_code
        == 409
    )
    assert (
        coach.post(
            path + "/trash", headers=ORIGIN, json={**payload, "film_ids": [film["id"]]}
        ).status_code
        == 200
    )
    assert not coach.get("/api/films").json()
    assert not worker.process_next(sessions)
    row = admin.get("/api/games/trash").json()[0]
    later = now() + timedelta(days=31)
    monkeypatch.setattr(session_trash, "now", lambda: later)
    monkeypatch.setattr(worker, "utc_now", lambda: later)
    with ThreadPoolExecutor(2) as pool:
        restore = pool.submit(
            admin.post, path + "/restore", headers=ORIGIN, json={"deleted_at": row["deleted_at"]}
        )
        purge = pool.submit(worker.process_next, sessions)
        assert restore.result(10).status_code == 410
        if not purge.result(10):
            assert worker.process_next(sessions)
    assert worker.process_next(sessions)
    with sessions() as db:
        assert db.get(Game, game["id"]) is None
        assert db.get(Film, film["id"]) is None
    assert not list(config.MEDIA_ROOT.iterdir())


@pytest.mark.parametrize(
    "endpoint,payload",
    [
        ("comments", {"body": "Late read"}),
        ("clips", {"title": "Throw", "start_seconds": 0, "end_seconds": 1}),
    ],
)
def test_deletion_serializes_with_pending_child_writes(app_clients, endpoint, payload):
    from app import worker

    engine, sessions, admin, coach, _, _ = app_clients
    film = coach.post(
        "/api/films",
        headers=ORIGIN,
        data={"title": "Snapshot"},
        files={"video": ("play.mp4", b"fixture", "video/mp4")},
    ).json()
    path = "/api/films/" + film["id"]
    child_path = path + "/" + endpoint
    deleting = threading.Event()
    writing = threading.Event()

    @event.listens_for(engine, "before_cursor_execute")
    def pause_deletion(conn, cursor, statement, params, context, many):
        sql = " ".join(statement.lower().split())
        if sql.startswith("update films set status"):
            deleting.set()
            assert writing.wait(5)
        elif deleting.is_set() and sql.startswith("select films.") and "for update" in sql:
            writing.set()

    with ThreadPoolExecutor(2) as pool:
        deletion = pool.submit(admin.delete, path, headers=ORIGIN)
        assert deleting.wait(5)
        write = pool.submit(coach.post, child_path, headers=ORIGIN, json=payload)
        assert deletion.result(10).status_code == 202
        assert write.result(10).status_code == 409
    assert coach.get(child_path).json() == []
    assert worker.process_next(sessions)
    assert coach.post(child_path, headers=ORIGIN, json=payload).status_code == 404


def test_concurrent_template_updates_and_call_alias_reservation(app_clients):
    _, _, admin, coach, _, _ = app_clients
    path = "/api/templates"
    book = "/api/playbook-options"
    call = admin.post(book, headers=ORIGIN, json={"field": "offense_call", "value": "Mesh"}).json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        copies = [
            pool.submit(
                client.post,
                path + "/seasons",
                json={"revision": 0, "season": season},
                headers=ORIGIN,
            )
            for client, season in [(admin, "Winter"), (coach, "Summer")]
        ]
        assert sorted(job.result(timeout=10).status_code for job in copies) == [201, 409]
        assert len(admin.get(path).json()["seasons"]) == 1
        mapping = {"revision": 1, "calls": {call["id"]: {"aliases": ["M"]}}}
        alias = pool.submit(admin.put, path, json=mapping, headers=ORIGIN)
        canonical = pool.submit(
            coach.post, book, json={"field": "offense_call", "value": "M"}, headers=ORIGIN
        )
        assert sorted(job.result(timeout=10).status_code for job in (alias, canonical)) == [
            200,
            409,
        ]
    catalog = coach.get(path).json()
    assert bool(catalog["base"]["calls"]) != any(
        item["value"] == "M" for item in catalog["call_options"]
    )


def test_staff_revocation_wins_against_queued_upload_and_stale_manager(app_clients):
    from app.models import Film, Game

    engine, sessions, admin, member, second_manager, _ = app_clients
    with sessions.begin() as db:
        db.get(Membership, "coach1").role = "player"
        db.add(Game(id="match", title="Match", team_id=INITIAL_TEAM))
    appoint(admin, "owner", "coach2")
    assert (
        second_manager.put(
            "/api/me/active-team", json={"team_id": INITIAL_TEAM}, headers=ORIGIN
        ).status_code
        == 200
    )
    path = "/api/staff/coach1"
    initial = {"mode": "upload", "game_ids": ["match"], "revision": 0}
    assert admin.put(path, json=initial, headers=ORIGIN).status_code == 200
    stale_writer = threading.Event()
    revoked = threading.Event()

    @event.listens_for(engine, "before_cursor_execute")
    def pause_upload(conn, cursor, statement, params, context, many):
        sql = " ".join(statement.lower().split())
        if sql.startswith("select teams.") and "for key share" in sql:
            stale_writer.set()
            assert revoked.wait(5)

    with ThreadPoolExecutor(max_workers=3) as pool:
        upload = pool.submit(
            member.post,
            "/api/films",
            headers=ORIGIN,
            data={"title": "New", "game_id": "match"},
            files={"video": ("upload.webm", b"data", "video/webm")},
        )
        assert stale_writer.wait(5)
        changes = [
            pool.submit(
                client.put, path, headers=ORIGIN, json={"mode": mode, "game_ids": [], "revision": 1}
            )
            for client, mode in [(admin, "analyst"), (second_manager, "upload")]
        ]
        try:
            assert sorted(job.result(timeout=10).status_code for job in changes) == [200, 409]
        finally:
            revoked.set()
        assert upload.result(timeout=10).status_code == 409
    assert member.get("/api/me").json()["staff_access"]["game_ids"] == []
    with sessions() as db:
        assert not db.scalar(select(Film))
        assert not list(config.MEDIA_ROOT.iterdir())


def test_workspace_edits_from_two_managers_serialize_at_revision_zero(app_clients):
    _, sessions, admin, manager, _, _ = app_clients
    appoint(admin, "owner", "coach1")
    path = "/api/workspaces"
    defaults = admin.get(path).json()
    assert defaults == manager.get(path).json() and defaults["revision"] == 0
    edits = [
        {**defaults, role: {"start": "sessions", "tools": []}} for role in ("player", "analyst")
    ]
    with ThreadPoolExecutor(max_workers=2) as pool:
        writes = [
            pool.submit(client.put, path, headers=ORIGIN, json=payload)
            for client, payload in zip((admin, manager), edits)
        ]
        results = [job.result(timeout=10) for job in writes]
    assert sorted(result.status_code for result in results) == [200, 409]
    winner = next(result.json() for result in results if result.status_code == 200)
    assert winner["revision"] == 1
    assert {**winner, "revision": 0} in edits
    with sessions() as db:
        assert db.get(Team, INITIAL_TEAM).workspace_defaults == winner


def test_private_desk_first_write_and_concurrent_watch_invalidation(app_clients):
    from app.models import Film

    engine, sessions, first, coach, _, second = app_clients
    assert (
        second.post(
            "/auth/login",
            json={"email": "owner@example.test", "password": TEST_PASSWORD},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    path = "/api/me/desk"
    headers = {**ORIGIN, "X-Filmhub-Team": INITIAL_TEAM}
    empty = first.get(path).json()
    assert second.get(path).json() == empty and empty["revision"] == 0
    with sessions.begin() as db:
        db.add(
            Film(
                id="p1",
                title="Clip",
                filename="p1.mp4",
                content_type="video/mp4",
                size_bytes=1,
                status="original",
            )
        )
    updating = threading.Event()
    deleted = threading.Event()
    with ThreadPoolExecutor(max_workers=2) as pool:
        writes = []
        for client, name in [(first, "Meeting"), (second, "Scouting")]:
            layout = {"id": "current", "name": name, "wide": False, "columns": ["Tags"]}
            writes.append(
                pool.submit(
                    client.put,
                    path,
                    headers=headers,
                    json={**empty, "layouts": [layout], "last": "p1"},
                )
            )
        results = [job.result(timeout=10) for job in writes]
        assert sorted(result.status_code for result in results) == [200, 409]
        saved = next(result.json() for result in results if result.status_code == 200)
        assert first.get(path).json() == saved and saved["revision"] == 1

        @event.listens_for(engine, "before_cursor_execute")
        def pause_layout_save(conn, cursor, statement, params, context, many):
            sql = " ".join(statement.lower().split())
            if sql.startswith("update personal_desks set") and "preferences" in sql:
                updating.set()
                assert deleted.wait(5)

        pending = pool.submit(
            second.put, path, headers=headers, json={**saved, "active": "current", "last": None}
        )
        try:
            assert updating.wait(5)
            assert coach.delete("/api/films/p1", headers=ORIGIN).status_code == 202
        finally:
            deleted.set()
        assert pending.result(timeout=10).status_code == 409
    assert first.get(path).json() == {**saved, "last": None, "revision": 2}


def test_concurrent_playlist_retries_and_competing_edits(app_clients):
    from app.models import Film, TeachingItem
    from test_teaching import PATH, board, item, put

    _, sessions, first, second, _, _ = app_clients
    with sessions.begin() as db:
        db.add(
            Film(
                id="play",
                title="Clip",
                filename="clip.webm",
                content_type="video/webm",
                size_bytes=1,
                status="original",
                position=9,
            )
        )
    initial = board("play")
    with ThreadPoolExecutor(max_workers=2) as pool:
        # Two deliveries of the same create request result in a single occurrence.
        attempts = [pool.submit(put, client, initial) for client in (first, second)]
        for job in attempts:
            response = job.result(timeout=10)
            assert response.status_code == 200 and response.json() == {**initial, "revision": 1}
        saved = first.get(PATH).json()[0]
        edits = [{**saved, "items": [*saved["items"], item("play")]} for _ in range(2)]
        writes = [
            pool.submit(put, client, change) for client, change in zip((first, second), edits)
        ]
        results = [job.result(timeout=10) for job in writes]
    assert sorted(result.status_code for result in results) == [200, 409]
    winner = next(result.json() for result in results if result.status_code == 200)
    assert first.get(PATH).json() == second.get(PATH).json() == [winner]
    assert winner["revision"] == 2 and {**winner, "revision": 1} in edits
    assert put(second, {**winner, "revision": 1}).json() == winner
    with sessions() as db:
        assert db.get(Film, "play").position == 9
        assert len(db.scalars(select(TeachingItem)).all()) == 2


def test_competing_playlist_names_have_one_winner(app_clients):
    from test_teaching import PATH, board, put

    _, _, first, second, _, _ = app_clients
    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [
            pool.submit(put, first, board(name="Straße Café")),
            pool.submit(put, second, board(name="STRASSE  CAFE\u0301")),
        ]
        results = [job.result(timeout=10) for job in requests]
    assert sorted(result.status_code for result in results) == [200, 409]
    winner = next(result.json() for result in results if result.status_code == 200)
    assert first.get(PATH).json() == second.get(PATH).json() == [winner]


def test_presentation_competing_cue_edits_and_atomic_idempotent_commands(app_clients):
    from app.models import Film
    from app.presentation_models import PresentationCommand
    from test_presentations import PREP, command, cue_path, private, public, start
    from test_teaching import HEADERS, board, save

    _, sessions, first, second, _, _ = app_clients
    with sessions.begin() as db:
        db.add(
            Film(
                id="play",
                title="Clip",
                filename="clip.webm",
                content_type="video/webm",
                size_bytes=1,
                status="original",
                position=9,
            )
        )
    (config.MEDIA_ROOT / "clip.webm").write_bytes(b"synthetic")
    lesson = save(first, board("play", "play", "play"))
    second.cookies.clear()
    second.cookies.update(first.cookies)
    with ThreadPoolExecutor(max_workers=2) as pool:

        def requests(method, path, one, two):
            jobs = [
                pool.submit(client.request, method, path, headers=HEADERS, json=payload)
                for client, payload in zip((first, second), (one, two))
            ]
            return [job.result(timeout=10) for job in jobs]

        responses = requests(
            "PUT",
            cue_path(lesson),
            {**PREP, "owner": "owner"},
            {**PREP, "owner": "owner", "prompt": "Competing prompt"},
        )
        assert sorted(r.status_code for r in responses) == [200, 409]
        meeting = start(first, lesson)
        url = private(meeting) + "/commands"
        move = command(meeting, "next")
        responses = requests("POST", url, move, move)
        assert [r.status_code for r in responses] == [200, 200]
        state = responses[0].json()
        assert {**state, "remaining": 0} == {**responses[1].json(), "remaining": 0}
        assert all(
            r.json()["item_id"] == lesson["items"][1]["id"] and r.json()["revision"] == 2
            for r in responses
        )
        responses = requests("POST", url, command(state, "next"), command(state, "previous"))
        assert sorted(r.status_code for r in responses) == [200, 409]
        assert first.get(public(meeting)).json()["revision"] == 3
        with sessions() as db:
            assert len(db.scalars(select(PresentationCommand)).all()) == 2
        assert first.post("/auth/logout", headers=ORIGIN).status_code == 200
        with sessions() as db:
            assert not db.scalars(select(PresentationCommand)).all()


def test_phone_single_winner_duplicate_delivery_and_revoke_with_live_commands(app_clients):
    from app.models import Film
    from app.presentation_models import PresentationControl
    from test_remote import claim, issue, remote, send
    from test_presentations import PREP, command, cue_path, private, start
    from test_teaching import HEADERS, board, save

    _, sessions, host, first, second, _ = app_clients
    with sessions.begin() as db:
        db.add(
            Film(
                id="play",
                title="Clip",
                filename="clip.webm",
                content_type="video/webm",
                size_bytes=1,
                status="original",
                position=9,
            )
        )
    (config.MEDIA_ROOT / "clip.webm").write_bytes(b"synthetic")
    lesson = save(host, board("play", "play", "play"))
    assert (
        host.put(cue_path(lesson), json={**PREP, "owner": "owner"}, headers=HEADERS).status_code
        == 200
    )
    meeting = start(host, lesson)
    phones = [first, second]
    for client in phones:
        assert (
            client.post(
                "/auth/login",
                json={"email": "owner@example.test", "password": TEST_PASSWORD},
                headers=ORIGIN,
            ).status_code
            == 200
        )
    token = issue(host, meeting)
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(claim, client, meeting, token) for client in phones]
        results = [job.result(timeout=10) for job in jobs]
        statuses = [result.status_code for result in results]
        assert sorted(statuses) == [200, 409]
        accepted = results[statuses.index(200)].json()
        assert accepted["can_reveal"]
        phone, loser = phones[statuses.index(200)], phones[statuses.index(409)]
        assert loser.get(remote(meeting)).status_code == 404
        loser.cookies.clear()
        loser.cookies.update(phone.cookies)
        advance = command(accepted, "next")
        jobs = [pool.submit(send, client, meeting, advance) for client in phones]
        confirmed = [job.result(timeout=10).json() for job in jobs]
        assert confirmed[0] == confirmed[1]
        at = confirmed[0]
        assert at["index"] == 1 and at["revision"] == accepted["revision"] + 1
        host_job = pool.submit(
            host.post, private(meeting) + "/commands", json=command(at, "previous"), headers=HEADERS
        )
        phone_job = pool.submit(send, phone, meeting, command(at, "next"))
        assert sorted(job.result(timeout=10).status_code for job in (host_job, phone_job)) == [
            200,
            409,
        ]
        current = phone.get(remote(meeting)).json()
        assert current["index"] in (0, 2) and current["revision"] == at["revision"] + 1
        revoke = pool.submit(host.delete, private(meeting) + "/control", headers=HEADERS)
        pending = command(current, "play")
        phone_job = pool.submit(send, phone, meeting, pending)
        assert revoke.result(timeout=10).status_code == 204
        assert phone_job.result(timeout=10).status_code in (200, 404)
        assert send(phone, meeting, pending).status_code == 404
        assert not host.get(private(meeting)).json()["controller"]
    with sessions() as db:
        assert db.get(PresentationControl, meeting["id"]) is None


def test_roster_concurrent_edits_match_retries_and_season_changes_are_serialized(app_clients):
    from app.models import Film, Game, FilmPlayerLink
    from test_roster import change, entry, expected, match, patch, put, save
    from test_teaching import HEADERS

    _, sessions, first, second, _, _ = app_clients
    with sessions.begin() as db:
        db.add(Game(id="session", title="Team film", season="2026"))
        db.flush()
        db.add(
            Film(
                id="first",
                game_id="session",
                title="Play",
                filename="first.webm",
                size_bytes=5,
                status="original",
                content_type="video/webm",
                scout={"receiver": "#12"},
            )
        )
    (config.MEDIA_ROOT / "first.webm").write_bytes(b"video")
    candidate = entry()
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(put, client, candidate) for client in (first, second)]
        for job in jobs:
            response = job.result(timeout=10)
            assert response.status_code == 200 and response.json() == {**candidate, "revision": 1}
        saved = response.json()
        jobs = [
            pool.submit(put, client, {**saved, "name": label})
            for client, label in ((first, "R"), (second, "Q"))
        ]
        results = [job.result(timeout=10) for job in jobs]
        assert sorted(result.status_code for result in results) == [200, 409]
        other = save(first, entry())["id"]
        choices = [saved["id"], other]
        jobs = [
            pool.submit(match, client, change(player))
            for client, player in zip((first, second), choices)
        ]
        results = [job.result(timeout=10) for job in jobs]
        assert sorted(result.status_code for result in results) == [200, 409]
        winner = next(
            result.json()[0]["player_links"]["receiver"]
            for result in results
            if result.status_code == 200
        )
        jobs = [
            pool.submit(match, client, change(None, expected=winner)) for client in (first, second)
        ]
        for job in jobs:
            result = job.result(timeout=10)
            assert result.status_code == 200 and result.json()[0]["player_links"] == {}
        original = {"receiver": expected("#12")}
        jobs = [
            pool.submit(patch, client, player_links={"receiver": player}, expected_players=original)
            for client, player in zip((first, second), choices)
        ]
        results = [job.result(timeout=10) for job in jobs]
        assert sorted(result.status_code for result in results) == [200, 409]
        winner = next(
            result.json()["player_links"]["receiver"]
            for result in results
            if result.status_code == 200
        )
        assert match(first, change(None, expected=winner)).status_code == 200
        # Whichever writer acquired the team lock first, no old-season link can survive.
        link = pool.submit(
            patch, first, player_links={"receiver": winner}, expected_players=original
        )
        switch = pool.submit(
            second.put,
            "/api/games/session",
            headers=HEADERS,
            json={"title": "New", "season": "2027"},
        )
        assert link.result(timeout=10).status_code in (200, 409)
        assert switch.result(timeout=10).status_code == 200
    with sessions() as db:
        assert db.get(Game, "session").season == "2027"
        assert not db.scalars(select(FilmPlayerLink)).all()
        assert db.get(Film, "first").scout == {"receiver": "#12"}


def test_breakdown_competing_confirmations_retry_and_copy_order(app_clients):
    from app.models import Film, Game
    from app.account_models import Audit
    from test_breakdown import row, submit
    from test_teaching import HEADERS

    _, sessions, first, second, _, _ = app_clients
    with sessions.begin() as db:
        db.add(Game(id="match", title="Practice"))
        db.flush()
        for i, key in enumerate(("first", "second")):
            db.add(
                Film(
                    id=key,
                    game_id="match",
                    title="Same",
                    filename=key + ".webm",
                    size_bytes=5,
                    status="original",
                    content_type="video/webm",
                    position=i + 1,
                )
            )
    choices = [
        row("first", {"formation": label}, {"formation": ""}) for label in ("Trips", "Doubles")
    ]
    common = row("second", {"scout": {"motion": "Jet"}}, {"scout": {"motion": ""}})
    clients = (first, second)
    with ThreadPoolExecutor(max_workers=2) as pool:
        for client, change in zip(clients, choices):
            assert submit(client, change, common).json()["errors"] == []
        jobs = [
            pool.submit(submit, c, change, common, commit=True)
            for c, change in zip(clients, choices)
        ]
        results = [job.result(timeout=10).json() for job in jobs]
        assert sorted(len(result["films"]) for result in results) == [0, 2]
        winner = next(result for result in results if result["films"])
        loser = next(result for result in results if result["errors"])
        assert loser["errors"] == [{"film_id": "first", "detail": "Play changed. Preview again."}]
        change = choices[results.index(winner)]
        jobs = [pool.submit(submit, c, change, common, commit=True) for c in clients]
        assert all(job.result(timeout=10).json() == winner for job in jobs)
        with sessions() as db:
            assert (
                len(db.scalars(select(Audit).filter_by(action="film.metadata.update")).all()) == 2
            )
        clone = row("second", change["changes"], {"formation": ""})
        assert not submit(first, clone, copy_from="first").json()["errors"]
        copy = pool.submit(submit, first, clone, copy_from="first", commit=True)
        reorder = pool.submit(
            second.post,
            "/api/plays/order",
            headers=HEADERS,
            json={"game_id": "match", "film_ids": ["second", "first"]},
        )
        assert reorder.result(timeout=10).status_code == 200
        result = copy.result(timeout=10).json()
        with sessions() as db:
            target = db.get(Film, "second")
            assert target.position == 1
            if result["films"]:
                assert target.formation == change["changes"]["formation"]
            else:
                assert result["errors"][0]["detail"] == "These plays are no longer adjacent."
                assert not target.formation
        assert submit(first, clone, commit=True, copy_from="first").json()["films"] == []


def test_metric_retries_edits_deletes_and_named_creates_are_serialized(app_clients):
    from app.models import TeamMetric
    from test_metrics import metric, put, remove, rule

    _, sessions, first, second, _, _ = app_clients
    with ThreadPoolExecutor(max_workers=2) as pool:

        def together(a, b):
            jobs = [
                pool.submit(action, client, data)
                for client, (action, data) in zip((first, second), (a, b))
            ]
            return [job.result(timeout=10) for job in jobs]

        data = metric()
        saved = {**data, "revision": 1}
        results = together((put, data), (put, data))
        assert all(result.status_code == 200 and result.json() == saved for result in results)
        edits = [(put, {**saved, "count": [rule("down", "eq", value)]}) for value in (1, 2)]
        results = together(*edits)
        assert sorted(result.status_code for result in results) == [200, 409]
        current = next(result.json() for result in results if result.is_success)
        results = together((put, {**current, "qualify": []}), (remove, current))
        assert [result.status_code for result in results] in ([200, 409], [409, 204])
        assert put(first, data).status_code == 409
        results = together((put, metric(name="Straße")), (put, metric(name="STRASSE")))
        assert sorted(result.status_code for result in results) == [200, 409]
    with sessions() as db:
        assert db.get(TeamMetric, data["id"]).revision == 3
        assert db.scalars(select(TeamMetric).where(TeamMetric.name_key == "strasse")).one()


def test_metric_sample_is_consistent_across_query_batches_and_concurrent_reorder(app_clients):
    from app.models import Film, Game
    from test_metrics import evaluate, metric
    from test_teaching import HEADERS

    _, sessions, first, second, _, _ = app_clients
    ids = [f"play-{index}" for index in range(220)]
    with sessions.begin() as db:
        db.add(Game(id="match", title="Practice"))
        db.flush()
        for i, key in enumerate(ids):
            db.add(
                Film(
                    id=key,
                    game_id="match",
                    title="Same",
                    filename=key + ".webm",
                    size_bytes=5,
                    status="original",
                    content_type="video/webm",
                    scout={"unit": "O"},
                    distance=0 if i % 2 == 0 else 10,
                    position=i + 1,
                )
            )
    with ThreadPoolExecutor(max_workers=2) as pool:
        sample = pool.submit(evaluate, first, metric(), *sorted(ids))
        reorder = pool.submit(
            second.post,
            "/api/plays/order",
            headers=HEADERS,
            json={"game_id": "match", "film_ids": ids[::-1]},
        )
        assert reorder.result(timeout=10).status_code == 200
        response = sample.result(timeout=10)
        assert response.status_code == 200, response.text
        expected = {"denominator": ids[::-1], "numerator": ids[::2][::-1], "missing": []}
        assert response.json() in (
            expected,
            {"denominator": ids, "numerator": ids[::2], "missing": []},
        )
        assert evaluate(first, metric(), *ids).json() == expected


def test_scouting_names_legacy_edits_and_unit_removal_serialize_with_confirmations(app_clients):
    from app.models import Game
    from test_scouting import ROOT, link, matchup, opponent, pair, put
    from test_teaching import HEADERS
    from test_templates import save as setup

    _, sessions, first, second, _, _ = app_clients
    with sessions.begin() as db:
        db.add(Game(id="match", title="Match", home_team="SAI", away_team="PAN"))
    with ThreadPoolExecutor(max_workers=2) as pool:
        competing = [(first, opponent("North", "Straße")), (second, opponent("South", "STRASSE"))]
        jobs = [pool.submit(put, c, data) for c, data in competing]
        assert sorted(job.result(timeout=10).status_code for job in jobs) == [200, 409]
        saints, panthers = pair(first)
        data = matchup(saints, panthers)
        jobs = [pool.submit(link, c, data) for c in (first, second)]
        for job in jobs:
            assert job.result(timeout=10).json() == {**data, "revision": 1}
        updates = [
            pool.submit(link, c, {**data, "offense_id": identity, "revision": 1})
            for c, identity in ((first, None), (second, panthers["id"]))
        ]
        assert sorted(job.result(timeout=10).status_code for job in updates) == [200, 409]
        confirm = pool.submit(link, first, {**data, "revision": 2})
        neutral = pool.submit(setup, second, 0, football=False)
        assert not neutral.result(timeout=10)["base"]["football"]
        assert confirm.result(timeout=10).status_code in (200, 409, 422)
        current = first.get(ROOT).json()["matchups"][0]
        assert current["offense_id"] is None
        setup(first, 1, football=True)
        confirm = pool.submit(link, first, {**data, "revision": current["revision"]})
        rename = pool.submit(
            second.put,
            "/api/games/match",
            headers=HEADERS,
            json={"home_team": "Other", "away_team": "PAN"},
        )
        assert rename.result(timeout=10).status_code == 200
        assert confirm.result(timeout=10).status_code in (200, 409)
        updated = first.get(ROOT).json()["matchups"][0]
        assert updated["home_team"] == "Other"
        assert updated["offense_id"] is updated["home_id"] is updated["away_id"] is None


def test_possessions_serialize_retries_competing_edits_reorder_and_target_changes(app_clients):
    from app.models import Film, Game
    from test_possessions import get, linked, put, row
    from test_roster import patch
    from test_teaching import HEADERS

    _, sessions, first, second, _, _ = app_clients
    with sessions.begin() as db:
        db.add(Game(id="match", title="Team film", season="2026"))
        db.flush()
        for index, key in enumerate(("first", "second"), 1):
            db.add(
                Film(
                    id=key,
                    game_id="match",
                    title=key,
                    position=index,
                    filename=key + ".webm",
                    size_bytes=5,
                    status="original",
                    content_type="video/webm",
                    scout={"unit": "O"},
                )
            )
    empty = get(first)
    with ThreadPoolExecutor(max_workers=2) as pool:
        # Either metadata request could be first to create the invalidation record.
        jobs = [
            pool.submit(patch, client, film, result="Inc")
            for client, film in ((first, "first"), (second, "second"))
        ]
        assert [job.result(timeout=10).status_code for job in jobs] == [200, 200]
        current = get(first)
        assert current["revision"] == empty["revision"] + 2
        assert put(first, {**empty, "plays": [row(drive="Old")]}).status_code == 409
        draft = {**current, "plays": [row(drive="A")]}
        jobs = [pool.submit(put, c, draft) for c in (first, second)]
        for job in jobs:
            response = job.result(timeout=10)
            assert response.status_code == 200 and response.json() == {
                **draft,
                "revision": current["revision"] + 1,
            }
        saved = response.json()
        jobs = [
            pool.submit(put, c, {**saved, "red_zone": zone})
            for c, zone in ((first, 10), (second, 20))
        ]
        assert sorted(job.result(timeout=10).status_code for job in jobs) == [200, 409]
        player = linked(first)
        confirm = {**get(first), "plays": [row(drive="A", target_id=player)]}
        save = pool.submit(put, first, confirm)
        change = pool.submit(patch, second, "first", result="Sack")
        assert change.result(timeout=10).is_success
        assert save.result(timeout=10).status_code in (200, 409)
        updated = get(first)
        assert updated["plays"] == [row(drive="A")]
        assert put(first, confirm).status_code == 409
        save = pool.submit(put, first, {**updated, "plays": [row(drive="B")]})
        reorder = pool.submit(
            second.post,
            "/api/plays/order",
            headers=HEADERS,
            json={"game_id": "match", "film_ids": ["second", "first"]},
        )
        assert reorder.result(timeout=10).is_success
        status = save.result(timeout=10).status_code
        assert status in (200, 409)
        final = get(first)
        assert final["film_ids"] == ["second", "first"]
        assert final["plays"] == [row(drive="B" if status == 200 else "A")]


def review_fixture(sessions):
    from app.models import Film, Game

    with sessions.begin() as db:
        db.add(Game(id="match", title="Review", season="2026"))
        db.flush()
        db.add(
            Film(
                id="first",
                game_id="match",
                title="Review play",
                filename="first.webm",
                size_bytes=5,
                status="original",
                content_type="video/webm",
            )
        )
    (config.MEDIA_ROOT / "first.webm").write_bytes(b"video")


def test_review_tags_quizzes_and_exclusive_replies_serialize(app_clients, monkeypatch):
    from app import worker
    from test_player_review import (
        ASK,
        QUESTIONS,
        TAGS,
        bind_review,
        play,
        quiz,
        quiz_url,
        question,
        tags,
    )
    from test_roster import entry, save as register
    from test_teaching import HEADERS, board, save
    from test_team_memberships import choose

    _, sessions, first, second, member, _ = app_clients
    review_fixture(sessions)
    with sessions.begin() as db:
        db.add(Membership(id="member", user_id="coach2", team_id=INITIAL_TEAM, role="player"))
    assert choose(member, INITIAL_TEAM).is_success
    bind_review(first, "owner")
    bind_review(second, "coach1")
    bind_review(member, "coach2")
    key = register(first, entry())["id"]
    url = quiz_url(save(first, board("first")))
    monkeypatch.setattr(worker, "probe_duration", lambda path: 6.0)
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(tags, client, play(key)) for client in (first, second)]
        for job in jobs:
            response = job.result(timeout=10)
            assert response.status_code == 200 and response.json() == play(key, revision=1), (
                response.text
            )
        jobs = [
            pool.submit(tags, client, play(key, role, revision=1))
            for client, role in ((first, "GK"), (second, "Defender"))
        ]
        assert sorted(job.result(timeout=10).status_code for job in jobs) == [200, 409]
        assert first.get(TAGS).json()["plays"][0]["revision"] == 2
        jobs = [
            pool.submit(c.put, url, json=quiz(question=q), headers=HEADERS)
            for c, q in ((first, "What?"), (second, "Where?"))
        ]
        assert sorted(job.result(timeout=10).status_code for job in jobs) == [200, 409]
        assert first.get(url).json()["revision"] == 1
        question_data = question()
        asked = member.post(ASK, json=question_data, headers=HEADERS)
        assert asked.status_code == 200, asked.text
        path = QUESTIONS + "/" + question_data["id"] + "/reply"
        jobs = [
            pool.submit(c.put, path, json={"answer": answer}, headers=HEADERS)
            for c, answer in ((first, "Yes"), (second, "No"))
        ]
        assert sorted(job.result(timeout=10).status_code for job in jobs) == [200, 409]
        assert member.get(QUESTIONS).json()[0]["answer"] in ("Yes", "No")


def test_review_duration_probe_releases_lock_then_rechecks_login_and_source(
    app_clients, monkeypatch
):
    from app import worker
    from test_player_review import ASK, QUESTIONS, bind_review, question
    from test_teaching import HEADERS

    _, sessions, admin, coach, _, _ = app_clients
    review_fixture(sessions)
    bind_review(admin, "owner")
    bind_review(coach, "coach1")
    started, finish = threading.Event(), threading.Event()

    def probe(path):
        started.set()
        assert finish.wait(timeout=10)
        return 6.0

    monkeypatch.setattr(worker, "probe_duration", probe)
    with ThreadPoolExecutor(max_workers=2) as pool:
        job = pool.submit(coach.post, ASK, json=question(), headers=HEADERS)
        assert started.wait(timeout=10)
        # Revocation must not wait on FFprobe, and a completed probe cannot
        # authorize a write on the old login.
        revoked = pool.submit(admin.post, "/admin/users/coach1/revoke-sessions", headers=HEADERS)
        try:
            assert revoked.result(timeout=5).is_success
        finally:
            finish.set()
        assert job.result(timeout=10).status_code in (401, 403, 409)
        assert admin.get(QUESTIONS).json() == []
        started.clear()
        finish.clear()
        (config.MEDIA_ROOT / "first.webm").write_bytes(b"new local content")
        job = pool.submit(admin.post, ASK, json=question(), headers=HEADERS)
        assert started.wait(timeout=10)
        (config.MEDIA_ROOT / "first.webm").write_bytes(b"another source")
        finish.set()
        assert job.result(timeout=10).status_code == 409
        assert admin.get(QUESTIONS).json() == []


def test_highlight_approval_single_export_and_mid_render_revocation(app_clients, monkeypatch):
    from app import highlight_worker, worker
    from test_highlights import PATH, approve, job, nominate, submit, video
    from test_player_review import bind_review

    _, sessions, first, second, _, _ = app_clients
    review_fixture(sessions)
    bind_review(first, "owner")
    bind_review(second, "coach1")
    with ThreadPoolExecutor(max_workers=2) as pool:
        posted = [pool.submit(nominate, c) for c in (first, second)]
        for future in posted:
            response = future.result(timeout=10)
            assert response.status_code == 200 and response.json()["revision"] == 1, response.text
        changes = [
            pool.submit(approve, c, approved=a, consent=not a)
            for c, a in ((first, True), (second, False))
        ]
        assert sorted(f.result(timeout=10).status_code for f in changes) == [200, 409]
        assert approve(first, revision=2).json()["revision"] == 3
        proposals = [{**job(revision=3), "owner": "owner"} for _ in range(2)]
        queued = [pool.submit(submit, first, proposal) for proposal in proposals]
        answers = [f.result(timeout=10) for f in queued]
        assert sorted(r.status_code for r in answers) == [200, 409], [r.text for r in answers]
        data = proposals[next(i for i, r in enumerate(answers) if r.status_code == 200)]
        assert submit(first, data).json()["state"] == "queued"
        assert second.get(PATH).json()["jobs"] == []
        started = threading.Event()
        done = threading.Event()

        def render(paths, pending, heartbeat):
            pending.write_bytes(b"partial")
            started.set()
            assert done.wait(timeout=10)

        monkeypatch.setattr(highlight_worker, "render", render)
        claim = pool.submit(worker.process_next, sessions)
        try:
            assert started.wait(timeout=10)
            assert first.get(PATH).json()["jobs"][0]["state"] == "processing"
            assert approve(second, revision=3, consent=False).is_success
            assert approve(second, revision=4).is_success
        finally:
            done.set()
        assert claim.result(timeout=10)
    assert first.get(video(data)).status_code == 404
    assert submit(first, data).json()["reason"] == "approval"
    assert not list((config.MEDIA_ROOT / ".highlights").iterdir())


def test_frame_decode_drops_locks_and_rechecks_login_and_source(app_clients, monkeypatch):
    from app import frame_times
    from test_previews import FRAMES, HEADERS, RETRY

    _, sessions, admin, coach, _, _ = app_clients
    review_fixture(sessions)
    started, finish = threading.Event(), threading.Event()

    def probe(*_):
        started.set()
        assert finish.wait(timeout=10)
        return {"times": [0, 0.5], "duration": 1}

    monkeypatch.setattr(frame_times, "timing", probe)
    with ThreadPoolExecutor(max_workers=2) as pool:
        retries = [pool.submit(c.post, RETRY, headers=HEADERS) for c in (admin, coach)]
        assert all(r.result(timeout=10).json()["preview_status"] == "queued" for r in retries)
        pending = pool.submit(coach.get, FRAMES)
        assert started.wait(timeout=10)
        try:
            revoke = pool.submit(admin.post, "/admin/users/coach1/revoke-sessions", headers=ORIGIN)
            assert revoke.result(timeout=5).is_success
        finally:
            finish.set()
        assert pending.result(timeout=10).status_code in (401, 403, 409)
        started.clear()
        finish.clear()
        changed = pool.submit(admin.get, FRAMES)
        assert started.wait(timeout=10)
        (config.MEDIA_ROOT / "first.webm").write_bytes(b"replacement")
        finish.set()
        assert changed.result(timeout=10).status_code == 409
