"""One session can cross an authorized same-club boundary, never an entire team."""

from hashlib import sha256

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from test_accounts import ORIGIN, login

from app import config, worker, session_transfers
from app.account_models import (
    INITIAL_ORGANIZATION,
    INITIAL_TEAM,
    Audit,
    Membership,
    Organization,
    OrganizationAdmin,
    Team,
    now,
)
from app.main import app
from app.models import Clip, Comment, DrawingScene, Film, Game

pytest_plugins = ("test_accounts",)
TARGETS = "/api/games/match/transfer-targets"
TRANSFER = "/api/games/match/transfer"
MOVE = {"action": "move", "destination_team_id": "other"}
COPY = {**MOVE, "action": "copy"}


def seed(sessions):
    with sessions.begin() as db:
        db.add(
            Game(
                id="match",
                title="Team film",
                tags=["week 1"],
                season="2026",
                week=3,
                home_team="SAI",
                away_team="PAN",
            )
        )
        db.add(Game(id="stay", title="Other session"))
        db.flush()
        for key, position, status in [
            ("first", 1, "original"),
            ("second", 2, "ready"),
            ("else", 1, "original"),
        ]:
            db.add(
                Film(
                    id=key,
                    title=key,
                    game_id="stay" if key == "else" else "match",
                    filename=key + ".webm",
                    status=status,
                    position=position,
                    content_type="video/webm",
                    size_bytes=5,
                    source_sha256=sha256(b"video").hexdigest(),
                    tags=["review"],
                    scout={"unit": "O"},
                    down=2,
                    distance=7,
                    formation="Spread",
                    pass_outcome="complete",
                )
            )
            (config.MEDIA_ROOT / (key + ".webm")).write_bytes(b"video")
        (config.MEDIA_ROOT / "second.playback.mp4").write_bytes(b"converted")
        db.flush()
        db.add(Clip(id="cut", film_id="first", title="Catch", start_seconds=2, end_seconds=4))
        db.add(
            Comment(
                id="note",
                film_id="first",
                author="Original",
                author_user_id="player",
                body="Watch this",
            )
        )
        db.add(
            DrawingScene(
                id="scene",
                film_id="first",
                time_us=123456,
                schema_version=1,
                author="Coach",
                revision=2,
                shapes=[
                    {
                        "id": "line",
                        "type": "line",
                        "points": [{"x": 0.0, "y": 0.0}, {"x": 0.6, "y": 0.6}],
                        "width": 0.01,
                        "color": "#000000",
                    }
                ],
            )
        )


