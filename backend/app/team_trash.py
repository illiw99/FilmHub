"""Retained teams keep their library, roles and login choices until expiry."""

from datetime import timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import delete, select, update

from .account_models import AccountToken, LoginSession, Membership, Team, TeamJoinCode, User, now
from .accounts import audit
from .team_memberships import repair_team_selections
from .models import TEAM_CONTENT, Film
from .highlight_models import revoke_highlights
from .staff_access import revoke_assignments

RETENTION = timedelta(days=30)


def deleted_utc(team):
    # SQLite returns naive values even for timezone-aware columns.
    value = team.deleted_at
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


def retention_dates(team):
    deleted = deleted_utc(team)
    return {"deleted_at": deleted.isoformat(), "purge_at": (deleted + RETENTION).isoformat()}


def change_retention(db, actor, org_id, team_id, *, restore):
    team = db.scalar(select(Team).filter_by(id=team_id, organization_id=org_id).with_for_update())
    if not team:
        raise HTTPException(404, "Team not found in this club.")
    timestamp = now()
    if restore:
        if team.deleted_at is None:
            raise HTTPException(409, "This team is already active.")
        if team.purge_started_at is not None or timestamp >= deleted_utc(team) + RETENTION:
            raise HTTPException(410, "The 30-day restore period has expired.")
        dates = retention_dates(team)
        team.deleted_at = None
    else:
        if team.deleted_at is not None:
            raise HTTPException(409, "This team is already in Trash.")
        team.deleted_at = timestamp
        revoke_highlights(db, team.id)
        revoke_assignments(db, team.id)
        dates = retention_dates(team)
        # Revoke invitations rather than handing out film rights on a later
        # restore. Do not touch unrelated club invitations or account recovery.
        db.execute(
            update(AccountToken)
            .where(
                AccountToken.team_id == team.id,
                AccountToken.kind == "invite",
                AccountToken.used.is_(False),
            )
            .values(used=True)
        )
        db.execute(delete(TeamJoinCode).where(TeamJoinCode.team_id == team.id))
    audit(
        db,
        actor.user_id,
        "team.restore" if restore else "team.trash",
        team.id,
        team.id,
        organization_id=org_id,
        details={"title": team.name, **dates},
    )
    return team


def detach_members(db, team_id):
    # Keep both the account and its club directory entry. Repoint affected
    # login sessions only; other devices keep the team they were using.
    users = db.scalars(
        select(User)
        .where(
            (User.default_team_id == team_id)
            | User.id.in_(select(LoginSession.user_id).filter_by(active_team_id=team_id))
            | User.id.in_(select(Membership.user_id).filter_by(team_id=team_id))
        )
        .order_by(User.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()
    members = db.scalars(select(Membership).filter_by(team_id=team_id).with_for_update()).all()
    db.execute(delete(TeamJoinCode).where(TeamJoinCode.team_id == team_id))
    db.execute(
        delete(AccountToken).where(AccountToken.team_id == team_id, AccountToken.kind == "invite")
    )
    db.execute(update(AccountToken).where(AccountToken.team_id == team_id).values(team_id=None))
    for member in members:
        db.delete(member)
    db.flush()
    repair_team_selections(db, users, team_id, deleting_team=True)


def expired_team(db, blocked):
    """Claim the next expired team unless a conversion still owns its media."""
    return db.scalar(
        select(Team)
        .where(
            Team.deleted_at.is_not(None),
            (Team.deleted_at <= now() - RETENTION) | Team.purge_started_at.is_not(None),
            Team.id.not_in(blocked),
            ~select(Film.id).where(Film.team_id == Team.id, Film.status == "processing").exists(),
        )
        .order_by(Team.deleted_at, Team.id)
        .limit(1)
        .with_for_update(skip_locked=True)
    )


def finish_purge(db, team):
    """Only invoked after the worker has durably removed every owned film."""
    for model in TEAM_CONTENT:
        if model is Film:
            continue
        db.execute(delete(model).where(model.team_id == team.id))
    detach_members(db, team.id)
    audit(
        db,
        "system:worker",
        "team.purge",
        team.id,
        team.id,
        organization_id=team.organization_id,
        actor_name="worker",
        details={"title": team.name, **retention_dates(team)},
    )
    db.delete(team)
