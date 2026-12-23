"""Keep club affiliation independent of any admin privileges or film memberships."""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from .account_models import Organization, OrganizationMembership, Team


def registration_scope(db, team_id, organization_id=None):
    """Lock the intended destination before claiming email addresses or tokens."""
    if team_id:
        org_id = db.scalar(
            select(Team.organization_id)
            .where(Team.id == team_id, Team.deleted_at.is_(None))
            .with_for_update(read=True, key_share=True)
        )
        if not org_id or (organization_id and org_id != organization_id):
            raise HTTPException(404, "Team not found in this club.")
        return org_id
    if organization_id and not db.scalar(
        select(Organization.id)
        .where(Organization.id == organization_id)
        .with_for_update(read=True, key_share=True)
    ):
        raise HTTPException(404, "Club not found.")
    return organization_id


def ensure_affiliation(db, organization_id, user_ids):
    """Enroll accounts and audit only new affiliations in the current transaction.

    A code redemption, administrator grant or a team move may hit an existing
    membership. Never replace that membership, a team role or a user's default.
    """
    from .accounts import audit

    if not organization_id or not user_ids:
        return
    actor = db.info["audit_identity"]
    insert = pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    statement = (
        insert(OrganizationMembership)
        .values([{"organization_id": organization_id, "user_id": uid} for uid in sorted(user_ids)])
        .on_conflict_do_nothing()
        .returning(OrganizationMembership.user_id)
    )
    for uid in db.scalars(statement):
        audit(db, actor.user_id, "organization.member.add", uid, organization_id=organization_id)
