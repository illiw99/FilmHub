"""One-play mobile previews and actual decoded presentation timestamps."""

import json
from types import SimpleNamespace
import shutil
import subprocess

from fastapi.testclient import TestClient
import pytest
from test_accounts import ORIGIN, login
from test_organizations import delegate
from test_session_transfers import COPY, MOVE, TRANSFER, seed
from test_session_trash import CLOCK, RESTORE, trash
from test_staff import grant

from app import config, frame_times, preview_media, session_trash, worker
from app.models import Film
from app.account_models import INITIAL_TEAM
from app.main import app

pytest_plugins = ("test_accounts",)
HEADERS = {**ORIGIN, "X-Filmhub-Team": INITIAL_TEAM}
PLAY = "/api/films/first"
PREVIEW = PLAY + "/preview"
RETRY = PREVIEW + "/retry"
FRAMES = PLAY + "/frames"


@pytest.fixture
def coach(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    return client


def test_preview_is_optional_and_retry_is_coach_only(coach):
    assert coach.get(PREVIEW).status_code == 404
    assert coach.get(PLAY + "/video").content == b"video"
    with TestClient(app) as visitor:
        login(visitor, "player")
        assert visitor.post(RETRY, headers=HEADERS).status_code == 403
    assert coach.post(RETRY, headers={**HEADERS, "X-Filmhub-Team": "other"}).status_code == 409
    for _ in range(2):
        response = coach.post(RETRY, headers=HEADERS)
        assert response.status_code == 200, response.text
        assert response.json()["preview_status"] == "queued"
        assert response.json()["status"] == "original"
    assert coach.get(PREVIEW).status_code == 404
    assert coach.get(PLAY + "/video").content == b"video"


def numbered(path, ticks):
    ffmpeg = shutil.which(config.FFMPEG_PATH)
    if not ffmpeg or not shutil.which(config.FFPROBE_PATH):
        pytest.skip("ffmpeg and ffprobe required")
    pts = "+".join(f"{tick}*eq(N\\,{i})" for i, tick in enumerate(ticks))
    frames = b"".join(bytes([25 * (i + 1)]) * 160 * 90 for i in range(len(ticks)))
    subprocess.run(
        [
            ffmpeg,
            "-v",
            "error",
            "-y",
            "-f",
            "rawvideo",
            "-s",
            "160x90",
            "-framerate",
            "10",
            "-pix_fmt",
            "gray",
            "-i",
            "pipe:0",
            "-vf",
            "setpts=" + pts + ",format=yuv420p",
            "-fps_mode",
            "vfr",
            "-c:v",
            "libvpx",
            "-bsf:v",
            "setts=duration=1",
            "-threads",
            "1",
            str(path),
        ],
        input=frames,
        check=True,
        timeout=20,
    )


@pytest.mark.parametrize("ticks", [list(range(8)), [0, 1, 4, 5, 11, 13, 18, 27]])
def test_frames_use_actual_display_timing(coach, accounts, ticks):
    numbered(config.MEDIA_ROOT / "first.webm", ticks)
    response = coach.get(FRAMES + "?source=playback")
    assert response.status_code == 200, response.text
    assert response.json() == {"times": [t / 10 for t in ticks], "duration": (ticks[-1] + 1) / 10}
    assert "no-store" in response.headers["Cache-Control"]
    assert coach.get(FRAMES + "?source=preview").status_code == 404
    assert coach.get(FRAMES + "?source=raw").status_code == 422
    _, sessions = accounts
    assert coach.post(RETRY, headers=HEADERS).is_success
    assert worker.process_next(sessions)
    assert coach.get(FRAMES + "?source=preview").json() == response.json()


def upload(coach, contents=b"raw upload"):
    response = coach.post(
        "/api/films",
        data={"game_id": "match", "title": "Sample"},
        files={"video": ("upload.mp4", contents, "video/mp4")},
        headers=HEADERS,
    )
    assert response.status_code == 201
    result = response.json()
    assert result["status"] == result["preview_status"] == "queued"
    assert "preview_stamp" not in result
    return result["id"]


def fast_encode(source, pending, heartbeat):
    pending.write_bytes(b"preview bytes")
    return "ready"


def publish(coach, sessions, monkeypatch):
    monkeypatch.setattr(preview_media, "encode", fast_encode)
    assert coach.post(RETRY, headers=HEADERS).is_success
    assert worker.process_next(sessions)
    assert coach.get(PREVIEW).content == b"preview bytes"
    return preview_media.paths("first")[0]


def test_preview_is_playable_while_normal_transcode_runs_and_survives_failure(
    coach, accounts, monkeypatch
):
    _, sessions = accounts
    film = upload(coach)
    url = "/api/films/" + film
    checks = []

    def normal(source, output, **kwargs):
        assert source.read_bytes() == b"raw upload"
        assert coach.get(url + "/video").status_code == 409
        response = coach.get(url + "/preview", headers={"Range": "bytes=2-5"})
        assert response.status_code == 206 and response.content == b"evie"
        assert "no-store" in response.headers["Cache-Control"]
        info = next(f for f in coach.get("/api/films").json() if f["id"] == film)
        assert info["status"] == "processing" and info["preview_status"] == "ready"
        checks.append(True)
        raise OSError("transcode failure")

    monkeypatch.setattr(worker, "transcode", normal)
    monkeypatch.setattr(preview_media, "encode", fast_encode)
    assert worker.process_next(sessions) and checks
    assert coach.get(url + "/preview").content == b"preview bytes"
    assert coach.post(url + "/preview/retry", headers=HEADERS).status_code == 409
    with sessions() as db:
        assert db.get(Film, film).status == "failed"
    preview, _ = preview_media.paths(film)
    original = preview.stat()
    retry = coach.post(url + "/retry", headers=HEADERS)
    assert retry.json()["status"] == "queued" and retry.json()["preview_status"] == "ready"
    assert coach.get(url + "/preview").content == b"preview bytes"
    assert worker.process_next(sessions) and len(checks) == 2
    assert preview.stat().st_ino == original.st_ino
    assert preview.stat().st_mtime_ns == original.st_mtime_ns
    preview.unlink()
    assert coach.get(url + "/preview").status_code == 404
    rebuild = coach.post(url + "/preview/retry", headers=HEADERS)
    assert rebuild.json()["status"] == "failed" and rebuild.json()["preview_status"] == "queued"
    assert worker.process_next(sessions)
    assert coach.get(url + "/preview").content == b"preview bytes"
    assert coach.get(url + "/video").status_code == 409
    monkeypatch.setattr(
        worker, "transcode", lambda source, destination, **_: destination.write_bytes(b"full")
    )
    assert coach.post(url + "/retry", headers=HEADERS).is_success
    assert worker.process_next(sessions)
    assert coach.get(url + "/video").content == b"full"
    assert coach.get(url + "/preview").content == b"preview bytes"


@pytest.mark.parametrize("reason", ["skipped", "failed"])
def test_failed_preview_or_low_space_does_not_block_normal_playback_or_retry(
    coach, accounts, monkeypatch, reason
):
    _, sessions = accounts
    film = upload(coach)
    url = "/api/films/" + film
    monkeypatch.setattr(
        worker, "transcode", lambda source, destination, **_: destination.write_bytes(b"full")
    )

    def interrupted(source, pending, heartbeat):
        pending.write_bytes(b"partial")
        raise subprocess.TimeoutExpired("ffmpeg", 1)

    if reason == "skipped":
        monkeypatch.setattr(preview_media.shutil, "disk_usage", lambda _: SimpleNamespace(free=1))
    else:
        monkeypatch.setattr(preview_media, "encode", interrupted)
    assert worker.process_next(sessions)
    with sessions() as db:
        row = db.get(Film, film)
        assert row.status == "ready" and row.preview_status == reason
        assert (config.MEDIA_ROOT / row.filename).read_bytes() == b"raw upload"
    assert coach.get(url + "/preview").status_code == 404
    assert not list(preview_media.directory().iterdir())
    assert coach.get(url + "/video").content == b"full"
    monkeypatch.setattr(preview_media, "encode", fast_encode)
    assert coach.post(url + "/preview/retry", headers=HEADERS).json()["preview_status"] == "queued"
    assert worker.process_next(sessions)
    assert coach.get(url + "/preview").content == b"preview bytes"
    assert coach.get(url + "/video").content == b"full"


def test_preview_recovery_and_stale_or_missing_file_never_falls_through_to_original(
    coach, accounts, monkeypatch
):
    _, sessions = accounts
    path, pending = preview_media.paths("first")
    path.parent.mkdir()
    pending.write_bytes(b"partial")
    with sessions.begin() as db:
        db.get(Film, "first").preview_status = "processing"
    worker.recover_interrupted(sessions)
    assert not pending.exists()
    assert coach.get(PREVIEW).status_code == 404
    publish(coach, sessions, monkeypatch)
    path.unlink()
    assert coach.get(PREVIEW).status_code == 404 and coach.get(PLAY + "/video").content == b"video"
    publish(coach, sessions, monkeypatch)
    path.write_bytes(b"replaced")
    assert coach.get(PREVIEW).status_code == 404
    publish(coach, sessions, monkeypatch)
    (config.MEDIA_ROOT / "first.webm").write_bytes(b"changed")
    assert coach.get(PREVIEW).status_code == 404
    path.unlink()
    path.symlink_to(config.MEDIA_ROOT / "second.webm")
    assert coach.get(PREVIEW).status_code == 404


def test_preview_and_frame_scope_is_checked_independently_for_each_read(
    coach, accounts, monkeypatch
):
    _, sessions = accounts
    publish(coach, sessions, monkeypatch)
    monkeypatch.setattr(frame_times, "timing", lambda *_: {"times": [0, 0.2], "duration": 0.4})
    delegate(coach, "admin")
    paths = [PREVIEW, FRAMES + "?source=preview", FRAMES + "?source=playback"]
    with TestClient(app) as visitor:
        assert [visitor.get(url).status_code for url in paths] == [401] * 3
        login(visitor, "other")
        assert [visitor.get(url).status_code for url in paths] == [404] * 3
        login(visitor, "player")
        grant(coach, "analyst", ["match"])
        assert [visitor.get(url).status_code for url in paths] == [200] * 3
        assert visitor.post(RETRY, headers=HEADERS).status_code == 403
        grant(coach, "analyst", [], 1)
        assert [visitor.get(url).status_code for url in paths] == [404] * 3
        grant(coach, "upload", ["match"], 2)
        assert [visitor.get(url).status_code for url in paths] == [403] * 3
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    restore = trash(coach)
    assert [coach.get(url).status_code for url in paths] == [404] * 3
    assert coach.post(RESTORE, json=restore, headers=HEADERS).is_success
    assert [coach.get(url).status_code for url in paths] == [200] * 3


def test_copy_links_derivative_delete_and_move_preserve_surviving_play(
    coach, accounts, monkeypatch
):
    _, sessions = accounts
    source = publish(coach, sessions, monkeypatch)
    result = coach.post(TRANSFER, json=COPY, headers=ORIGIN)
    assert result.is_success, result.text
    with TestClient(app) as other:
        login(other, "other")
        copy = next(
            f
            for f in other.get("/api/films").json()
            if f["game_id"] == result.json()["id"] and f["title"] == "first"
        )
        destination = preview_media.paths(copy["id"])[0]
        assert source.samefile(destination)
        url = "/api/films/" + copy["id"]
        assert other.get(url + "/preview").content == b"preview bytes"
        assert other.delete(url, headers=ORIGIN).status_code == 202
        assert worker.process_next(sessions)
        assert not destination.exists() and coach.get(PREVIEW).content == b"preview bytes"
        assert coach.post(TRANSFER, json=MOVE, headers=ORIGIN).is_success
        assert coach.get(PREVIEW).status_code == 404
        assert other.get(PREVIEW).content == b"preview bytes"


def test_exact_timing_is_bounded_cached_and_revalidated(coach, monkeypatch):
    calls = []

    def probe(command, **kwargs):
        assert command[command.index("-protocol_whitelist") + 1] == "file"
        assert command[command.index("-threads") + 1] == "1"
        assert kwargs["timeout"] == 15
        calls.append(True)
        return SimpleNamespace(
            stdout=json.dumps(
                {
                    "format": {"duration": 1},
                    "streams": [{"nb_read_packets": 2}],
                    "frames": [
                        {"best_effort_timestamp_time": 0},
                        {"best_effort_timestamp_time": 0.13},
                    ],
                }
            )
        )

    monkeypatch.setattr(frame_times.subprocess, "run", probe)
    for _ in range(2):
        assert coach.get(FRAMES).json()["times"] == [0, 0.13]
    assert len(calls) == 1
    (config.MEDIA_ROOT / "first.webm").write_bytes(b"new")
    assert coach.get(FRAMES).is_success
    assert len(calls) == 2
    monkeypatch.setattr(frame_times, "MAX_FRAMES", 1)
    (config.MEDIA_ROOT / "first.webm").write_bytes(b"replacement")
    assert coach.get(FRAMES).status_code == 422
    monkeypatch.setattr(frame_times, "MAX_FRAMES", 18000)
    assert coach.get(FRAMES).is_success


def test_real_faststart_preview_is_smaller_preserves_audio_and_exposes_display_times(
    coach, accounts
):
    ffmpeg = shutil.which(config.FFMPEG_PATH)
    ffprobe = shutil.which(config.FFPROBE_PATH)
    if not ffmpeg or not ffprobe:
        pytest.skip("ffmpeg and ffprobe required")
    _, sessions = accounts
    path = config.MEDIA_ROOT / "feed.mp4"
    subprocess.run(
        [
            ffmpeg,
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=1280x720:r=30:d=2",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=2",
            "-c:a",
            "aac",
            "-threads",
            "2",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            str(path),
        ],
        check=True,
        timeout=30,
    )
    raw = path.read_bytes()
    film = upload(coach, raw)
    beats = []
    assert worker.process_next(sessions, heartbeat=lambda: beats.append(True))
    assert len(beats) >= 4
    url = "/api/films/" + film
    video = coach.get(url + "/preview")
    assert video.status_code == 200
    assert video.content.index(b"moov") < video.content.index(b"mdat")
    assert len(video.content) < len(raw)
    info = json.loads(
        subprocess.check_output(
            [
                ffprobe,
                "-v",
                "error",
                "-of",
                "json",
                "-show_streams",
                str(preview_media.paths(film)[0]),
            ],
            timeout=10,
        )
    )
    image, audio = info["streams"]
    assert audio["codec_name"] == "aac" and image["codec_name"] == "h264"
    assert (image["width"], image["height"], image["avg_frame_rate"]) == (640, 360, "24/1")
    assert coach.get(url + "/video").status_code == 200
    with sessions() as db:
        assert (config.MEDIA_ROOT / db.get(Film, film).filename).read_bytes() == raw
    for source, fps in [("preview", 24), ("playback", 30)]:
        result = coach.get(url + "/frames?source=" + source)
        assert result.status_code == 200, result.text
        assert result.json()["times"] == pytest.approx(
            [i / fps for i in range(fps * 2)], abs=0.000001
        )
