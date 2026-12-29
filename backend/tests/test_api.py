import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from app import config
from app.account_models import Audit
from app.db import Base, get_db
from app.main import app
from app.models import Film


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "AUTH_MODE", "development")
    monkeypatch.setattr(config, "MEDIA_ROOT", tmp_path)
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine)

    def override():
        with sessions() as db:
            yield db

    app.dependency_overrides[get_db] = override
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
    engine.dispose()


def upload(client, payload=b"0123456789", **kwargs):
    return client.post(
        "/api/films",
        data={"title": "Championship", "opponent": "Falcons"},
        files={"video": ("game.mp4", payload, "video/mp4")},
        **kwargs,
    )


def test_health_and_empty_library(client):
    assert client.get("/health/live").json() == {"status": "ok"}
    assert client.get("/health/ready").status_code == 200
    assert client.get("/api/films").json() == []


def test_team_playbook_presets_can_be_created_selected_and_removed(client):
    created = client.post(
        "/api/playbook",
        json={
            "unit": "O",
            "name": "Trips Right",
            "position": 0,
            "fields": {"formation": "Trips", "offense_call": "Right 24", "receiver": "Alex"},
        },
    )
    assert created.status_code == 201
    preset = created.json()
    assert preset["fields"]["offense_call"] == "Right 24"
    assert client.get("/api/playbook").json() == [preset]

    defense = client.post(
        "/api/playbook",
        json={
            "unit": "D",
            "name": "2-4 Zone",
            "fields": {"defense_call": "Zone", "coverage": "2-4"},
        },
    )
    assert defense.status_code == 201
    assert [row["unit"] for row in client.get("/api/playbook").json()] == ["D", "O"]
    assert (
        client.put(
            f"/api/playbook/{preset['id']}",
            json={
                "unit": "O",
                "name": "Trips Updated",
                "fields": {"formation": "Trips"},
            },
        ).json()["name"]
        == "Trips Updated"
    )
    assert client.delete(f"/api/playbook/{preset['id']}").status_code == 204
    assert [row["name"] for row in client.get("/api/playbook").json()] == ["2-4 Zone"]


def test_playbook_rejects_invalid_preset_fields(client):
    response = client.post(
        "/api/playbook",
        json={
            "unit": "X",
            "name": "Invalid",
            "fields": {"untrusted": "x"},
        },
    )
    assert response.status_code == 422
    blank_name = client.post("/api/playbook", json={"unit": "O", "name": "  "})
    assert blank_name.status_code == 422
    invalid_side = client.post(
        "/api/playbook",
        json={
            "unit": "O",
            "name": "Bad side",
            "fields": {"side": "Middle"},
        },
    )
    assert invalid_side.status_code == 422


def test_upload_list_stream_and_seek(client):
    response = upload(client)
    assert response.status_code == 201
    film = response.json()
    assert film["size_bytes"] == 10
    assert client.get("/api/films").json()[0]["id"] == film["id"]
    assert film["status"] == "queued"
    url = f"/api/films/{film['id']}/video"
    assert client.get(url).status_code == 409
    # Simulate a pre-migration original for legacy playback coverage.
    for db in app.dependency_overrides[get_db]():
        db.get(Film, film["id"]).status = "original"
        db.commit()
    assert client.get(url).content == b"0123456789"
    partial = client.get(url, headers={"Range": "bytes=2-5"})
    assert partial.status_code == 206
    assert partial.content == b"2345"
    assert partial.headers["content-range"] == "bytes 2-5/10"


def test_missing_film(client):
    assert client.get("/api/films/missing/video").status_code == 404


def test_rejects_wrong_format(client):
    response = client.post(
        "/api/films", data={"title": "Test"}, files={"video": ("bad.txt", b"bad", "text/plain")}
    )
    assert response.status_code == 415
    assert client.get("/api/films").json() == []


@pytest.mark.parametrize("payload,limit,status", [(b"", 10, 422), (b"123456", 5, 413)])
def test_rejected_upload_cleanup(client, monkeypatch, payload, limit, status):
    monkeypatch.setattr(config, "MAX_UPLOAD_BYTES", limit)
    assert upload(client, payload).status_code == status
    assert list(config.MEDIA_ROOT.iterdir()) == []
    assert client.get("/api/films").json() == []


def test_blank_title(client):
    response = client.post(
        "/api/films", data={"title": "   "}, files={"video": ("a.mp4", b"x", "video/mp4")}
    )
    assert response.status_code == 422


