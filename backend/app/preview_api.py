"""Authenticated preview streaming, retry, and frame-by-frame review."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from . import frame_times, preview_media
from .accounts import Identity, identity, audit
from .db import get_db
from .film_metadata import FilmOut
from .highlight_policy import stamp
from .models import Film
from .playback import playback_path
from .roster import require_team
from .team_access import scoped_db

router = APIRouter(prefix="/api/films")


def review(
    request: Request,
    response: Response,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    writing = request.method == "POST"
    if actor.upload_only or (writing and not actor.can_coach):
        raise HTTPException(403, "Film access required.")
    if writing or "X-Filmhub-Team" in request.headers:
        require_team(request, actor)
    response.headers["Cache-Control"] = "private, no-store"
    return scoped_db(
        request, actor, db, session_trash=False, exclusive=writing, verify_session=True
    )


Access = Annotated[Session, Depends(review)]


def visible(db, film_id):
    film = db.get(Film, film_id)
    if not film or film.status == "deleting":
        raise HTTPException(404, "Play unavailable.")
    return film


def preview_path(film):
    path = preview_media.ready(film)
    if not path:
        raise HTTPException(404, "Preview unavailable.")
    return path


@router.get("/{film_id}/preview")
def preview(film_id: str, db: Access):
    path = preview_path(visible(db, film_id))
    db.rollback()
    return FileResponse(
        path,
        media_type="video/mp4",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.post("/{film_id}/preview/retry")
def retry(film_id: str, db: Access) -> FilmOut:
    film = visible(db, film_id)
    if preview_media.ready(film):
        raise HTTPException(409, "The preview is already available.")
    if film.preview_status not in ("queued", "processing"):
        if not preview_media.original(film.filename):
            raise HTTPException(404, "Source unavailable.")
        actor = db.info["audit_identity"]
        audit(
            db,
            actor.user_id or actor.username,
            "film.preview.retry",
            film.id,
            film.team_id,
            actor_name=actor.username,
        )
        film.preview_status = "queued"
        film.preview_stamp = None
    result = FilmOut.model_validate(film)
    db.commit()
    return result


def snapshot(db, film_id, source):
    film = visible(db, film_id)
    if source == "preview":
        path = preview_path(film)
    elif film.status in ("ready", "original"):
        path = playback_path(film.id, film.status, film.filename)
    else:
        path = None
    if not path or not (mark := stamp(path)):
        raise HTTPException(404, "Video unavailable.")
    return path, mark, film.game_id


@router.get("/{film_id}/frames")
def frames(
    film_id: str, db: Access, request: Request, source: Literal["playback", "preview"] = "playback"
):
    actor = db.info["audit_identity"]
    before = snapshot(db, film_id, source)
    db.rollback()
    result = frame_times.timing(*before[:2])
    scoped_db(request, actor, db, session_trash=False, verify_session=True)
    if before != snapshot(db, film_id, source):
        raise HTTPException(409, "Video changed. Reload the play.")
    return result
