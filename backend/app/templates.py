"""Versioned team terminology and frozen season copies. Film values keep their IDs."""

from itertools import chain
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, StrictBool
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .models import PlayField, TeamTemplate
from .opponent_links import refresh_unit_mapping
from .team_access import configuration_db, get_db
from .template_names import Label, call_options, history, label_key, validate_names

router = APIRouter(prefix="/api/templates")
Identifier = Annotated[str, Field(min_length=1, max_length=36)]


class Terms(BaseModel, extra="forbid"):
    singular: Label
    plural: Label


class Languages(BaseModel, extra="forbid"):
    en: Terms = Terms(singular="Play", plural="Plays")
    de: Terms = Terms(singular="Spielzug", plural="Spielzüge")


class CallNames(BaseModel, extra="forbid"):
    aliases: list[Label] = Field(default_factory=list, max_length=20)


class OptionNames(CallNames):
    label: Label | None = None
    retired: StrictBool = False


class FieldNames(BaseModel, extra="forbid"):
    en: Label | None = None
    de: Label | None = None
    options: dict[Identifier, OptionNames] = Field(default_factory=dict, max_length=100)


class Setup(BaseModel, extra="forbid"):
    football: StrictBool = True
    terms: Languages = Field(default_factory=Languages)
    fields: dict[Identifier, FieldNames] = Field(default_factory=dict, max_length=500)
    calls: dict[Identifier, CallNames] = Field(default_factory=dict, max_length=500)


class Season(Setup):
    season: Label


class SaveDefault(Setup):
    revision: int = Field(strict=True, ge=0)


class CopySeason(SaveDefault):
    season: Label
    source_season: Label | Literal[""] = ""


class Call(BaseModel, from_attributes=True):
    id: str
    field: Literal["offense_call", "defense_call"]
    value: str


class Catalog(BaseModel):
    revision: int
    base: Setup
    seasons: list[Season]
    call_options: list[Call]


def catalog(db: Session, revision: int | None = None) -> Catalog:
    # Only load one default, even for teams with a long edit history.
    scope = [] if revision is None else [TeamTemplate.revision <= revision]
    base = (
        select(func.max(TeamTemplate.revision))
        .where(*scope, TeamTemplate.season_key.is_(None))
        .scalar_subquery()
    )
    versions = db.scalars(
        select(TeamTemplate)
        .where(*scope, TeamTemplate.season_key.is_not(None) | (TeamTemplate.revision == base))
        .order_by(TeamTemplate.revision)
    ).all()
    current = versions[-1].revision if versions else 0
    if revision is not None and revision != current:
        raise HTTPException(404, "Template revision not found.")
    default = next((row.setup for row in versions if row.season_key is None), {})
    return Catalog(
        revision=current,
        base=Setup(**default),
        seasons=[Season(season=row.season, **row.setup) for row in versions if row.season_key],
        call_options=call_options(db),
    )


def save(db: Session, payload: SaveDefault) -> Catalog:
    current = catalog(db)
    if current.revision != payload.revision:
        raise HTTPException(409, "Team templates changed. Reload and try again.")
    season = ""
    source = current.base
    if isinstance(payload, CopySeason):
        season = payload.season
        seasons = {label_key(item.season): item for item in current.seasons}
        if label_key(season) in seasons:
            raise HTTPException(409, "This season already has a frozen setup.")
        if payload.source_season:
            source = seasons.get(label_key(payload.source_season))
            if source is None:
                raise HTTPException(422, "Unknown source season.")

    # An omitted section inherits the source. Explicit maps replace that section,
    # including a deliberate reset to canonical names with an empty map.
    setup = source.model_dump(exclude={"season"}, exclude_none=True)
    setup.update(
        payload.model_dump(
            include=payload.model_fields_set.intersection(Setup.model_fields), exclude_none=True
        )
    )
    validate_names(db.scalars(select(PlayField)), current.call_options, chain(history(db), [setup]))
    setup["calls"] = {key: item for key, item in setup["calls"].items() if item["aliases"]}
    if not season and setup == current.base.model_dump(exclude_none=True):
        return current

    db.add(
        TeamTemplate(
            id=str(uuid4()),
            revision=current.revision + 1,
            season=season,
            season_key=label_key(season) if season else None,
            setup=setup,
        )
    )
    try:
        db.flush()
        if setup["football"] != current.base.football:
            refresh_unit_mapping(db, db.info["team_id"], season)
        result = catalog(db)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Team templates changed. Reload and try again.") from None
    return result


@router.get("", response_model_exclude_none=True)
def get_templates(
    revision: Annotated[int | None, Query(ge=0, le=2147483647)] = None,
    db: Session = Depends(get_db),
) -> Catalog:
    return catalog(db, revision)


@router.put("", response_model_exclude_none=True)
def update_default(payload: SaveDefault, db: Session = Depends(configuration_db)) -> Catalog:
    return save(db, payload)


@router.post("/seasons", status_code=201, response_model_exclude_none=True)
def copy_season(payload: CopySeason, db: Session = Depends(configuration_db)) -> Catalog:
    return save(db, payload)