def test_unavailable_database_is_not_ready(client):
    class BrokenDB:
        def execute(self, statement):
            raise RuntimeError("offline")

    app.dependency_overrides[get_db] = lambda: BrokenDB()
    assert client.get("/health/ready").status_code == 503
    assert client.get("/health/live").status_code == 200


def test_only_local_browser_origins_allowed(client):
    allowed = client.options(
        "/api/films",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "POST"},
    )
    assert allowed.headers["access-control-allow-origin"] == "http://localhost:3000"
    denied = client.options(
        "/api/films",
        headers={"Origin": "https://example.com", "Access-Control-Request-Method": "POST"},
    )
    assert "access-control-allow-origin" not in denied.headers


def test_missing_file(client):
    film = upload(client).json()
    for path in config.MEDIA_ROOT.iterdir():
        path.unlink()
    for db in app.dependency_overrides[get_db]():
        db.get(Film, film["id"]).status = "original"
        db.commit()
    assert client.get(f"/api/films/{film['id']}/video").status_code == 404


def test_webm_and_generated_filename(client):
    response = client.post(
        "/api/films",
        data={"title": "Practice"},
        files={"video": ("../../clip.webm", b"webm fixture", "video/webm")},
    )
    assert response.status_code == 201
    files = list(config.MEDIA_ROOT.iterdir())
    assert len(files) == 1
    assert files[0].name == response.json()["id"] + ".webm"


def test_clips_persist_in_timeline_order_and_stay_with_film(client):
    film = upload(client).json()
    other = upload(client).json()
    url = f"/api/films/{film['id']}/clips"
    assert client.get(url).json() == []
    for start in (20, 5):
        response = client.post(
            url,
            json={
                "title": "  Touchdown  ",
                "start_seconds": start,
                "end_seconds": start + 4,
                "tag": "Offense",
                "notes": "Check spacing",
            },
        )
        assert response.status_code == 201
        assert response.json()["title"] == "Touchdown"
        assert response.json()["film_id"] == film["id"]
    clips = client.get(url).json()
    assert [clip["start_seconds"] for clip in clips] == [5, 20]
    assert clips[0]["notes"] == "Check spacing"
    assert client.get(f"/api/films/{other['id']}/clips").json() == []


def test_edit_and_remove_excerpt(client):
    film, other = (upload(client).json() for _ in range(2))
    url = f"/api/films/{film['id']}/clips"
    data = {"title": "Short", "start_seconds": 0, "end_seconds": 2}
    clip_id = client.post(url, json=data).json()["id"]
    item = f"{url}/{clip_id}"
    wrong = f"/api/films/{other['id']}/clips/{clip_id}"
    assert client.put(wrong, json=data).status_code == 404
    assert client.delete(wrong).status_code == 404
    assert client.put(item, json={**data, "end_seconds": 0}).status_code == 422
    assert client.put(item, json={**data, "title": "Edited", "end_seconds": 1}).status_code == 200
    assert client.get(url).json()[0]["end_seconds"] == 1
    assert client.delete(item).status_code == 204
    assert client.delete(item).status_code == 404
    assert client.get(url).json() == []


@pytest.mark.parametrize(
    "changes",
    [
        {"title": "   "},
        {"title": "x" * 121},
        {"start_seconds": -1},
        {"end_seconds": 0},
        {"end_seconds": 5},
        {"end_seconds": 4},
        {"tag": "x" * 41},
        {"notes": "x" * 4001},
        {"start_seconds": "NaN"},
        {"end_seconds": "Infinity"},
    ],
)
def test_invalid_clips_not_saved(client, changes):
    film = upload(client).json()
    url = f"/api/films/{film['id']}/clips"
    payload = {"title": "Play", "start_seconds": 5, "end_seconds": 10, **changes}
    assert client.post(url, json=payload).status_code == 422
    assert client.get(url).json() == []


def test_clips_missing_film(client):
    url = "/api/films/missing/clips"
    assert client.get(url).status_code == 404
    assert (
        client.post(url, json={"title": "Play", "start_seconds": 0, "end_seconds": 5}).status_code
        == 404
    )


def test_processed_playback_and_retry(client):
    film = upload(client).json()
    url = f"/api/films/{film['id']}"
    assert client.post(url + "/retry").status_code == 409
    for db in app.dependency_overrides[get_db]():
        stored = db.get(Film, film["id"])
        stored.status = "ready"
        db.commit()
    (config.MEDIA_ROOT / f"{film['id']}.playback.mp4").write_bytes(b"processed-video")
    response = client.get(url + "/video", headers={"Range": "bytes=0-8"})
    assert response.status_code == 206
    assert response.content == b"processed"
    assert response.headers["content-type"] == "video/mp4"
    for db in app.dependency_overrides[get_db]():
        stored = db.get(Film, film["id"])
        stored.status = "failed"
        stored.processing_error = "failed"
        db.commit()
    assert client.get(url + "/video").status_code == 409
    retried = client.post(url + "/retry")
    assert retried.status_code == 200
    assert retried.json()["status"] == "queued"
    assert retried.json()["processing_error"] == ""
    assert client.post("/api/films/missing/retry").status_code == 404


