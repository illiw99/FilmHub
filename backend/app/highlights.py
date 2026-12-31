"""Nominate, independently confirm consent and approval, then request a private reel."""

from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from .account_models import now
from .accounts import Identity, audit, identity
from .db import get_db
from .highlight_models import HighlightJob, Nomination
from .highlight_policy import (
    ACTIVE,
    LIFETIME,
    available,
    blocked,
    existing_output,
    original,
    playable,
    unavailable,
)
from .models import Film
from .review_access import PrivateRoute, Review, commit
from .teaching import Key, Source
from .team_access import scoped_db

router = APIRouter(prefix="/api", route_class=PrivateRoute)
STALE = "Highlight changed. Refresh and try again."
BUSY = "Another highlight export is active."
MAX_ACTIVE = 16
MAX_RETAINED = 256  # Bounds the periodic revalidation sweep even for tiny reels.
OWNER_LIMIT = 20


class Nominate(BaseModel, extra="forbid"):
    pass


class Reference(BaseModel, extra="forbid", strict=True):
    film_id: Source
    revision: int = Field(ge=1, le=2147483647)


class Approval(BaseModel, extra="forbid", strict=True):
    revision: int = Field(ge=1, le=2147483647)
    approved: bool
    consent: bool


class Export(BaseModel, extra="forbid", strict=True):
    id: Key
    owner: Source
    team_id: Source
    items: list[Reference] = Field(min_length=1, max_length=12)

    @model_validator(mode="after")
    def distinct(self):
        if len({item.film_id for item in self.items}) != len(self.items):
            raise ValueError("Choose each play only once.")
        return self


def account(actor, *, coach=False):
    if actor.mode != "accounts" or not actor.user_id or actor.staff_access:
        raise HTTPException(403, "Signed-in team access required.")
    if coach and not actor.can_coach:
        raise HTTPException(403, "Coach access required.")
    return actor


def summary(row):
    return {
        "film_id": row.film_id,
        "revision": row.revision,
        "approved": row.approved,
        "consent": row.consent,
        "nominated": row.nominated,
    }


def record(db, actor, row, action):
    result = summary(row)
    audit(db, actor.user_id, "highlight." + action, row.film_id, actor.team_id, details=result)
    commit(db, STALE)
    return result


@router.post("/films/{film_id}/nomination")
def nominate(film_id: str, request: Nominate, db: Review):
    actor = account(db.info["audit_identity"])
    film = db.execute(
        select(Film.id, Film.status, Film.filename).where(
            Film.id == film_id, *playable(actor.team_id)
        )
    ).one_or_none()
    if not film or not (source := original(film)):
        raise HTTPException(404, "Play unavailable.")
    row = db.get(Nomination, film_id)
    if row:
        if row.team_id != actor.team_id:
            raise HTTPException(404, "Play unavailable.")
        if row.nominated and row.source_stamp == source[1]:
            return summary(row)
        row.revision += 1
    else:
        row = Nomination(film_id=film_id, team_id=actor.team_id, revision=1)
        db.add(row)
    row.nominated = True
    row.approved = row.consent = False
    row.source_stamp = source[1]
    return record(db, actor, row, "nominate")


@router.put("/films/{film_id}/nomination")
def decide(film_id: str, data: Approval, db: Review):
    actor = account(db.info["audit_identity"], coach=True)
    source = available(db, actor.team_id, [film_id]).get(film_id)
    if not source:
        raise HTTPException(404, "Nomination unavailable.")
    row, _ = source
    same = (row.approved, row.consent) == (data.approved, data.consent)
    if row.revision != data.revision and not (same and row.revision == data.revision + 1):
        raise HTTPException(409, STALE)
    if same:
        return summary(row)
    row.revision += 1
    row.approved, row.consent = data.approved, data.consent
    return record(db, actor, row, "decision")


def owned(actor):
    return select(HighlightJob).where(
        HighlightJob.team_id == actor.team_id, HighlightJob.owner == actor.user_id
    )


