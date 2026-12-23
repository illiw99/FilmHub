"""Platform provisioning and club administration, separate from film access."""

from collections import defaultdict
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .account_models import (
    INITIAL_ORGANIZATION,
    AccountToken,
    Membership,
    Organization,
    OrganizationAdmin,
    Team,
    TeamJoinCode,
    User,
    now,
)
from .accounts import (
    Identity,
    Invite,
    PrivateValidationRoute,
    account_mode,
    audit,
    audit_history,
    deliver,
    identity,
    invite_out,
    lock_registration_emails,
    maintainer,
    token_link,
)
from .avatars import read_photo
from .db import get_db
from .team_memberships import (
    Assignment,
    add_membership,
    edit_membership,
    lock_team,
    lock_user,
    manager,
)

router = APIRouter(dependencies=[Depends(account_mode)], route_class=PrivateValidationRoute)
clubs = APIRouter(prefix="/api/organizations/{org_id}", route_class=PrivateValidationRoute)


class BrandFields(BaseModel, extra="forbid"):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")

    @field_validator("name", mode="before")
    @classmethod
    def trim(cls, name):
        if not isinstance(name, str) or any(ord(char) < 32 for char in name):
            raise ValueError("Invalid name.")
        return name.strip()

    @model_validator(mode="after")
    def require_changes(self):
        if not self.model_fields_set:
            raise ValueError("Provide at least one field.")
        return self


class NewBrand(BrandFields):
    name: str = Field(min_length=1, max_length=120)


class PlatformTeam(NewBrand):
    organization_id: str = Field(default=INITIAL_ORGANIZATION, min_length=1, max_length=36)


class TeamChange(BrandFields):
    organization_id: str | None = Field(default=None, min_length=1, max_length=36)

    @field_validator("organization_id")
    @classmethod
    def require_id(cls, value):
        if value is None:
            raise ValueError("Choose an organization.")
        return value


class ClubInvite(Invite, extra="forbid"):
    team_id: str = Field(min_length=1, max_length=36)


def brand(item):
    result = dict(id=item.id, name=item.name, color=item.color, logo_version=item.logo_version)
    if isinstance(item, Team):
        result["organization_id"] = item.organization_id
    return result


def organization(db, org_id, *, write=False):
    org = db.scalar(select(Organization).filter_by(id=org_id).with_for_update(read=not write))
    if not org:
        raise HTTPException(404, "Organization not found.")
    return org


def is_admin(db, actor, org_id):
    return actor.is_maintainer or db.get(OrganizationAdmin, (org_id, actor.user_id)) is not None


def require_admin(db, actor, org_id, *, write=False):
    # Delegation changes lock the same parent exclusively until commit.
    org = organization(db, org_id, write=write)
    if not is_admin(db, actor, org_id):
        raise HTTPException(403, "Organization administrator access required.")
    return org


def club_admin(org_id: str, actor: Identity = Depends(identity), db: Session = Depends(get_db)):
    require_admin(db, actor, org_id)
    return actor


def scoped_team(db, org_id, team_id):
    team = lock_team(db, team_id)
    if team.organization_id != org_id:
        raise HTTPException(404, "Team not found in this organization.")
    return team


def creation_details(item):
    changes = {"name": {"before": None, "after": item.name}}
    if item.color:
        changes["color"] = {"before": None, "after": item.color}
    return {"changes": changes}


def save_brand(db, actor, item, payload):
    fields = payload.model_dump(exclude_unset=True, exclude={"organization_id"})
    changes = {}
    for key, value in fields.items():
        previous = getattr(item, key)
        if previous != value:
            changes[key] = {"before": previous, "after": value}
            setattr(item, key, value)
    if changes:
        if isinstance(item, Team):
            audit(
                db,
                actor.user_id,
                "team.rename" if "name" in changes else "team.brand",
                item.id,
                item.id,
                organization_id=item.organization_id,
                details={"changes": changes},
            )
        else:
            audit(
                db,
                actor.user_id,
                "organization.update",
                item.id,
                organization_id=item.id,
                details={"changes": changes},
            )
    result = brand(item)
    db.commit()
    return result