def test_unmigrated_schema_is_not_ready(client):
    from sqlalchemy import text

    for db in app.dependency_overrides[get_db]():
        db.execute(text("DROP TABLE clips"))
        db.commit()
    assert client.get("/health/ready").status_code == 503
    assert client.get("/health/live").status_code == 200


def test_games_group_uploads_and_move_existing_films(client):
    assert client.get("/api/games").json() == []
    legacy = upload(client).json()
    assert legacy["game_id"] is None
    first = client.post("/api/games", json={"title": "  Week 1  ", "opponent": "  Falcons  "})
    assert first.status_code == 201
    first = first.json()
    assert first["title"] == "Week 1"
    assert first["opponent"] == "Falcons"
    second = client.post("/api/games", json={"title": "Week 2"}).json()
    assert second["opponent"] == ""
    assert [game["id"] for game in client.get("/api/games").json()] == [second["id"], first["id"]]
    film = client.post(
        "/api/films",
        data={"title": "First half", "game_id": first["id"]},
        files={"video": ("game.mp4", b"video", "video/mp4")},
    ).json()
    assert film["game_id"] == first["id"]
    url = f"/api/films/{legacy['id']}/game"
    assert client.post(url, json={"game_id": first["id"]}).json()["game_id"] == first["id"]
    assert client.post(url, json={"game_id": second["id"]}).json()["game_id"] == second["id"]
    assert client.post(url, json={"game_id": "missing"}).status_code == 404
    assert (
        next(row for row in client.get("/api/films").json() if row["id"] == legacy["id"])["game_id"]
        == second["id"]
    )
    assert client.post(url, json={"game_id": None}).json()["game_id"] is None
    assert client.post("/api/films/missing/game", json={"game_id": first["id"]}).status_code == 404
    assert len(client.get("/api/films").json()) == 2


@pytest.mark.parametrize(
    "payload", [{"title": " "}, {"title": "x" * 121}, {"title": "Game", "opponent": "x" * 121}]
)
def test_invalid_games_not_saved(client, payload):
    assert client.post("/api/games", json=payload).status_code == 422
    assert client.get("/api/games").json() == []


def test_unknown_upload_game_does_not_write_media(client):
    response = client.post(
        "/api/films",
        data={"title": "Film", "game_id": "missing"},
        files={"video": ("game.mp4", b"video", "video/mp4")},
    )
    assert response.status_code == 404
    assert list(config.MEDIA_ROOT.iterdir()) == []
    assert client.get("/api/films").json() == []
    response = client.post(
        "/api/films",
        data={"title": "Film", "game_id": ""},
        files={"video": ("game.mp4", b"video", "video/mp4")},
    )
    assert response.status_code == 201
    assert response.json()["game_id"] is None


