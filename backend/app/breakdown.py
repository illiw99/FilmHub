"""One session per review. Revalidate each preview against the locked plays on commit."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field, ValidationError, model_validator
from sqlalchemy import select, tuple_
from sqlalchemy.orm import Session, selectinload

from .accounts import Identity, identity
from .db import get_db
from .film_metadata import FilmMetadataInput, FilmOut, apply_metadata, metadata_values
from .models import Film, Game, PlayField
from .play_fields import season_setup, validate_values
from .possession_links import invalidate_edits
from .roster import participant, require_team
from .team_access import scoped_db


class BreakdownRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def validated(request):
            try:
                return await handler(request)
            except RequestValidationError:
                # A malformed batch can otherwise echo every pasted cell.
                raise HTTPException(422, "Invalid breakdown request.") from None

        return validated


router = APIRouter(prefix="/api/games", route_class=BreakdownRoute)
Identifier = Annotated[str, Field(min_length=1, max_length=36, pattern=r"^[^\x00-\x1f\x7f]+$")]
INVALID = "Invalid breakdown fields."
UNAVAILABLE = "Play unavailable in this session."
CHANGED = "Play changed. Preview again."
LINKED = "Linked participant. Edit in Play data."
OUTCOME = "Pass outcome exists. Edit in Play data."
SOURCE = "Source play changed. Check the selection."
ADJACENCY = "These plays are no longer adjacent."
FILLED = "The next play already has data."
ALLOWED = {
    "down",
    "distance",
    "formation",
    "offense_call",
    "defense_call",
    "result",
    "pass_outcome",
    "scout",
    "custom_fields",
    "comment",
}


class Row(BaseModel, extra="forbid", strict=True):
    film_id: Identifier
    # Validate these as FilmMetadataInput inside the row loop, so one bad
    # cell does not mask all other conflicts or echo private cell contents.
    changes: dict[str, Any]
    expected: dict[str, Any]


class Breakdown(BaseModel, extra="forbid", strict=True):
    commit: bool
    rows: list[Row] = Field(min_length=1, max_length=250)
    copy_from: Identifier | None = None

    @model_validator(mode="after")
    def unique_plays(self):
        if len({row.film_id for row in self.rows}) != len(self.rows):
            raise ValueError("A play can only appear once.")
        if self.copy_from and len(self.rows) != 1:
            raise ValueError("Copy to one play at a time.")
        return self


class RowError(BaseModel):
    film_id: str
    detail: str


class Outcome(BaseModel):
    films: list[FilmOut]
    errors: list[RowError]


def edit_session(
    request: Request,
    response: Response,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    if actor.upload_only or not (actor.can_coach or actor.can_edit_stats):
        raise HTTPException(403, "Play editing access required.")
    require_team(request, actor)
    response.headers["Cache-Control"] = "private, no-store"
    # Serialize with single-play updates, order changes, transfers, role
    # changes and the template catalog. Never upgrade a weaker team lock.
    return scoped_db(request, actor, db, session_trash=False, exclusive=True, verify_session=True)


def next_play(db, source):
    order = (Film.position, Film.created_at, Film.id)
    return db.scalar(
        select(Film.id)
        .where(
            Film.game_id == source.game_id,
            tuple_(*order) > (source.position, source.created_at, source.id),
        )
        .order_by(*order)
        .limit(1)
    )


def snapshot(film, fields):
    values = {}
    for key, selected in fields.items():
        stored = getattr(film, key)
        if key in {"scout", "custom_fields"}:
            unset = "" if key == "scout" else None
            values[key] = {field: stored.get(field, unset) for field in selected}
        else:
            values[key] = stored
    return values


def cells(values):
    for value in values.values():
        if isinstance(value, dict):
            yield from value.values()
        else:
            yield value


def blank(value):
    return value is None or (isinstance(value, str) and not value.strip())


def check_row(db, row, film, source, setup, definitions):
    if not film:
        return UNAVAILABLE
    allowed = ALLOWED if setup["football"] else {"custom_fields", "comment"}
    if (
        not row.changes
        or not row.changes.keys() <= allowed
        or row.changes.keys() != row.expected.keys()
    ):
        return INVALID
    try:
        edit = FilmMetadataInput.model_validate(row.changes)
        expected = FilmMetadataInput.model_validate(row.expected)
        for group in {"scout", "custom_fields"} & row.changes.keys():
            if (
                not getattr(edit, group)
                or getattr(edit, group).keys() != getattr(expected, group).keys()
            ):
                return INVALID
        validate_values(db, expected.custom_fields, definitions=definitions)
        values = metadata_values(db, film, edit, definitions=definitions, settings=setup["fields"])
    except (ValidationError, HTTPException):
        return INVALID
    # The logger intentionally resets obsolete classification. A bulk edit
    # must never touch a field that the coach did not explicitly select.
    if "pass_outcome" in values and "pass_outcome" not in row.changes:
        return OUTCOME
    current = snapshot(film, values)
    if source:
        if snapshot(source, values) != values or any(blank(value) for value in cells(values)):
            return SOURCE
        if current != values and any(not blank(value) for value in cells(current)):
            return FILLED
    if current != values and current != expected.model_dump(exclude_unset=True):
        return CHANGED
    for field in film.participants:
        label = participant(film, field)
        if participant(edit, field, label) != label:
            return LINKED
    return edit, values


@router.post("/{game_id}/breakdown")
def breakdown(
    game_id: Identifier, payload: Breakdown, db: Session = Depends(edit_session)
) -> Outcome:
    game = db.get(Game, game_id, populate_existing=True)
    if game is None:
        raise HTTPException(404, "Game not found.")
    ids = {row.film_id for row in payload.rows}
    if payload.copy_from:
        ids.add(payload.copy_from)
    films = {
        film.id: film
        for film in db.scalars(
            select(Film)
            .where(Film.game_id == game_id, Film.id.in_(ids), Film.status != "deleting")
            .options(selectinload(Film.participants))
            .order_by(Film.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    }
    source = films.get(payload.copy_from)
    if payload.copy_from:
        target = payload.rows[0].film_id
        if not source or target not in films or next_play(db, source) != target:
            return Outcome(films=[], errors=[RowError(film_id=target, detail=ADJACENCY)])
    setup = season_setup(db, game.season)
    definitions = {}
    if any("custom_fields" in row.changes for row in payload.rows):
        definitions = {field.id: field for field in db.scalars(select(PlayField))}
    errors = []
    prepared = []
    for row in payload.rows:
        film = films.get(row.film_id)
        result = check_row(db, row, film, source, setup, definitions)
        if isinstance(result, str):
            errors.append(RowError(film_id=row.film_id, detail=result))
        else:
            prepared.append((film, *result))
    if errors:
        return Outcome(films=[], errors=errors)
    projected = []
    edits = []
    with db.no_autoflush:
        for film, edit, values in prepared:
            changes = apply_metadata(
                db, db.info["audit_identity"], film, edit, values, record=payload.commit
            )
            edits.append((film, changes))
            projected.append(FilmOut.model_validate(film))
    if payload.commit:
        invalidate_edits(db, edits)
        db.commit()
    else:
        db.rollback()
    return Outcome(films=projected, errors=[])
