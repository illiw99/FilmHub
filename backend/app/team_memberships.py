"""Account team selection, one-use roster codes and scoped membership administration."""

from datetime import timedelta
import secrets
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .account_models import (
    LoginSession,
    Membership,
    OrganizationAdmin,
    Team,
    TeamJoinCode,
    User,
    now,
)
from .accounts import (
    Identity,
    PrivateValidationRoute,
    effective_teams,
    lock_club_grant,
    TeamRole,
    account_mode,
    audit,
    check_locked_session,
    digest,
    identity,
    lock_team_for_reference,
    maintainer,
    member_label,
    preferred_membership,
    profile_identity,
    rate_limit,
    signed_in_identity,
    unexpired,
)
from .db import get_db
from .organization_memberships import ensure_affiliation
from .presentation_models import retire_logins
from .staff_access import invalidate_member

router = APIRouter(dependencies=[Depends(account_mode)], route_class=PrivateValidationRoute)


class Selection(BaseModel, extra="forbid"):
    team_id: str = Field(min_length=1, max_length=36)


class Assignment(BaseModel, extra="forbid"):
    role: TeamRole


class CodeRole(BaseModel, extra="forbid"):
    role: Literal["coach", "player"]


class Join(BaseModel, extra="forbid"):
    token: str = Field(min_length=1, max_length=128)


def lock_team(db, team_id):
    # Serialize roster mutations with each other and with transfers/deletions.
    team = db.scalar(
        select(Team).where(Team.id == team_id, Team.deleted_at.is_(None)).with_for_update()
    )
    if not team:
        raise HTTPException(404, "Team not found.")
    return team


def lock_user(db, user_id):
    user = db.get(User, user_id, populate_existing=True, with_for_update=True)
    if not user:
        raise HTTPException(404, "User not found.")
    return user


def lock_selection(db, request, actor):
    user = lock_user(db, actor.user_id)
    key = check_locked_session(db, request, actor, user)
    session = db.get(LoginSession, key)
    if signed_in_identity(db, user, session.active_team_id).team_id != actor.team_id:
        raise HTTPException(409, "Active team changed. Reload Film Hub.")
    return user, session


def commit_selection(db, user, session, action, team_id):
    audit(db, user.id, action, user.id, team_id)
    db.flush()
    result = profile_identity(signed_in_identity(db, user, session.active_team_id), db)
    db.commit()
    return result


def pin_unset_sessions(db, user_id, team_id):
    # Sessions opened without a team (or before migration) don't yet have a
    # workspace of their own. Pin their effective fallback while the user is
    # locked, without switching any session that already has a selection.
    db.execute(
        update(LoginSession)
        .where(LoginSession.user_id == user_id, LoginSession.active_team_id.is_(None))
        .values(active_team_id=team_id)
    )


def add_membership(db, user, team_id, role):
    existing = preferred_membership(db, user)
    if db.scalar(select(Membership.id).filter_by(user_id=user.id, team_id=team_id)):
        raise HTTPException(409, "This account already belongs to that team.")
    # A preference for a team in Trash remains valid on restoration. Avoid
    # overwriting it as a side effect of assigning another active team.
    if not user.default_team_id or not db.scalar(
        effective_teams(user.id, include_hidden=True).where(Team.id == user.default_team_id)
    ):
        user.default_team_id = existing.team_id if existing else team_id
    pin_unset_sessions(db, user.id, existing.team_id if existing else team_id)
    ensure_affiliation(db, db.get(Team, team_id).organization_id, [user.id])
    member = Membership(id=str(uuid4()), team_id=team_id, user_id=user.id, role=role)
    db.add(member)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Membership changed. Refresh and try again.")
    return member


def select_team(db, request, actor, team_id, *, default):
    if not lock_team_for_reference(db, team_id):
        raise HTTPException(403, "Team membership required.")
    user, session = lock_selection(db, request, actor)
    if not db.scalar(effective_teams(user.id).where(Team.id == team_id)):
        raise HTTPException(403, "Team membership required.")
    if default:
        # Repair any legacy unpinned sessions using the *old* default, not
        # necessarily the team currently open on this device.
        pin_unset_sessions(db, user.id, preferred_membership(db, user).team_id)
        session.active_team_id = actor.team_id
        user.default_team_id = team_id
    else:
        if team_id != actor.team_id:
            retire_logins(db, LoginSession.digest == session.digest)
        session.active_team_id = team_id
    return commit_selection(
        db, user, session, "team.default" if default else "team.switch", team_id
    )