def test_proxy_authentication_and_coach_authorization(client, monkeypatch):
    film = upload(client).json()
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "shared-secret")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    assert client.get("/health/live").status_code == 200
    for path in [
        "/api/me",
        "/api/games",
        "/api/films",
        f"/api/films/{film['id']}/video",
        f"/api/films/{film['id']}/clips",
        f"/api/films/{film['id']}/comments",
    ]:
        assert client.get(path).status_code == 401
    player = {
        "X-Filmhub-Proxy-Key": "shared-secret",
        "X-Filmhub-User": "player",
        "X-Filmhub-Role": "coach",
    }
    assert {
        k: v
        for k, v in client.get("/api/me", headers=player).json().items()
        if k in {"username", "role", "mode"}
    } == {"username": "player", "role": "player", "mode": "proxy"}
    assert client.post("/api/games", json={"title": "No"}, headers=player).status_code == 403
    assert upload(client, headers=player).status_code == 403
    for path, payload in [
        (f"/api/films/{film['id']}/game", {"game_id": None}),
        (f"/api/films/{film['id']}/retry", {}),
        (f"/api/films/{film['id']}/clips", {"title": "Play", "start_seconds": 0, "end_seconds": 1}),
        ("/api/plays/order", {"game_id": None, "film_ids": [film["id"]]}),
    ]:
        assert client.post(path, json=payload, headers=player).status_code == 403
    response = client.post(
        f"/api/films/{film['id']}/comments",
        json={"body": "  Great play  ", "author": "coach"},
        headers=player,
    )
    assert response.status_code == 201
    assert response.json()["author"] == "player"
    assert response.json()["body"] == "Great play"
    assert response.json()["can_delete"] is False
    assert (
        client.delete(
            f"/api/films/{film['id']}/comments/{response.json()['id']}", headers=player
        ).status_code
        == 403
    )
    assert client.get(f"/api/films/{film['id']}/comments", headers=player).json() == [
        response.json()
    ]
    assert (
        client.post("/api/films/missing/comments", json={"body": "Hi"}, headers=player).status_code
        == 404
    )
    assert client.get("/api/films/missing/comments", headers=player).status_code == 404
    for body in [" ", "x" * 4001]:
        assert (
            client.post(
                f"/api/films/{film['id']}/comments", json={"body": body}, headers=player
            ).status_code
            == 422
        )
    assert (
        client.get("/api/me", headers={**player, "X-Filmhub-Proxy-Key": "wrong"}).status_code == 401
    )
    for username in ["", "a" * 121, "two words", "../coach"]:
        assert (
            client.get("/api/me", headers={**player, "X-Filmhub-User": username}).status_code == 401
        )
    assert (
        client.post(
            "/api/games", json={"title": "Yes"}, headers={**player, "X-Filmhub-User": "coach"}
        ).status_code
        == 201
    )
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "")
    assert client.get("/api/me", headers=player).status_code == 503
    monkeypatch.setattr(config, "AUTH_MODE", "typo")
    assert client.get("/api/me", headers=player).status_code == 503


def test_uploaded_play_order_and_moves(client):
    assert {
        k: v for k, v in client.get("/api/me").json().items() if k in {"username", "role", "mode"}
    } == {"username": "dev-coach", "role": "coach", "mode": "development"}
    game = client.post("/api/games", json={"title": "Week 1"}).json()["id"]
    a, b = upload(client).json(), upload(client).json()
    assert (a["position"], b["position"]) == (1, 2)
    order = lambda ids, game_id=None: client.post(
        "/api/plays/order", json={"game_id": game_id, "film_ids": ids}
    )
    assert [film["id"] for film in order([b["id"], a["id"]]).json()] == [b["id"], a["id"]]
    assert [film["id"] for film in client.get("/api/films").json()] == [b["id"], a["id"]]
    for ids in [[a["id"]], [a["id"], a["id"]], [a["id"], "missing"]]:
        assert order(ids).status_code == 409
    assert order([], "missing").status_code == 404
    move = lambda film_id, target: client.post(
        f"/api/films/{film_id}/game", json={"game_id": target}
    )
    assert move(a["id"], game).json()["position"] == 1
    assert order([a["id"], b["id"]]).status_code == 409
    assert move(b["id"], game).json()["position"] == 2
    assert order([b["id"], a["id"]], game).status_code == 200
    assert move(b["id"], game).json()["position"] == 1
    excerpt = client.post(
        f"/api/films/{a['id']}/clips",
        json={"title": "Excerpt", "start_seconds": 1, "end_seconds": 3},
    ).json()
    c = upload(client).json()
    assert move(c["id"], game).json()["position"] == 3
    assert order([a["id"], b["id"]], game).status_code == 409
    assert move(a["id"], None).json()["position"] == 1
    remaining = client.get("/api/films").json()
    remaining_order = sorted(
        (f for f in remaining if f["game_id"] == game), key=lambda f: f["position"]
    )
    assert [f["id"] for f in remaining_order] == [b["id"], c["id"]]
    assert [f["position"] for f in remaining_order] == [1, 3]
    assert client.get(f"/api/films/{a['id']}/clips").json()[0]["id"] == excerpt["id"]
    for db in app.dependency_overrides[get_db]():
        db.get(Film, b["id"]).status = "deleting"
        db.commit()
    assert move(b["id"], None).status_code == 409
    assert order([b["id"], c["id"]], game).status_code == 409


def test_cross_site_mutations_rejected_before_writes(client):
    for headers in [{"Origin": "https://untrusted.example"}, {"Sec-Fetch-Site": "cross-site"}]:
        assert (
            client.post("/api/games", json={"title": "Unexpected"}, headers=headers).status_code
            == 403
        )
    assert client.get("/api/games").json() == []
    assert (
        client.post(
            "/api/games", json={"title": "Trusted"}, headers={"Origin": "http://localhost:3000"}
        ).status_code
        == 201
    )


