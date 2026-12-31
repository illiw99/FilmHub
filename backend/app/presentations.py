"""Private per-occurrence preparation and a separate, minimal projection feed."""

from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, defer, undefer
from sqlalchemy.orm.exc import StaleDataError

from .account_models import LoginSession, now
from .accounts import COOKIE, Identity, digest, identity
from .drawings import Point
from .models import Film, TeachingBoard, TeachingItem
from .playback import playback_path
from .presentation_models import (
    Presentation,
    PresentationCommand,
    PresentationControl,
    TeachingCue,
    has_controller,
)
from .teaching import Key, teaching_db


def unavailable():
    return HTTPException(404, "Presentation unavailable.")


class PrivateRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def validated(request):
            try:
                response = await handler(request)
            except RequestValidationError:
                # Validation errors must not echo prompts or rejected drawing data.
                raise HTTPException(422, "Invalid presentation request.") from None
            response.headers["Cache-Control"] = "private, no-store"
            return response

        return validated


router = APIRouter(prefix="/api", route_class=PrivateRoute)
CUE = "/teaching/{board_id}/items/{item_id}/cue"
LIVE = "/presentations/{meeting_id}"
MAX_TIME = 86400


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Layer(Input):
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    points: list[Point] = Field(min_length=2, max_length=250)


class Cue(Input):
    owner: str = Field(min_length=1, max_length=36)
    revision: int = Field(ge=0)
    prompt: str = Field(max_length=2000, pattern=r"^[^\x00]*$")
    layers: list[Layer] = Field(max_length=20)


class Start(Input):
    board_id: Key
    board_revision: int = Field(ge=1)
    item_id: Key
    minutes: int = Field(ge=1, le=180)


class Command(Input):
    command_id: Key
    expected: int = Field(ge=1)
    action: Literal[
        "play", "pause", "previous", "next", "reveal", "reset", "seek", "finished", "end"
    ]
    time: float | None = Field(default=None, ge=0, le=MAX_TIME)

    @model_validator(mode="after")
    def valid_time(self):
        if self.action == "seek" and self.time is None:
            raise ValueError("Provide a seek time.")
        if self.action == "finished" and not self.time:
            raise ValueError("Provide a positive clip duration.")
        if self.action not in ("play", "pause", "seek", "finished") and self.time is not None:
            raise ValueError("This command does not accept a time.")
        return self


class Frame(BaseModel):
    id: str
    revision: int
    film_id: str
    time: float
    playing: bool
    layers: list[Layer]


class Presenter(Frame):
    item_id: str
    remaining: float
    prompt: str
    layer_count: int
    controller: bool


def coach_db(
    request: Request, actor: Identity = Depends(identity), db: Session = Depends(teaching_db)
):
    if actor.mode != "accounts" or not actor.can_coach:
        raise HTTPException(403, "Coach account required.")
    db.info["presenter_login"] = digest(request.cookies.get(COOKIE, ""))
    return db


Coach = Annotated[Session, Depends(coach_db)]


def source(db, *conditions, revealed=None, remote=False):
    """Resolve the item and its current source under the same team lock as edits."""
    owner = db.info["audit_identity"].user_id
    query = (
        select(TeachingItem, TeachingBoard.revision, TeachingCue, Film.status, Film.filename)
        .join(TeachingBoard, TeachingBoard.id == TeachingItem.board_id)
        .join(Film, Film.id == TeachingItem.film_id)
        .outerjoin(
            TeachingCue,
            (TeachingCue.item_id == TeachingItem.id)
            & (TeachingCue.owner == owner)
            & (TeachingCue.film_id == Film.id),
        )
        .where(
            TeachingBoard.kind == "playlist",
            TeachingBoard.name.is_not(None),
            TeachingItem.position.is_not(None),
            Film.status.in_(("original", "ready")),
            *conditions,
        )
    )
    if remote:
        query = query.options(
            defer(TeachingCue.prompt, raiseload=True),
            defer(TeachingCue.layers, raiseload=True),
            undefer(TeachingCue.layer_count),
        )
    elif revealed is not None:
        query = query.options(defer(TeachingCue.prompt, raiseload=True))
        if not revealed:
            query = query.options(defer(TeachingCue.layers, raiseload=True))
    row = db.execute(query).one_or_none()
    if row is None or playback_path(row[0].film_id, row.status, row.filename) is None:
        raise unavailable()
    return row[:3]


def cue_response(owner, cue):
    if cue is None:
        return Cue(owner=owner, revision=0, prompt="", layers=[])
    return Cue(owner=owner, revision=cue.revision, prompt=cue.prompt, layers=cue.layers)


