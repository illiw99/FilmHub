"""Team statistics derived from a bounded set of typed conditions and authorized plays."""

from operator import eq, gt, lt, ne
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from .accounts import Identity, identity
from .db import get_db
from .film_metadata import LOG_COLUMNS, validate_log_value
from .models import Film, Game, PlayField, TeamMetric, TeamTemplate
from .play_fields import FieldValue, season_setup, validate_values
from .roster import require_team
from .team_access import scoped_db
from .teaching import Key, Source
from .template_names import Label, label_key

MAX_BYTES = 4 * 1024 * 1024
SAMPLE_CHANGED = "The sample changed. Refresh clips and calculate again."
STALE = "Metric changed. Refresh and try again."
COMPARE = {"eq": eq, "ne": ne, "lt": lt, "gt": gt}


class MetricRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def validated(request: Request):
            # Bound long notes even on chunked requests, before JSON decoding.
            remaining = MAX_BYTES

            async def receive():
                nonlocal remaining
                message = await request.receive()
                remaining -= len(message.get("body", b""))
                if remaining < 0:
                    raise HTTPException(413, "Narrow the sample or use fewer fields.")
                return message

            try:
                return await handler(Request(request.scope, receive=receive))
            except RequestValidationError:
                # Never echo pasted expressions or a sample of logged observations.
                raise HTTPException(422, "Invalid metric request.") from None

        return validated


router = APIRouter(prefix="/api", route_class=MetricRoute)


class Condition(BaseModel, extra="forbid", strict=True):
    field: str = Field(max_length=43, pattern=r"^([a-z_]+|custom:[0-9a-f-]{36})$")
    op: Literal["eq", "ne", "lt", "gt", "set", "unset"]
    value: FieldValue | None

    @model_validator(mode="after")
    def operand(self):
        if (self.op in {"set", "unset"}) != (self.value is None):
            raise ValueError("Only logged and missing checks take a null value.")
        if self.op in {"lt", "gt"} and type(self.value) not in (int, float):
            raise ValueError("Ordered comparisons require numbers.")
        return self

    @property
    def column(self):
        if self.field.startswith("custom:"):
            return "custom_fields"
        return self.field if self.field in LOG_COLUMNS else "scout"

    def observe(self, play):
        column = self.column
        value = play[column]
        if column == "custom_fields":
            value = value.get(self.field[7:])
        elif column == "scout":
            value = value.get(self.field)
        return None if isinstance(value, str) and not value.strip() else value

    def matches(self, value) -> bool | None:
        if self.op == "unset":
            return value is None
        if self.op == "set":
            return value is not None
        if value is None:
            return None
        return COMPARE[self.op](value, self.value)


class Rules(BaseModel, extra="forbid", strict=True):
    qualify: list[Condition] = Field(max_length=6)
    count: list[Condition] = Field(min_length=1, max_length=6)


class Metric(Rules, from_attributes=True):
    id: Key
    name: Label
    revision: int = Field(ge=0)


Observation = Annotated[str, Field(min_length=1, max_length=4000)] | int | float | bool | None


class Sample(Rules, allow_inf_nan=False):
    film_ids: list[Source] = Field(max_length=5000)
    expected: list[Annotated[list[Observation], Field(max_length=12)]] | None = Field(
        default=None, max_length=5000
    )

    @model_validator(mode="after")
    def unique(self):
        if len(set(self.film_ids)) != len(self.film_ids):
            raise ValueError("Select each play only once.")
        if self.expected is not None and (
            len(self.expected) != len(self.film_ids)
            or any(len(row) != len(self.qualify) + len(self.count) for row in self.expected)
        ):
            raise ValueError("Expected one observation per condition and play.")
        return self


class Result(BaseModel):
    numerator: list[str] = Field(default_factory=list)
    denominator: list[str] = Field(default_factory=list)
    missing: list[str] = Field(default_factory=list)