def test_permanent_deletion_is_coach_only_and_durable(client, monkeypatch):
    film = upload(client).json()
    url = f"/api/films/{film['id']}"
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "test-delete-key")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    player = {"X-Filmhub-Proxy-Key": "test-delete-key", "X-Filmhub-User": "player"}
    coach = {**player, "X-Filmhub-User": "coach"}
    assert client.delete(url).status_code == 401
    assert client.delete(url, headers=player).status_code == 403
    assert (
        client.delete(url, headers={**coach, "Origin": "https://other.example"}).status_code == 403
    )
    for db in app.dependency_overrides[get_db]():
        db.get(Film, film["id"]).status = "processing"
        db.commit()
    assert client.delete(url, headers=coach).status_code == 409
    for db in app.dependency_overrides[get_db]():
        db.get(Film, film["id"]).status = "ready"
        db.commit()
    response = client.delete(url, headers=coach)
    assert response.status_code == 202
    assert response.json()["status"] == "deleting"
    assert client.delete(url, headers=coach).status_code == 202
    assert client.get(url + "/video", headers=coach).status_code == 409
    assert client.delete("/api/films/missing", headers=coach).status_code == 404
    assert len(list(config.MEDIA_ROOT.iterdir())) == 1  # Worker owns file removal.


def test_session_fields_defaults_update_and_validation(client):
    default = client.post("/api/games", json={}).json()
    assert default["title"] == "Match" and default["tags"] == [] and default["season"] == ""
    payload = {
        "session_type": "training",
        "event": " Practice ",
        "participants": " U12 ",
        "season": "  2026–27  ",
        "played_on": "2026-10-21",
        "notes": " Focus ",
        "tags": [" Defense ", "defense", "", "Speed"],
    }
    response = client.post("/api/games", json=payload)
    assert response.status_code == 201
    session = response.json()
    assert session["title"] == "Practice · U12 · 2026-10-21"
    assert session["tags"] == ["Defense", "Speed"] and session["notes"] == "Focus"
    assert session["season"] == "2026–27"
    result = client.put(
        "/api/games/" + session["id"], json={"title": "Camp", "session_type": "camp"}
    )
    assert result.status_code == 200
    assert result.json()["event"] == "" and result.json()["tags"] == []
    assert result.json()["season"] == "2026–27"
    cleared = client.put("/api/games/" + session["id"], json={"title": "Camp", "season": "  "})
    assert cleared.status_code == 200 and cleared.json()["season"] == ""
    assert client.put("/api/games/missing", json={}).status_code == 404
    for invalid in [
        {"tags": ["x" * 41]},
        {"tags": [str(n) for n in range(21)]},
        {"event": "x" * 121},
        {"participants": "x" * 241},
        {"season": "x" * 121},
        {"notes": "x" * 4001},
        {"session_type": "bad"},
        {"played_on": "bad"},
    ]:
        assert client.post("/api/games", json=invalid).status_code == 422
    preflight = client.options(
        "/api/games/" + session["id"],
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "PUT"},
    )
    assert preflight.status_code == 200


def test_scout_session_type_is_accepted_persisted_and_relisted(client):
    response = client.post("/api/games", json={"session_type": "scout", "event": "U14 scout trip"})
    assert response.status_code == 201
    session = response.json()
    assert session["session_type"] == "scout"
    assert session["title"] == "U14 scout trip"
    assert any(item["id"] == session["id"] for item in client.get("/api/games").json())
    solo = client.post("/api/games", json={"session_type": "scout"}).json()
    assert solo["title"] == "Scout" and solo["session_type"] == "scout"
    updated = client.put(
        "/api/games/" + session["id"], json={"title": "Scout trip", "session_type": "scout"}
    )
    assert updated.status_code == 200 and updated.json()["session_type"] == "scout"


def test_bulk_session_assignment_order_validation_and_rollback(client):
    target = client.post("/api/games", json={"title": "Target"}).json()["id"]
    films = [upload(client).json() for _ in range(3)]
    first, second, third = [f["id"] for f in films]
    assert client.post(f"/api/films/{first}/game", json={"game_id": target}).status_code == 200
    url = "/api/films/assign-session"
    response = client.post(url, json={"game_id": target, "film_ids": [third, first, second]})
    assert response.status_code == 200
    assert [(f["id"], f["position"]) for f in response.json()] == [
        (first, 1),
        (second, 2),
        (third, 3),
    ]
    for ids in [[], [first, first], [""], [first] * 1001]:
        assert client.post(url, json={"game_id": target, "film_ids": ids}).status_code == 422
    assert client.post(url, json={"game_id": "missing", "film_ids": [first]}).status_code == 404
    other = client.post("/api/games", json={}).json()["id"]
    assert (
        client.post(url, json={"game_id": other, "film_ids": [first, "missing"]}).status_code == 404
    )
    for db in app.dependency_overrides[get_db]():
        db.get(Film, second).status = "deleting"
        db.commit()
    assert client.post(url, json={"game_id": other, "film_ids": [first, second]}).status_code == 409
    assert all(f["game_id"] == target for f in client.get("/api/films").json())