@pytest.mark.parametrize("action", ["move", "copy"])
def test_whole_session_and_only_its_contents_retain_attribution_and_order(accounts, action):
    client, sessions = accounts
    seed(sessions)
    login(client)
    assert client.get(TARGETS).json() == [{"id": "other", "name": "Other"}]
    film_url = "/api/films/first/"
    original = {
        key: client.get(film_url + key).json()[0] for key in ["comments", "clips", "drawings"]
    }
    result = client.post(TRANSFER, json={**MOVE, "action": action}, headers=ORIGIN)
    assert result.status_code == 200, result.text
    target = result.json()["id"]
    copying = action == "copy"
    assert (target != "match") == copying
    assert result.json() == {"action": action, "id": target, "team_id": "other"}
    assert client.get("/api/me").json()["team_id"] == INITIAL_TEAM
    assert {g["id"] for g in client.get("/api/games").json()} == (
        {"match", "stay"} if copying else {"stay"}
    )
    assert {f["id"] for f in client.get("/api/films").json()} == (
        {"first", "second", "else"} if copying else {"else"}
    )
    for key in ["video", *original]:
        assert client.get(film_url + key).status_code == (200 if copying else 404)
    history = client.get(f"/api/organizations/{INITIAL_ORGANIZATION}/audit").json()
    event = next(entry for entry in history if entry["action"] == "games." + action)
    assert event["team_id"] == INITIAL_TEAM and event["target"] == target
    assert event["details"] == {
        "source_team_id": INITIAL_TEAM,
        "destination_team_id": "other",
        "film_count": 2,
    }
    with TestClient(app) as destination:
        login(destination, "other")
        game = next(g for g in destination.get("/api/games").json() if g["id"] == target)
        assert (
            game["title"] == "Team film" and game["tags"] == ["week 1"] and game["season"] == "2026"
        )
        assert game["week"] == 3
        assert (game["home_team"], game["away_team"]) == ("SAI", "PAN")
        films = [f for f in destination.get("/api/films").json() if f["game_id"] == target]
        assert [f["title"] for f in films] == ["first", "second"]
        assert [f["position"] for f in films] == [1, 2]
        first, second = films
        duplicate = destination.post(
            "/api/films",
            data={"title": "Retry", "game_id": target, "skip_duplicates": "true"},
            files={"video": ("renamed.webm", b"video", "video/webm")},
            headers=ORIGIN,
        )
        assert duplicate.status_code == 200 and duplicate.json()["id"] == first["id"]
        assert first["scout"] == {"unit": "O"} and first["pass_outcome"] == "complete"
        assert first["formation"] == "Spread" and first["tags"] == ["review"]
        assert (first["id"] != "first") == copying
        path = "/api/films/" + first["id"] + "/"
        assert destination.get(path + "video").content == b"video"
        assert destination.get("/api/films/" + second["id"] + "/video").content == b"converted"
        for key, item in original.items():
            current = destination.get(path + key).json()[0]
            assert (item["id"] != current["id"]) == copying
            assert current == {**item, "id": current["id"], "film_id": first["id"]}
        with sessions() as db:
            assert (
                db.scalar(select(Comment.author_user_id).filter_by(film_id=first["id"])) == "player"
            )
            assert db.get(Game, "stay").team_id == INITIAL_TEAM
            assert db.get(Film, "else").team_id == INITIAL_TEAM
            assert db.get(Film, "other-film").game_id == "other-game"
            assert db.get(Audit, event["id"]).details["source_game_id"] == "match"
        if copying:
            # Metadata and records are independent, but neither media file was duplicated.
            with sessions() as db:
                copied = db.get(Film, second["id"])
                root = config.MEDIA_ROOT
                assert (root / copied.filename).samefile(root / "second.webm")
                assert (root / (copied.id + ".playback.mp4")).samefile(root / "second.playback.mp4")
            assert (
                destination.patch(
                    path.rstrip("/"), headers=ORIGIN, json={"formation": "Bunch"}
                ).status_code
                == 200
            )
            assert (
                next(f for f in client.get("/api/films").json() if f["id"] == "first")["formation"]
                == "Spread"
            )
            assert destination.delete(path.rstrip("/"), headers=ORIGIN).status_code == 202
            assert worker.process_next(sessions)
            assert client.get(film_url + "video").content == b"video"
            assert client.get(film_url + "comments").json()[0] == original["comments"]
            assert client.delete("/api/films/second", headers=ORIGIN).status_code == 202
            assert worker.process_next(sessions)
            assert destination.get("/api/films/" + second["id"] + "/video").content == b"converted"
        else:
            assert client.post(TRANSFER, json=MOVE, headers=ORIGIN).status_code == 404


