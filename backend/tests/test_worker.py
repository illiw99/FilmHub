import shutil
import subprocess

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import config, worker
from app.db import Base
from app.models import Film
from app.account_models import Team, Organization, INITIAL_ORGANIZATION, INITIAL_TEAM


@pytest.fixture
def jobs(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "MEDIA_ROOT", tmp_path)
    engine = create_engine(f"sqlite:///{tmp_path / 'jobs.db'}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine)
    (tmp_path / "source.mp4").write_bytes(b"original footage")
    with sessions() as db:
        db.add(Organization(id=INITIAL_ORGANIZATION, name="Club"))
        db.add(Team(id=INITIAL_TEAM, name="Team"))
        db.add(
            Film(
                id="film",
                title="Game",
                opponent="",
                notes="",
                filename="source.mp4",
                content_type="video/mp4",
                size_bytes=16,
            )
        )
        db.commit()
    yield sessions
    engine.dispose()


def test_worker_publishes_completed_output_and_preserves_original(jobs, monkeypatch):
    def encode(source, destination, on_progress=None):
        assert source.read_bytes() == b"original footage"
        with jobs() as db:
            assert db.get(Film, "film").status == "processing"
        assert not (config.MEDIA_ROOT / "film.playback.mp4").exists()
        destination.write_bytes(b"converted video")

    monkeypatch.setattr(worker, "transcode", encode)
    assert worker.process_next(jobs)
    with jobs() as db:
        assert db.get(Film, "film").status == "ready"
    assert (config.MEDIA_ROOT / "film.playback.mp4").read_bytes() == b"converted video"
    assert (config.MEDIA_ROOT / "source.mp4").read_bytes() == b"original footage"
    assert not worker.process_next(jobs)


def test_failure_cleans_partial_output_and_recovery_requeues(jobs, monkeypatch):
    def fail(source, destination, on_progress=None):
        destination.write_bytes(b"partial")
        raise subprocess.TimeoutExpired("ffmpeg", 1)

    monkeypatch.setattr(worker, "transcode", fail)
    assert worker.process_next(jobs)
    assert not (config.MEDIA_ROOT / "film.pending.mp4").exists()
    assert not (config.MEDIA_ROOT / "film.playback.mp4").exists()
    with jobs() as db:
        film = db.get(Film, "film")
        assert film.status == "failed"
        assert film.processing_error
        film.status = "processing"
        db.commit()
    worker.recover_interrupted(jobs)
    with jobs() as db:
        assert db.get(Film, "film").status == "queued"


def test_real_transcode_silent_video_and_faststart(tmp_path):
    binary = shutil.which(config.FFMPEG_PATH)
    if not binary:
        pytest.skip("ffmpeg not installed")
    source, destination = tmp_path / "source.mp4", tmp_path / "playback.mp4"
    subprocess.run(
        [
            binary,
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=green:s=160x90:d=0.3",
            "-c:v",
            "mpeg4",
            str(source),
        ],
        check=True,
        timeout=30,
    )
    worker.transcode(source, destination)
    contents = destination.read_bytes()
    assert contents.index(b"moov") < contents.index(b"mdat")
    subprocess.run(
        [binary, "-v", "error", "-i", str(destination), "-f", "null", "-"], check=True, timeout=30
    )


def test_permanent_deletion_removes_all_owned_files_and_discussion(jobs):
    from app.models import Clip, Comment

    with jobs() as db:
        db.get(Film, "film").status = "deleting"
        db.add(Clip(id="clip", film_id="film", title="Segment", start_seconds=0, end_seconds=1))
        db.add(Comment(id="comment", film_id="film", author="player", body="Great play"))
        db.commit()
    for filename in ["film.playback.mp4", "film.pending.mp4", "unrelated.mp4"]:
        (config.MEDIA_ROOT / filename).write_bytes(b"video")
    assert worker.process_next(jobs)
    with jobs() as db:
        assert db.get(Film, "film") is None
        assert db.get(Clip, "clip") is None
        assert db.get(Comment, "comment") is None
    assert not (config.MEDIA_ROOT / "source.mp4").exists()
    assert not (config.MEDIA_ROOT / "film.playback.mp4").exists()
    assert not (config.MEDIA_ROOT / "film.pending.mp4").exists()
    assert (config.MEDIA_ROOT / "unrelated.mp4").read_bytes() == b"video"


def test_partial_deletion_retries_after_failure(jobs, monkeypatch):
    from pathlib import Path

    with jobs() as db:
        db.get(Film, "film").status = "deleting"
        db.commit()
    processed = config.MEDIA_ROOT / "film.playback.mp4"
    processed.write_bytes(b"processed")
    unlink = Path.unlink

    def deny_processed(path, *args, **kwargs):
        if path == processed:
            raise PermissionError("storage unavailable")
        return unlink(path, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "unlink", deny_processed)
        assert not worker.process_next(jobs)
    with jobs() as db:
        assert db.get(Film, "film").status == "deleting"
    assert not (config.MEDIA_ROOT / "source.mp4").exists()
    worker.recover_interrupted(jobs)
    assert worker.process_next(jobs)
    assert not processed.exists()
    with jobs() as db:
        assert db.get(Film, "film") is None


def test_failed_deletion_does_not_block_other_jobs(jobs, monkeypatch):
    from pathlib import Path

    with jobs() as db:
        db.get(Film, "film").status = "deleting"
        db.add(
            Film(
                id="other",
                title="Another play",
                filename="other.mp4",
                content_type="video/mp4",
                size_bytes=10,
            )
        )
        db.commit()
    (config.MEDIA_ROOT / "other.mp4").write_bytes(b"other footage")
    unlink = Path.unlink

    def deny_source(path, *args, **kwargs):
        if path.name == "source.mp4":
            raise PermissionError("storage unavailable")
        return unlink(path, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", deny_source)
    monkeypatch.setattr(
        worker, "transcode", lambda source, target, **kwargs: target.write_bytes(b"processed")
    )
    cooldowns = {}
    assert not worker.process_next(jobs, cooldowns)
    assert "film" in cooldowns
    assert worker.process_next(jobs, cooldowns)
    with jobs() as db:
        assert db.get(Film, "other").status == "ready"
        assert db.get(Film, "film").status == "deleting"


def test_worker_persists_measured_progress_and_marks_complete_only_when_published(
    jobs, monkeypatch
):
    def encode(source, destination, on_progress):
        on_progress(36)
        with jobs() as db:
            film = db.get(Film, "film")
            assert film.status == "processing"
            assert film.processing_progress == 36
        on_progress(99)
        destination.write_bytes(b"converted")
        with jobs() as db:
            assert db.get(Film, "film").processing_progress == 99

    monkeypatch.setattr(worker, "transcode", encode)
    assert worker.process_next(jobs)
    with jobs() as db:
        film = db.get(Film, "film")
        assert film.status == "ready"
        assert film.processing_progress == 100


def test_probe_duration_handles_missing_and_invalid_values(monkeypatch, tmp_path):
    from types import SimpleNamespace

    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *a, **k: SimpleNamespace(
            stdout=b'{"streams":[{"duration":"N/A"}],"format":{"duration":"12.5"}}'
        ),
    )
    assert worker.probe_duration(tmp_path / "source.mp4") == 12.5
    monkeypatch.setattr(
        subprocess, "run", lambda *a, **k: SimpleNamespace(stdout=b'{"format":{"duration":"NaN"}}')
    )
    assert worker.probe_duration(tmp_path / "source.mp4") is None


def test_real_ffmpeg_emits_bounded_progress_and_cleans_report(tmp_path, monkeypatch):
    binary = shutil.which(config.FFMPEG_PATH)
    if not binary:
        pytest.skip("ffmpeg not installed")
    source, destination = tmp_path / "source.mp4", tmp_path / "output.mp4"
    subprocess.run(
        [
            binary,
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=blue:s=160x90:d=0.3",
            "-c:v",
            "mpeg4",
            str(source),
        ],
        check=True,
        timeout=30,
    )
    monkeypatch.setattr(worker, "probe_duration", lambda source: 0.3)
    values = []
    worker.transcode(source, destination, on_progress=values.append)
    assert values[0] == 0
    assert any(value > 0 for value in values)
    assert values == sorted(values)
    assert all(0 <= value <= 99 for value in values)
    assert destination.exists()
    assert not destination.with_suffix(".progress").exists()
