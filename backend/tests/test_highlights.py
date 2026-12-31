"""Authenticated nominations and clean, revocable coach-owned exports."""

from datetime import timedelta
import json
import shutil
import subprocess
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from test_accounts import ORIGIN, login
from test_player_review import bind_review
from sqlalchemy import select
from test_organizations import delegate
from test_session_transfers import COPY, MOVE, TRANSFER, seed
from test_session_trash import CLOCK, RESTORE, trash
from test_staff import grant
from test_team_memberships import choose

from app import config, highlight_render, highlight_worker, session_trash, worker
from app.account_models import INITIAL_TEAM, Audit, now
from app.highlight_models import HighlightJob
from app.highlight_policy import artifact_path, directory
from app.main import app

pytest_plugins = ("test_accounts",)
PATH = "/api/highlights"


@pytest.fixture
def coach(accounts):
    client, sessions = accounts
    seed(sessions)
    with sessions.begin() as db:
        db.connection().exec_driver_sql("PRAGMA foreign_keys=ON")
    login(client)
    bind_review(client, "admin")
    return client


def nominate(client, key="first"):
    return client.post(f"/api/films/{key}/nomination", json={}, headers=ORIGIN)


def approve(client, key="first", revision=1, approved=True, consent=True):
    return client.put(
        f"/api/films/{key}/nomination",
        json={"revision": revision, "approved": approved, "consent": consent},
        headers=ORIGIN,
    )


def job(*keys, revision=2):
    return {
        "id": str(uuid4()),
        "owner": "admin",
        "team_id": INITIAL_TEAM,
        "items": [{"film_id": key, "revision": revision} for key in keys or ("first",)],
    }


def submit(client, data):
    return client.post(PATH, json=data, headers=ORIGIN)


def test_nomination_requires_both_checks_and_owner(coach):
    assert coach.get(PATH).json() == {"items": [], "jobs": []}
    with TestClient(app) as player:
        login(player, "player")
        bind_review(player, "player")
        nominated = {
            "film_id": "first",
            "revision": 1,
            "nominated": True,
            "consent": False,
            "approved": False,
        }
        assert nominate(player).json() == nominate(coach).json() == nominated
        assert approve(player).status_code == 403
        assert submit(player, job()).status_code == 403
        assert submit(coach, job(revision=1)).status_code == 409
        assert approve(coach, consent=False).status_code == 200
        assert submit(coach, job()).status_code == 409
        assert approve(coach, revision=2, approved=False).status_code == 200
        assert submit(coach, job(revision=3)).status_code == 409
        approved = {**nominated, "approved": True, "consent": True, "revision": 4}
        assert approve(coach, revision=3).json() == approve(coach, revision=3).json() == approved
        assert approve(coach, revision=2).status_code == 409
        data = job(revision=4)
        queued = {"id": data["id"], "film_ids": ["first"], "state": "queued", "reason": None}
        assert submit(coach, data).json() == submit(coach, data).json() == queued
        assert coach.get(PATH).json() == {"items": [approved], "jobs": [queued]}
        assert player.get(PATH).json() == {"items": [approved], "jobs": []}
        assert submit(coach, job(revision=4)).status_code == 409


def video(data):
    return PATH + "/" + data["id"] + "/video"


def queue(coach, *keys):
    for key in keys or ("first",):
        assert nominate(coach, key).is_success
        assert approve(coach, key).is_success
    data = job(*keys)
    assert submit(coach, data).json()["state"] == "queued"
    return data


def mock_render(paths, pending, heartbeat):
    pending.write_bytes(b"synthetic-output")


def publish(coach, sessions, monkeypatch, *keys):
    monkeypatch.setattr(highlight_worker, "render", mock_render)
    data = queue(coach, *keys)
    assert worker.process_next(sessions)
    assert coach.get(video(data)).content == b"synthetic-output"
    return data


