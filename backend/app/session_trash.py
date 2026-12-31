"""Session retention. Only these team-scoped routes can read hidden sessions."""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import AwareDatetime, BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .account_models import now
from .accounts import Identity, audit, identity
from .db import get_db
from .models import Film, Game
from .highlight_models import revoke_highlights
from . import possession_links
from .team_access import scoped_db
from .staff_access import revoke_assignments
from .team_memberships import lock_selection
from .team_trash import RETENTION, deleted_utc, retention_dates

router = APIRouter(prefix="/api/games")


class TrashSession(BaseModel, extra="forbid"):
    id: str
    title: str
    season: str
    week: int | None
    played_on: date | None
    film_ids: list[str]


class RestoreSession(BaseModel, extra="forbid"):
    deleted_at: AwareDatetime


def trash_db(request: Request, actor: Identity = Depends(identity), db: Session = Depends(get_db)):
    if not actor.can_coach:
        raise HTTPException(403, "Coach access required.")
    scoped_db(request, actor, db, session_trash=True)
    if request.method == "POST" and actor.mode == "accounts":
        lock_selection(db, request, actor)
    return db


@router.get("/trash")
def list_trash(response: Response, db: Session = Depends(trash_db)):
    response.headers["Cache-Control"] = "private, no-store"
    counts = select(func.count(Film.id)).where(Film.game_id == Game.id).scalar_subquery()
    rows = db.execute(
        select(Game, counts)
        .where(Game.deleted_at.is_not(None))
        .order_by(Game.deleted_at.desc(), Game.id)
    )
    timestamp = now()
    return [
        {
            "id": game.id,
            "title": game.title,
            "season": game.season,
            "week": game.week,
            "played_on": game.played_on,
            "film_count": count,
            "restorable": game.purge_started_at is None
            and timestamp < deleted_utc(game) + RETENTION,
            **retention_dates(game),
        }
        for game, count in rows
    ]


def record_change(db, game, action, dates):
    possession_links.touch(db, [game.id])
    actor = db.info["audit_identity"]
    audit(
        db,
        actor.user_id or actor.username,
        "games." + action,
        game.id,
        actor.team_id,
        actor_name=actor.username,
        details={"title": game.title, **dates},
    )
    result = {"id": game.id, "action": action}
    db.commit()
    return result


@router.post("/{game_id}/trash")
def trash_session(game_id: str, payload: TrashSession, db: Session = Depends(trash_db)):
    game = db.scalar(
        select(Game).where(Game.id == game_id, Game.deleted_at.is_(None)).with_for_update()
    )
    if not game:
        raise HTTPException(404, "Session not found.")
    films = db.execute(select(Film.id, Film.status).where(Film.game_id == game.id)).all()
    expected = payload.model_dump(exclude={"film_ids"})
    if (
        any(getattr(game, field) != value for field, value in expected.items())
        or len(payload.film_ids) != len(films)
        or set(payload.film_ids) != {film.id for film in films}
    ):
        raise HTTPException(409, "Session changed. Refresh and try again.")
    if any(film.status == "deleting" for film in films):
        raise HTTPException(409, "Wait until clip deletion is complete.")
    revoke_highlights(db, game.team_id, [film.id for film in films])
    game.deleted_at = now()
    revoke_assignments(db, game.team_id, game.id)
    return record_change(db, game, "trash", {**retention_dates(game), "film_count": len(films)})


@router.post("/{game_id}/restore")
def restore_session(game_id: str, payload: RestoreSession, db: Session = Depends(trash_db)):
    game = db.scalar(
        select(Game).where(Game.id == game_id, Game.deleted_at.is_not(None)).with_for_update()
    )
    if not game:
        raise HTTPException(404, "Session not found.")
    if payload.deleted_at != deleted_utc(game):
        raise HTTPException(409, "Session changed. Refresh and try again.")
    if game.purge_started_at is not None or now() >= deleted_utc(game) + RETENTION:
        raise HTTPException(410, "The 30-day restore period has expired.")
    dates = retention_dates(game)
    game.deleted_at = None
    return record_change(db, game, "restore", dates)
