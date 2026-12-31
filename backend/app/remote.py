"""A short-lived invitation grants one signed-in browser limited playback control."""

from datetime import timedelta
import secrets
from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from .account_models import LoginSession
from .accounts import digest
from .models import TeachingItem
from .presentation_models import PresentationControl, has_controller
from .presentations import (
    LIVE,
    Coach,
    Command,
    Input,
    PrivateRoute,
    active,
    apply,
    authorized_meeting,
    commit,
    received,
    revoke_control,
    unavailable,
    utc,
)
from .teaching import Key

router = APIRouter(prefix="/api", route_class=PrivateRoute)
REMOTE = "/remote/{meeting_id}"
LIFETIME = 90


class Pair(Input):
    challenge: str = Field(pattern=r"^[a-zA-Z0-9_-]{43}$", repr=False)


class Challenge(Pair):
    seconds: int
    team_id: str


class RemoteCommand(Input):
    command_id: Key
    expected: int = Field(ge=1)
    action: Literal["play", "pause", "previous", "next", "reveal"]


class RemoteState(BaseModel):
    id: str
    revision: int
    playing: bool
    index: int
    total: int
    can_reveal: bool


def snapshot(db, meeting, item, cue):
    with db.no_autoflush:
        total = db.scalar(
            select(func.count(TeachingItem.id)).where(
                TeachingItem.board_id == item.board_id, TeachingItem.position.is_not(None)
            )
        )
    return RemoteState(
        id=meeting.id,
        revision=meeting.revision,
        playing=meeting.playing,
        index=item.position,
        total=total,
        can_reveal=cue is not None and meeting.revealed < cue.layer_count,
    )


@router.post(LIVE + "/challenge")
def issue(meeting_id: Key, db: Coach) -> Challenge:
    meeting, _, _, timestamp = active(db, meeting_id)
    if has_controller(db, meeting_id, timestamp):
        raise HTTPException(409, "A phone already controls this presentation.")
    control = db.get(PresentationControl, meeting_id)
    if control is None:
        control = PresentationControl(presentation_id=meeting_id)
        db.add(control)
    elif control.login_digest:
        # A naturally expired login may still have a row until session cleanup.
        meeting.revision += 1
    token = secrets.token_urlsafe(32)
    control.login_digest = control.paired_revision = None
    control.challenge_digest = digest(token)
    control.expires_at = timestamp + timedelta(seconds=LIFETIME)
    commit(db)
    return Challenge(challenge=token, seconds=LIFETIME, team_id=db.info["team_id"])


@router.delete(LIVE + "/control", status_code=204)
def revoke(meeting_id: Key, db: Coach):
    meeting, _ = authorized_meeting(db, meeting_id)
    revoke_control(db, meeting)
    return Response(status_code=204)


@router.post(REMOTE + "/pair")
def pair(meeting_id: Key, payload: Pair, db: Coach) -> RemoteState:
    meeting, item, cue, timestamp = active(db, meeting_id, remote=True)
    login = db.info["presenter_login"]
    if meeting.login_digest == login:
        raise HTTPException(403, "Use a separate signed-in browser.")
    # The same exclusive team and account locks cover challenge rotation,
    # consumption, explicit revocation, team selection and command writes.
    control = db.get(PresentationControl, meeting_id)
    if (
        not control
        or not control.challenge_digest
        or utc(control.expires_at) <= timestamp
        or not secrets.compare_digest(control.challenge_digest, digest(payload.challenge))
    ):
        raise HTTPException(409, "Pairing unavailable.")
    db.get(LoginSession, login).active_team_id = db.info["team_id"]
    meeting.revision += 1
    control.login_digest = login
    control.paired_revision = meeting.revision
    control.challenge_digest = control.expires_at = None
    result = snapshot(db, meeting, item, cue)
    commit(db)
    return result


def paired(db, meeting_id):
    control = db.get(PresentationControl, meeting_id)
    if not control or control.login_digest != db.info["presenter_login"]:
        raise unavailable()
    return control, active(db, meeting_id, remote=True)


@router.get(REMOTE)
def read(meeting_id: Key, db: Coach) -> RemoteState:
    _, (meeting, item, cue, _) = paired(db, meeting_id)
    return snapshot(db, meeting, item, cue)


@router.post(REMOTE + "/commands")
def command(meeting_id: Key, payload: RemoteCommand, db: Coach) -> RemoteState:
    control, (meeting, item, cue, timestamp) = paired(db, meeting_id)
    # Even exact retries from this same phone must belong to its current grant.
    if payload.expected < control.paired_revision:
        raise HTTPException(409, "Presentation changed.")
    command = Command(**payload.model_dump())
    if received(db, meeting, command):
        return snapshot(db, meeting, item, cue)
    item, cue = apply(db, meeting, item, cue, timestamp, command, remote=True)
    result = snapshot(db, meeting, item, cue)
    commit(db)
    return result
