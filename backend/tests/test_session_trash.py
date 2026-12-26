"""Session visibility, retention, recovery and worker cleanup across media states."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from app import config, health, session_trash, worker
from app.account_models import INITIAL_ORGANIZATION, INITIAL_TEAM, Audit, OrganizationAdmin, Team
from app.main import app
from app.models import Clip, Comment, DrawingScene, Film, Game
from test_accounts import ORIGIN, login
from test_session_transfers import COPY, MOVE, TARGETS, TRANSFER, seed

pytest_plugins = ("test_accounts",)
TRASH = "/api/games/match/trash"
RESTORE = "/api/games/match/restore"
LIST = "/api/games/trash"
CONFIRM = dict(
    id="match",
    title="Team film",
    week=3,
    season="2026",
    played_on=None,
    film_ids=["second", "first"],
)
CLOCK = datetime(2027, 2, 1, 12, 3, 5, 654321, tzinfo=timezone.utc)
DEADLINE = CLOCK + timedelta(days=30)


@pytest.fixture
def library(accounts, monkeypatch):
    client, sessions = accounts
    seed(sessions)
    login(client)
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    monkeypatch.setattr(worker, "utc_now", lambda: CLOCK)
    return client, sessions


def trash(client):
    result = client.post(TRASH, headers=ORIGIN, json=CONFIRM)
    assert result.json() == {"id": "match", "action": "trash"}
    listing = client.get(LIST)
    assert listing.headers["Cache-Control"] == "private, no-store"
    assert listing.json() == [
        dict(
            id="match",
            title="Team film",
            season="2026",
            week=3,
            played_on=None,
            film_count=2,
            deleted_at=CLOCK.isoformat(),
            purge_at=DEADLINE.isoformat(),
            restorable=True,
        )
    ]
    return {"deleted_at": CLOCK.isoformat()}


def test_session_trash_hides_all_routes_and_restores_data_and_media(library, monkeypatch):
    client, sessions = library
    paths = ["/api/games", "/api/films"] + [
        "/api/films/first/" + action for action in ("comments", "drawings", "clips", "video")
    ]
    original = [client.get(path).content for path in paths]
    assert client.post(TRASH, json=CONFIRM).status_code == 403
    restore = trash(client)
    assert [g["id"] for g in client.get(paths[0]).json()] == ["stay"]
    assert [f["id"] for f in client.get(paths[1]).json()] == ["else"]
    for path in [*paths[2:], TARGETS]:
        assert client.get(path).status_code == 404
    for method, path, body in [
        ("POST", TRANSFER, MOVE),
        ("POST", TRANSFER, COPY),
        ("PUT", "/api/games/match", {"title": "Changed"}),
        ("PATCH", "/api/films/first", {"title": "Changed"}),
        ("POST", "/api/films/first/game", {"game_id": None}),
        ("POST", "/api/films/else/game", {"game_id": "match"}),
        ("POST", "/api/films/assign-session", {"game_id": "stay", "film_ids": ["first"]}),
        ("POST", "/api/films/first/comments", {"body": "Change"}),
        ("DELETE", "/api/films/first/comments/note", None),
        ("POST", "/api/films/first/clips", {"title": "Cut", "start_seconds": 1, "end_seconds": 3}),
        ("DELETE", "/api/films/first/clips/cut", None),
        ("POST", "/api/films/first/retry", None),
        ("DELETE", "/api/films/first", None),
    ]:
        response = client.request(method, path, json=body, headers=ORIGIN)
        assert response.status_code == 404, (path, response.text)
    assert (
        client.post(
            "/api/films",
            data={"game_id": "match", "title": "Test"},
            files={"video": ("new.webm", b"new", "video/webm")},
            headers=ORIGIN,
        ).status_code
        == 404
    )
    assert not worker.process_next(sessions)
    monkeypatch.setattr(session_trash, "now", lambda: DEADLINE - timedelta(microseconds=1))
    assert (
        client.post(RESTORE, json={"deleted_at": DEADLINE.isoformat()}, headers=ORIGIN).status_code
        == 409
    )
    assert client.post(RESTORE, json=restore, headers=ORIGIN).json() == {
        "id": "match",
        "action": "restore",
    }
    assert client.get(LIST).json() == []
    assert [client.get(path).content for path in paths] == original
    with sessions() as db:
        events = db.scalars(
            select(Audit)
            .where(Audit.action.in_(("games.trash", "games.restore")))
            .order_by(Audit.created_at)
        ).all()
        assert [event.action for event in events] == ["games.trash", "games.restore"]
        assert all(
            event.team_id == INITIAL_TEAM
            and event.organization_id == INITIAL_ORGANIZATION
            and event.actor == "admin"
            for event in events
        )


def test_confirmed_identity_team_and_clip_set_are_required(library):
    client, sessions = library
    assert client.post(TRASH, headers=ORIGIN).status_code == 422
    for change in (
        {"id": "stay"},
        {"week": None},
        {"title": "Cloud"},
        {"season": "2024"},
        {"played_on": "2025-01-03"},
        {"film_ids": ["first", "else"]},
        {"film_ids": ["first", "first"]},
    ):
        assert client.post(TRASH, json={**CONFIRM, **change}, headers=ORIGIN).status_code == 409
    assert (
        client.post(TRASH, json=CONFIRM, headers={**ORIGIN, "X-Filmhub-Team": "other"}).status_code
        == 409
    )
    with sessions.begin() as db:
        db.get(Film, "second").status = "deleting"
    assert client.post(TRASH, headers=ORIGIN, json=CONFIRM).status_code == 409
    assert not client.get(LIST).json()
    with sessions.begin() as db:
        db.get(Film, "second").status = "ready"
    with TestClient(app) as player, TestClient(app) as other:
        login(player, "player")
        login(other, "other")
        for path, body in [(TRASH, CONFIRM), (RESTORE, {"deleted_at": CLOCK.isoformat()})]:
            assert player.post(path, headers=ORIGIN, json=body).status_code == 403
            assert other.post(path, headers=ORIGIN, json=body).status_code == 404
        assert player.get(LIST).status_code == 403
        with sessions.begin() as db:
            db.add(OrganizationAdmin(organization_id=INITIAL_ORGANIZATION, user_id="player"))
        restore = trash(player)
        assert other.get(LIST).json() == []
        assert other.post(RESTORE, headers=ORIGIN, json=restore).status_code == 404
        assert player.post(RESTORE, headers=ORIGIN, json=restore).status_code == 200


def test_worker_claim_is_durable_and_retry_respects_hardlinks_and_ownership(library, monkeypatch):
    client, sessions = library
    target = client.post(TRANSFER, json=COPY, headers=ORIGIN).json()["id"]
    restore = trash(client)
    monkeypatch.setattr(session_trash, "now", lambda: DEADLINE)
    monkeypatch.setattr(worker, "utc_now", lambda: DEADLINE)
    assert client.post(RESTORE, headers=ORIGIN, json=restore).status_code == 410
    assert not client.get(LIST).json()[0]["restorable"]
    assert worker.process_next(sessions)  # Durable claim before the first unlink
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    monkeypatch.setattr(worker, "utc_now", lambda: CLOCK)
    assert client.post(RESTORE, headers=ORIGIN, json=restore).status_code == 410
    with monkeypatch.context() as broken:

        def fail(*args):
            raise OSError("temporarily unavailable")

        broken.setattr(worker, "cleanup_film", fail)
        cooldowns = {}
        assert not worker.process_next(sessions, cooldowns)
        assert "game:match" in cooldowns
        assert (config.MEDIA_ROOT / "first.webm").is_file()
    assert worker.process_next(sessions)
    assert worker.process_next(sessions)
    assert not worker.process_next(sessions)
    with sessions() as db:
        assert db.get(Game, "match") is None
        for model, key in (
            (Clip, "cut"),
            (Comment, "note"),
            (DrawingScene, "scene"),
            (Film, "first"),
            (Film, "second"),
        ):
            assert db.get(model, key) is None
        assert db.get(Game, "stay") and db.get(Film, "else")
        assert db.scalar(select(Audit).filter_by(action="games.purge")).team_id == INITIAL_TEAM
        copied = db.scalars(select(Film).filter_by(game_id=target)).all()
        assert len(copied) == 2
        for film in copied:
            assert (config.MEDIA_ROOT / film.filename).read_bytes() == b"video"
    assert not (config.MEDIA_ROOT / "first.webm").exists()
    assert not (config.MEDIA_ROOT / "second.playback.mp4").exists()


def test_session_retention_pauses_queue_and_waits_for_active_conversion(library, monkeypatch):
    client, sessions = library
    with sessions.begin() as db:
        db.get(Film, "first").status = "queued"
        db.get(Film, "second").status = "failed"
    trash(client)
    with sessions() as db:
        assert not any(health.queue_status(db).values())
    assert not worker.process_next(sessions)
    with sessions.begin() as db:
        db.get(Film, "second").status = "processing"
        db.get(Team, INITIAL_TEAM).deleted_at = CLOCK + timedelta(days=10)
    monkeypatch.setattr(worker, "utc_now", lambda: DEADLINE)
    assert not worker.process_next(sessions)
    with sessions.begin() as db:
        db.get(Film, "second").status = "ready"
    for _ in range(3):
        assert worker.process_next(sessions)
    with sessions() as db:
        assert db.get(Game, "match") is None
        assert db.get(Team, INITIAL_TEAM) and db.get(Game, "stay")


def test_empty_session_proxy_and_atomic_rollback(library, monkeypatch):
    client, sessions = library
    with sessions.begin() as db:
        db.add(Game(id="empty", title="Empty"))
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "key")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"editor"})
    headers = {"X-Filmhub-Proxy-Key": "key", "X-Filmhub-User": "editor"}
    path = "/api/games/empty/trash"
    payload = dict(id="empty", title="Empty", season="", week=None, played_on=None, film_ids=[])
    assert client.get(LIST, headers={**headers, "X-Filmhub-User": "member"}).status_code == 403
    with monkeypatch.context() as broken:

        def fail(*args, **kwargs):
            raise RuntimeError("audit failed")

        broken.setattr(session_trash, "audit", fail)
        with pytest.raises(RuntimeError, match="audit failed"):
            client.post(path, headers=headers, json=payload)
    assert client.get(LIST, headers=headers).json() == []
    assert client.post(path, headers=headers, json=payload).status_code == 200
    assert client.get(LIST, headers=headers).json()[0]["film_count"] == 0
    monkeypatch.setattr(worker, "utc_now", lambda: DEADLINE)
    assert worker.process_next(sessions)
    assert worker.process_next(sessions)
    assert not client.get(LIST, headers=headers).json()
