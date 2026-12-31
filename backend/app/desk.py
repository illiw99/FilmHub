"""Account-private film preferences, independent of shared team presets."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, StrictBool, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from .account_models import PersonalDesk
from .accounts import Identity, identity
from .db import get_db
from .filter_presets import ClipFilters
from .models import Film, Game, PlayField
from .play_fields import FieldFilters, validate_values
from .shortcuts import Shortcut, checked_shortcuts
from .team_access import scoped_db
from .template_names import Label, label_key

router = APIRouter(prefix="/api/me")
LayoutId = Annotated[str, Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")]
Identifier = Annotated[str, Field(min_length=1, max_length=36, pattern=r"^[^\x00-\x1f\x7f]+$")]
Column = Annotated[str, Field(min_length=1, max_length=43, pattern=r"^[^\x00]+$")]
FIXED = {
    "Down & Distance",
    "Formation",
    "O# Call",
    "D# Call",
    "Result",
    "Tags",
    "Comment",
    "Unit",
    "Situation",
    "Distance category",
    "Line to gain",
    "Motion",
    "Side",
    "Play modifier",
    "Quarterback",
    "Receiver",
    "Receiver position",
    "Defensive alignment",
    "Coverage",
    "Blitz",
    "Assignment",
    "Defensive comment",
    "Pass outcome",
    "Opponent",
    "Notes",
}


class Layout(BaseModel, extra="forbid"):
    id: LayoutId
    name: Label
    columns: list[Column] = Field(max_length=525)
    wide: StrictBool

    @field_validator("columns")
    @classmethod
    def unique_columns(cls, columns):
        if len(set(columns)) != len(columns):
            raise ValueError("Duplicate column.")
        return columns


class PersonalFilters(ClipFilters):
    # Unlike legacy shared presets the desk always provides an object for typed filters.
    custom_fields: FieldFilters = Field(default_factory=dict)

    @field_validator("sessions")
    @classmethod
    def valid_sessions(cls, sessions):
        if len(set(sessions)) != len(sessions) or any("\x00" in item for item in sessions):
            raise ValueError("Invalid session selection.")
        return sessions


class Desk(BaseModel, extra="forbid"):
    owner: Identifier
    team_id: Identifier
    revision: int = Field(strict=True, ge=0)
    layouts: list[Layout] = Field(default_factory=list, max_length=30)
    active: LayoutId | None = None
    filters: PersonalFilters | None = None
    last: Identifier | None = None
    shortcuts: list[Shortcut] = Field(
        default_factory=list, max_length=9, exclude_if=lambda items: not items
    )

    @field_validator("shortcuts")
    @classmethod
    def unique_keys(cls, items):
        if len({item.key for item in items}) != len(items):
            raise ValueError("A shortcut key can only be used once.")
        return items

    def visible_to(self, actor):
        # A temporary role change hides the pad without erasing preferences
        # when this member updates a layout or resumes playback.
        if not (actor.can_coach or actor.can_edit_stats):
            return self.model_copy(update={"shortcuts": []})
        return self

    @field_validator("layouts")
    @classmethod
    def unique_layouts(cls, layouts):
        if len({item.id for item in layouts}) != len(layouts) or len(
            {label_key(item.name) for item in layouts}
        ) != len(layouts):
            raise ValueError("Layout names and IDs must be unique.")
        return layouts


def private_db(
    request: Request, actor: Identity = Depends(identity), db: Session = Depends(get_db)
):
    if actor.mode != "accounts" or not actor.user_id or actor.upload_only:
        raise HTTPException(403, "A signed-in film reviewer is required.")
    if request.method == "PUT" and request.headers.get("X-Filmhub-Team") != actor.team_id:
        raise HTTPException(409, "Active team changed. Reload Film Hub.")
    # The account lock serializes two devices even before the first desk row exists.
    return scoped_db(request, actor, db, session_trash=False, verify_session=True)


def read_desk(db: Session, actor: Identity):
    row = db.get(PersonalDesk, (actor.user_id, actor.team_id))
    state = Desk(
        owner=actor.user_id,
        team_id=actor.team_id,
        revision=row.revision if row else 0,
        last=row.last if row else None,
        **(row.preferences if row else {}),
    )
    return row, state


def resolve_references(db: Session, desk: Desk, supplied: set[str]):
    """Reject new invalid links. Hide stored links that are no longer available."""
    desk.shortcuts = checked_shortcuts(db, desk.shortcuts, supplied="shortcuts" in supplied)
    if desk.active is not None and not any(item.id == desk.active for item in desk.layouts):
        raise HTTPException(422, "Unknown active layout.")
    extra = {col for layout in desk.layouts for col in layout.columns if col not in FIXED}
    if extra:
        ids = [col[7:] for col in extra if col.startswith("custom:")]
        available = {
            "custom:" + key for key in db.scalars(select(PlayField.id).where(PlayField.id.in_(ids)))
        }
        missing = extra - available
        if missing and "layouts" in supplied:
            raise HTTPException(422, "Unavailable layout column.")
        for layout in desk.layouts:
            layout.columns = [col for col in layout.columns if col not in missing]
    if desk.filters:
        try:
            validate_values(db, desk.filters.custom_fields)
        except HTTPException as error:
            if error.status_code != 422 or "filters" in supplied:
                raise
            # Dropping an unknown condition could silently broaden the review.
            desk.filters = None
    filters = desk.filters
    if filters and filters.sessions:
        found = set(db.scalars(select(Game.id).where(Game.id.in_(filters.sessions))))
        if not db.info["staff_access"]:
            found.add("")  # Existing ungrouped clips are available to ordinary members.
        if not found.issuperset(filters.sessions):
            if "filters" in supplied:
                raise HTTPException(422, "Unavailable session selection.")
            filters.sessions = [key for key in filters.sessions if key in found]
            if not filters.sessions:
                desk.filters = None
    if desk.last and not db.scalar(
        select(Film.id)
        .where(Film.id == desk.last, Film.status != "deleting")
        .with_for_update(read=True)
    ):
        if "last" in supplied:
            raise HTTPException(422, "Unavailable play.")
        desk.last = None


@router.get("/desk", response_model=Desk)
def get_desk(
    response: Response, actor: Identity = Depends(identity), db: Session = Depends(private_db)
):
    response.headers["Cache-Control"] = "private, no-store"
    _, state = read_desk(db, actor)
    resolve_references(db, state, set())
    return state.visible_to(actor)


@router.put("/desk", response_model=Desk)
def save_desk(
    payload: Desk,
    response: Response,
    actor: Identity = Depends(identity),
    db: Session = Depends(private_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    if actor.user_id != payload.owner or actor.team_id != payload.team_id:
        raise HTTPException(409, "Account or team changed. Reload Film Hub.")
    row, state = read_desk(db, actor)
    if payload.revision != state.revision:
        raise HTTPException(409, "Your workspace changed. Refresh and try again.")
    before = state.model_dump()
    for key in payload.model_fields_set & {"layouts", "active", "filters", "last", "shortcuts"}:
        setattr(state, key, getattr(payload, key))
    resolve_references(db, state, payload.model_fields_set)
    if state.model_dump() != before:
        if not row:
            row = PersonalDesk(owner=actor.user_id, team_id=actor.team_id)
            db.add(row)
        state.revision += 1
        row.revision = state.revision
        row.preferences = state.model_dump(include={"layouts", "active", "filters", "shortcuts"})
        row.last = state.last
        try:
            db.commit()
        except StaleDataError:
            db.rollback()
            raise HTTPException(409, "Your workspace changed. Refresh and try again.") from None
    return state.visible_to(actor)