@router.put("/api/me/active-team")
def change_team(
    payload: Selection,
    request: Request,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    return select_team(db, request, actor, payload.team_id, default=False)


@router.put("/api/me/default-team")
def change_default(
    payload: Selection,
    request: Request,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    return select_team(db, request, actor, payload.team_id, default=True)


def manager(actor: Identity = Depends(identity), db: Session = Depends(get_db)):
    if actor.role != "manager" or not actor.team_id:
        raise HTTPException(403, "Club manager access required.")
    team = lock_team(db, actor.team_id)
    if lock_user(db, actor.user_id).disabled:
        raise HTTPException(403, "Club manager access required.")
    lock_club_grant(db, actor, team)
    return actor


@router.post("/api/team/codes", status_code=201)
def create_join_code(
    payload: CodeRole,
    response: Response,
    issuer: Identity = Depends(manager),
    db: Session = Depends(get_db),
):
    rate_limit(("team-codes", issuer.user_id), 100)
    db.execute(
        delete(TeamJoinCode).where(
            TeamJoinCode.issuer_user_id == issuer.user_id, TeamJoinCode.expires_at <= now()
        )
    )
    token = secrets.token_urlsafe(24)
    expires_at = now() + timedelta(hours=24)
    db.add(
        TeamJoinCode(
            digest=digest(token),
            issuer_user_id=issuer.user_id,
            team_id=issuer.team_id,
            role=payload.role,
            expires_at=expires_at,
        )
    )
    audit(
        db,
        issuer.user_id,
        "team.code.issue",
        issuer.team_id,
        issuer.team_id,
        details={"role": payload.role},
    )
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"token": token, "expires_at": expires_at}


@router.post("/api/me/join-team")
def join_team(
    payload: Join,
    request: Request,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    rate_limit(("team-join", actor.user_id), 50)
    key = digest(payload.token.strip())
    invalid = HTTPException(400, "This team code is invalid or expired.")
    team_id = db.scalar(select(TeamJoinCode.team_id).where(TeamJoinCode.digest == key))
    if not team_id:
        raise invalid
    team = lock_team(db, team_id)
    user, session = lock_selection(db, request, actor)
    code = db.scalar(
        select(TeamJoinCode)
        .join(User, User.id == TeamJoinCode.issuer_user_id)
        .join(
            OrganizationAdmin,
            (OrganizationAdmin.user_id == User.id)
            & (OrganizationAdmin.organization_id == team.organization_id),
        )
        .where(
            TeamJoinCode.digest == key,
            TeamJoinCode.team_id == team_id,
            User.disabled.is_(False),
        )
        .with_for_update(of=TeamJoinCode)
    )
    if not code or not unexpired(code.expires_at):
        raise invalid
    if code.issuer_user_id == actor.user_id:
        raise HTTPException(409, "You cannot redeem your own team code.")
    role = code.role
    if db.execute(delete(TeamJoinCode).where(TeamJoinCode.digest == key)).rowcount != 1:
        raise invalid
    # Roll back consumption if the recipient already belongs to the team.
    add_membership(db, user, team_id, role)
    retire_logins(db, LoginSession.digest == session.digest)
    session.active_team_id = team_id
    return commit_selection(db, user, session, "team.join", team_id)


@router.get("/api/team/members")
def roster(issuer: Identity = Depends(identity), db: Session = Depends(get_db)):
    if not issuer.team_id or not issuer.can_coach:
        raise HTTPException(403, "Coach access required.")
    # Never expose credentials, global powers, or other team affiliations.
    return [
        dict(membership_id=member.id, name=member_label(name, member.user_id), role=member.role)
        for member, name in db.execute(
            select(Membership, User.name)
            .join(User)
            .where(Membership.team_id == issuer.team_id)
            .order_by(User.name, Membership.id)
        )
    ]


@router.post("/admin/teams/{team_id}/members/{user_id}", status_code=201)
def assign(
    team_id: str,
    user_id: str,
    payload: Assignment,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    lock_team(db, team_id)
    member = add_membership(db, lock_user(db, user_id), team_id, payload.role)
    audit(db, actor.user_id, "membership.assign", user_id, team_id)
    result = dict(membership_id=member.id)
    db.commit()
    return result


def repair_team_selections(db, users, removed_team_id, *, deleting_team=False):
    """Repair affected sessions without discarding a default waiting in Trash.

    Call after flushing the membership removals, with the affected users locked.
    An explicit preference survives as long as that membership still exists;
    a session losing its team must instead receive a *visible* fallback.
    """
    accounts = {user.id: user for user in users}
    if not accounts:
        return
    valid_defaults = set()
    fallback = {}
    assigned = (
        select(Membership.user_id, Membership.team_id, Team.deleted_at)
        .join(Team)
        .where(Membership.user_id.in_(accounts))
        .order_by(Membership.team_id)
    )
    managed = (
        select(OrganizationAdmin.user_id, Team.id, Team.deleted_at)
        .join(Team, Team.organization_id == OrganizationAdmin.organization_id)
        .where(OrganizationAdmin.user_id.in_(accounts))
        .order_by(Team.id)
    )
    if deleting_team:
        # Cleanup runs while the Team row still exists. Do not select the
        # soon-to-be-deleted team via a club grant.
        managed = managed.where(Team.id != removed_team_id)
    for grants in (assigned, managed):
        for user_id, team_id, deleted_at in db.execute(grants):
            preferred = team_id == accounts[user_id].default_team_id
            if preferred:
                valid_defaults.add(user_id)
            if deleted_at is None and (preferred or user_id not in fallback):
                fallback[user_id] = team_id
    by_destination = {}
    for user_id, user in accounts.items():
        next_team = fallback.get(user_id)
        if user_id not in valid_defaults:
            user.default_team_id = next_team
        by_destination.setdefault(next_team, []).append(user_id)
    for next_team, user_ids in by_destination.items():
        db.execute(
            update(LoginSession)
            .where(
                LoginSession.user_id.in_(user_ids), LoginSession.active_team_id == removed_team_id
            )
            .values(active_team_id=next_team)
        )


def edit_membership(db, team_id, membership_id, role):
    user_id = db.scalar(select(Membership.user_id).filter_by(id=membership_id, team_id=team_id))
    if not user_id:
        raise HTTPException(404, "Membership not found.")
    user = lock_user(db, user_id)
    member = db.scalar(
        select(Membership)
        .filter_by(id=membership_id, team_id=team_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not member:
        raise HTTPException(404, "Membership not found.")
    if role != member.role:
        invalidate_member(db, member)
    if role:
        member.role = role
    else:
        db.delete(member)
        db.flush()
        # A roster change does not revoke a club manager's film access.
        if not db.scalar(effective_teams(user.id).where(Team.id == team_id)):
            repair_team_selections(db, [user], team_id)
    db.commit()
    return {"ok": True}


@router.patch("/admin/teams/{team_id}/memberships/{membership_id}")
def admin_role(
    team_id: str,
    membership_id: str,
    payload: Assignment,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    lock_team(db, team_id)
    return edit_membership(db, team_id, membership_id, payload.role)


@router.delete("/admin/teams/{team_id}/memberships/{membership_id}")
def admin_remove(
    team_id: str,
    membership_id: str,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    lock_team(db, team_id)
    return edit_membership(db, team_id, membership_id, None)


@router.patch("/api/team/members/{membership_id}")
def team_role(
    membership_id: str,
    payload: CodeRole,
    issuer: Identity = Depends(manager),
    db: Session = Depends(get_db),
):
    return edit_membership(db, issuer.team_id, membership_id, payload.role)


@router.delete("/api/team/members/{membership_id}")
def team_remove(
    membership_id: str, issuer: Identity = Depends(manager), db: Session = Depends(get_db)
):
    return edit_membership(db, issuer.team_id, membership_id, None)
