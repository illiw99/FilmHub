"""One definition and validation contract for play editing and team filters."""

from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    StrictFloat,
    StrictBool,
    StringConstraints,
    model_validator,
)
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .models import Film, Game, PlayField, TeamTemplate
from .team_access import configuration_db, get_db
from .template_names import Label, check_field_name, label_key

router = APIRouter(prefix="/api/fields")
FieldId = Annotated[str, Field(min_length=36, max_length=36, pattern=r"^[0-9a-f-]+$")]
FieldKind = Literal["choice", "number", "checkbox", "text", "participant"]
FieldText = Annotated[
    str,
    StringConstraints(
        strict=True, strip_whitespace=True, min_length=1, max_length=4000, pattern=r"^[^\x00]+$"
    ),
]
# Keep JSON values typed across request validation, storage, presets and responses.
FieldValue = FieldText | StrictInt | StrictFloat | StrictBool
FieldFilters = Annotated[dict[FieldId, FieldValue], Field(max_length=500)]
FieldPatch = Annotated[dict[FieldId, FieldValue | None], Field(max_length=500)]
MAX_SAFE_NUMBER = 2**53 - 1  # Bound integers to the exact range of browser numbers.


class CreateField(BaseModel, extra="forbid"):
    label: Label
    kind: FieldKind
    options: list[Label] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def validate_options(self):
        if (self.kind == "choice") != bool(self.options):
            raise ValueError("Only choice fields accept and require options.")
        if len({label_key(option) for option in self.options}) != len(self.options):
            raise ValueError("Use distinct option names.")
        return self


class FieldOption(BaseModel):
    id: str
    label: str


class FieldOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    version: int
    label: str
    kind: FieldKind
    options: list[FieldOption]


def season_setup(db: Session, season: str) -> dict:
    default = TeamTemplate.season_key.is_(None)
    setup = db.scalar(
        select(TeamTemplate.setup)
        .where(default | (TeamTemplate.season_key == label_key(season or "")))
        .order_by(default, TeamTemplate.revision.desc())
        .limit(1)
    )
    return setup or {"football": True, "fields": {}}


def available_fields(db: Session, film: Film) -> dict:
    season = ""
    if film.game_id:
        season = db.scalar(
            select(Game.season).where(Game.id == film.game_id).with_for_update(read=True)
        )
    return season_setup(db, season)["fields"]


def validate_values(
    db: Session,
    values: dict[str, FieldValue | None],
    *,
    film: Film | None = None,
    definitions: dict[str, PlayField] | None = None,
    settings: dict | None = None,
) -> None:
    if not values:
        return
    if definitions is None:
        definitions = {
            field.id: field
            for field in db.scalars(select(PlayField).where(PlayField.id.in_(values)))
        }
    for key, value in values.items():
        field = definitions.get(key)
        if not field:
            raise HTTPException(422, "Unknown team field.")
        if value is None:
            continue
        if field.kind == "choice":
            if not any(option["id"] == value for option in field.options):
                raise HTTPException(422, "Unknown field option.")
            # Saved filters and unchanged historical values may use a retired option.
            if film is not None and value != film.custom_fields.get(key):
                if settings is None:
                    settings = available_fields(db, film)
                options = settings.get(key, {}).get("options", {})
                if options.get(value, {}).get("retired"):
                    raise HTTPException(422, "This option is retired for this season.")
            continue
        # bool subclasses int in Python. Never substitute 0/1 for false/true.
        if field.kind == "number":
            valid = type(value) in (float, int) and -MAX_SAFE_NUMBER <= value <= MAX_SAFE_NUMBER
        elif field.kind == "checkbox":
            valid = type(value) is bool
        elif field.kind == "participant":
            valid = isinstance(value, str) and len(value) <= 120
        else:
            valid = field.kind == "text" and isinstance(value, str)
        if not valid:
            raise HTTPException(422, "Invalid value for this team field.")


@router.get("", response_model=list[FieldOut])
def list_fields(db: Session = Depends(get_db)):
    return db.scalars(select(PlayField).order_by(PlayField.label_key, PlayField.id)).all()


@router.post("", response_model=FieldOut, status_code=201)
def create_field(payload: CreateField, db: Session = Depends(configuration_db)):
    check_field_name(db, label_key(payload.label))
    field = PlayField(
        id=str(uuid4()),
        version=1,
        label=payload.label,
        label_key=label_key(payload.label),
        kind=payload.kind,
        options=[{"id": str(uuid4()), "label": option} for option in payload.options],
    )
    db.add(field)
    result = FieldOut.model_validate(field)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This team already has a field with that name.") from None
    return result