def test_transfer_permissions_discovery_and_stale_selection(accounts, monkeypatch):
    client, sessions = accounts
    seed(sessions)
    assert client.get(TARGETS).status_code == 401
    for user in ["player", "ops"]:
        login(client, user)
        assert client.get(TARGETS).status_code == 403
        assert client.post(TRANSFER, json=MOVE, headers=ORIGIN).status_code == 403
    login(client, "other")
    assert client.get(TARGETS).status_code == 403
    with sessions.begin() as db:
        db.get(Membership, "player").role = "coach"
        db.add(Team(id="hidden", name="Hidden", deleted_at=now()))
        db.add(Organization(id="foreign", name="Another club"))
        db.flush()
        db.add(Team(id="away", name="Away", organization_id="foreign"))
    login(client, "player")
    assert client.get(TARGETS).status_code == 403
    assert client.post(TRANSFER, headers=ORIGIN, json=MOVE).status_code == 403
    with sessions.begin() as db:
        db.add(OrganizationAdmin(organization_id=INITIAL_ORGANIZATION, user_id="player"))
    assert client.get(TARGETS).json() == [{"id": "other", "name": "Other"}]
    assert client.get("/api/games/other-game/transfer-targets").status_code == 404
    assert (
        client.post("/api/games/other-game/transfer", headers=ORIGIN, json=MOVE).status_code == 404
    )
    assert client.post(TRANSFER, json=MOVE).status_code == 403
    assert (
        client.post(TRANSFER, headers={**ORIGIN, "X-Filmhub-Team": "other"}, json=MOVE).status_code
        == 409
    )
    assert client.post(TRANSFER, headers=ORIGIN, json=COPY).status_code == 200
    with sessions.begin() as db:
        db.delete(db.get(OrganizationAdmin, (INITIAL_ORGANIZATION, "player")))
    assert client.post(TRANSFER, headers=ORIGIN, json=MOVE).status_code == 403
    login(client)
    for target in ["hidden", "away", "missing"]:
        assert (
            client.post(
                TRANSFER, headers=ORIGIN, json={**MOVE, "destination_team_id": target}
            ).status_code
            == 404
        )
    for body in [
        {**MOVE, "destination_team_id": INITIAL_TEAM},
        {**MOVE, "action": "merge"},
        {**MOVE, "source_team_id": "other"},
    ]:
        assert client.post(TRANSFER, json=body, headers=ORIGIN).status_code == 422
    with sessions.begin() as db:
        assert db.get(Game, "match").team_id == INITIAL_TEAM
        db.delete(db.get(Membership, "player"))
        db.add(OrganizationAdmin(organization_id=INITIAL_ORGANIZATION, user_id="player"))
    login(client, "player")
    assert client.get(TARGETS).json() == [{"id": "other", "name": "Other"}]
    assert client.post(TRANSFER, json=MOVE, headers=ORIGIN).status_code == 200
    monkeypatch.setattr(config, "AUTH_MODE", "development")
    assert client.get(TARGETS).status_code == 404
    assert client.post(TRANSFER, json=MOVE, headers=ORIGIN).status_code == 404


def test_busy_session_rejected_and_empty_session_allowed(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    for status in ("processing", "queued", "deleting"):
        with sessions.begin() as db:
            db.get(Film, "second").status = status
        for payload in [MOVE, COPY]:
            assert client.post(TRANSFER, headers=ORIGIN, json=payload).status_code == 409
    session = client.post("/api/games", headers=ORIGIN, json={"title": "Empty"}).json()
    for payload in [COPY, MOVE]:
        assert (
            client.post(
                "/api/games/" + session["id"] + "/transfer", headers=ORIGIN, json=payload
            ).status_code
            == 200
        )


def test_copy_errors_leave_no_rows_or_media_links(accounts, monkeypatch):
    client, sessions = accounts
    seed(sessions)
    login(client)
    root = config.MEDIA_ROOT
    playback = root / "second.playback.mp4"

    def rejected(status):
        before = set(root.iterdir())
        response = client.post(TRANSFER, headers=ORIGIN, json=COPY)
        assert response.status_code == status, response.text
        assert set(root.iterdir()) == before
        with sessions() as db:
            assert len(db.scalars(select(Game)).all()) == 3
            assert len(db.scalars(select(Film)).all()) == 4
            assert not db.scalar(select(Audit).filter_by(action="games.copy"))

    playback.unlink()
    rejected(409)
    playback.symlink_to(root / "first.webm")
    rejected(409)
    playback.unlink()
    playback.write_bytes(b"converted")
    with monkeypatch.context() as patch:

        def unavailable(*args, **kwargs):
            raise OSError("no hard links")

        patch.setattr(session_transfers.os, "link", unavailable)
        rejected(503)
    with monkeypatch.context() as patch:

        def fail(*args, **kwargs):
            raise IntegrityError(None, None, ValueError())

        patch.setattr(session_transfers, "audit", fail)
        rejected(409)
    with sessions.begin() as db:
        db.get(Film, "second").filename = "../outside.mp4"
    rejected(409)
    with sessions.begin() as db:
        db.get(Film, "second").filename = "other-film.playback.mp4"
    (root / "other-film.playback.mp4").write_bytes(b"private")
    rejected(409)
