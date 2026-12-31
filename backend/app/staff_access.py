"""Session assignments restrict a player membership until a manager restores it."""

from typing import Literal

from pydantic import BaseModel
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from .account_models import (
    LoginSession,
    Membership,
    OrganizationAdmin,
    PersonalDesk,
    StaffGame,
    Team,
)
from .highlight_models import retire_exports
from .desk_history import forget_last
from .models import Film, Game, TeachingItem
from .presentation_models import retire_items, retire_logins


class StaffAccess(BaseModel):
    mode: Literal["upload", "analyst"]
    game_ids: list[str]
    revision: int


def active_assignments(team_id):
    # Recheck both parent records even if a session has changed teams or gone to Trash.
    return (
        select(StaffGame.membership_id, StaffGame.game_id)
        .join(Game, Game.id == StaffGame.game_id)
        .join(Membership, Membership.id == StaffGame.membership_id)
        .where(
            Membership.team_id == team_id,
            Game.team_id == team_id,
            Game.deleted_at.is_(None),
        )
        .order_by(StaffGame.game_id)
    )


def staff_access(db: Session, access) -> StaffAccess | None:
    if not access or access.role != "player" or access.staff_mode == "member":
        return None
    assignments = active_assignments(access.team_id).where(
        StaffGame.membership_id == access.membership_id
    )
    return StaffAccess(
        mode=access.staff_mode,
        game_ids=[row.game_id for row in db.execute(assignments)],
        revision=access.staff_revision,
    )


def invalidate_member(db: Session, member: Membership):
    # Keep restricted mode with zero assignments on demotion or team transfer.
    # Clearing the mode would silently restore full access.
    forget_last(db, PersonalDesk.team_id == member.team_id, PersonalDesk.owner == member.user_id)
    if member.role == "coach":
        managed = select(OrganizationAdmin.organization_id).where(
            OrganizationAdmin.user_id == member.user_id
        )
        retire_exports(
            db,
            member.user_id,
            select(Team.id).where(Team.id == member.team_id, Team.organization_id.not_in(managed)),
        )
    retire_logins(
        db, LoginSession.user_id == member.user_id, LoginSession.active_team_id == member.team_id
    )
    if member.staff_mode != "member":
        db.execute(delete(StaffGame).where(StaffGame.membership_id == member.id))
    member.staff_revision += 1


def revoke_assignments(db: Session, team_id: str, game_id: str | None = None):
    # The caller already owns an exclusive team lock. Do not copy or reinstate
    # authority on a moved, trashed or subsequently restored session.
    members = select(Membership.id).where(Membership.team_id == team_id)
    revoke = delete(StaffGame).where(StaffGame.membership_id.in_(members))
    if game_id is not None:
        revoke = revoke.where(StaffGame.game_id == game_id)
        films = select(Film.id).where(Film.team_id == team_id, Film.game_id == game_id)
        forget_last(db, PersonalDesk.team_id == team_id, PersonalDesk.last.in_(films))
        retire_items(db, select(TeachingItem.id).where(TeachingItem.film_id.in_(films)))
    else:
        forget_last(db, PersonalDesk.team_id == team_id)
        retire_logins(db, LoginSession.active_team_id == team_id)
    affected = set(db.scalars(revoke.returning(StaffGame.membership_id)))
    if affected:
        db.execute(
            update(Membership)
            .where(Membership.id.in_(affected))
            .values(staff_revision=Membership.staff_revision + 1)
        )