def metric_db(
    request: Request,
    response: Response,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    editing = request.method in {"PUT", "DELETE"}
    if actor.upload_only or (editing and not actor.can_coach):
        raise HTTPException(403, "Metric access required.")
    if request.method != "GET" or "X-Filmhub-Team" in request.headers:
        require_team(request, actor)
    response.headers["Cache-Control"] = "private, no-store"
    return scoped_db(
        request, actor, db, session_trash=False, exclusive=editing, verify_session=True
    )


def validate_rules(db: Session, rules: Rules, game: Game | None = None):
    conditions = rules.qualify + rules.count
    fields = {rule.field[7:] for rule in conditions if rule.column == "custom_fields"}
    definitions = {}
    if fields:
        definitions = {
            field.id: field
            for field in db.scalars(select(PlayField).where(PlayField.id.in_(fields)))
        }
    if any(rule.column not in {"custom_fields", "comment"} for rule in conditions):
        football = season_setup(db, game.season if game else "")["football"]
        # A team may retain football for just one frozen season. Only the
        # actual session's mapping is authoritative when evaluating a sample.
        if not football and not game:
            frozen = select(TeamTemplate.setup).where(TeamTemplate.season_key.is_not(None))
            football = any(setup["football"] for setup in db.scalars(frozen))
        if not football:
            raise HTTPException(422, "Football fields are unavailable for this metric.")
    for rule in conditions:
        if rule.column == "custom_fields":
            # Use canonical option IDs. Retirement prevents new play tags,
            # not historical comparisons with the same option.
            validate_values(db, {rule.field[7:]: rule.value}, definitions=definitions)
        else:
            value = rule.value
            if value is None and rule.field not in {"down", "distance"}:
                value = ""
            try:
                validate_log_value(rule.field, value)
            except ValueError:
                raise HTTPException(422, "Invalid metric field or value.") from None


@router.get("/metrics", response_model=list[Metric])
def list_metrics(db: Session = Depends(metric_db)):
    return db.scalars(
        select(TeamMetric).where(TeamMetric.name.is_not(None)).order_by(TeamMetric.name_key)
    ).all()


def commit(db: Session):
    try:
        db.commit()
    except (IntegrityError, StaleDataError):
        db.rollback()
        raise HTTPException(409, STALE) from None


@router.put("/metrics/{metric_id}")
def save_metric(metric_id: Key, payload: Metric, db: Session = Depends(metric_db)) -> Metric:
    if payload.id != metric_id:
        raise HTTPException(422, "Metric ID mismatch.")
    validate_rules(db, payload)
    row = db.get(TeamMetric, metric_id)
    if row is None:
        if payload.revision:
            raise HTTPException(404, "Metric unavailable.")
        row = TeamMetric(id=metric_id)
    else:
        if row.name is None:
            raise HTTPException(409, STALE)
        current = Metric.model_validate(row)
        if payload.revision in (row.revision, row.revision - 1) and (
            payload.model_copy(update={"revision": row.revision}) == current
        ):
            return current
        if payload.revision != row.revision:
            raise HTTPException(409, STALE)
    key = label_key(payload.name)
    if db.scalar(
        select(TeamMetric.id).where(TeamMetric.name_key == key, TeamMetric.id != metric_id)
    ):
        raise HTTPException(409, "Choose a different metric name.")
    row.name = payload.name
    row.name_key = key
    row.revision = payload.revision + 1
    row.qualify = [rule.model_dump() for rule in payload.qualify]
    row.count = [rule.model_dump() for rule in payload.count]
    db.add(row)
    commit(db)
    return payload.model_copy(update={"revision": payload.revision + 1})


@router.delete("/metrics/{metric_id}", status_code=204)
def delete_metric(
    metric_id: Key, revision: Annotated[int, Query(ge=1)], db: Session = Depends(metric_db)
):
    row = db.get(TeamMetric, metric_id)
    if not row:
        raise HTTPException(404, "Metric unavailable.")
    if row.name is None and row.revision == revision + 1:
        return
    if row.name is None or row.revision != revision:
        raise HTTPException(409, STALE)
    row.name = row.name_key = None
    row.qualify = []
    row.count = []
    row.revision += 1
    commit(db)


def matches(rules: list[Condition], values) -> bool | None:
    # AND is false even with missing observations if one rule definitely fails.
    result = True
    for rule, value in zip(rules, values, strict=True):
        match = rule.matches(value)
        if match is False:
            return False
        if match is None:
            result = None
    return result


@router.post("/games/{game_id}/metrics/evaluate")
def evaluate(game_id: Source, payload: Sample, db: Session = Depends(metric_db)) -> Result:
    game = db.scalar(select(Game).where(Game.id == game_id).with_for_update(read=True))
    if not game:
        raise HTTPException(404, "Game not found.")
    validate_rules(db, payload, game)
    result = Result()
    if not payload.film_ids:
        return result
    # One ordered statement takes the sample and all observations together.
    # Select only the validated Film columns, without loading media or notes.
    rules = payload.qualify + payload.count
    split = len(payload.qualify)
    columns = sorted({rule.column for rule in rules})
    query = (
        select(Film.id, *(getattr(Film, column) for column in columns))
        .where(
            Film.game_id == game.id,
            Film.id.in_(payload.film_ids),
            Film.status != "deleting",
        )
        .order_by(Film.position, Film.created_at, Film.id)
        .execution_options(yield_per=100)
    )
    seen = 0
    stale = False
    for play in db.execute(query).mappings():
        values = [rule.observe(play) for rule in rules]
        if payload.expected is not None:
            # Python considers False == 0. Keep distinct JSON types while
            # allowing browsers to serialize an integral decimal as an int.
            stale |= play["id"] != payload.film_ids[seen] or any(
                got != expected or isinstance(got, bool) != isinstance(expected, bool)
                for got, expected in zip(values, payload.expected[seen], strict=True)
            )
        seen += 1
        eligible = matches(payload.qualify, values[:split])
        if eligible is False:
            continue
        counted = matches(payload.count, values[split:]) if eligible else None
        if counted is None:
            result.missing.append(play["id"])
            continue
        result.denominator.append(play["id"])
        if counted:
            result.numerator.append(play["id"])
    if seen != len(payload.film_ids):
        raise HTTPException(404, "Play unavailable in this session.")
    if stale:
        raise HTTPException(409, SAMPLE_CHANGED)
    return result