@router.get(CUE)
def read_cue(board_id: Key, item_id: Key, db: Coach) -> Cue:
    _, _, cue = source(db, TeachingItem.board_id == board_id, TeachingItem.id == item_id)
    return cue_response(db.info["audit_identity"].user_id, cue)


def commit(db):
    try:
        db.commit()
    except (IntegrityError, StaleDataError):
        db.rollback()
        raise HTTPException(409, "Presentation changed. Refresh and try again.") from None


@router.put(CUE)
def save_cue(board_id: Key, item_id: Key, payload: Cue, db: Coach) -> Cue:
    if payload.owner != db.info["audit_identity"].user_id:
        raise HTTPException(409, "Coach account changed.")
    item, _, cue = source(db, TeachingItem.board_id == board_id, TeachingItem.id == item_id)
    current = cue_response(payload.owner, cue)
    if (
        payload.revision in (current.revision, current.revision - 1)
        and payload.model_copy(update={"revision": current.revision}) == current
    ):
        return current
    if payload.revision != current.revision:
        raise HTTPException(409, "Teaching cue changed.")
    if cue is None:
        cue = TeachingCue(item_id=item.id, owner=payload.owner, film_id=item.film_id)
        db.add(cue)
    cue.prompt = payload.prompt
    cue.layers = [layer.model_dump() for layer in payload.layers]
    cue.revision = payload.revision + 1
    result = payload.model_copy(update={"revision": cue.revision})
    commit(db)
    return result


def utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def clock(meeting: Presentation, timestamp: datetime):
    elapsed = (timestamp - utc(meeting.clock_at)).total_seconds() if meeting.playing else 0
    return min(MAX_TIME, meeting.time + max(0, elapsed))


def state(db, meeting, item, cue, timestamp, *, projection=False):
    layers = cue.layers if cue and (not projection or meeting.revealed) else []
    public = dict(
        id=meeting.id,
        revision=meeting.revision,
        film_id=item.film_id,
        time=clock(meeting, timestamp),
        playing=meeting.playing,
        layers=layers[: meeting.revealed],
    )
    if projection:
        return Frame(**public)
    with db.no_autoflush:
        controller = has_controller(db, meeting.id, timestamp)
    return Presenter(
        **public,
        item_id=item.id,
        remaining=max(0, (utc(meeting.deadline) - timestamp).total_seconds()),
        prompt=cue.prompt if cue else "",
        layer_count=len(layers),
        controller=controller,
    )


def authorized_meeting(db, meeting_id, *, secondary=False):
    # A projection or paired phone can use another login of this account.
    # Only the presenting login may see prompts or submit presenter commands.
    actor = db.info["audit_identity"]
    timestamp = now()
    query = (
        select(Presentation)
        .join(LoginSession)
        .where(
            Presentation.id == meeting_id,
            Presentation.expires_at > timestamp,
            Presentation.role == actor.role,
            LoginSession.user_id == actor.user_id,
            LoginSession.active_team_id == actor.team_id,
            LoginSession.expires_at > timestamp,
            LoginSession.idle_expires_at > timestamp,
        )
    )
    if not secondary:
        query = query.where(Presentation.login_digest == db.info["presenter_login"])
    meeting = db.scalar(query)
    if not meeting:
        raise unavailable()
    return meeting, timestamp


def revoke_control(db, meeting):
    control = db.get(PresentationControl, meeting.id)
    if control is not None:
        db.delete(control)
        meeting.revision += 1
        commit(db)


def active(db, meeting_id, *, projection=False, remote=False):
    meeting, timestamp = authorized_meeting(db, meeting_id, secondary=projection or remote)
    try:
        item, revision, cue = source(
            db,
            TeachingItem.id == meeting.item_id,
            revealed=meeting.revealed if projection else None,
            remote=remote,
        )
        if (
            revision != meeting.board_revision
            or (cue.revision if cue else 0) != meeting.cue_revision
        ):
            raise unavailable()
    except HTTPException as error:
        # A missing source may reappear. Never restore an old invitation or
        # control grant with it. The presenter can still explicitly close.
        if error.status_code == 404:
            revoke_control(db, meeting)
        raise
    return meeting, item, cue, timestamp


