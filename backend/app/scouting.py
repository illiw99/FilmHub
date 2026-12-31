"""Opponent directory and explicit participant mappings for Match and Scout sessions."""

from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, load_only
from sqlalchemy.orm.exc import StaleDataError

from .accounts import Identity, identity
from .db import get_db
from .models import Game, GameMatchup, Opponent
from .opponent_links import check_alias_removal, names
from .play_fields import season_setup
from .roster import require_team
from .team_access import scoped_db
from .teaching import Key, Source
from .template_names import Label, label_key

router = APIRouter(prefix="/api")
MATCHUP_TYPES = ("match", "scout")
STALE_ENTRY = "Opponent changed. Refresh and try again."
STALE_GAME = "Matchup changed. Reload the session."
TAKEN = "An opponent already uses this name or alias."


class Entry(BaseModel, strict=True, extra="forbid", from_attributes=True):
    id: Key
    name: Label
    aliases: list[Label] = Field(max_length=40)
    notes: str = Field(max_length=4000, pattern=r"^[^\x00]*$")
    revision: int = Field(ge=0)

    @model_validator(mode="after")
    def unique(self):
        if len(names(self)) != 1 + len(self.aliases):
            raise ValueError("Choose distinct names and aliases.")
        return self


class Matchup(BaseModel, strict=True, extra="forbid"):
    game_id: Source
    home_team: str = Field(max_length=58)
    away_team: str = Field(max_length=58)
    home_id: Key | None
    away_id: Key | None
    offense_id: Key | None
    revision: int = Field(ge=0)


class Confirmation(Matchup):
    home_id: Key
    away_id: Key

    @model_validator(mode="after")
    def valid_pair(self):
        if self.home_id == self.away_id or self.offense_id not in (
            self.home_id,
            self.away_id,
            None,
        ):
            raise ValueError("Confirm two distinct participants and a valid perspective.")
        return self


class Directory(BaseModel):
    opponents: list[Entry]
    matchups: list[Matchup]