def test_scope_and_strict_validation(coach):
    assert nominate(coach, "other-film").status_code == 404
    assert approve(coach, "other-film").status_code == 404
    assert submit(coach, job("other-film")).status_code == 409
    assert coach.get(PATH, headers={"X-Filmhub-Actor": "player"}).status_code == 409
    assert coach.get(PATH, headers={"X-Filmhub-Team": "other"}).status_code == 409
    assert (
        coach.post(
            "/api/films/first/nomination", json={"approved": True}, headers=ORIGIN
        ).status_code
        == 422
    )
    for changes in (
        {"items": []},
        {"id": "../../file"},
        {"items": job("first", "first")["items"]},
        {"items": job(*map(str, range(13)))["items"]},
        {"items": [{"film_id": "first", "revision": True}]},
    ):
        assert submit(coach, {**job(), **changes}).status_code == 422
    for changes in ({"owner": "player"}, {"team_id": "other"}):
        assert submit(coach, {**job(), **changes}).status_code == 409
    delegate(coach, "admin")
    with TestClient(app) as staff:
        login(staff, "player")
        assert staff.get(PATH).status_code == 409
        bind_review(staff, "player")
        for rev, mode in enumerate(("analyst", "upload")):
            grant(coach, mode, ["match"], rev)
            assert staff.get(PATH).status_code == nominate(staff).status_code == 403
            assert staff.get(video(job())).status_code == 403
    with TestClient(app) as anonymous:
        assert anonymous.get(PATH).status_code == anonymous.get(video(job())).status_code == 401


def test_ready_range_is_owner_only_and_withdrawal_survives_reapproval(coach, accounts, monkeypatch):
    _, sessions = accounts
    data = publish(coach, sessions, monkeypatch, "second", "first")
    url = video(data)
    assert coach.get(PATH).json()["jobs"][0]["film_ids"] == ["second", "first"]
    with TestClient(app) as visitor:
        login(visitor, "player")
        assert visitor.get(url).status_code == 403
        delegate(coach, "player")
        assert visitor.get(url).status_code == 404
    with TestClient(app) as device:
        login(device)
        response = device.get(url, headers={"Range": "bytes=0-3"})
        assert response.status_code == 206 and response.content == b"synt"
        assert "attachment" in response.headers["Content-Disposition"]
        assert "no-store" in response.headers["Cache-Control"]
    assert approve(coach, revision=2, consent=False).is_success
    assert coach.get(url).status_code == 404
    assert approve(coach, revision=3).is_success
    assert coach.get(url).status_code == 404
    assert submit(coach, data).json()["reason"] == "approval"
    assert not worker.process_next(sessions)
    assert not list(directory().iterdir())
    with sessions() as db:
        history = db.scalars(select(Audit).where(Audit.action == "highlight.decision")).all()
        assert len(history) == 4
        assert all(row.actor == "admin" and row.team_id == INITIAL_TEAM for row in history)
        assert any(row.details["consent"] is False for row in history)


def test_move_copy_and_session_trash_never_revive_authorization(coach, accounts, monkeypatch):
    _, sessions = accounts
    data = publish(coach, sessions, monkeypatch, "else", "first")
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    restore = trash(coach)
    assert coach.get(video(data)).status_code == 404
    assert coach.get(PATH).json()["jobs"][0]["film_ids"] == ["else"]
    assert coach.post(RESTORE, headers=ORIGIN, json=restore).is_success
    assert coach.get(video(data)).status_code == 404
    assert approve(coach, revision=3).is_success
    assert coach.post(TRANSFER, json=COPY, headers=ORIGIN).is_success
    assert coach.post(TRANSFER, json=MOVE, headers=ORIGIN).is_success
    assert coach.get(PATH).json()["jobs"][0]["reason"] == "source"
    delegate(coach, "admin")
    assert choose(coach, "other").is_success
    bind_review(coach, "admin", "other")
    assert coach.get(PATH).json() == {"items": [], "jobs": []}
    assert nominate(coach).json()["approved"] is False
    assert coach.post(
        TRANSFER, json={**MOVE, "destination_team_id": INITIAL_TEAM}, headers=ORIGIN
    ).is_success
    assert choose(coach, INITIAL_TEAM).is_success
    bind_review(coach, "admin")
    assert coach.get(video(data)).status_code == 404
    assert not nominate(coach).json()["consent"]


def test_removing_and_restoring_coach_cannot_revive_download(coach, accounts, monkeypatch):
    _, sessions = accounts
    data = publish(coach, sessions, monkeypatch)
    link = video(data)
    member = f"/admin/teams/{INITIAL_TEAM}/memberships/admin"
    assert coach.patch(member, json={"role": "player"}, headers=ORIGIN).is_success
    assert coach.get(link).status_code == 403
    assert coach.patch(member, json={"role": "coach"}, headers=ORIGIN).is_success
    assert coach.get(link).status_code == 404
    assert coach.get(PATH).json()["jobs"][0]["reason"] == "access"