@router.get("/admin/organizations")
def list_organizations(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    admins = defaultdict(list)
    for grant in db.scalars(select(OrganizationAdmin).order_by(OrganizationAdmin.user_id)):
        admins[grant.organization_id].append(grant.user_id)
    return [
        {**brand(item), "admin_ids": admins[item.id]}
        for item in db.scalars(select(Organization).order_by(Organization.name, Organization.id))
    ]


@router.post("/admin/organizations", status_code=201)
def create_organization(
    payload: NewBrand, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    org = Organization(id=str(uuid4()), name=payload.name, color=payload.color)
    db.add(org)
    audit(
        db,
        actor.user_id,
        "organization.create",
        org.id,
        organization_id=org.id,
        details=creation_details(org),
    )
    result = {**brand(org), "admin_ids": []}
    db.commit()
    return result


@router.put("/admin/organizations/{org_id}/admins/{user_id}")
def grant(
    org_id: str, user_id: str, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    organization(db, org_id, write=True)
    if lock_user(db, user_id).disabled:
        raise HTTPException(409, "Enable the account before granting access.")
    if not db.get(OrganizationAdmin, (org_id, user_id)):
        db.add(OrganizationAdmin(organization_id=org_id, user_id=user_id))
        audit(db, actor.user_id, "organization.admin.grant", user_id, organization_id=org_id)
    db.commit()
    return {"ok": True}


@router.delete("/admin/organizations/{org_id}/admins/{user_id}")
def revoke(
    org_id: str, user_id: str, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    organization(db, org_id, write=True)
    grant = db.get(OrganizationAdmin, (org_id, user_id))
    if grant:
        db.delete(grant)
        audit(db, actor.user_id, "organization.admin.revoke", user_id, organization_id=org_id)
    db.commit()
    return {"ok": True}


@router.get("/admin/teams")
def list_teams(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    return [brand(t) for t in db.scalars(select(Team).order_by(Team.name, Team.id))]


def create_team(db, actor, org_id, payload):
    team = Team(id=str(uuid4()), name=payload.name, color=payload.color, organization_id=org_id)
    db.add(team)
    audit(
        db,
        actor.user_id,
        "team.create",
        team.id,
        team.id,
        organization_id=org_id,
        details=creation_details(team),
    )
    result = brand(team)
    db.commit()
    return result


@router.post("/admin/teams", status_code=201)
def provision_team(
    payload: PlatformTeam, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    organization(db, payload.organization_id)
    return create_team(db, actor, payload.organization_id, payload)


@router.patch("/admin/teams/{team_id}")
def change_team(
    team_id: str,
    payload: TeamChange,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    if payload.organization_id:
        organization(db, payload.organization_id)
    team = lock_team(db, team_id)
    if payload.organization_id and payload.organization_id != team.organization_id:
        # Even old accepted invitation records contain personal contact data.
        # Neither credentials nor their email addresses follow a club transfer.
        db.execute(
            delete(AccountToken).where(
                AccountToken.team_id == team_id, AccountToken.kind == "invite"
            )
        )
        db.execute(
            delete(TeamJoinCode).where(
                TeamJoinCode.issuer_id.in_(select(Membership.id).filter_by(team_id=team_id))
            )
        )
        audit(
            db,
            actor.user_id,
            "organization.team.depart",
            team.id,
            team.id,
            organization_id=team.organization_id,
        )
        team.organization_id = payload.organization_id
        audit(
            db,
            actor.user_id,
            "organization.team.arrive",
            team.id,
            team.id,
            organization_id=team.organization_id,
        )
    return save_brand(db, actor, team, payload)


@router.patch("/api/team/settings")
def manager_settings(
    payload: BrandFields,
    issuer: Membership = Depends(manager),
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    return save_brand(db, actor, db.get(Team, issuer.team_id), payload)


@clubs.get("")
def directory(org_id: str, actor: Identity = Depends(club_admin), db: Session = Depends(get_db)):
    org = db.get(Organization, org_id)
    teams = db.scalars(
        select(Team).filter_by(organization_id=org_id).order_by(Team.name, Team.id)
    ).all()
    # Restrict every query at the database, including when a team moves between reads.
    members = {}
    fields = (User.id, User.name, User.disabled)
    for user in db.execute(
        select(*fields).join(OrganizationAdmin).where(OrganizationAdmin.organization_id == org_id)
    ):
        members[user.id] = dict(
            id=user.id, name=user.name, is_admin=True, disabled=user.disabled, memberships=[]
        )
    for user in db.execute(
        select(*fields, Membership.id.label("membership_id"), Membership.team_id, Membership.role)
        .select_from(Membership)
        .join(User)
        .join(Team, Team.id == Membership.team_id)
        .where(Team.organization_id == org_id)
        .order_by(Membership.team_id)
    ):
        entry = members.setdefault(
            user.id,
            dict(
                id=user.id, name=user.name, is_admin=False, disabled=user.disabled, memberships=[]
            ),
        )
        entry["memberships"].append(
            dict(team_id=user.team_id, membership_id=user.membership_id, role=user.role)
        )
    invitations = db.scalars(
        select(AccountToken)
        .join(Team)
        .where(
            Team.organization_id == org_id,
            AccountToken.kind == "invite",
            AccountToken.used.is_(False),
            AccountToken.expires_at > now(),
        )
        .order_by(AccountToken.expires_at.desc())
    ).all()
    return {
        **brand(org),
        "teams": [brand(t) for t in teams],
        "members": sorted(
            members.values(), key=lambda entry: (entry["name"].casefold(), entry["id"])
        ),
        "invitations": [invite_out(item) for item in invitations],
    }


@clubs.patch("")
def update_organization(
    org_id: str,
    payload: BrandFields,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    org = require_admin(db, actor, org_id, write=True)
    return save_brand(db, actor, org, payload)


@clubs.post("/teams", status_code=201)
def create_club_team(
    org_id: str,
    payload: NewBrand,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    return create_team(db, actor, org_id, payload)


@clubs.patch("/teams/{team_id}")
def update_team(
    org_id: str,
    team_id: str,
    payload: BrandFields,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    return save_brand(db, actor, scoped_team(db, org_id, team_id), payload)


@clubs.post("/teams/{team_id}/members/{user_id}", status_code=201)
def assign(
    org_id: str,
    team_id: str,
    user_id: str,
    payload: Assignment,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    scoped_team(db, org_id, team_id)
    # Serialize with concurrent role changes/removals before checking affiliation.
    user = db.get(User, user_id, populate_existing=True, with_for_update=True)
    if not user:
        raise HTTPException(404, "Member not found in this organization.")
    if not actor.is_maintainer:
        if actor.user_id == user_id:
            raise HTTPException(403, "Ask another administrator to assign your own role.")
        # Do not expose a site-wide account directory to a club.
        found = db.scalar(
            select(Membership.id)
            .join(Team)
            .where(Membership.user_id == user_id, Team.organization_id == org_id)
            .limit(1)
        )
        if not found and not db.get(OrganizationAdmin, (org_id, user_id)):
            raise HTTPException(404, "Member not found in this organization.")
    member = add_membership(db, user, team_id, payload.role)
    audit(db, actor.user_id, "membership.assign", user_id, team_id)
    result = {"membership_id": member.id}
    db.commit()
    return result


@clubs.patch("/teams/{team_id}/memberships/{membership_id}")
def role(
    org_id: str,
    team_id: str,
    membership_id: str,
    payload: Assignment,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    scoped_team(db, org_id, team_id)
    return edit_membership(
        db,
        team_id,
        membership_id,
        payload.role,
        restricted_actor=None if actor.is_maintainer else actor.user_id,
    )


@clubs.delete("/teams/{team_id}/memberships/{membership_id}")
def remove(
    org_id: str,
    team_id: str,
    membership_id: str,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    scoped_team(db, org_id, team_id)
    return edit_membership(
        db,
        team_id,
        membership_id,
        None,
        restricted_actor=None if actor.is_maintainer else actor.user_id,
    )


@clubs.post("/invitations", status_code=201)
def invite(
    org_id: str,
    payload: ClubInvite,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    scoped_team(db, org_id, payload.team_id)
    lock_registration_emails(db, payload.email)
    if db.scalar(select(User.id).filter_by(email=payload.email)):
        raise HTTPException(409, "Unable to issue invitation. Contact a maintainer.")
    token, link = token_link(
        db, payload.email, "invite", payload.role, payload.team_id, scoped_invites=True
    )
    audit(db, actor.user_id, "invitation.issue", token.id, payload.team_id)
    db.commit()
    return {
        **invite_out(token),
        "link": link,
        "delivered": deliver(payload.email, link, "Team invitation"),
    }


@clubs.delete("/invitations/{token_id}")
def cancel(
    org_id: str, token_id: str, actor: Identity = Depends(club_admin), db: Session = Depends(get_db)
):
    team_id = db.scalar(
        select(AccountToken.team_id)
        .join(Team)
        .where(
            Team.organization_id == org_id,
            AccountToken.id == token_id,
            AccountToken.kind == "invite",
        )
    )
    if not team_id:
        raise HTTPException(404, "Invitation not found.")
    scoped_team(db, org_id, team_id)
    token = db.get(AccountToken, token_id, with_for_update=True)
    if not token or token.team_id != team_id or token.kind != "invite":
        raise HTTPException(404, "Invitation not found.")
    if not token.used:
        token.used = True
        audit(db, actor.user_id, "invitation.cancel", token.id, token.team_id)
    db.commit()
    return {"ok": True}


@clubs.get("/audit")
def history(org_id: str, actor: Identity = Depends(club_admin), db: Session = Depends(get_db)):
    return audit_history(db, org_id, scoped=True)


def logo_access(db, actor, org_id, request, *, write=False):
    team_id = request.path_params.get("team_id")
    org = organization(db, org_id, write=write and not team_id)
    admin = is_admin(db, actor, org_id)
    if team_id:
        item = scoped_team(db, org_id, team_id) if write else db.get(Team, team_id)
        if not item or item.organization_id != org_id:
            raise HTTPException(404, "Team not found.")
        role = db.scalar(select(Membership.role).filter_by(team_id=team_id, user_id=actor.user_id))
        if admin or (role == "manager" and actor.team_id == team_id) or (not write and role):
            return item
    elif admin or (
        not write
        and db.scalar(
            select(Membership.id)
            .join(Team)
            .where(Team.organization_id == org_id, Membership.user_id == actor.user_id)
            .limit(1)
        )
    ):
        return org
    raise HTTPException(403, "Logo access denied.")


def change_logo(db, actor, item, image):
    if image is None and not item.logo_version:
        return {"logo_version": None}
    item.logo = image
    item.logo_version = str(uuid4()) if image else None
    team = isinstance(item, Team)
    action = ("team" if team else "organization") + (".logo.update" if image else ".logo.remove")
    audit(
        db,
        actor.user_id,
        action,
        item.id,
        item.id if team else None,
        organization_id=item.organization_id if team else item.id,
    )
    result = {"logo_version": item.logo_version}
    db.commit()
    return result


@clubs.get("/logo")
@clubs.get("/teams/{team_id}/logo")
def get_logo(
    org_id: str,
    request: Request,
    v: str | None = None,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    item = logo_access(db, actor, org_id, request)
    if not item.logo_version or (v is not None and v != item.logo_version):
        raise HTTPException(404, "Logo not found.")
    return Response(
        content=item.logo,
        media_type="image/png",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@clubs.put("/logo")
@clubs.put("/teams/{team_id}/logo")
def upload_logo(
    org_id: str,
    request: Request,
    actor: Identity = Depends(identity),
    image: bytes = Depends(read_photo),
    db: Session = Depends(get_db),
):
    return change_logo(db, actor, logo_access(db, actor, org_id, request, write=True), image)


@clubs.delete("/logo")
@clubs.delete("/teams/{team_id}/logo")
def delete_logo(
    org_id: str,
    request: Request,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    return change_logo(db, actor, logo_access(db, actor, org_id, request, write=True), None)


router.include_router(clubs)
