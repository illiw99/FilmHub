"""Protect stable IDs when names, aliases, or team ownership change."""

from collections import defaultdict
from typing import Annotated
from unicodedata import normalize

from fastapi import HTTPException
from pydantic import StringConstraints
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import PlayField, PlaybookOption, TeamTemplate

CALL_FIELDS = ("offense_call", "defense_call")
Label = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=120, pattern=r"^[^\x00-\x1f\x7f]+$"
    ),
]


def label_key(value: str) -> str:
    return normalize("NFC", " ".join(value.split()).casefold())


def call_options(db: Session):
    return db.scalars(
        select(PlaybookOption)
        .where(PlaybookOption.field.in_(CALL_FIELDS))
        .order_by(PlaybookOption.field, PlaybookOption.value)
    ).all()


def history(db: Session):
    return db.scalars(select(TeamTemplate.setup).execution_options(yield_per=25))


def validate_names(fields, calls, setups):
    # A name may be reused by its owner, or in a different column. Keep any
    # already case-distinct legacy calls intact without letting an alias merge them.
    owners = defaultdict(set)
    field_options = {}
    for field in fields:
        owners["fields", field.label_key].add(field.id)
        field_options[field.id] = {option["id"] for option in field.options}
        for option in field.options:
            owners[field.id, label_key(option["label"])].add(option["id"])
    call_fields = {call.id: call.field for call in calls}
    for call in calls:
        owners[call.field, label_key(call.value)].add(call.id)

    def bind(scope, identifier, label):
        if not label:
            return
        ids = owners[scope, label_key(label)]
        if ids and ids != {identifier}:
            raise HTTPException(409, "This name or alias already refers to another item.")
        ids.add(identifier)

    for setup in setups:
        for field_id, field in setup["fields"].items():
            if field_id not in field_options:
                raise HTTPException(422, "Unknown team field.")
            for locale in ("en", "de"):
                bind("fields", field_id, field.get(locale))
            for option_id, option in field["options"].items():
                if option_id not in field_options[field_id]:
                    raise HTTPException(422, "Unknown option for this field.")
                bind(field_id, option_id, option.get("label"))
                for alias in option["aliases"]:
                    bind(field_id, option_id, alias)
        for call_id, details in setup["calls"].items():
            if call_id not in call_fields:
                raise HTTPException(422, "Unknown team call.")
            for alias in details["aliases"]:
                bind(call_fields[call_id], call_id, alias)


def check_field_name(db: Session, key: str):
    for setup in history(db):
        for field in setup["fields"].values():
            if any(label_key(field.get(locale, "")) == key for locale in ("en", "de")):
                raise HTTPException(409, "A team field already uses this display name.")


def check_call_name(db: Session, field: str, value: str):
    if field not in CALL_FIELDS:
        return
    key = label_key(value)
    ids = set(db.scalars(select(PlaybookOption.id).filter_by(field=field)))
    for setup in history(db):
        for call_id, call in setup["calls"].items():
            if call_id in ids and any(label_key(alias) == key for alias in call["aliases"]):
                raise HTTPException(409, "This name is reserved by a call abbreviation.")


def check_call_removal(db: Session, option: PlaybookOption):
    if option.field in CALL_FIELDS and any(option.id in row["calls"] for row in history(db)):
        raise HTTPException(409, "This call is referenced by team template history.")


def check_template_merge(db: Session, source: str, destination: str, duplicates: set[str]):
    # This account-management transaction deliberately uses an unscoped session.
    teams = [source, destination]
    snapshots = db.scalars(select(TeamTemplate).where(TeamTemplate.team_id.in_(teams))).all()
    if not snapshots:
        return
    if len({item.team_id for item in snapshots}) > 1:
        raise HTTPException(409, "Cannot merge independent team template histories.")
    if any(duplicates.intersection(item.setup["calls"]) for item in snapshots):
        raise HTTPException(409, "A template references a duplicate call in this merge.")
    fields = db.scalars(select(PlayField).where(PlayField.team_id.in_(teams))).all()
    calls = db.scalars(
        select(PlaybookOption).where(
            PlaybookOption.team_id.in_(teams),
            PlaybookOption.field.in_(CALL_FIELDS),
            PlaybookOption.id.not_in(duplicates),
        )
    ).all()
    validate_names(fields, calls, (item.setup for item in snapshots))
