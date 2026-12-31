"""Single-worker durable queue. Run as a separate service: python -m app.worker."""

import fcntl
import json
import math
import logging
import os
from pathlib import Path
import subprocess
import time

from sqlalchemy import case, delete, func, select
from . import config, highlight_worker, preview_media
from .db import SessionLocal
from .health import safe_worker_lock
from .models import Clip, Comment, DrawingScene, Film, Game, outside_session_trash
from .accounts import Identity, audit
from .account_models import Team, now as utc_now
from .team_trash import RETENTION, expired_team, finish_purge, retention_dates
from . import team_access  # noqa: F401 - register transactional audit hooks in worker processes.

SYSTEM = Identity(username="worker", role="coach", mode="system", team_id=None)


def worker_session(db):
    db.info["audit_identity"] = SYSTEM


logger = logging.getLogger(__name__)


def probe_duration(source: Path):
    try:
        result = subprocess.run(
            [
                config.FFPROBE_PATH,
                "-v",
                "error",
                "-protocol_whitelist",
                "file",
                "-format_whitelist",
                "mov,matroska,webm",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=duration:format=duration",
                "-of",
                "json",
                str(source),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=30,
        )
        data = json.loads(result.stdout)
        candidates = [stream.get("duration") for stream in data.get("streams", [])]
        candidates.append(data.get("format", {}).get("duration"))
        for value in candidates:
            try:
                duration = float(value)
                if math.isfinite(duration) and duration > 0:
                    return duration
            except (TypeError, ValueError):
                pass
    except (OSError, subprocess.SubprocessError, ValueError, TypeError):
        logger.warning("Source duration unavailable; using indeterminate progress")
    return None


def transcode(source: Path, destination: Path, on_progress=None, heartbeat=None):
    # Only local file inputs: an uploaded playlist cannot request remote URLs.
    command = [
        config.FFMPEG_PATH,
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        "mov,matroska,webm",
        "-threads",
        "2",
        "-i",
        str(source),
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        "-sn",
        "-dn",
        "-vf",
        "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-threads",
        "2",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-ac",
        "2",
        "-movflags",
        "+faststart",
        "-map_metadata",
        "-1",
        str(destination),
    ]
    duration = probe_duration(source) if on_progress is not None else None
    progress_path = destination.with_suffix(".progress")
    progress_path.unlink(missing_ok=True)
    command[1:1] = ["-nostats", "-stats_period", "1", "-progress", str(progress_path)]
    started = time.monotonic()
    offset, partial, previous = 0, "", -1
    if duration is not None:
        on_progress(0)
    process = None
    try:
        process = subprocess.Popen(
            command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        while True:
            if heartbeat:
                heartbeat()
            remaining = config.TRANSCODE_TIMEOUT_SECONDS - (time.monotonic() - started)
            if remaining <= 0:
                raise subprocess.TimeoutExpired(command, config.TRANSCODE_TIMEOUT_SECONDS)
            try:
                code = process.wait(timeout=min(0.5, remaining))
            except subprocess.TimeoutExpired:
                code = None
            if duration is not None and progress_path.exists():
                with progress_path.open() as progress:
                    progress.seek(offset)
                    text = progress.read(65536)
                    offset = progress.tell()
                lines = (partial + text).split("\n")
                partial = lines.pop()
                for line in lines:
                    if line.startswith("out_time_us="):
                        try:
                            percent = min(
                                99,
                                max(
                                    0, int(int(line.split("=", 1)[1]) / 1_000_000 / duration * 100)
                                ),
                            )
                        except ValueError:
                            continue
                        if percent > previous:
                            on_progress(percent)
                            previous = percent
            if code is not None:
                if code != 0:
                    raise subprocess.CalledProcessError(code, command)
                break
    finally:
        if process is not None and process.poll() is None:
            process.kill()
            process.wait()
        progress_path.unlink(missing_ok=True)
    if not destination.is_file() or destination.stat().st_size == 0:
        raise RuntimeError("Transcoder produced no video")


def recover_interrupted(sessions=SessionLocal):
    # Called only while holding the shared-volume singleton lock.
    with sessions() as db:
        worker_session(db)
        highlight_worker.recover(db)
        for film in db.scalars(select(Film).where(Film.status == "processing")):
            film.status = "queued"
            film.processing_progress = None
        for film in db.scalars(select(Film).where(Film.preview_status == "processing")):
            preview_media.recover(film.id)
            film.preview_status = "queued"
            film.preview_stamp = None
        db.commit()


def cleanup_film(db, film):
    """Remove only this film's regular, owned files and relational children."""
    root = config.MEDIA_ROOT.resolve()
    paths = [
        root / film.filename,
        root / f"{film.id}.playback.mp4",
        root / f"{film.id}.pending.mp4",
        root / f"{film.id}.pending.progress",
    ]
    if (
        Path(film.filename).name != film.filename
        or Path(film.id).name != film.id
        or any(
            path.parent != root or path.resolve().parent != root or path.is_symlink()
            for path in paths
        )
    ):
        raise ValueError("Refusing to delete media outside its storage directory")
    # Legacy filenames may not be generated UUIDs. No derived file can be
    # another film's original, nor can this original be its generated file.
    owners = [
        film.filename.removesuffix(suffix)
        for suffix in (".playback.mp4", ".pending.mp4", ".pending.progress")
        if film.filename.endswith(suffix)
    ]
    if film.filename.startswith(
        (".worker.lock", ".backup-status.json", ".health-alert-")
    ) or db.scalar(
        select(Film.id)
        .where(
            Film.id != film.id,
            (Film.filename.in_([path.name for path in paths]) | Film.id.in_(owners)),
        )
        .limit(1)
    ):
        raise ValueError("Refusing to delete shared or reserved media")
    # Durable 'deleting' status or the team purge claim survives a failure.
    # Missing files are harmless on a retry after partial cleanup.
    if film.preview_status:
        preview_media.cleanup(film.id)
    for path in paths:
        path.unlink(missing_ok=True)
    audit(
        db,
        "system:worker",
        "film.cleanup",
        film.id,
        film.team_id,
        actor_name="worker",
        details={
            "film_id": film.id,
            "deleted_children": {
                "drawings": db.scalar(
                    select(func.count())
                    .select_from(DrawingScene)
                    .where(DrawingScene.film_id == film.id)
                ),
                "comments": db.scalar(
                    select(func.count()).select_from(Comment).where(Comment.film_id == film.id)
                ),
                "clips": db.scalar(
                    select(func.count()).select_from(Clip).where(Clip.film_id == film.id)
                ),
            },
        },
    )
    db.execute(delete(DrawingScene).where(DrawingScene.film_id == film.id))
    db.execute(delete(Comment).where(Comment.film_id == film.id))
    db.execute(delete(Clip).where(Clip.film_id == film.id))
    db.delete(film)


def purge_next(db, cooldowns):
    """Bound each transaction to one film. Failed cleanups leave durable work."""
    blocked = [key.removeprefix("team:") for key in cooldowns if key.startswith("team:")]
    team = expired_team(db, blocked)
    if team is None:
        return None
    team_id = team.id
    try:
        if team.purge_started_at is None:
            # Commit the irrevocable claim before the first unlink. A crash or
            # clock correction must never make a partially cleaned team restorable.
            team.purge_started_at = utc_now()
            db.commit()
            team = db.get(Team, team_id, with_for_update=True, populate_existing=True)
            if team is None:
                return True
        film = db.scalar(
            select(Film).where(Film.team_id == team_id).order_by(Film.id).limit(1).with_for_update()
        )
        if film:
            cleanup_film(db, film)
            db.flush()
        if not db.scalar(select(Film.id).where(Film.team_id == team_id).limit(1)):
            finish_purge(db, team)
        db.commit()
        return True
    except Exception:
        db.rollback()
        cooldowns["team:" + team_id] = time.monotonic() + 30
        logger.exception("Team purge failed; will retry for team %s", team_id)
        return False


def purge_session(db, cooldowns):
    """Claim before unlinking, then remove at most one film per transaction."""
    blocked = [key.removeprefix("game:") for key in cooldowns if key.startswith("game:")]
    game = db.scalar(
        select(Game)
        .join(Team)
        .where(
            Game.deleted_at.is_not(None),
            (Game.deleted_at <= utc_now() - RETENTION) | Game.purge_started_at.is_not(None),
            Game.id.not_in(blocked),
            ~select(Film.id).where(Film.game_id == Game.id, Film.status == "processing").exists(),
        )
        .order_by(Game.deleted_at, Game.id)
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    if not game:
        return None
    game_id = game.id
    try:
        # Keep the original deadline even if the team later enters Team Trash.
        # Commit separately, then reacquire both team and game next iteration:
        # an administrative team merge may have changed ownership meanwhile.
        if game.purge_started_at is None:
            game.purge_started_at = utc_now()
            db.commit()
            return True
        film = db.scalar(
            select(Film).where(Film.game_id == game_id).order_by(Film.id).limit(1).with_for_update()
        )
        if film:
            if film.team_id != game.team_id:
                raise ValueError("Mismatched session media ownership")
            cleanup_film(db, film)
            db.flush()
        if not db.scalar(select(Film.id).where(Film.game_id == game_id).limit(1)):
            audit(
                db,
                "system:worker",
                "games.purge",
                game_id,
                game.team_id,
                actor_name="worker",
                details={"title": game.title, **retention_dates(game)},
            )
            db.execute(delete(Game).where(Game.id == game_id))
        db.commit()
        return True
    except Exception:
        db.rollback()
        cooldowns["game:" + game_id] = time.monotonic() + 30
        logger.exception("Session purge failed; will retry for session %s", game_id)
        return False


def process_next(sessions=SessionLocal, deletion_cooldowns=None, heartbeat=None):
    cooldowns = deletion_cooldowns if deletion_cooldowns is not None else {}
    now = time.monotonic()
    for film_id in list(cooldowns):
        if cooldowns[film_id] <= now:
            del cooldowns[film_id]
    highlight_worker.maintenance(sessions, cooldowns, heartbeat)
    with sessions() as db:
        worker_session(db)
        purged = purge_next(db, cooldowns)
        if purged is None:
            purged = purge_session(db, cooldowns)
        if purged is not None:
            return purged
        # Lock the owning team and film together before starting work. A trash
        # request waits for the short claim, not the subsequent transcode.
        film = db.scalar(
            select(Film)
            .join(Team)
            .where(
                Team.deleted_at.is_(None),
                outside_session_trash(),
                Film.status.in_(["queued", "deleting"]) | (Film.preview_status == "queued"),
                Film.id.not_in(list(cooldowns)),
            )
            .order_by(
                case((Film.status == "deleting", 0), (Film.status == "queued", 1), else_=2),
                Film.created_at,
                Film.id,
            )
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if film is None:
            db.rollback()
            return highlight_worker.process_next(sessions, heartbeat)
        if film.status == "deleting":
            deleting_id = film.id
            try:
                cleanup_film(db, film)
                db.commit()
                return True
            except Exception:
                db.rollback()
                cooldowns[deleting_id] = time.monotonic() + 30
                logger.exception("Permanent deletion failed; will retry for film %s", deleting_id)
                return False
        film_id, filename = film.id, film.filename
        normal = film.status == "queued"
        preview = film.preview_status == "queued"
        if normal:
            film.status = "processing"
            film.processing_progress = None
            film.processing_error = ""
        if preview:
            film.preview_status = "processing"
        db.commit()
    if preview:
        preview_media.process(sessions, film_id, filename, heartbeat)
    if not normal:
        return True
    temporary = config.MEDIA_ROOT / f"{film_id}.pending.mp4"
    destination = config.MEDIA_ROOT / f"{film_id}.playback.mp4"
    try:
        last_write = -math.inf

        def report_progress(percent):
            nonlocal last_write
            now = time.monotonic()
            if now - last_write < 1 and percent < 99:
                return
            try:
                with sessions() as progress_db:
                    worker_session(progress_db)
                    progress_film = progress_db.get(Film, film_id)
                    if progress_film and progress_film.status == "processing":
                        progress_film.processing_progress = percent
                    progress_db.commit()
                last_write = now
            except Exception:
                logger.warning("Could not persist progress for film %s", film_id, exc_info=True)

        transcode(
            config.MEDIA_ROOT / filename,
            temporary,
            on_progress=report_progress,
            **({"heartbeat": heartbeat} if heartbeat else {}),
        )
        os.replace(temporary, destination)  # Same volume: never serve partial output.
        with sessions() as db:
            worker_session(db)
            film = db.get(Film, film_id)
            film.status = "ready"
            film.processing_progress = 100
            db.commit()
    except Exception:
        logger.exception("Transcoding failed for film %s", film_id)
        with sessions() as db:
            worker_session(db)
            film = db.get(Film, film_id)
            film.status = "failed"
            film.processing_error = "Could not process this video. Check the source format or server storage, then retry."
            db.commit()
    finally:
        temporary.unlink(missing_ok=True)
    return True


def main():
    logging.basicConfig(level=logging.INFO)
    config.MEDIA_ROOT.mkdir(parents=True, exist_ok=True)
    # Prevent another worker from requeuing an active job. Linux home-server target.
    descriptor = os.open(
        config.MEDIA_ROOT / ".worker.lock",
        os.O_APPEND | os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
        0o600,
    )
    with os.fdopen(descriptor, "a") as lock:
        if not safe_worker_lock(os.fstat(lock.fileno())):
            raise OSError("Unsafe worker lock; check media storage.")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        next_update = 0

        def heartbeat():
            nonlocal next_update
            if time.monotonic() >= next_update:
                next_update = time.monotonic() + 15
                try:
                    # A second link could appear after startup. Do not touch shared files.
                    if not safe_worker_lock(os.fstat(lock.fileno())):
                        raise OSError
                    os.utime(lock.fileno())
                except OSError:
                    logger.warning("Cannot update worker heartbeat; check media storage.")

        heartbeat()
        recover_interrupted()
        deletion_cooldowns = {}
        while True:
            heartbeat()
            if not process_next(deletion_cooldowns=deletion_cooldowns, heartbeat=heartbeat):
                time.sleep(3)


if __name__ == "__main__":
    main()
