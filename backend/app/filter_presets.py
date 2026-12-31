"""Team filter presets. Personal filters are never synchronized to this API."""

from typing import Annotated, Literal, get_args
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import select
from sqlalchemy.orm import Session

from .accounts import Identity, identity
from .models import FilterPreset
from .play_fields import FieldFilters, validate_values
from .team_access import get_db

router = APIRouter(prefix="/api/filter-presets")
FieldName = Literal[
    "review",
    "situation",
    "unit",
    "down",
    "distance",
    "distance_band",
    "line_to_gain",
    "formation",
    "motion",
    "side",
    "offense_call",
    "defense_call",
    "modifier",
    "result",
    "quarterback",
    "receiver",
    "position",
    "comment",
    "alignment",
    "coverage",
    "blitz",
    "assignment",
    "defense_note",
]
Tag = Annotated[str, Field(min_length=1, max_length=40)]
SessionId = Annotated[str, Field(max_length=36)]  # Empty denotes ungrouped clips.


class ClipFilters(BaseModel, extra="forbid"):
    query: str = Field(max_length=4000)
    fields: dict[FieldName, Annotated[str, Field(max_length=4000)]]
    custom_fields: FieldFilters = Field(default_factory=dict, exclude_if=lambda fields: not fields)
    exact: list[FieldName] = Field(max_length=len(get_args(FieldName)))
    group: Literal["General", "Offense", "Defense"]
    sessions: list[SessionId] = Field(max_length=2000)
    type: Literal["", "match", "training", "camp", "scout", "other"]
    season: str = Field(default="", max_length=120)
    sessionTags: list[Tag] = Field(max_length=500)
    playTags: list[Tag] = Field(max_length=500)


class CreatePreset(BaseModel, extra="forbid"):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    filters: ClipFilters


class UpdatePreset(CreatePreset):
    revision: int = Field(strict=True, ge=1)


class PresetOut(UpdatePreset):
    model_config = ConfigDict(from_attributes=True)
    id: str


def editor(user: Identity = Depends(identity)):
    if not user.can_coach:
        raise HTTPException(403, "Coach access required.")


def lock_preset(db, preset_id, revision):
    preset = db.scalar(select(FilterPreset).filter_by(id=preset_id).with_for_update())
    if not preset:
        raise HTTPException(404, "Filter preset not found.")
    if preset.revision != revision:
        raise HTTPException(409, "Filter preset changed. Refresh and try again.")
    return preset


@router.get("", response_model=list[PresetOut])
def list_presets(db: Session = Depends(get_db), user: Identity = Depends(identity)):
    if user.staff_access is not None:
        raise HTTPException(403, "Shared filter presets are unavailable for assigned staff.")
    return db.scalars(select(FilterPreset).order_by(FilterPreset.name, FilterPreset.id)).all()


@router.post("", response_model=PresetOut, status_code=201, dependencies=[Depends(editor)])
def create_preset(payload: CreatePreset, db: Session = Depends(get_db)):
    validate_values(db, payload.filters.custom_fields)
    preset = FilterPreset(id=str(uuid4()), revision=1, **payload.model_dump())
    db.add(preset)
    result = PresetOut.model_validate(preset)
    db.commit()
    return result


@router.put("/{preset_id}", response_model=PresetOut, dependencies=[Depends(editor)])
def update_preset(preset_id: str, payload: UpdatePreset, db: Session = Depends(get_db)):
    preset = lock_preset(db, preset_id, payload.revision)
    validate_values(db, payload.filters.custom_fields)
    filters = payload.filters.model_dump()
    # An older client can rename a preset without erasing unrecognized conditions.
    if (
        "custom_fields" not in payload.filters.model_fields_set
        and "custom_fields" in preset.filters
    ):
        filters["custom_fields"] = preset.filters["custom_fields"]
    if preset.name != payload.name or preset.filters != filters:
        preset.name = payload.name
        preset.filters = filters
        preset.revision += 1
    result = PresetOut.model_validate(preset)
    db.commit()
    return result


@router.delete("/{preset_id}", status_code=204, dependencies=[Depends(editor)])
def delete_preset(
    preset_id: str, revision: Annotated[int, Query(ge=1)], db: Session = Depends(get_db)
):
    db.delete(lock_preset(db, preset_id, revision))
    db.commit()
