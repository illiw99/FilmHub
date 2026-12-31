"""Explicit, same-club transfers of a single film session and its plays."""

from contextlib import ExitStack
import os
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import config, possession_links, participants, preview_media
from .account_models import Membership, OrganizationAdmin, Team
from .accounts import Identity, account_mode, audit, identity
from .db import get_db
from .models import (
    Clip,
    Comment,
    DrawingScene,
    Film,
    FilmPlayerLink,
    Game,
    GameMatchup,
    TeachingBoard,
    TeachingItem,
)
from .organizations import organization
from .presentation_models import TeachingCue
from .player_review_models import TeachingQuiz, FilmQuestion
from .highlight_models import revoke_highlights
from .team_memberships import lock_selection
from .staff_access import revoke_assignments

router = APIRouter(prefix="/api/games/{game_id}", dependencies=[Depends(account_mode)])


class Transfer(BaseModel, extra="forbid"):
    destination_team_id: str = Field(min_length=1, max_length=36)
    action: Literal["move", "copy"]


def source_club(db, actor):
    if not actor.team_id or not actor.can_coach:
        raise HTTPException(403, "Session transfer access required.")
    club = db.scalar(select(Team.organization_id).filter_by(id=actor.team_id, deleted_at=None))
    if not club:
        raise HTTPException(404, "Session not found.")
    return club


def destinations(db, actor, club, maintainer):
    # Maintainer status alone does not grant film access. Club managers
    # already have film permissions across all active teams of their club.
    if not db.get(OrganizationAdmin, (club, actor.user_id)) and not (
        maintainer
        and db.scalar(
            select(Membership.role).filter_by(user_id=actor.user_id, team_id=actor.team_id)
        )
        == "coach"
    ):
        raise HTTPException(403, "Session transfer access required.")
    query = select(Team.id, Team.name).where(
        Team.organization_id == club, Team.id != actor.team_id, Team.deleted_at.is_(None)
    )
    return query


def source_game(db, game_id, team_id):
    game = (
        db.execute(select(Game.__table__).filter_by(id=game_id, team_id=team_id, deleted_at=None))
        .mappings()
        .one_or_none()
    )
    if not game:
        raise HTTPException(404, "Session not found.")
    return game


@router.get("/transfer-targets")
def transfer_targets(
    game_id: str, actor: Identity = Depends(identity), db: Session = Depends(get_db)
):
    club = source_club(db, actor)
    targets = destinations(db, actor, club, actor.is_maintainer)
    source_game(db, game_id, actor.team_id)
    return [dict(row) for row in db.execute(targets.order_by(Team.name, Team.id)).mappings()]


def link_media(undo, source, destination, *, root=None):
    # Uploads are immutable and the worker installs playback with os.replace.
    # Different paths allow either film to be deleted without removing the other.
    root = config.MEDIA_ROOT if root is None else root
    if Path(source).name != source or source in {".", ".."} or "\x00" in source:
        raise HTTPException(409, "Session media is unavailable for copying.")
    original = root / source
    copy = root / destination
    try:
        if original.is_symlink() or not original.is_file() or not original.stat().st_size:
            raise HTTPException(409, "Session media is unavailable for copying.")
        os.link(original, copy, follow_symlinks=False)
        undo.callback(copy.unlink, missing_ok=True)
        if copy.is_symlink() or not copy.is_file():
            raise HTTPException(409, "Session media is unavailable for copying.")
    except FileNotFoundError:
        raise HTTPException(409, "Session media is unavailable for copying.") from None
    except OSError:
        raise HTTPException(503, "Storage cannot copy this session.") from None


def copy_session(db, game, scope, destination, undo):
    new_id = str(uuid4())
    # Core inserts preserve metadata and historical attribution without emitting
    # a synthetic user edit/audit event for every comment and play in the copy.
    db.execute(Game.__table__.insert(), dict(game, id=new_id, team_id=destination))
    films = db.execute(select(Film.__table__).where(*scope).order_by(Film.id)).mappings().all()
    # Legacy filenames can overlap a different film's generated playback path.
    playbacks = select(Film.id + ".playback.mp4").where(*scope, Film.status == "ready")
    if db.scalar(select(Film.id).where(Film.filename.in_(playbacks)).limit(1)):
        raise HTTPException(409, "Session media is unavailable for copying.")
    # ID is the last tie-breaker after position and creation time.
    film_ids = {}
    copies = []
    for film, new_film in zip(films, sorted(str(uuid4()) for _ in films), strict=True):
        suffix = Path(film.filename).suffix.lower()
        if suffix not in {".mp4", ".webm"} or film.filename.endswith(
            (".playback.mp4", ".pending.mp4")
        ):
            raise HTTPException(409, "Session media is unavailable for copying.")
        filename = new_film + suffix
        link_media(undo, film.filename, filename)
        if film.status == "ready":
            link_media(undo, film.id + ".playback.mp4", new_film + ".playback.mp4")
        film_ids[film.id] = new_film
        copy = dict(film, id=new_film, team_id=destination, game_id=new_id, filename=filename)
        if film.preview_status == "ready":
            # A missing optional derivative must not prevent a playable copy.
            if preview := preview_media.ready(film):
                link_media(undo, preview.name, new_film + ".mp4", root=preview.parent)
            else:
                copy.update(preview_status="failed", preview_stamp=None)
        copies.append(copy)
    if copies:
        db.execute(Film.__table__.insert(), copies)
        for model in (Clip, Comment, DrawingScene):
            table = model.__table__
            query = select(table).where(model.film_id.in_(select(Film.id).where(*scope)))
            rows = db.execute(query.execution_options(yield_per=100)).mappings()
            for batch in rows.partitions(100):
                db.execute(
                    table.insert(),
                    [dict(row, id=str(uuid4()), film_id=film_ids[row.film_id]) for row in batch],
                )
    return new_id, len(films)