def test_recheck_at_claim_and_publication(coach, accounts, monkeypatch):
    _, sessions = accounts
    data = queue(coach)
    monkeypatch.setattr(highlight_worker, "render", lambda *_: pytest.fail("unapproved render"))
    assert approve(coach, revision=2, approved=False).is_success
    assert worker.process_next(sessions)
    assert submit(coach, data).json()["reason"] == "approval"
    assert approve(coach, revision=3).is_success
    retry = job(revision=4)
    assert submit(coach, retry).is_success

    def revoke(paths, pending, heartbeat):
        pending.write_bytes(b"unpublished")
        assert approve(coach, revision=4, consent=False).is_success

    monkeypatch.setattr(highlight_worker, "render", revoke)
    assert worker.process_next(sessions)
    assert coach.get(video(retry)).status_code == 404
    assert not list(directory().iterdir())


def test_failed_job_bounded_recovery_retry_missing_output_and_cleanup(coach, accounts, monkeypatch):
    _, sessions = accounts
    data = queue(coach)
    with sessions.begin() as db:
        row = db.get(HighlightJob, data["id"])
        row.attempts = 1
        row.state = "processing"
        folder = directory()
        folder.mkdir(mode=0o700)
        pending = artifact_path(row, pending=True)
        pending.write_bytes(b"crash")
        pending.with_suffix(".0.mov").write_bytes(b"part")
        pending.with_suffix(".txt").write_text("pending")
        keep = folder / "other.mp4"
        keep.write_bytes(b"unrelated")
    worker.recover_interrupted(sessions)
    assert submit(coach, data).json()["state"] == "queued"
    with sessions.begin() as db:
        row = db.get(HighlightJob, data["id"])
        row.attempts = 2
        row.state = "processing"
    worker.recover_interrupted(sessions)
    assert submit(coach, data).json()["reason"] == "interrupted"
    assert not worker.process_next(sessions)
    assert list(folder.iterdir()) == [keep]

    def fail(paths, pending, heartbeat):
        pending.write_bytes(b"unfinished")
        raise highlight_render.RenderFailure("timeout")

    monkeypatch.setattr(highlight_worker, "render", fail)
    next_job = job()
    assert submit(coach, next_job).is_success and worker.process_next(sessions)
    assert submit(coach, next_job).json()["reason"] == "timeout"
    assert list(folder.iterdir()) == [keep]
    retry = job()
    monkeypatch.setattr(highlight_worker, "render", mock_render)
    assert submit(coach, retry).is_success and worker.process_next(sessions)
    with sessions() as db:
        artifact_path(db.get(HighlightJob, retry["id"])).unlink()
    assert coach.get(video(retry)).status_code == 404
    assert submit(coach, retry).json()["reason"] == "missing"


def test_expiry_tampering_and_source_priority(coach, accounts, monkeypatch):
    _, sessions = accounts
    data = publish(coach, sessions, monkeypatch, "first", "second")
    with sessions.begin() as db:
        row = db.get(HighlightJob, data["id"])
        path = artifact_path(row)
        row.created_at = now() - timedelta(days=1)
    assert coach.get(video(data)).status_code == 404
    assert submit(coach, data).json()["reason"] == "expired"
    assert not worker.process_next(sessions)
    assert not path.exists()
    (config.MEDIA_ROOT / "second.webm").write_bytes(b"changed")
    assert submit(coach, data).json()["reason"] == "source"
    assert nominate(coach, "second").json()["approved"] is False
    assert submit(coach, job("second")).status_code == 409


