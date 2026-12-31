"""One definition and validation contract for play editing and team filters."""

from typing import Annotated, Literal
from unicodedata import normalize
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .accounts import Identity, identity
from .models import PlayField
from .team_access import get_db

router = APIRouter(prefix="/api/fields")
Label = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=120, pattern=r"^[^\x00-\x1f\x7f]+$"
    ),
]
FieldId = Annotated[str, Field(min_length=36, max_length=36, pattern=r"^[0-9a-f-]+$")]
FieldFilters = Annotated[dict[FieldId, FieldId], Field(max_length=500)]
FieldPatch = Annotated[dict[FieldId, FieldId | None], Field(max_length=500)]


def label_key(value: str) -> str:
    return normalize("NFC", " ".join(value.split()).casefold())


class CreateField(BaseModel, extra="forbid"):
    label: Label
    kind: Literal["choice"]
    options: list[Label] = Field(min_length=1, max_length=100)

    @field_validator("options")
    @classmethod
    def unique_options(cls, options):
        if len({label_key(option) for option in options}) != len(options):
            raise ValueError("Use distinct option names.")
        return options


class FieldOption(BaseModel):
    id: str
    label: str


class FieldOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    version: int
    label: str
    kind: Literal["choice"]
    options: list[FieldOption]


def validate_values(db: Session, values: dict[str, str | None]) -> None:
    if not values:
        return
    definitions = {
        field.id: field for field in db.scalars(select(PlayField).where(PlayField.id.in_(values)))
    }
    for key, value in values.items():
        field = definitions.get(key)
        if not field:
            raise HTTPException(422, "Unknown team field.")
        if value is not None and not any(option["id"] == value for option in field.options):
            raise HTTPException(422, "Unknown field option.")


@router.get("", response_model=list[FieldOut])
def list_fields(db: Session = Depends(get_db)):
    return db.scalars(select(PlayField).order_by(PlayField.label_key, PlayField.id)).all()


@router.post("", response_model=FieldOut, status_code=201)
def create_field(
    payload: CreateField, db: Session = Depends(get_db), user: Identity = Depends(identity)
):
    if not user.can_coach:
        raise HTTPException(403, "Coach access required.")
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
