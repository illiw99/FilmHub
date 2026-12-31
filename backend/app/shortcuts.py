"""Private logger keys store the same canonical strings as play drafts."""

from decimal import Decimal
import re

from fastapi import HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select

from .film_metadata import FilmMetadataInput
from .models import PlayField
from .play_fields import validate_values


class Shortcut(BaseModel, extra="forbid", strict=True):
    key: str = Field(pattern=r"^[1-9]$")
    field: str = Field(min_length=1, max_length=43, pattern=r"^[^\x00]+$")
    value: str = Field(min_length=1, max_length=120, pattern=r"^[^\x00]+$")

    @field_validator("value")
    @classmethod
    def trimmed(cls, value):
        if value.strip() != value:
            raise ValueError("Provide a nonblank shortcut value without surrounding spaces.")
        return value


def number(value):
    # The browser serializes small numbers with an exponent and all other
    # supported magnitudes as decimal strings. Round-trip before persisting.
    if not re.fullmatch(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:e-[1-9][0-9]*)?", value):
        raise ValueError
    parsed = float(value)
    if parsed.is_integer():
        canonical = str(int(parsed))
    elif abs(parsed) < 1e-6:
        canonical = repr(parsed).replace("e-0", "e-")
    else:
        canonical = format(Decimal(repr(parsed)), "f")
    if canonical != value:
        raise ValueError
    return parsed


def validate_shortcut(db, shortcut, definitions):
    field, value = shortcut.field, shortcut.value
    if field.startswith("custom:"):
        key = field.removeprefix("custom:")
        definition = definitions.get(key)
        if not definition:
            raise ValueError
        if definition.kind == "checkbox":
            if value not in ("true", "false"):
                raise ValueError
            value = value == "true"
        elif definition.kind == "number":
            value = number(value)
        # Choice IDs are team-scoped. The play editor rechecks retirement
        # against the actual session's template when applying a shortcut.
        validate_values(db, {key: value}, definitions=definitions)
        return
    if field in {"down", "distance"}:
        if not re.fullmatch(r"0|[1-9][0-9]*", value):
            raise ValueError
        fields = {field: int(value)}
    elif field in {"formation", "offense_call", "defense_call", "result", "comment"}:
        fields = {field: value}
    else:
        fields = {"scout": {field: value}}
    FilmMetadataInput.model_validate(fields)


def checked_shortcuts(db, actions, *, supplied):
    actor = db.info["audit_identity"]
    if supplied and not (actor.can_coach or actor.can_edit_stats):
        raise HTTPException(403, "Play editing access required.")
    keys = [item.field[7:] for item in actions if item.field.startswith("custom:")]
    definitions = {}
    if keys:
        definitions = {f.id: f for f in db.scalars(select(PlayField).where(PlayField.id.in_(keys)))}
    result = []
    for item in actions:
        try:
            validate_shortcut(db, item, definitions)
        except (ValueError, HTTPException):
            if supplied:
                raise HTTPException(422, "Invalid shortcut field or value.") from None
        else:
            result.append(item)
    return result