@router.post("/presentations")
def start(payload: Start, db: Coach) -> Presenter:
    item, revision, cue = source(
        db, TeachingItem.board_id == payload.board_id, TeachingItem.id == payload.item_id
    )
    if payload.board_revision != revision:
        raise HTTPException(409, "Playlist changed.")
    actor = db.info["audit_identity"]
    login = db.get(LoginSession, db.info["presenter_login"])
    # Pin a legacy login which was still using an implicit team.
    login.active_team_id = actor.team_id
    timestamp = now()
    db.execute(delete(Presentation).where(Presentation.expires_at <= timestamp))
    meeting = Presentation(
        id=str(uuid4()),
        login_digest=login.digest,
        role=actor.role,
        item_id=item.id,
        board_revision=revision,
        cue_revision=cue.revision if cue else 0,
        revision=1,
        playing=False,
        time=0.0,
        revealed=0,
        clock_at=timestamp,
        deadline=timestamp + timedelta(minutes=payload.minutes),
        expires_at=timestamp + timedelta(hours=4),
    )
    db.add(meeting)
    result = state(db, meeting, item, cue, timestamp)
    commit(db)
    return result


@router.get(LIVE)
def presenter(meeting_id: Key, db: Coach) -> Presenter:
    return state(db, *active(db, meeting_id))


@router.get("/projection/{meeting_id}")
def projection(meeting_id: Key, db: Coach) -> Frame:
    return state(db, *active(db, meeting_id, projection=True), projection=True)


def finish(db, meeting):
    db.delete(meeting)
    commit(db)
    return Response(status_code=204)


@router.post(LIVE + "/end", status_code=204)
def end(meeting_id: Key, db: Coach):
    # A missing clip must never prevent stopping the meeting.
    meeting, _ = authorized_meeting(db, meeting_id)
    return finish(db, meeting)


def playback_start(db, meeting, timestamp):
    if meeting.playing or not meeting.time:
        return clock(meeting, timestamp)
    # Only the presenter knows when the browser reached the final frame.
    # Navigation receipts have no time and delimit this occurrence. Layers,
    # reconnections and controller changes leave the last known duration intact.
    duration = db.scalar(
        select(PresentationCommand.time)
        .where(
            PresentationCommand.presentation_id == meeting.id,
            PresentationCommand.action.in_(("finished", "next", "previous")),
        )
        .order_by(PresentationCommand.expected.desc())
        .limit(1)
    )
    return 0.0 if duration is not None and meeting.time >= duration else meeting.time


def apply(db, meeting, item, cue, timestamp, command, *, remote=False):
    action = command.action
    if action in ("next", "previous"):
        position = item.position + (1 if action == "next" else -1)
        try:
            item, _, cue = source(
                db,
                TeachingItem.board_id == item.board_id,
                TeachingItem.position == position,
                remote=remote,
            )
        except HTTPException as error:
            if error.status_code != 404:
                raise
            raise HTTPException(422, "No available item in this direction.") from None
        meeting.item_id = item.id
        meeting.cue_revision = cue.revision if cue else 0
        meeting.revealed = 0
        meeting.time = 0.0
    elif action == "play" and command.time is None:
        meeting.time = playback_start(db, meeting, timestamp)
    else:
        meeting.time = command.time if command.time is not None else clock(meeting, timestamp)
        if action == "reset":
            meeting.revealed = 0
        elif action == "reveal":
            if cue is None or meeting.revealed >= (cue.layer_count if remote else len(cue.layers)):
                raise HTTPException(422, "No layer to reveal.")
            meeting.revealed += 1
    meeting.playing = action == "play"
    meeting.clock_at = timestamp
    meeting.revision += 1
    db.add(PresentationCommand(presentation_id=meeting.id, **command.model_dump()))
    return item, cue


def received(db, meeting, payload: Command):
    """Return true for an exact retry. Never accept new input against a stale frame."""
    receipt = db.get(PresentationCommand, (meeting.id, payload.command_id))
    if receipt and (receipt.expected, receipt.action, receipt.time) == (
        payload.expected,
        payload.action,
        payload.time,
    ):
        return True
    if receipt or payload.expected != meeting.revision:
        raise HTTPException(409, "Presentation changed.")
    return False


@router.post(LIVE + "/commands", response_model=Presenter)
def control(meeting_id: Key, payload: Command, db: Coach):
    meeting, item, cue, timestamp = active(db, meeting_id)
    if received(db, meeting, payload):
        return state(db, meeting, item, cue, timestamp)
    if payload.action == "end":
        return finish(db, meeting)
    item, cue = apply(db, meeting, item, cue, timestamp, payload)
    result = state(db, meeting, item, cue, timestamp)
    commit(db)
    return result
