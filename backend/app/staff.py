"""Manager-controlled session assignments and export authorization."""

from collections import defaultdict
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .account_models import Membership, OrganizationAdmin, PersonalDesk, StaffGame, Team, User
from .accounts import Identity, audit
from .db import get_db as raw_db
from .desk_history import forget_last
from .models import Film, Game
from .staff_access import active_assignments
from .team_access import get_db
from .team_memberships import lock_selection, manager

router = APIRouter(prefix="/api")
Identifier = Annotated[str, Field(min_length=1, max_length=36, pattern=r"^[^\x00-\x1f\x7f]+$")]


class Grant(BaseModel, extra="forbid"):
    mode: Literal["member", "upload", "analyst"]
    game_ids: list[Identifier] = Field(max_length=1000)
    revision: int = Field(strict=True, ge=0)

    @model_validator(mode="after")
    def check_assignments(self):
        if self.mode == "member" and self.game_ids:
            raise ValueError("Ordinary members do not have session assignments.")
        if len(set(self.game_ids)) != len(self.game_ids):
            raise ValueError("Each session can only be assigned once.")
        return self


class GrantOut(Grant):
    membership_id: str


def eligible(team_id):
    return (
        select(Membership)
        .join(Team, Team.id == Membership.team_id)
        .join(User, User.id == Membership.user_id)
        .where(
            Membership.team_id == team_id,
            Membership.role == "player",
            User.disabled.is_(False),
            ~select(OrganizationAdmin.user_id)
            .where(
                OrganizationAdmin.organization_id == Team.organization_id,
                OrganizationAdmin.user_id == Membership.user_id,
            )
            .exists(),
        )
    )


@router.get("/staff", response_model=list[GrantOut])
def grants(
    request: Request,
    response: Response,
    actor: Identity = Depends(manager),
    db: Session = Depends(raw_db),
):
    lock_selection(db, request, actor)
    response.headers["Cache-Control"] = "private, no-store"
    sessions = defaultdict(list)
    for member_id, game_id in db.execute(active_assignments(actor.team_id)):
        sessions[member_id].append(game_id)
    return [
        GrantOut(
            membership_id=member.id,
            mode=member.staff_mode,
            revision=member.staff_revision,
            game_ids=sessions[member.id],
        )
        for member in db.scalars(eligible(actor.team_id).order_by(Membership.id))
    ]


@router.put("/staff/{membership_id}", response_model=GrantOut)
def set_grant(
    membership_id: Identifier,
    payload: Grant,
    request: Request,
    actor: Identity = Depends(manager),
    db: Session = Depends(raw_db),
):
    # manager() holds the team lock before checking its club grant. This excludes
    # writers and session transfers until the assignment and audit have committed.
    lock_selection(db, request, actor)
    member = db.scalar(eligible(actor.team_id).where(Membership.id == membership_id))
    if not member:
        raise HTTPException(404, "Eligible membership not found.")
    if member.staff_revision != payload.revision:
        raise HTTPException(409, "Staff access changed. Refresh and try again.")
    if payload.game_ids:
        found = db.scalars(
            select(Game.id).where(
                Game.team_id == actor.team_id,
                Game.deleted_at.is_(None),
                Game.id.in_(payload.game_ids),
            )
        ).all()
        if len(found) != len(payload.game_ids):
            raise HTTPException(404, "Session not found.")

    current = set(db.scalars(select(StaffGame.game_id).filter_by(membership_id=member.id)))
    wanted = set(payload.game_ids)
    if current != wanted or payload.mode != member.staff_mode:
        forget_last(db, PersonalDesk.team_id == actor.team_id, PersonalDesk.owner == member.user_id)
        if current - wanted:
            db.execute(
                delete(StaffGame).where(
                    StaffGame.membership_id == member.id, StaffGame.game_id.in_(current - wanted)
                )
            )
        db.add_all(StaffGame(membership_id=member.id, game_id=key) for key in wanted - current)
        audit(
            db,
            actor.user_id,
            "membership.staff",
            member.id,
            actor.team_id,
            actor_name=actor.username,
            details={
                "changes": {
                    "mode": {"before": member.staff_mode, "after": payload.mode},
                    "game_ids": {"before": sorted(current), "after": sorted(wanted)},
                }
            },
        )
        member.staff_mode = payload.mode
        member.staff_revision += 1
    result = GrantOut(
        membership_id=member.id,
        mode=member.staff_mode,
        game_ids=sorted(wanted),
        revision=member.staff_revision,
    )
    db.commit()
    return result


class ExportCheck(BaseModel, extra="forbid"):
    film_ids: list[Identifier] = Field(default_factory=list, max_length=10000)
    game_ids: list[Identifier] = Field(default_factory=list, max_length=10000)

    @model_validator(mode="after")
    def has_selection(self):
        if not (self.film_ids or self.game_ids):
            raise ValueError("Select at least one film or session.")
        return self


@router.post("/exports/check", status_code=204)
def check_export(payload: ExportCheck, db: Session = Depends(get_db)):
    games = set(payload.game_ids)
    if games and len(db.scalars(select(Game.id).where(Game.id.in_(games))).all()) != len(games):
        raise HTTPException(404, "The selected session is unavailable.")
    ids = set(payload.film_ids)
    if ids:
        found = db.scalars(select(Film.id).where(Film.id.in_(ids), Film.status != "deleting")).all()
        if len(found) != len(ids):
            raise HTTPException(404, "The selected film is unavailable.")
