"""The same play validation and metadata edits serve the logger and session breakdowns."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from . import roster
from .accounts import audit
from .play_fields import FieldPatch, FieldValue, validate_values

# Shared by logger shortcuts and calculated statistics. All other built-in
# targets must be actual, validated scout fields, never arbitrary Film attributes.
LOG_COLUMNS = {"down", "distance", "formation", "offense_call", "defense_call", "result", "comment"}


def normalize_tags(values):
    result, seen = [], set()
    for value in values:
        value = value.strip()
        if len(value) > 40:
            raise ValueError("Tags must be at most 40 characters.")
        if value and value.casefold() not in seen:
            result.append(value)
            seen.add(value.casefold())
    if len(result) > 20:
        raise ValueError("At most 20 tags are allowed.")
    return result


class FilmOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    title: str
    opponent: str
    notes: str
    game_id: str | None
    position: int
    down: int | None
    distance: int | None
    formation: str
    offense_call: str
    defense_call: str
    result: str
    pass_outcome: Literal["complete", "incomplete", "intercepted", "non_attempt"] | None
    scout: dict[str, str]
    custom_fields: dict[str, FieldValue]
    player_links: dict[str, str]
    tags: list[str]
    comment: str
    size_bytes: int
    status: str
    preview_status: Literal["queued", "processing", "ready", "failed", "skipped"] | None
    processing_error: str
    processing_progress: float | None
    created_at: datetime


class FilmMetadataInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=120)
    pass_outcome: Literal["complete", "incomplete", "intercepted", "non_attempt"] | None = None
    down: int | None = Field(
        default=None, ge=0, le=4, strict=True, description="0 = PAT; 1–4 = down"
    )
    distance: int | None = Field(default=None, ge=0, le=2147483647, strict=True)
    formation: str = Field(default="", max_length=120)
    offense_call: str = Field(default="", max_length=120)
    defense_call: str = Field(default="", max_length=120)
    result: str = Field(default="", max_length=120)
    scout: dict[str, str] = Field(default_factory=dict)
    custom_fields: FieldPatch = Field(default_factory=dict)
    player_links: roster.LinkPatch = Field(default_factory=dict)
    expected_players: dict[roster.Role, roster.ExpectedPlayer] = Field(
        default_factory=dict, max_length=502
    )
    tags: list[str] = Field(default_factory=list)
    comment: str = Field(default="", max_length=4000)

    @model_validator(mode="after")
    def matching_players(self):
        explicit = self.model_fields_set & {"player_links", "expected_players"}
        if len(explicit) == 1 or self.player_links.keys() != self.expected_players.keys():
            raise ValueError("Each player link requires the original participant.")
        return self

    @field_validator(
        "title", "formation", "offense_call", "defense_call", "result", "comment", mode="before"
    )
    @classmethod
    def strip_text(cls, value):
        if isinstance(value, str) and "\x00" in value:
            raise ValueError("Invalid text.")
        return value.strip() if isinstance(value, str) else value

    @field_validator("title")
    @classmethod
    def nonblank_title(cls, value):
        if value is None or not value.strip():
            raise ValueError("Title must not be blank.")
        return value

    @field_validator("scout", mode="before")
    @classmethod
    def validate_scout(cls, value):
        if not isinstance(value, dict):
            raise ValueError("Scout metadata must be an object.")
        limits = {
            "unit": 120,
            "situation": 120,
            "distance_band": 120,
            "line_to_gain": 120,
            "side": 120,
            "modifier": 120,
            "quarterback": 120,
            "receiver": 120,
            "position": 120,
            "alignment": 120,
            "coverage": 120,
            "blitz": 120,
            "defense_note": 4000,
            "motion": 120,
            "assignment": 120,
        }
        unknown = value.keys() - limits.keys()
        if unknown:
            raise ValueError(f"Unknown scout fields: {', '.join(sorted(unknown))}.")
        result = {}
        for key, text_value in value.items():
            if not isinstance(text_value, str):
                raise ValueError("Scout values must be strings.")
            text_value = text_value.strip()
            if "\x00" in text_value or len(text_value) > limits[key]:
                raise ValueError(f"Scout field {key} is too long.")
            if key == "unit" and text_value not in {"", "O", "D"}:
                raise ValueError("Unit must be O, D, or empty.")
            if key == "side" and text_value not in {"", "Left", "Right"}:
                raise ValueError("Side must be Left, Right, or empty.")
            result[key] = text_value
        return result

    @field_validator("tags")
    @classmethod
    def normalize_tags(cls, values):
        return normalize_tags(values)


def validate_log_value(field, value):
    if field in LOG_COLUMNS:
        FilmMetadataInput.model_validate({field: value})
    else:
        FilmMetadataInput.model_validate({"scout": {field: value}})


def metadata_values(db, film, payload, *, definitions=None, settings=None):
    values = payload.model_dump(exclude_unset=True, exclude={"player_links", "expected_players"})
    validate_values(
        db, payload.custom_fields, film=film, definitions=definitions, settings=settings
    )
    # Compare against the locked row using the same normalization as play-result.ts.
    # A legacy classification only applies to the result it was recorded for.
    if (
        film.pass_outcome is not None
        and "result" in values
        and "pass_outcome" not in values
        and " ".join(values["result"].split()).lower() != " ".join(film.result.split()).lower()
    ):
        values["pass_outcome"] = None
    return values


def apply_metadata(db, user, film, payload, values, *, season=None, record=True):
    changes = {}
    for key, value in values.items():
        if key in {"scout", "custom_fields"}:
            original = getattr(film, key)
            updated = dict(original)
            # Legacy scout values clear with ""; typed values only clear with null.
            unset = "" if key == "scout" else None
            for field, new_value in value.items():
                old_value = updated.get(field, unset)
                if new_value == old_value:
                    continue
                changes[f"{key}.{field}"] = {"before": old_value, "after": new_value}
                if new_value == unset:
                    updated.pop(field, None)
                else:
                    updated[field] = new_value
            if updated != original:
                setattr(film, key, updated)
            continue
        before = getattr(film, key)
        if before != value:
            changes[key] = {"before": before, "after": value}
            setattr(film, key, value)
    with db.no_autoflush:
        roster.patch_links(db, film, payload.player_links, changes, season)
    if changes and record:
        audit(
            db,
            user.user_id or user.username,
            "film.metadata.update",
            film.id,
            film.team_id,
            actor_name=user.username,
            details={"title": film.title, "game_id": film.game_id, "changes": changes},
        )
    return changes