def test_synthetic_mp4_preserves_order_audio_and_raw_sources_without_private_metadata(
    coach, accounts
):
    ffmpeg = shutil.which(config.FFMPEG_PATH)
    ffprobe = shutil.which(config.FFPROBE_PATH)
    if not ffmpeg or not ffprobe:
        pytest.skip("ffmpeg and ffprobe required")
    _, sessions = accounts
    originals = {}
    for key, color, shape in (("first", "red", "320x180"), ("second", "blue", "160x90")):
        path = config.MEDIA_ROOT / (key + ".webm")
        audio = (
            ["-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "libopus"]
            if key == "second"
            else []
        )
        subprocess.run(
            [
                ffmpeg,
                "-v",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                f"color={color}:s={shape}:d=1",
                *audio,
                "-metadata",
                "title=PRIVATE",
                "-metadata:s:v:0",
                "title=PRIVATE VIDEO",
                "-threads",
                "1",
                "-c:v",
                "libvpx",
                str(path),
            ],
            check=True,
            timeout=20,
        )
        originals[path] = path.read_bytes()
    data = queue(coach, "second", "first")
    beats = []
    assert worker.process_next(sessions, heartbeat=lambda: beats.append(True))
    assert beats
    state = coach.get(PATH).json()["jobs"][0]
    assert state["state"] == "ready", state
    response = coach.get(video(data))
    assert response.status_code == 200
    output = response.content
    assert all(
        word not in output for word in (b"PRIVATE", b"Watch this", b"Coach", b"Spread", b"review")
    )
    assert output.index(b"moov") < output.index(b"mdat")
    assert all(path.read_bytes() == raw for path, raw in originals.items())
    path = next(directory().glob("*.mp4"))
    info = json.loads(
        subprocess.check_output(
            [ffprobe, "-v", "error", "-of", "json", "-show_streams", "-show_chapters", str(path)],
            timeout=15,
        )
    )
    assert not info["chapters"]
    picture, audio = info["streams"]
    assert picture["codec_name"] == "h264" and picture["r_frame_rate"] == "30/1"
    assert (picture["width"], picture["height"]) == (320, 180)
    assert audio["codec_name"] == "aac"
    samples = subprocess.check_output(
        [
            ffmpeg,
            "-v",
            "error",
            "-i",
            str(path),
            "-map",
            "0:a:0",
            "-ar",
            "8000",
            "-ac",
            "1",
            "-f",
            "s16le",
            "-",
        ],
        timeout=15,
    )
    assert any(samples[2000:10000]) and not any(samples[22000:29000])
    for time, channel in [("0.4", 2), ("1.4", 0)]:
        frame = subprocess.check_output(
            [
                ffmpeg,
                "-v",
                "error",
                "-ss",
                time,
                "-i",
                str(path),
                "-frames:v",
                "1",
                "-pix_fmt",
                "rgb24",
                "-f",
                "rawvideo",
                "-",
            ],
            timeout=15,
        )
        assert len(frame) == 320 * 180 * 3 and min(frame[channel::3]) > 225


def test_silent_six_second_clips_have_one_continuous_audio_clock(tmp_path):
    ffmpeg = shutil.which(config.FFMPEG_PATH)
    ffprobe = shutil.which(config.FFPROBE_PATH)
    if not ffmpeg or not ffprobe:
        pytest.skip("ffmpeg and ffprobe required")
    inputs = []
    for color in ("green", "red"):
        source = tmp_path / (color + ".webm")
        subprocess.run(
            [
                ffmpeg,
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                f"color={color}:s=320x180:d=6",
                "-c:v",
                "libvpx",
                "-threads",
                "1",
                str(source),
            ],
            check=True,
            timeout=20,
        )
        inputs.append(source)
    result = tmp_path / "reel.pending.mp4"
    highlight_render.render(inputs, result)
    data = json.loads(
        subprocess.check_output(
            [
                ffprobe,
                "-v",
                "error",
                "-of",
                "json",
                "-show_entries",
                "stream=codec_name,duration",
                str(result),
            ],
            timeout=15,
        )
    )
    assert {s["codec_name"]: float(s["duration"]) for s in data["streams"]} == pytest.approx(
        {"h264": 12, "aac": 12}, abs=0.01
    )
    assert set(tmp_path.iterdir()) == {*inputs, result}


def test_storage_limits_unsafe_export_directory_and_duration(
    coach, accounts, monkeypatch, tmp_path
):
    _, sessions = accounts
    data = queue(coach)
    unsafe = directory()
    target = tmp_path / "unrelated"
    target.mkdir()
    original = target / (str(uuid4()) + ".mp4")
    original.write_bytes(b"preserve")
    unsafe.symlink_to(target, target_is_directory=True)
    assert worker.process_next(sessions)
    assert submit(coach, data).json()["reason"] == "storage"
    assert original.read_bytes() == b"preserve"
    unsafe.unlink()
    duration = job()
    monkeypatch.setattr(highlight_render, "inspect", lambda *_: (601, False, 1280, 720, 0))
    assert submit(coach, duration).is_success and worker.process_next(sessions)
    assert submit(coach, duration).json()["reason"] == "duration"
    assert not list(directory().iterdir())
    low = job()
    monkeypatch.setattr(highlight_worker, "VOLUME_LIMIT", 1)
    assert submit(coach, low).is_success and worker.process_next(sessions)
    assert submit(coach, low).json()["reason"] == "storage"


def test_replaced_reel_and_nonvideo_source_are_unavailable(coach, accounts, monkeypatch):
    _, sessions = accounts
    data = publish(coach, sessions, monkeypatch)
    with sessions() as db:
        path = artifact_path(db.get(HighlightJob, data["id"]))
    path.write_bytes(b"untrusted")
    assert coach.get(video(data)).status_code == 404
    assert coach.get(PATH).json()["jobs"][0]["reason"] == "missing"
    path.unlink()
    path.symlink_to(config.MEDIA_ROOT / "first.webm")
    assert coach.get(video(data)).status_code == 404
    assert not worker.process_next(sessions)
    assert path.is_symlink() and path.read_bytes() == b"video"
    raw = config.MEDIA_ROOT / "second.webm"
    raw.unlink()
    raw.symlink_to(config.MEDIA_ROOT / "first.webm")
    assert nominate(coach, "second").status_code == 404


def test_manager_grant_loss_is_permanent_for_old_exports(coach, accounts, monkeypatch):
    _, sessions = accounts
    grant_path = delegate(coach, "player")
    assert nominate(coach).is_success and approve(coach).is_success
    with TestClient(app) as manager:
        login(manager, "player")
        bind_review(manager, "player")
        data = {**job(), "owner": "player"}
        assert submit(manager, data).is_success
        monkeypatch.setattr(highlight_worker, "render", mock_render)
        assert worker.process_next(sessions)
        assert manager.get(video(data)).is_success
        assert coach.delete(grant_path, headers=ORIGIN).is_success
        assert manager.get(video(data)).status_code == 403
        delegate(coach, "player")
        assert manager.get(video(data)).status_code == 404
        assert manager.get(PATH).json()["jobs"][0]["reason"] == "access"


def test_rate_and_retention_limits_allow_only_confirmed_replays(coach, accounts, monkeypatch):
    from app import highlights

    _, sessions = accounts
    data = publish(coach, sessions, monkeypatch)
    with monkeypatch.context() as limited:
        limited.setattr(highlights, "MAX_RETAINED", 1)
        assert submit(coach, job()).status_code == 429
        assert submit(coach, data).json()["state"] == "ready"
    monkeypatch.setattr(highlights, "OWNER_LIMIT", 1)
    assert submit(coach, job()).status_code == 429
    assert submit(coach, data).json()["state"] == "ready"
    with sessions.begin() as db:
        db.get(HighlightJob, data["id"]).created_at = now() - timedelta(days=8)
    assert not worker.process_next(sessions)
    assert coach.get(PATH).json()["jobs"] == []
    assert not list(directory().iterdir())
    assert submit(coach, job()).is_success


@pytest.mark.parametrize(
    "ext,encoder,audio", [("mp4", "libx264", "aac"), ("webm", "libvpx", "libopus")]
)
def test_export_preserves_late_audio_and_late_picture_across_joins(tmp_path, ext, encoder, audio):
    from array import array

    ffmpeg = shutil.which(config.FFMPEG_PATH)
    if not ffmpeg or not shutil.which(config.FFPROBE_PATH):
        pytest.skip("ffmpeg and ffprobe required")

    def clip(name, video_start, audio_start):
        path = tmp_path / f"{name}.{ext}"
        subprocess.run(
            [
                ffmpeg,
                "-v",
                "error",
                "-itsoffset",
                str(video_start),
                "-f",
                "lavfi",
                "-i",
                f"color=blue:s=160x90:d={2 - video_start}:r=30",
                "-itsoffset",
                str(audio_start),
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=0.4:sample_rate=48000",
                "-map",
                "0:v",
                "-map",
                "1:a",
                "-fps_mode",
                "passthrough",
                "-c:v",
                encoder,
                "-c:a",
                audio,
                "-threads",
                "1",
                str(path),
            ],
            check=True,
            timeout=20,
        )
        return path

    def decoded(path, *args):
        return subprocess.check_output(
            [ffmpeg, "-v", "error", "-i", str(path), *args, "-"], timeout=20
        )

    def signal(path):
        pcm = decoded(
            path, "-af", "aresample=8000:first_pts=0", "-ar", "8000", "-ac", "1", "-f", "s16le"
        )
        return [i / 8000 for i, value in enumerate(array("h", pcm)) if abs(value) > 300]

    sound = clip("sound", 0, 0.75)
    picture = clip("picture", 0.5, 0)
    common = clip("common", 0.5, 0.75)
    output = tmp_path / "delayed.pending.mp4"
    highlight_render.render([sound, picture, common], output)
    times = signal(output)
    for start, path, duration in ((0, sound, 2), (2, picture, 2), (4, common, 1.5)):
        expected = signal(path)
        actual = [t - start for t in times if start <= t < start + duration]
        assert [actual[0], actual[-1]] == pytest.approx([expected[0], expected[-1]], abs=0.02)

    pixels = decoded(output, "-vf", "scale=2:2", "-pix_fmt", "rgb24", "-f", "rawvideo")
    blue = pixels[2::12]  # One blue channel per decoded video frame.
    assert len(blue) == 165
    assert min(blue[:60]) > 210 and max(blue[60:75]) < 20 and min(blue[75:]) > 210