def detach_teaching(db: Session, team_id: str, game_id: str):
    # Moving a session permanently severs teaching references, even if a later
    # transfer returns the same source IDs. Nothing from a lesson follows film.
    boards = select(TeachingBoard.id).where(TeachingBoard.team_id == team_id)
    films = select(Film.id).where(Film.team_id == team_id, Film.game_id == game_id)
    db.execute(delete(TeachingCue).where(TeachingCue.film_id.in_(films)))
    db.execute(delete(TeachingQuiz).where(TeachingQuiz.film_id.in_(films)))
    affected = set(
        db.scalars(
            update(TeachingItem)
            .where(
                TeachingItem.board_id.in_(boards),
                (TeachingItem.game_id == game_id) | TeachingItem.film_id.in_(films),
            )
            .values(film_id=None, game_id=None)
            .returning(TeachingItem.board_id)
        )
    )
    if affected:
        db.execute(
            update(TeachingBoard)
            .where(TeachingBoard.team_id == team_id, TeachingBoard.id.in_(affected))
            .values(revision=TeachingBoard.revision + 1)
        )


@router.post("/transfer")
def transfer_session(
    game_id: str,
    payload: Transfer,
    request: Request,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    # Use the account DB dependency, not the single-team writer. All game and
    # film reads/writes below explicitly bind to this login's source team.
    club = source_club(db, actor)
    destination = payload.destination_team_id
    if destination == actor.team_id:
        raise HTTPException(422, "Choose a different team.")
    # Match the club -> teams -> account lock order. FOR UPDATE excludes the
    # key-share locks taken by film uploads, roster edits and other writers.
    organization(db, club)
    teams = db.scalars(
        select(Team.id)
        .where(
            Team.id.in_([actor.team_id, destination]),
            Team.organization_id == club,
            Team.deleted_at.is_(None),
        )
        .order_by(Team.id)
        .with_for_update()
    ).all()
    user, _ = lock_selection(db, request, actor)
    eligible = destinations(db, actor, club, user.is_maintainer)
    if len(teams) != 2 or not db.scalar(eligible.where(Team.id == destination)):
        raise HTTPException(404, "Destination team not found.")
    game = source_game(db, game_id, actor.team_id)
    scope = (Film.game_id == game_id, Film.team_id == actor.team_id)
    if db.scalar(
        select(Film.id)
        .where(
            *scope,
            Film.status.not_in(["ready", "original", "failed"])
            | (Film.preview_status == "processing"),
        )
        .limit(1)
    ):
        raise HTTPException(409, "Wait until video processing and deletion are complete.")
    # Team-specific IDs cannot follow a single session to an unrelated template.
    if any(db.scalars(select(Film.custom_fields).where(*scope).execution_options(yield_per=100))):
        raise HTTPException(409, "Resolve team field values before transferring this session.")
    with ExitStack() as undo:
        try:
            if payload.action == "copy":
                result, count = copy_session(db, game, scope, destination, undo)
            else:
                result = game_id
                revoke_assignments(db, actor.team_id, game_id)
                detach_teaching(db, actor.team_id, game_id)
                # The raw matchup text travels with the session. A destination
                # coach must confirm participants and unit meaning independently.
                db.execute(delete(GameMatchup).where(GameMatchup.id == game_id))
                transferred = select(Film.id).where(*scope)
                revoke_highlights(db, actor.team_id, transferred, destination=destination)
                possession_links.detach(db, transferred, [game_id], reset=True)
                participants.detach_tags(db, transferred)
                db.execute(
                    delete(FilmQuestion).where(
                        FilmQuestion.team_id == actor.team_id, FilmQuestion.film_id.in_(transferred)
                    )
                )
                # The roster stays behind. The original text still travels with the play.
                db.execute(
                    delete(FilmPlayerLink).where(
                        FilmPlayerLink.film_id.in_(select(Film.id).where(*scope))
                    )
                )
                db.execute(
                    update(Game)
                    .where(Game.id == game_id, Game.team_id == actor.team_id)
                    .values(team_id=destination)
                )
                count = db.execute(update(Film).where(*scope).values(team_id=destination)).rowcount
            audit(
                db,
                actor.user_id,
                "games." + payload.action,
                result,
                actor.team_id,
                organization_id=club,
                details={
                    "source_game_id": game_id,
                    "source_team_id": actor.team_id,
                    "destination_team_id": destination,
                    "title": game.title,
                    "film_count": count,
                },
            )
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "Session changed. Refresh and try again.") from None
        undo.pop_all()
    return {"id": result, "team_id": destination, "action": payload.action}