def test_play_metadata_partial_update_persists_and_preserves_notes_comments(client):
    film = upload(client).json()
    url = "/api/films/" + film["id"]
    assert film["down"] is None and film["tags"] == [] and film["comment"] == ""
    assert film["pass_outcome"] is None
    client.post(url + "/comments", json={"body": "Team discussion"})
    payload = {
        "down": 3,
        "distance": 7,
        "formation": " Trips ",
        "offense_call": "Mesh",
        "defense_call": "Cover 2",
        "result": "First down",
        "tags": [" Pass ", "pass", "", "Third"],
        "comment": " Coach observation ",
    }
    response = client.patch(url, json=payload)
    assert response.status_code == 200
    assert response.json()["pass_outcome"] is None
    updated_title = client.patch(
        url, json={"title": "  Updated title  ", "pass_outcome": "complete"}
    )
    assert updated_title.status_code == 200
    assert updated_title.json()["title"] == "Updated title"
    assert updated_title.json()["pass_outcome"] == "complete"
    assert client.patch(url, json={"comment": "kept"}).json()["pass_outcome"] == "complete"
    assert client.patch(url, json={"pass_outcome": None}).json()["pass_outcome"] is None
    for invalid in [{"title": "  "}, {"title": None}, {"pass_outcome": "unknown"}]:
        assert client.patch(url, json=invalid).status_code == 422
    saved = client.get("/api/films").json()[0]
    assert saved["formation"] == "Trips" and saved["tags"] == ["Pass", "Third"]
    assert saved["comment"] == "kept" and saved["notes"] == film["notes"]
    assert client.get(url + "/comments").json()[0]["body"] == "Team discussion"
    updated = client.patch(url, json={"down": None, "distance": 0}).json()
    assert updated["down"] is None and updated["distance"] == 0
    assert updated["offense_call"] == "Mesh" and updated["tags"] == ["Pass", "Third"]
    assert client.patch("/api/films/missing", json={}).status_code == 404
    for db in app.dependency_overrides[get_db]():
        db.get(Film, film["id"]).status = "deleting"
        db.commit()
    assert client.patch(url, json={"comment": "No"}).status_code == 409


@pytest.mark.parametrize("new_result", ["Incomplete", "", "TD called back"])
def test_result_change_clears_legacy_pass_outcome_and_audits(client, new_result):
    film_id = upload(client).json()["id"]
    url = f"/api/films/{film_id}"
    assert client.patch(url, json={"result": "TD", "pass_outcome": "complete"}).status_code == 200
    response = client.patch(url, json={"result": new_result})
    assert response.status_code == 200
    assert response.json()["pass_outcome"] is None
    saved = client.get("/api/films").json()[0]
    assert saved["result"] == new_result and saved["pass_outcome"] is None
    for db in app.dependency_overrides[get_db]():
        events = db.scalars(
            select(Audit).where(Audit.target == film_id, Audit.action == "film.metadata.update")
        ).all()
        assert len(events) == 2
        assert {
            "pass_outcome": {"before": "complete", "after": None},
            "result": {"before": "TD", "after": new_result},
        } in [event.details["changes"] for event in events]


def test_result_cosmetic_and_explicit_legacy_updates_preserve_outcome(client):
    film_id = upload(client).json()["id"]
    url = f"/api/films/{film_id}"
    initial = {"result": "Custom TD", "pass_outcome": "complete"}
    assert client.patch(url, json=initial).status_code == 200
    for bad in [{"result": None}, {"result": "Inc", "pass_outcome": "unknown"}]:
        assert client.patch(url, json=bad).status_code == 422
    assert (
        client.patch(url, json={"result": "  custom   td  "}).json()["pass_outcome"] == "complete"
    )
    assert client.patch(url, json={"comment": "Review"}).json()["pass_outcome"] == "complete"
    explicit = {"result": "TD", "pass_outcome": "incomplete"}
    assert client.patch(url, json=explicit).json()["pass_outcome"] == "incomplete"
    assert client.get("/api/films").json()[0]["pass_outcome"] == "incomplete"
    assert (
        client.patch(url, json={"result": "td", "pass_outcome": None}).json()["pass_outcome"]
        is None
    )


