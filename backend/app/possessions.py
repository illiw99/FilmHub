"""Ordered possession sheets and explicit intended-receiver confirmations."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from .accounts import Identity, audit, identity
from .db import get_db
from .models import Film, FilmPlayerLink, Game, PossessionPlay, PossessionSheet
from .play_fields import season_setup
from .roster import require_team
from .team_access import scoped_db
from .teaching import Key, Source

router = APIRouter(prefix="/api/games")
LIMIT = 5000
STALE = "Session or possessions changed. Reload the session."
Distance = Annotated[int, Field(ge=0, le=1000)]


class Entry(BaseModel, strict=True, extra="forbid", from_attributes=True):
    film_id: Source
    drive: str = Field(max_length=60, pattern=r"^[^\x00]*$")
    to_goal: Distance | None
    gain: int | None = Field(ge=-1000, le=1000)
    points: Distance | None
    outcome: str = Field(max_length=120, pattern=r"^[^\x00]*$")
    target_id: Key | None

    @field_validator("drive", "outcome")
    @classmethod
    def trim(cls, value):
        return value.strip()

    def filled(self):
        return bool(self.drive or self.outcome or self.target_id) or any(
            value is not None for value in (self.to_goal, self.gain, self.points)
        )


class Observation(BaseModel, strict=True, extra="forbid"):
    receiver_id: Key | None
    receiver: str = Field(max_length=120)
    unit: str = Field(max_length=120)
    result: str = Field(max_length=120)
    pass_outcome: Literal["complete", "incomplete", "intercepted", "non_attempt"] | None


class Sheet(BaseModel, strict=True, extra="forbid"):
    football: bool
    observed: list[Observation] = Field(max_length=LIMIT)
    revision: int = Field(ge=0)
    film_ids: list[Source] = Field(max_length=LIMIT)
    plays: list[Entry] = Field(max_length=LIMIT)
    red_zone: Distance | None

    @model_validator(mode="after")
    def unique(self):
        ids = {play.film_id for play in self.plays}
        if len(set(self.film_ids)) != len(self.film_ids) or len(ids) != len(self.plays):
            raise ValueError("A play can only appear once.")
        if not ids.issubset(self.film_ids):
            raise ValueError("Choose plays in this session.")
        return self


def possession_db(
    request: Request,
    response: Response,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    writing = request.method != "GET"
    if actor.upload_only or (writing and not (actor.can_coach or actor.can_edit_stats)):
        raise HTTPException(403, "Play access required.")
    if writing or "X-Filmhub-Team" in request.headers:
        require_team(request, actor)
    response.headers["Cache-Control"] = "private, no-store"
    # Serialize saves with metadata, assignments, ordering, template and role changes.
    return scoped_db(
        request, actor, db, session_trash=False, exclusive=writing, verify_session=True
    )


def eligible(play):
    if not play.player_id or not play.scout.get("receiver") or play.scout.get("unit") != "O":
        return False
    # Match the exact result aliases in play-result.ts. Target meaning is narrower
    # than attempts: even an explicitly logged incomplete spike has no target.
    label = " ".join(play.result.lower().split())
    if label in {
        "run",
        "run fd",
        "run td",
        "sack",
        "spike",
        "throwaway",
        "throw away",
        "throw-away",
    }:
        return False
    return label in {
        "catch",
        "catch fd",
        "catch td",
        "complete",
        "completion",
        "inc",
        "incomplete",
        "drop",
        "pick",
        "interception",
        "intercepted",
    } or play.pass_outcome in {"complete", "incomplete", "intercepted"}


def snapshot(db, game_id):
    game = db.get(Game, game_id)
    if not game:
        raise HTTPException(404, "Session not found.")
    header = db.get(PossessionSheet, game_id)
    football = season_setup(db, game.season)["football"]
    source = (
        select(
            Film.id,
            Film.scout,
            Film.result,
            Film.pass_outcome,
            FilmPlayerLink.player_id,
            PossessionPlay,
        )
        .outerjoin(
            FilmPlayerLink,
            (FilmPlayerLink.film_id == Film.id)
            & (FilmPlayerLink.field == "receiver")
            & (FilmPlayerLink.season == game.season),
        )
        .outerjoin(PossessionPlay, PossessionPlay.film_id == Film.id)
        .where(Film.game_id == game_id, Film.status != "deleting")
        .order_by(Film.position, Film.created_at, Film.id)
        .limit(LIMIT + 1)
    )
    film_ids, records, receivers, plays, observed = [], {}, {}, [], []
    for play in db.execute(source):
        film_ids.append(play.id)
        if football:
            # The report may have loaded its films in another tab's earlier
            # revision. Tie each observation to the same ordered source query.
            observed.append(
                Observation(
                    receiver_id=play.player_id,
                    receiver=play.scout.get("receiver", ""),
                    unit=play.scout.get("unit", ""),
                    result=play.result,
                    pass_outcome=play.pass_outcome,
                )
            )
            if eligible(play):
                receivers[play.id] = play.player_id
        if row := play.PossessionPlay:
            records[play.id] = row
            entry = Entry.model_validate(row)
            if entry.target_id != receivers.get(play.id):
                entry.target_id = None
            if entry.filled():
                plays.append(entry)
    if len(film_ids) > LIMIT:
        raise HTTPException(422, "Possessions support at most 5000 plays per session.")
    sheet = Sheet(
        football=football,
        observed=observed,
        revision=header.revision if header else 0,
        red_zone=header.red_zone if header else None,
        film_ids=film_ids,
        plays=plays,
    )
    return sheet, header, records, receivers


@router.get("/{game_id}/possessions")
def read_sheet(game_id: Source, db: Session = Depends(possession_db)) -> Sheet:
    sheet, *_ = snapshot(db, game_id)
    # A concurrent edit can land between the header and the ordered play query.
    current = db.execute(
        select(Game.id, PossessionSheet.revision)
        .outerjoin(PossessionSheet, PossessionSheet.game_id == Game.id)
        .where(Game.id == game_id)
    ).first()
    if not current or (current.revision or 0) != sheet.revision:
        raise HTTPException(409, STALE)
    return sheet


@router.put("/{game_id}/possessions")
def save_sheet(game_id: Source, payload: Sheet, db: Session = Depends(possession_db)) -> Sheet:
    actor = db.info["audit_identity"]
    current, header, records, receivers = snapshot(db, game_id)
    if (
        current.film_ids != payload.film_ids
        or current.football != payload.football
        or current.observed != payload.observed
    ):
        raise HTTPException(409, STALE)
    wanted = {play.film_id: play for play in payload.plays if play.filled()}
    ordered = [wanted[key] for key in current.film_ids if key in wanted]
    if (
        payload.revision in (current.revision, current.revision - 1)
        and payload.red_zone == current.red_zone
        and ordered == current.plays
    ):
        return current
    if current.revision != payload.revision:
        raise HTTPException(409, STALE)
    if payload.red_zone != current.red_zone and not actor.can_coach:
        raise HTTPException(403, "Only coaches can set the red zone.")
    for play in ordered:
        if play.target_id and play.target_id != receivers.get(play.film_id):
            raise HTTPException(
                422, "Confirm the current linked receiver on an eligible offensive pass."
            )

    if header is None:
        header = PossessionSheet(game_id=game_id)
        db.add(header)
    header.revision = current.revision + 1
    header.red_zone = payload.red_zone
    for key in records.keys() - wanted.keys():
        db.delete(records[key])
    for key, play in wanted.items():
        if key not in records:
            db.add(PossessionPlay(**play.model_dump()))
        else:
            for field, value in play.model_dump(exclude={"film_id"}).items():
                setattr(records[key], field, value)
    result = current.model_copy(
        update={"revision": header.revision, "red_zone": header.red_zone, "plays": ordered}
    )
    audit(
        db,
        actor.user_id or actor.username,
        "possessions.update",
        game_id,
        actor.team_id,
        actor_name=actor.username,
        details={"revision": header.revision, "play_count": len(ordered)},
    )
    try:
        db.commit()
    except (IntegrityError, StaleDataError):
        db.rollback()
        raise HTTPException(409, STALE) from None
    return result