def status(job, sources, at):
    reason = unavailable(job, sources, at)
    return {
        "id": job.id,
        "film_ids": [item["film_id"] for item in job.items if item["film_id"] in sources],
        "state": "unavailable" if reason else job.state,
        "reason": reason or job.reason,
    }


@router.get("/highlights")
def catalog(db: Review):
    actor = account(db.info["audit_identity"])
    sources = available(db, actor.team_id)
    at = now()
    jobs = []
    if actor.can_coach:
        latest = (
            owned(actor)
            .order_by(HighlightJob.created_at.desc(), HighlightJob.id)
            .limit(OWNER_LIMIT)
        )
        jobs = [status(job, sources, at) for job in db.scalars(latest)]
    return {"items": [summary(row) for row, _ in sources.values()], "jobs": jobs}


@router.post("/highlights")
def enqueue(data: Export, db: Review):
    actor = account(db.info["audit_identity"], coach=True)
    if data.team_id != actor.team_id or data.owner != actor.user_id:
        raise HTTPException(409, STALE)
    items = [item.model_dump() for item in data.items]
    sources = available(db, actor.team_id, [item.film_id for item in data.items])
    previous = db.scalar(owned(actor).where(HighlightJob.id == data.id))
    at = now()
    if previous:
        if previous.items != items:
            raise HTTPException(409, STALE)
        return status(previous, sources, at)
    if blocked(items, sources):
        raise HTTPException(409, STALE)
    # User and team locks are already held. Serialize just the final global
    # capacity check across teams; the unique partial index enforces one active owner.
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(451008)"))
    active = HighlightJob.state.in_(ACTIVE)
    existing = db.scalar(
        select(HighlightJob).where(active, HighlightJob.owner == actor.user_id).with_for_update()
    )
    if existing:
        if existing.team_id != actor.team_id:
            raise HTTPException(409, BUSY)
        approved = available(db, actor.team_id, [entry["film_id"] for entry in existing.items])
        if not (reason := unavailable(existing, approved, at)):
            raise HTTPException(409, BUSY)
        existing.state, existing.reason = "unavailable", reason
        db.flush()
    count = select(func.count()).select_from(HighlightJob)
    if (
        db.scalar(count.where(active)) >= MAX_ACTIVE
        or db.scalar(count.where(HighlightJob.state.in_((*ACTIVE, "ready")))) >= MAX_RETAINED
        or db.scalar(
            count.where(
                HighlightJob.owner == actor.user_id, HighlightJob.created_at > at - LIFETIME
            )
        )
        >= OWNER_LIMIT
    ):
        raise HTTPException(429, "Highlight export limit reached. Try again later.")
    job = HighlightJob(
        id=data.id,
        owner=actor.user_id,
        team_id=actor.team_id,
        items=items,
        created_at=at,
        state="queued",
        attempts=0,
        artifact=str(uuid4()),
    )
    result = status(job, sources, at)
    db.add(job)
    audit(
        db, actor.user_id, "highlight.export", job.id, actor.team_id, details={"count": len(items)}
    )
    commit(db, STALE)
    return result


@router.get("/highlights/{job_id}/video")
def download(
    job_id: str,
    request: Request,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    # Native attachment navigation has no custom headers. Bind it to the
    # current login, owner, active team, current grants and every source again.
    account(actor, coach=True)
    scoped_db(request, actor, db, session_trash=False, verify_session=True)
    job = db.scalar(owned(actor).where(HighlightJob.id == job_id, HighlightJob.state == "ready"))
    if job:
        sources = available(db, actor.team_id, [item["film_id"] for item in job.items])
        if not unavailable(job, sources, now()) and (path := existing_output(job)):
            db.rollback()
            return FileResponse(
                path,
                media_type="video/mp4",
                filename="highlights.mp4",
                headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
            )
    raise HTTPException(404, "Highlight unavailable.")
