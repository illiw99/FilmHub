"""Low-priority work inside the existing media-volume singleton."""

from datetime import timedelta
import logging
import os
import re
import stat
import time
from uuid import UUID

from sqlalchemy import delete, select, update

from .account_models import Team, User, now
from .accounts import effective_teams
from .highlight_models import HighlightJob
from .highlight_policy import (
    LIFETIME,
    MAX_OUTPUT,
    artifact_path,
    available,
    directory,
    stamp,
    unavailable,
)
from .highlight_render import RenderFailure, render

logger = logging.getLogger(__name__)
OWNED = re.compile(
    r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"
    r"(?:\.mp4|\.pending\.(?:mp4|txt|\d{1,2}\.mov))"
)
VOLUME_LIMIT = 4 * 1024**3


def recover(db):
    # Only called at process startup while holding the existing volume lock.
    for job in db.scalars(
        select(HighlightJob).where(HighlightJob.state == "processing").with_for_update()
    ):
        if job.attempts >= 2:
            job.state, job.reason = "failed", "interrupted"
        else:
            job.state = "queued"


def checked(db, key, expected):
    # Lock in the same team, user, job order as HTTP writers. No database
    # connection or team lock remains held while ffmpeg reads the originals.
    team, owner, job_id = key
    active = db.scalar(
        select(Team.id).where(Team.id == team, Team.deleted_at.is_(None)).with_for_update(read=True)
    )
    user = db.scalar(
        select(User.id).where(User.id == owner, User.disabled.is_(False)).with_for_update(read=True)
    )
    job = db.scalar(
        select(HighlightJob)
        .where(
            HighlightJob.id == job_id,
            HighlightJob.team_id == team,
            HighlightJob.owner == owner,
            HighlightJob.state == expected,
        )
        .with_for_update()
    )
    if not job:
        return None
    access = (
        db.execute(effective_teams(owner).where(Team.id == team)).first()
        if active and user
        else None
    )
    if not access or access.role not in ("coach", "manager"):
        job.state, job.reason = "unavailable", "access"
        return None
    sources = available(db, team, [item["film_id"] for item in job.items])
    if reason := unavailable(job, sources, now()):
        job.state, job.reason = "unavailable", reason
        return None
    return job, [sources[item["film_id"]][1] for item in job.items]


def owned_files():
    folder = directory()
    if not folder.exists():
        return
    for path in folder.iterdir():
        if OWNED.fullmatch(path.name):
            info = path.lstat()
            if stat.S_ISREG(info.st_mode):
                yield path, info.st_size


def sweep(sessions, heartbeat=None):
    """Expire access even if a job never ran. Delete only owned, unreferenced files."""
    with sessions.begin() as db:
        cutoff = now() - LIFETIME
        db.execute(
            update(HighlightJob)
            .where(HighlightJob.created_at <= cutoff, HighlightJob.state.in_(("queued", "ready")))
            .values(state="unavailable", reason="expired")
        )
        db.execute(
            delete(HighlightJob).where(
                HighlightJob.created_at < now() - timedelta(days=7),
                HighlightJob.state.in_(("failed", "unavailable")),
            )
        )
        keys = db.execute(
            select(HighlightJob.team_id, HighlightJob.owner, HighlightJob.id).where(
                HighlightJob.state == "ready"
            )
        ).all()
    for key in keys:
        if heartbeat:
            heartbeat()
        with sessions.begin() as db:
            checked(db, key, "ready")
    with sessions() as db:
        keep = {
            key + ".mp4"
            for key in db.scalars(
                select(HighlightJob.artifact).where(HighlightJob.state == "ready")
            )
        }
    for path, _ in owned_files():
        if path.name not in keep:
            path.unlink(missing_ok=True)


def maintenance(sessions, cooldowns, heartbeat=None):
    if "highlight:sweep" in cooldowns:
        return
    cooldowns["highlight:sweep"] = time.monotonic() + 30
    try:
        sweep(sessions, heartbeat)
    except OSError:
        logger.warning("Highlight cleanup unavailable; check export storage.")


def process_next(sessions, heartbeat=None):
    with sessions.begin() as db:
        key = db.execute(
            select(HighlightJob.team_id, HighlightJob.owner, HighlightJob.id)
            .where(HighlightJob.state == "queued")
            .order_by(HighlightJob.created_at, HighlightJob.id)
            .limit(1)
        ).first()
        if not key:
            return False
        claim = checked(db, key, "queued")
        if not claim:
            return True
        job, paths = claim
        job.attempts += 1
        job.state = "processing"
        artifact = job.artifact

    reason = None
    pending = None
    try:
        folder = directory()
        folder.mkdir(mode=0o700, exist_ok=True)
        if sum(size for _, size in owned_files()) + 2 * MAX_OUTPUT > VOLUME_LIMIT:
            raise RenderFailure("storage")
        pending = folder / (str(UUID(artifact)) + ".pending.mp4")
        render(paths, pending, heartbeat)
        with sessions.begin() as db:
            publication = checked(db, key, "processing")
            if not publication:
                return True
            job, _ = publication
            fingerprint = stamp(pending, output=True)
            if not fingerprint or job.artifact != artifact:
                raise RenderFailure("render")
            os.replace(pending, artifact_path(job))
            job.output_stamp = fingerprint
            job.state = "ready"
    except RenderFailure as exc:
        reason = exc.reason
    except OSError:
        reason = "storage"
    except Exception:
        logger.exception("Could not complete highlight job %s", key[2])
        reason = "render"
    finally:
        if pending:
            try:
                pending.unlink(missing_ok=True)
            except OSError:
                logger.warning("Highlight cleanup deferred until next sweep.")
    if reason:
        with sessions.begin() as db:
            db.execute(
                update(HighlightJob)
                .where(
                    HighlightJob.id == key[2],
                    HighlightJob.state == "processing",
                    HighlightJob.artifact == artifact,
                )
                .values(state="failed", reason=reason)
            )
    return True