@pytest.mark.parametrize("down", [0, 1, 2, 3, 4, None])
def test_play_down_including_pat_persists(client, down):
    film = upload(client).json()
    url = "/api/films/" + film["id"]
    assert client.patch(url, json={"down": 2, "distance": 5}).status_code == 200
    response = client.patch(url, json={"down": down})
    assert response.status_code == 200
    assert response.json()["down"] == down
    saved = client.get("/api/films").json()[0]
    assert saved["down"] == down and saved["distance"] == 5


@pytest.mark.parametrize(
    "payload",
    [
        {"down": -1},
        {"down": 5},
        {"down": 1.5},
        {"down": True},
        {"down": "PAT"},
        {"distance": -1},
        {"distance": "5"},
        {"distance": 2147483648},
        {"formation": "x" * 121},
        {"offense_call": None},
        {"defense_call": "x" * 121},
        {"result": "x" * 121},
        {"comment": "x" * 4001},
        {"comment": None},
        {"tags": None},
        {"tags": ["x" * 41]},
        {"tags": [str(n) for n in range(21)]},
        {"notes": "Cannot edit legacy notes"},
    ],
)
def test_play_metadata_validation_is_atomic(client, payload):
    film = upload(client).json()
    assert (
        client.patch(
            "/api/films/" + film["id"], json={"formation": "Changed", **payload}
        ).status_code
        == 422
    )
    assert client.get("/api/films").json()[0]["formation"] == ""


def test_scout_partial_updates_and_validation(client):
    film = upload(client).json()
    assert film["scout"] == {}
    url = "/api/films/" + film["id"]
    fields = {"unit": "O", "side": "Right", "receiver": "  Split end  "}
    assert client.patch(url, json={"scout": fields}).json()["scout"]["receiver"] == "Split end"
    updated = client.patch(
        url, json={"result": "Drop", "scout": {"side": "  ", "line_to_gain": "FD"}}
    ).json()
    expected = {"unit": "O", "receiver": "Split end", "line_to_gain": "FD"}
    assert updated["scout"] == expected
    assert client.patch(url, json={"comment": "Review"}).json()["scout"] == expected
    for invalid in [
        None,
        [],
        {"unit": "other"},
        {"side": "Both"},
        {"unexpected": "x"},
        {"blitz": 1},
        {"situation": "x" * 121},
        {"defense_note": "x" * 4001},
    ]:
        assert client.patch(url, json={"scout": invalid}).status_code == 422
    assert client.get("/api/films").json()[0]["scout"] == expected


def test_playbook_options_and_new_scout_fields(client):
    option = client.post("/api/playbook-options", json={"field": "motion", "value": " Orbit "})
    assert option.status_code == 200
    assert option.json()["value"] == "Orbit"
    assert (
        client.post("/api/playbook-options", json={"field": "motion", "value": "Orbit"}).json()
        == option.json()
    )
    assert (
        client.post("/api/playbook-options", json={"field": "unknown", "value": "x"}).status_code
        == 422
    )
    assert client.get("/api/playbook-options").json() == [option.json()]
    film = upload(client).json()
    updated = client.patch(
        f"/api/films/{film['id']}",
        json={
            "scout": {
                "motion": "Orbit",
                "assignment": "Contain",
                "defense_note": "Hold edge",
                "quarterback": "QB 12",
            },
            "comment": "Good timing",
        },
    ).json()
    assert updated["scout"]["quarterback"] == "QB 12"
    assert updated["scout"]["motion"] == "Orbit"
    assert updated["scout"]["assignment"] == "Contain"
    assert updated["scout"]["defense_note"] == "Hold edge"
    assert updated["comment"] == "Good timing"
    assert client.delete(f"/api/playbook-options/{option.json()['id']}").status_code == 204
    assert client.get("/api/playbook-options").json() == []
    assert client.get("/api/films").json()[0]["scout"]["motion"] == "Orbit"


@pytest.mark.parametrize("damage", ["missing", "truncated", "symlink"])
def test_duplicate_check_does_not_discard_replacement_for_damaged_source(client, damage, tmp_path):
    def submit():
        return client.post(
            "/api/films",
            files={"video": ("game.mp4", b"0123456789", "video/mp4")},
            data={"title": "Replacement", "skip_duplicates": "true"},
        )

    first = upload(client)
    source = next(tmp_path.iterdir())
    if damage == "missing":
        source.unlink()
    elif damage == "truncated":
        source.write_bytes(b"0123")
    else:
        moved = tmp_path / "moved.mp4"
        source.rename(moved)
        source.symlink_to(moved)
    replacement = submit()
    assert replacement.status_code == 201 and replacement.json()["id"] != first.json()["id"]
    repeat = submit()
    assert repeat.status_code == 200 and repeat.json()["id"] == replacement.json()["id"]
    assert len(client.get("/api/films").json()) == 2


