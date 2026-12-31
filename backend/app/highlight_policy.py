"""One approval and source check for enqueue, render, publication and download."""

from datetime import timedelta, timezone
from hashlib import sha256
from pathlib import Path
import stat
from uuid import UUID

from sqlalchemy import select

from . import config
from .highlight_models import Nomination
from .models import Film, Game
from .review_media import media

LIFETIME = timedelta(hours=24)
ACTIVE = ("queued", "processing")
MAX_OUTPUT = 512 * 1024**2


def stamp(path, *, output=False):
    # Copies may legitimately hard-link the source. Never serve a linked artifact.
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_size <= 0:
            return None
        if output and (info.st_nlink != 1 or info.st_size > MAX_OUTPUT):
            return None
        fields = (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns)
        return sha256(repr(fields).encode()).hexdigest()
    except OSError:
        return None


def directory():
    root = config.MEDIA_ROOT.resolve()
    folder = root / ".highlights"
    if folder.is_symlink() or folder.resolve().parent != root:
        raise OSError("Unsafe export directory")
    return folder


def artifact_path(job, *, pending=False):
    name = str(UUID(job.artifact))
    return directory() / (name + (".pending.mp4" if pending else ".mp4"))


def existing_output(job):
    try:
        path = artifact_path(job)
        if job.output_stamp and stamp(path, output=True) == job.output_stamp:
            return path
    except (ValueError, OSError):
        pass
    return None


def playable(team):
    # The worker does not use HTTP scopes. Always include all team and trash checks.
    session = select(Game.id).where(Game.team_id == team, Game.deleted_at.is_(None))
    return (
        Film.team_id == team,
        Film.status.in_(("original", "ready")),
        Film.game_id.is_(None) | Film.game_id.in_(session),
    )


def original(film):
    if (
        Path(film.filename).name != film.filename
        or film.filename.startswith(".")
        or film.filename.endswith((".pending.mp4", ".playback.mp4"))
        or not media(film.id, film.status, film.filename)
    ):
        return None
    path = config.MEDIA_ROOT / film.filename
    mark = stamp(path)
    return (path, mark) if mark else None


def available(db, team, ids=None):
    query = (
        select(Nomination, Film.id, Film.status, Film.filename)
        .join(Film, Film.id == Nomination.film_id)
        .where(Nomination.team_id == team, Nomination.nominated.is_(True), *playable(team))
        .order_by(Film.created_at, Film.id)
    )
    if ids is not None:
        query = query.where(Nomination.film_id.in_(ids))
    result = {}
    for row in db.execute(query):
        source = original(row)
        if source and source[1] == row.Nomination.source_stamp:
            result[row.id] = (row.Nomination, source[0])
    return result


def blocked(items, sources):
    if any(item["film_id"] not in sources for item in items):
        return "source"
    for item in items:
        nomination, _ = sources[item["film_id"]]
        if (
            not nomination.approved
            or not nomination.consent
            or nomination.revision != item["revision"]
        ):
            return "approval"
    return None


def unavailable(job, sources, now):
    if reason := blocked(job.items, sources):
        return reason
    if job.created_at.replace(tzinfo=timezone.utc) + LIFETIME <= now:
        return "expired"
    if job.state == "ready" and not existing_output(job):
        return "missing"
    return None