def scouting_db(
    request: Request,
    response: Response,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    writing = request.method != "GET"
    if actor.upload_only or (writing and not actor.can_coach):
        raise HTTPException(403, "Scouting access required.")
    if writing or "X-Filmhub-Team" in request.headers:
        require_team(request, actor)
    response.headers["Cache-Control"] = "private, no-store"
    # Serialize name reservation, side confirmation and legacy Game edits
    # under the same team lock, including active-role and team checks.
    return scoped_db(
        request, actor, db, session_trash=False, exclusive=writing, verify_session=True
    )


def commit(db, detail):
    try:
        db.commit()
    except (IntegrityError, StaleDataError):
        db.rollback()
        raise HTTPException(409, detail) from None


def view(game, row):
    return Matchup(
        game_id=game.id,
        home_team=game.home_team,
        away_team=game.away_team,
        home_id=row.home_id,
        away_id=row.away_id,
        offense_id=row.offense_id,
        revision=row.revision,
    )


@router.get("/scouting")
def directory(db: Session = Depends(scouting_db)) -> Directory:
    linked = defaultdict(set)
    matches = []
    query = (
        select(Game, GameMatchup)
        .join(GameMatchup, GameMatchup.id == Game.id)
        .where(Game.session_type.in_(MATCHUP_TYPES))
        .options(load_only(Game.id, Game.home_team, Game.away_team))
        .order_by(Game.id)
    )
    for game, row in db.execute(query):
        matches.append(view(game, row))
        if row.home_id:
            linked[row.home_id].add(label_key(game.home_team))
            linked[row.away_id].add(label_key(game.away_team))
    assigned = db.info["staff_access"] is not None
    entries = select(Opponent).order_by(Opponent.name, Opponent.id)
    if assigned:
        entries = entries.where(Opponent.id.in_(linked)).options(
            load_only(Opponent.id, Opponent.name, Opponent.aliases, Opponent.revision)
        )
    opponents = []
    for row in db.scalars(entries):
        if assigned:
            # Even other aliases can identify an unassigned fixture.
            opponents.append(
                Entry(
                    id=row.id,
                    name=row.name,
                    revision=row.revision,
                    notes="",
                    aliases=[label for label in row.aliases if label_key(label) in linked[row.id]],
                )
            )
        else:
            opponents.append(Entry.model_validate(row))
    return Directory(opponents=opponents, matchups=matches)


@router.put("/opponents/{opponent_id}")
def save_opponent(opponent_id: Key, payload: Entry, db: Session = Depends(scouting_db)) -> Entry:
    if payload.id != opponent_id:
        raise HTTPException(422, "Opponent ID mismatch.")
    row = db.get(Opponent, opponent_id)
    revision = row.revision if row else 0
    if not row and payload.revision:
        raise HTTPException(404, "Opponent not found.")
    # Remember which alias this revision added automatically, so retrying the
    # same rename cannot drop it. A later edit may release unused names.
    claimed = names(payload)
    former = []
    if row and payload.revision == revision - 1:
        former = [name for name in row.former_names if label_key(name) not in claimed]
    elif row and label_key(row.name) not in claimed:
        former = [row.name]
    aliases = [*payload.aliases, *former]
    if len(aliases) > 40:
        raise HTTPException(422, "At most 40 aliases including former names.")
    entry = payload.model_copy(update={"aliases": aliases, "revision": revision})
    if row and payload.revision in (revision, revision - 1) and Entry.model_validate(row) == entry:
        return entry
    if payload.revision != revision:
        raise HTTPException(409, STALE_ENTRY)
    labels = names(entry)
    others = (
        select(Opponent)
        .where(Opponent.id != opponent_id)
        .options(load_only(Opponent.name, Opponent.aliases))
    )
    if any(labels & names(other) for other in db.scalars(others)):
        raise HTTPException(409, TAKEN)
    if row:
        check_alias_removal(db, row, names(row) - labels)
    else:
        row = Opponent(id=opponent_id)
        db.add(row)
    row.name = entry.name
    row.notes = entry.notes
    row.aliases = aliases
    row.former_names = former
    row.revision = revision + 1
    commit(db, STALE_ENTRY)
    return entry.model_copy(update={"revision": revision + 1})


def participants(db, home_id, away_id):
    pair = (
        select(Opponent)
        .where(Opponent.id.in_([home_id, away_id]))
        .options(load_only(Opponent.id, Opponent.name, Opponent.aliases))
    )
    return {opponent.id: names(opponent) for opponent in db.scalars(pair)}


def reconcile_session(db, game, fields):
    """Changing raw side labels may preserve the same pair or invalidate it, never infer a new one."""
    if all(
        getattr(game, key) == fields[key]
        for key in ("home_team", "away_team", "season", "session_type")
    ):
        return
    row = db.get(GameMatchup, game.id)
    if not row:
        return
    row.revision += 1
    if row.home_id is None:
        return
    pair = participants(db, row.home_id, row.away_id)
    home, away = label_key(fields["home_team"]), label_key(fields["away_team"])
    if fields["session_type"] in MATCHUP_TYPES and len(pair) == 2:
        if home in pair[row.away_id] and away in pair[row.home_id]:
            row.home_id, row.away_id = row.away_id, row.home_id
        if home in pair[row.home_id] and away in pair[row.away_id]:
            if row.offense_id and not season_setup(db, fields["season"])["football"]:
                row.offense_id = None
            return
    # Keep the new revision even if the labels subsequently change back.
    row.home_id = row.away_id = row.offense_id = None


@router.put("/games/{game_id}/matchup")
def confirm(game_id: Source, payload: Confirmation, db: Session = Depends(scouting_db)) -> Matchup:
    if payload.game_id != game_id:
        raise HTTPException(422, "Session ID mismatch.")
    game = db.get(Game, game_id)
    if not game:
        raise HTTPException(404, "Session not found.")
    if (game.home_team, game.away_team) != (payload.home_team, payload.away_team):
        raise HTTPException(409, STALE_GAME)
    if game.session_type not in MATCHUP_TYPES or not game.home_team or not game.away_team:
        raise HTTPException(422, "Choose a Match or Scout session with two teams.")
    row = db.get(GameMatchup, game_id)
    revision = row.revision if row else 0
    if (
        row
        and payload.revision in (revision, revision - 1)
        and (row.home_id, row.away_id, row.offense_id)
        == (payload.home_id, payload.away_id, payload.offense_id)
    ):
        return view(game, row)
    if payload.revision != revision:
        raise HTTPException(409, STALE_GAME)
    pair = participants(db, payload.home_id, payload.away_id)
    if len(pair) != 2:
        raise HTTPException(404, "Opponent not found.")
    if (
        label_key(game.home_team) not in pair[payload.home_id]
        or label_key(game.away_team) not in pair[payload.away_id]
    ):
        raise HTTPException(422, "Match the opponents to both session labels.")
    if payload.offense_id and not season_setup(db, game.season)["football"]:
        raise HTTPException(422, "Offense is unavailable for this session.")
    if row is None:
        row = GameMatchup(id=game_id)
        db.add(row)
    row.home_id = payload.home_id
    row.away_id = payload.away_id
    row.offense_id = payload.offense_id
    row.revision = revision + 1
    result = view(game, row)
    commit(db, STALE_GAME)
    return result
