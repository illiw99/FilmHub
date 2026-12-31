"""Season rosters and explicit, reversible attribution of participant text."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import select, tuple_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload
from sqlalchemy.orm.exc import StaleDataError

from .accounts import Identity, audit, identity
from .db import get_db
from .models import Film, FilmPlayerLink, Game, PlayField, RosterEntry, RosterPlayer
from .playback import playback_path
from .possession_links import invalidate_edits
from .team_access import scoped_db
from .teaching import Key

router = APIRouter(prefix="/api/roster")
Text = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=120, pattern=r"^[^\x00]*$")
]
Role = Annotated[str, Field(pattern=r"^(receiver|quarterback|custom:[0-9a-f-]{36})$")]
LinkPatch = Annotated[dict[Role, Key | None], Field(max_length=502)]
STALE = "Player links changed. Refresh the preview."
STALE_ENTRY = "Roster changed. Refresh and try again."


class Entry(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, from_attributes=True)
    id: Key
    season: Text
    revision: int = Field(ge=0)
    name: Text
    number: Text
    position: Text
    active: bool

    @model_validator(mode="after")
    def identified(self):
        if not self.name and not self.number:
            raise ValueError("Provide a name or number.")
        return self


class ExpectedPlayer(BaseModel, extra="forbid", strict=True):
    season: str = Field(max_length=120, pattern=r"^[^\x00]*$")
    label: str = Field(max_length=120, pattern=r"^[^\x00]*$")
    player_id: Key | None


class Change(BaseModel, extra="forbid", strict=True):
    film_id: str = Field(min_length=1, max_length=36, pattern=r"^[^\x00]+$")
    season: str = Field(max_length=120, pattern=r"^[^\x00]*$")
    field: Role
    label: str = Field(min_length=1, max_length=120, pattern=r"^[^\x00]+$")
    expected: Key | None
    player_id: Key | None


class Match(BaseModel, extra="forbid", strict=True):
    changes: list[Change] = Field(min_length=1, max_length=250)

    @model_validator(mode="after")
    def distinct(self):
        if len({(c.film_id, c.field) for c in self.changes}) != len(self.changes):
            raise ValueError("A participant can only be changed once per play.")
        return self


def require_team(request: Request, actor: Identity):
    expected = request.headers.get("X-Filmhub-Team")
    if (expected is not None or actor.mode == "accounts") and expected != actor.team_id:
        raise HTTPException(409, "Active team changed. Reload Film Hub.")


def roster_db(
    request: Request,
    response: Response,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    writing = request.method != "GET"
    if actor.upload_only or (writing and not actor.can_coach):
        raise HTTPException(403, "Roster access required.")
    if writing or "X-Filmhub-Team" in request.headers:
        require_team(request, actor)
    response.headers["Cache-Control"] = "private, no-store"
    return scoped_db(
        request, actor, db, session_trash=False, exclusive=writing, verify_session=True
    )


def metadata_db(
    request: Request, actor: Identity = Depends(identity), db: Session = Depends(get_db)
):
    if actor.upload_only:
        raise HTTPException(403, "Film review access required.")
    return scoped_db(request, actor, db, session_trash=False, verify_session=True)


@router.get("", response_model=list[Entry])
def list_entries(db: Session = Depends(roster_db)):
    return db.scalars(
        select(RosterEntry).order_by(
            RosterEntry.season, RosterEntry.name, RosterEntry.number, RosterEntry.id
        )
    ).all()


@router.put("/{player_id}")
def save_entry(player_id: Key, payload: Entry, db: Session = Depends(roster_db)) -> Entry:
    if payload.id != player_id:
        raise HTTPException(422, "Player ID does not match.")
    row = db.get(RosterEntry, (player_id, payload.season))
    revision = row.revision if row else 0
    if row and payload.revision in (revision, revision - 1):
        current = Entry.model_validate(row)
        if current == payload.model_copy(update={"revision": revision}):
            return current
    if payload.revision != revision:
        raise HTTPException(409, STALE_ENTRY)
    try:
        if row is None:
            if db.get(RosterPlayer, player_id) is None:
                db.add(RosterPlayer(id=player_id))
                # A foreign ID is invisible and cannot be claimed even for a new season.
                db.flush()
            row = RosterEntry(id=player_id, season=payload.season)
            db.add(row)
        row.name, row.number = payload.name, payload.number
        row.position, row.active = payload.position, payload.active
        row.revision = revision + 1
        actor = db.info["audit_identity"]
        audit(
            db,
            actor.user_id or actor.username,
            "roster.update" if revision else "roster.create",
            player_id,
            db.info["team_id"],
            actor_name=actor.username,
            details={
                "season": payload.season,
                "changes": {"revision": {"before": revision, "after": row.revision}},
            },
        )
        result = Entry.model_validate(row)
        db.commit()
        return result
    except (IntegrityError, StaleDataError):
        db.rollback()
        raise HTTPException(409, STALE_ENTRY) from None


def validate_roles(db, roles):
    custom = {field.removeprefix("custom:") for field in roles if field.startswith("custom:")}
    if custom and custom != set(
        db.scalars(
            select(PlayField.id).where(PlayField.id.in_(custom), PlayField.kind == "participant")
        )
    ):
        raise HTTPException(422, "Unknown participant field.")


def participant(film, field, fallback=None):
    if field.startswith("custom:"):
        return film.custom_fields.get(field.removeprefix("custom:"), fallback)
    return film.scout.get(field, fallback)


def check_participants(db, film, payload):
    """Compare the locked original before applying any text or attribution edits."""
    if not payload.player_links:
        return None
    validate_roles(db, payload.player_links)
    season = db.scalar(select(Game.season).where(Game.id == film.game_id)) if film.game_id else ""
    for field, expected in payload.expected_players.items():
        link = film.participants.get(field)
        current = (participant(film, field, ""), link.player_id if link else None)
        # A retry may see the entire requested change already applied. Omitting
        # the text means retaining the exact label the editor originally saw.
        original = (expected.label, expected.player_id)
        requested = (participant(payload, field, expected.label) or "", payload.player_links[field])
        if expected.season != season or current not in (original, requested):
            raise HTTPException(409, "Participant changed. Reload the play.")
    return season


def entries(db, wanted):
    if not wanted:
        return {}
    rows = db.execute(
        select(RosterEntry.id, RosterEntry.season, RosterEntry.active).where(
            tuple_(RosterEntry.id, RosterEntry.season).in_(wanted)
        )
    )
    return {(row.id, row.season): row.active for row in rows}


def set_link(film, field, player_id, season, changes):
    link = film.participants.get(field)
    previous = link.player_id if link else None
    if player_id == previous:
        return
    if player_id is None:
        del film.participants[field]
    elif link:
        link.player_id = player_id
        link.season = season
    else:
        film.participants[field] = FilmPlayerLink(field=field, player_id=player_id, season=season)
    changes["player_links." + field] = {"before": previous, "after": player_id}


def patch_links(db, film, patch, changes, season):
    """Changing text alone clears intent, even if a different player has the same number."""
    for field in list(film.participants):
        key = "custom_fields." + field[7:] if field.startswith("custom:") else "scout." + field
        if key in changes and field not in patch:
            set_link(film, field, None, None, changes)
    if not patch:
        return
    players = entries(db, {(player, season) for player in patch.values() if player})
    for field, player in patch.items():
        if player:
            label = participant(film, field)
            if not isinstance(label, str) or not label.strip():
                raise HTTPException(422, "Provide participant text before linking a player.")
            link = film.participants.get(field)
            active = players.get((player, season))
            if active is None or (not active and (not link or link.player_id != player)):
                raise HTTPException(422, "Select an active player from this season.")
        set_link(film, field, player, season, changes)


def match_plays(db, payload: Match):
    # Recheck the entire preview under the same team lock as edits, transfers and roles.
    changes = payload.changes
    validate_roles(db, {item.field for item in changes})
    ids = list(dict.fromkeys(item.film_id for item in changes))
    rows = db.execute(
        select(Film, Game.season)
        .outerjoin(Game, Game.id == Film.game_id)
        .where(Film.id.in_(ids), Film.status.in_(("original", "ready")))
        .order_by(Film.id)
        .options(selectinload(Film.participants))
        .with_for_update(of=Film)
    )
    plays = {film.id: (film, season if film.game_id else "") for film, season in rows}
    if len(plays) != len(ids) or any(
        playback_path(film.id, film.status, film.filename) is None for film, _ in plays.values()
    ):
        raise HTTPException(404, "Play unavailable.")
    wanted = {
        (player, item.season)
        for item in changes
        for player in (item.player_id, item.expected)
        if player
    }
    players = entries(db, wanted)
    if len(players) != len(wanted):
        raise HTTPException(409, STALE)
    pending = []
    for item in changes:
        film, season = plays[item.film_id]
        if (
            season != item.season
            or not item.label.strip()
            or participant(film, item.field) != item.label
        ):
            raise HTTPException(409, STALE)
        link = film.participants.get(item.field)
        previous = link.player_id if link else None
        if previous == item.player_id:
            continue
        if previous != item.expected or (item.player_id and not players[item.player_id, season]):
            raise HTTPException(409, STALE)
        pending.append(item)
    # A fully applied batch is a safe retry. A partially changed preview needs review.
    if pending and len(pending) != len(changes):
        raise HTTPException(409, STALE)
    actor = db.info["audit_identity"]
    edits = {}
    for item in pending:
        film, season = plays[item.film_id]
        set_link(film, item.field, item.player_id, season, edits.setdefault(film.id, {}))
    invalidate_edits(db, ((plays[key][0], changes) for key, changes in edits.items()))
    for film_id, links in edits.items():
        film, _ = plays[film_id]
        audit(
            db,
            actor.user_id or actor.username,
            "film.metadata.update",
            film_id,
            film.team_id,
            actor_name=actor.username,
            details={"title": film.title, "game_id": film.game_id, "changes": links},
        )
    return [plays[key][0] for key in ids]
