"""Check timed coaching actions against the same local video served by playback."""

from functools import lru_cache
from threading import BoundedSemaphore
from typing import Annotated

from fastapi import HTTPException
from pydantic import Field, StringConstraints
from sqlalchemy import select

from .models import Film, TeachingBoard, TeachingItem
from .playback import playback_path
from .team_access import scoped_db

Seconds = Annotated[float, Field(ge=0, lt=86400, allow_inf_nan=False)]
Prompt = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=1000, pattern=r"^[^\x00]*$"),
]
AnswerText = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=2000, pattern=r"^[^\x00]*$"),
]

slots = BoundedSemaphore(2)


@lru_cache(maxsize=256)
def duration(path, fingerprint):
    # Reuse the worker's file-only, bounded format probe. Never cache failure.
    from .worker import probe_duration

    if not slots.acquire(blocking=False):
        raise HTTPException(503, "Video checks are busy. Try again.")
    try:
        seconds = probe_duration(path)
    finally:
        slots.release()
    if seconds is None:
        raise HTTPException(503, "Video duration unavailable.")
    return seconds


def media(film_id, status, filename):
    try:
        path = playback_path(film_id, status, filename)
        if path and not path.is_symlink():
            info = path.stat()
            if info.st_size > 0:
                return path, (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns)
    except OSError:
        pass
    return None


def source(db, *, film_id=None, board_id=None, item_id=None):
    query = select(Film.id, Film.game_id, Film.status, Film.filename).where(
        Film.status.in_(("original", "ready"))
    )
    if film_id:
        query = query.where(Film.id == film_id)
    else:
        query = (
            query.join(TeachingItem, TeachingItem.film_id == Film.id)
            .join(TeachingBoard, TeachingBoard.id == TeachingItem.board_id)
            .where(
                TeachingItem.id == item_id,
                TeachingBoard.id == board_id,
                TeachingBoard.kind == "playlist",
                TeachingBoard.name.is_not(None),
                TeachingItem.position.is_not(None),
            )
        )
    row = db.execute(query).one_or_none()
    if row and (file := media(row.id, row.status, row.filename)):
        return row.id, row.game_id, *file
    raise HTTPException(404, "Play unavailable.")


def timed_source(db, request, seconds, **ids):
    actor = db.info["audit_identity"]
    before = source(db, **ids)
    # A probe can be slow. Do not retain team/login locks or a connection.
    db.rollback()
    length = duration(before[2], before[3])
    scoped_db(request, actor, db, session_trash=False, exclusive=True, verify_session=True)
    if source(db, **ids) != before:
        raise HTTPException(409, "The play changed. Reload and try again.")
    if seconds >= length:
        raise HTTPException(422, "Choose a time before the end of the play.")
    return before[0]