@pytest.mark.parametrize("kind", ["match", "scout"])
def test_session_matchup_round_trip_and_legacy_updates(client, kind):
    body = {"session_type": kind, "home_team": " SAI ", "away_team": "PAN  "}
    created = client.post("/api/games", json=body)
    assert created.status_code == 201
    game = created.json()
    assert (game["home_team"], game["away_team"], game["title"]) == ("SAI", "PAN", "SAI vs PAN")
    assert game["participants"] == game["opponent"] == ""
    url = "/api/games/" + game["id"]
    edited = client.put(url, json={"title": "Final", "notes": "Weather"}).json()
    assert (edited["home_team"], edited["away_team"], edited["session_type"]) == (
        "SAI",
        "PAN",
        kind,
    )
    assert client.get("/api/games").json() == [edited]
    assert client.put(url, json={"notes": "Weather"}).json() == edited
    for invalid in (
        {"home_team": " "},
        {"away_team": " "},
        {"home_team": "", "away_team": ""},
        {"home_team": "A" * 59},
        {"session_type": "training"},
    ):
        assert client.post("/api/games", json={**body, **invalid}).status_code == 422
        assert client.put(url, json={**body, **invalid}).status_code == 422
    assert client.get("/api/games").json() == [edited]
    longest = {**body, "home_team": "A" * 58, "away_team": "B" * 58}
    assert len(client.put(url, json=longest).json()["title"]) == 120
    named = client.put(url, json={"session_type": "camp", "title": "Spring camp"}).json()
    assert named["home_team"] == named["away_team"] == ""


def test_session_seasons_save_once_and_deletion_does_not_change_history(client):
    options = "/api/playbook-options"
    seasons = options + "?field=season"
    choice = {"field": "season", "value": "FLAM 26/27"}
    first = client.post(options, json={**choice, "value": " FLAM 26/27 "}).json()
    assert client.post(options, json={**choice, "value": "flam 26/27"}).json() == first
    formation = client.post(options, json={**choice, "field": "formation"}).json()
    assert client.get(options).json() == [formation]
    for value in ("  ", "x" * 121):
        assert client.post(options, json={**choice, "value": value}).status_code == 422
    game = client.post("/api/games", json={"title": "Final", "season": "Flam 26/27"}).json()
    assert game["season"] == choice["value"]
    assert client.get(seasons).json() == [first]
    assert client.delete(options + "/" + first["id"]).status_code == 204
    assert client.get("/api/games").json() == [game]
    url = "/api/games/" + game["id"]
    assert client.put(url, json={**game, "notes": "Historical"}).json()["season"] == choice["value"]
    assert client.get(seasons).json() == []
    assert client.get(options).json() == [formation]
    assert client.put(url, json={**game, "season": "League"}).status_code == 200
    assert client.post("/api/games", json={"title": "Another", "season": "Cup"}).status_code == 201
    assert [item["value"] for item in client.get(seasons).json()] == ["Cup", "League"]


def test_session_week_is_optional_strict_and_survives_older_editors(client):
    assert client.post("/api/games", json={"title": "Week 3"}).json()["week"] is None
    for week in (True, False, 0, -1, 1000, 3.5, 3.0, "4", "1e2", ""):
        assert client.post("/api/games", json={"week": week}).status_code == 422
    for kind in ("match", "scout", "training", "camp", "other"):
        data = {"session_type": kind, "week": 1}
        if kind in {"match", "scout"}:
            data.update(home_team="SAI", away_team="PAN")
        else:
            data.update(title="Practice")
        game = client.post("/api/games", json=data).json()
        assert game["week"] == 1 and game["title"] == data.get("title", "SAI vs PAN")
        url = "/api/games/" + game["id"]
        assert client.put(url, json={**data, "week": 999}).json()["week"] == 999
        assert client.put(url, json={**data, "week": -1}).status_code == 422
        del data["week"]
        edited = client.put(url, json={**data, "notes": "Updated"}).json()
        assert edited["week"] == 999 and edited["title"] == game["title"]
        assert edited in client.get("/api/games").json()
        assert client.put(url, json={**data, "week": None}).json()["week"] is None
