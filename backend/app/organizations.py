"""Platform provisioning and club-wide manager administration."""

from collections import defaultdict
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, select, func, update
from sqlalchemy.orm import Session

from .account_models import (
    AccountToken,
    Membership,
    Organization,
    OrganizationAdmin,
    OrganizationMembership,
    PersonalDesk,
    LoginSession,
    Team,
    TeamJoinCode,
    User,
    now,
)
from .accounts import (
    Identity,
    signed_in_identity,
    COOKIE,
    digest,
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
    member_label,
    preferred_membership,
    token_link,
)
from .avatars import read_logo
from .db import get_db
from .desk_history import forget_last
from .organization_memberships import ensure_affiliation
from .presentation_models import retire_logins
from .highlight_models import retire_exports, revoke_highlights
from .staff_access import revoke_assignments
from .team_trash import detach_members, retention_dates, change_retention
from .models import TEAM_CONTENT
from .team_memberships import (
    Assignment,
    add_membership,
    edit_membership,
    lock_team,
    lock_user,
    manager,
    pin_unset_sessions,
    repair_team_selections,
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
    organization_id: str | None = Field(default=None, min_length=1, max_length=36)


class TeamSettings(BrandFields):
    members_can_edit_stats: bool = Field(default=False, strict=True)


class TeamChange(TeamSettings):
    organization_id: str | None = Field(default=None, min_length=1, max_length=36)

    @field_validator("organization_id")
    @classmethod
    def require_id(cls, value):
        if value is None:
            raise ValueError("Choose a club.")
        return value


class ClubInvite(Invite, extra="forbid"):
    pass


def brand(item):
    result = dict(id=item.id, name=item.name, color=item.color, logo_version=item.logo_version)
    if isinstance(item, Team):
        result["organization_id"] = item.organization_id
        result["members_can_edit_stats"] = bool(item.members_can_edit_stats)
    return result


def organization(db, org_id, *, write=False):
    org = db.scalar(select(Organization).filter_by(id=org_id).with_for_update(read=not write))
    if not org:
        raise HTTPException(404, "Club not found.")
    return org


def is_admin(db, actor, org_id):
    return actor.is_maintainer or db.get(OrganizationAdmin, (org_id, actor.user_id)) is not None


def require_admin(db, actor, org_id, *, write=False):
    # Delegation changes lock the same parent exclusively until commit.
    org = organization(db, org_id, write=write)
    if not is_admin(db, actor, org_id):
        raise HTTPException(403, "Club administrator access required.")
    return org


def club_admin(org_id: str, actor: Identity = Depends(identity), db: Session = Depends(get_db)):
    require_admin(db, actor, org_id)
    return actor


def scoped_team(db, org_id, team_id):
    team = lock_team(db, team_id)
    if team.organization_id != org_id:
        raise HTTPException(404, "Team not found in this club.")
    return team


def creation_details(item):
    changes = {"name": {"before": None, "after": item.name}}
    if item.color:
        changes["color"] = {"before": None, "after": item.color}
    return {"changes": changes}


def save_brand(db, actor, item, payload, *, request=None):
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
    if request:
        report_selection(db, actor, request, result)
    db.commit()
    return result


@router.get("/admin/organizations")
def list_organizations(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    admins = defaultdict(list)
    for grant in db.scalars(select(OrganizationAdmin).order_by(OrganizationAdmin.user_id)):
        admins[grant.organization_id].append(grant.user_id)
    counts = dict(
        db.execute(
            select(Team.organization_id, func.count())
            .where(Team.deleted_at.is_not(None))
            .group_by(Team.organization_id)
        ).all()
    )
    return [
        {**brand(item), "admin_ids": admins[item.id], "trashed_team_count": counts.get(item.id, 0)}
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
    result = {**brand(org), "admin_ids": [], "trashed_team_count": 0}
    db.commit()
    return result


def lock_delegation(db, org_id):
    # FOR NO KEY UPDATE serializes delegation changes with other club admins
    # (FOR SHARE) without blocking a foreign-key check on the parent. A
    # manager already holding the grant may still be enrolling a new member
    # or issuing an invitation when a maintainer starts revoking that grant.
    if not db.scalar(
        select(Organization.id).where(Organization.id == org_id).with_for_update(key_share=True)
    ):
        raise HTTPException(404, "Club not found.")


@router.put("/admin/organizations/{org_id}/admins/{user_id}")
def grant(
    org_id: str,
    user_id: str,
    request: Request,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    lock_delegation(db, org_id)
    user = lock_user(db, user_id)
    if user.disabled:
        raise HTTPException(409, "Enable the account before granting access.")
    ensure_affiliation(db, org_id, [user_id])
    if not db.get(OrganizationAdmin, (org_id, user_id)):
        club_teams = select(Team.id).where(Team.organization_id == org_id)
        retire_logins(
            db, LoginSession.user_id == user_id, LoginSession.active_team_id.in_(club_teams)
        )
        db.add(OrganizationAdmin(organization_id=org_id, user_id=user_id))
        db.flush()
        selected = preferred_membership(db, user)
        if selected:
            pin_unset_sessions(db, user_id, selected.team_id)
        audit(db, actor.user_id, "organization.admin.grant", user_id, organization_id=org_id)
    result = {"ok": True}
    if user_id == actor.user_id:
        report_selection(db, actor, request, result)
    db.commit()
    return result


@router.delete("/admin/organizations/{org_id}/admins/{user_id}")
def revoke(
    org_id: str,
    user_id: str,
    request: Request,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    lock_delegation(db, org_id)
    grant = db.get(OrganizationAdmin, (org_id, user_id))
    if grant:
        user = lock_user(db, user_id)
        db.delete(grant)
        db.flush()
        club_teams = select(Team.id).where(Team.organization_id == org_id)
        coached = select(Membership.team_id).filter_by(user_id=user_id, role="coach")
        retire_exports(db, user_id, club_teams.where(Team.id.not_in(coached)))
        retire_logins(
            db, LoginSession.user_id == user_id, LoginSession.active_team_id.in_(club_teams)
        )
        forget_last(db, PersonalDesk.owner == user_id, PersonalDesk.team_id.in_(club_teams))
        db.execute(
            delete(TeamJoinCode).where(
                TeamJoinCode.issuer_user_id == user_id, TeamJoinCode.team_id.in_(club_teams)
            )
        )
        # Only reset sessions and preferences that relied on this grant.
        lost = set(
            db.scalars(
                club_teams.where(
                    ~Team.id.in_(select(Membership.team_id).filter_by(user_id=user_id))
                )
            )
        )
        if lost:
            fallback = preferred_membership(db, user)
            next_id = fallback.team_id if fallback else None
            if user.default_team_id in lost:
                user.default_team_id = next_id
            db.execute(
                update(LoginSession)
                .where(LoginSession.user_id == user_id, LoginSession.active_team_id.in_(lost))
                .values(active_team_id=next_id)
            )
        audit(db, actor.user_id, "organization.admin.revoke", user_id, organization_id=org_id)
    result = {"ok": True}
    if user_id == actor.user_id:
        report_selection(db, actor, request, result)
    db.commit()
    return result


@router.get("/admin/teams")
def list_teams(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    return [
        brand(t)
        for t in db.scalars(
            select(Team).where(Team.deleted_at.is_(None)).order_by(Team.name, Team.id)
        )
    ]


def create_team(db, actor, org_id, payload, request):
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
    if not actor.team_id:
        report_selection(db, actor, request, result)
        if result.get("active_team_id"):
            pin_unset_sessions(db, actor.user_id, result["active_team_id"])
    db.commit()
    return result


@router.post("/admin/teams", status_code=201)
def provision_team(
    payload: PlatformTeam,
    request: Request,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    org_id = payload.organization_id
    if org_id is None:
        # Keep older clients working on single-club installations only.
        ids = db.scalars(select(Organization.id).limit(2)).all()
        if len(ids) != 1:
            raise HTTPException(422, "Choose a club.")
        org_id = ids[0]
    organization(db, org_id)
    return create_team(db, actor, org_id, payload, request)


@router.patch("/admin/teams/{team_id}")
def change_team(
    team_id: str,
    payload: TeamChange,
    request: Request,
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
        db.execute(delete(TeamJoinCode).where(TeamJoinCode.team_id == team_id))
        revoke_highlights(db, team_id)
        revoke_assignments(db, team_id)
        audit(
            db,
            actor.user_id,
            "organization.team.depart",
            team.id,
            team.id,
            organization_id=team.organization_id,
        )
        # Leaving this team does not automatically erase membership of the
        # previous club. The new club only gets affiliations, never admin grants.
        members = set(db.scalars(select(Membership.user_id).where(Membership.team_id == team_id)))
        former = (
            set(
                db.scalars(
                    select(OrganizationAdmin.user_id).filter_by(
                        organization_id=team.organization_id
                    )
                )
            )
            - members
        )
        users = db.scalars(
            select(User).where(User.id.in_(members | former)).order_by(User.id).with_for_update()
        ).all()
        ensure_affiliation(db, payload.organization_id, members)
        team.organization_id = payload.organization_id
        db.flush()
        # A non-rostered manager loses virtual access unless they also
        # manage the destination club.
        managing = set(
            db.scalars(
                select(OrganizationAdmin.user_id).filter_by(organization_id=team.organization_id)
            )
        )
        repair_team_selections(db, [u for u in users if u.id in former - managing], team.id)
        audit(
            db,
            actor.user_id,
            "organization.team.arrive",
            team.id,
            team.id,
            organization_id=team.organization_id,
        )
    return save_brand(
        db, actor, team, payload, request=request if payload.organization_id else None
    )


@router.patch("/api/team/settings")
def manager_settings(
    payload: TeamSettings,
    issuer: Identity = Depends(manager),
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
    for user in db.execute(
        select(
            User.id,
            User.name,
            User.disabled,
            OrganizationAdmin.user_id.is_not(None).label("is_admin"),
        )
        .select_from(OrganizationMembership)
        .join(User, User.id == OrganizationMembership.user_id)
        .outerjoin(
            OrganizationAdmin,
            (OrganizationAdmin.user_id == User.id) & (OrganizationAdmin.organization_id == org_id),
        )
        .where(OrganizationMembership.organization_id == org_id)
    ):
        members[user.id] = dict(
            id=user.id,
            name=member_label(user.name, user.id),
            is_admin=user.is_admin,
            disabled=user.disabled,
            memberships=[],
        )
    for membership in db.scalars(
        select(Membership)
        .join(Team)
        .where(Team.organization_id == org_id, Team.deleted_at.is_(None))
        .order_by(Membership.team_id)
    ):
        if membership.user_id in members:
            members[membership.user_id]["memberships"].append(
                dict(team_id=membership.team_id, membership_id=membership.id, role=membership.role)
            )
    invitations = db.scalars(
        select(AccountToken)
        .where(
            AccountToken.organization_id == org_id,
            AccountToken.kind == "invite",
            AccountToken.used.is_(False),
            AccountToken.expires_at > now(),
        )
        .order_by(AccountToken.expires_at.desc())
    ).all()
    return {
        **brand(org),
        "teams": [brand(t) for t in teams if t.deleted_at is None],
        "trash": [{**brand(t), **retention_dates(t)} for t in teams if t.deleted_at is not None],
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
    request: Request,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    return create_team(db, actor, org_id, payload, request)


@clubs.patch("/teams/{team_id}")
def update_team(
    org_id: str,
    team_id: str,
    payload: TeamSettings,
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
        raise HTTPException(404, "Member not found in this club.")
    if not db.get(OrganizationMembership, (org_id, user_id)):
        raise HTTPException(404, "Member not found in this club.")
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
    )


@clubs.post("/invitations", status_code=201)
def invite(
    org_id: str,
    payload: ClubInvite,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    if payload.team_id:
        scoped_team(db, org_id, payload.team_id)
    lock_registration_emails(db, payload.email)
    if db.scalar(select(User.id).filter_by(email=payload.email)):
        raise HTTPException(409, "Unable to issue invitation. Contact a maintainer.")
    token, link = token_link(
        db,
        payload.email,
        "invite",
        payload.role,
        payload.team_id,
        scoped_invites=True,
        organization_id=org_id,
    )
    audit(db, actor.user_id, "invitation.issue", token.id, payload.team_id, organization_id=org_id)
    db.commit()
    return {
        **invite_out(token),
        "link": link,
        "delivered": deliver(
            payload.email, link, "Team invitation" if token.team_id else "Club invitation"
        ),
    }


@clubs.delete("/invitations/{token_id}")
def cancel(
    org_id: str, token_id: str, actor: Identity = Depends(club_admin), db: Session = Depends(get_db)
):
    token = db.scalar(
        select(AccountToken)
        .filter_by(id=token_id, kind="invite", organization_id=org_id)
        .with_for_update()
    )
    if not token:
        raise HTTPException(404, "Invitation not found.")
    if not token.used:
        token.used = True
        audit(
            db, actor.user_id, "invitation.cancel", token.id, token.team_id, organization_id=org_id
        )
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
        if not item or item.organization_id != org_id or item.deleted_at is not None:
            raise HTTPException(404, "Team not found.")
        role = db.scalar(select(Membership.role).filter_by(team_id=team_id, user_id=actor.user_id))
        if admin or (not write and role):
            return item
    elif admin or (not write and db.get(OrganizationMembership, (org_id, actor.user_id))):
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
    image: bytes = Depends(read_logo),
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


@router.put("/admin/organizations/{org_id}/members/{user_id}")
def enroll(
    org_id: str, user_id: str, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    organization(db, org_id)
    if lock_user(db, user_id).disabled:
        raise HTTPException(409, "Enable the account before granting access.")
    ensure_affiliation(db, org_id, [user_id])
    db.commit()
    return {"ok": True}


@clubs.delete("/members/{user_id}")
def unenroll(
    org_id: str, user_id: str, actor: Identity = Depends(club_admin), db: Session = Depends(get_db)
):
    # Team assignments, administrator grants and removals serialize on the user.
    if not db.get(OrganizationMembership, (org_id, user_id)):
        raise HTTPException(404, "Member not found in this club.")
    lock_user(db, user_id)
    entry = db.get(
        OrganizationMembership, (org_id, user_id), with_for_update=True, populate_existing=True
    )
    if not entry:
        raise HTTPException(404, "Member not found in this club.")
    if db.get(OrganizationAdmin, (org_id, user_id)) or db.scalar(
        select(Membership.id)
        .join(Team)
        .where(Team.organization_id == org_id, Membership.user_id == user_id)
        .limit(1)
    ):
        raise HTTPException(409, "Remove team memberships and club admin access first.")
    db.delete(entry)
    audit(db, actor.user_id, "organization.member.remove", user_id, organization_id=org_id)
    db.commit()
    return {"ok": True}


def report_selection(db, actor, request, result):
    """Tell the current tab to rebind only when its effective team changed."""
    selected = effective_team(db, actor, request)
    if selected != actor.team_id:
        result["active_team_id"] = selected


def effective_team(db, actor, request):
    db.flush()
    session = db.get(LoginSession, digest(request.cookies.get(COOKIE, "")))
    if not session or session.user_id != actor.user_id:
        raise HTTPException(401, "Please sign in.")
    return signed_in_identity(db, db.get(User, actor.user_id), session.active_team_id).team_id


@clubs.post("/teams/{team_id}/trash")
def trash_team(
    org_id: str,
    team_id: str,
    request: Request,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    team = change_retention(db, actor, org_id, team_id, restore=False)
    result = {
        **brand(team),
        **retention_dates(team),
        "active_team_id": effective_team(db, actor, request),
    }
    db.commit()
    return result


@clubs.post("/teams/{team_id}/restore")
def restore_team(
    org_id: str,
    team_id: str,
    request: Request,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    team = change_retention(db, actor, org_id, team_id, restore=True)
    result = {**brand(team), "active_team_id": effective_team(db, actor, request)}
    db.commit()
    return result


@clubs.delete("/teams/{team_id}")
def delete_empty_team(
    org_id: str,
    team_id: str,
    request: Request,
    actor: Identity = Depends(club_admin),
    db: Session = Depends(get_db),
):
    team = scoped_team(db, org_id, team_id)
    for model in TEAM_CONTENT:
        if db.scalar(select(model.id).where(model.team_id == team_id).limit(1)):
            raise HTTPException(
                409, "This team still has data. Transfer its contents before deleting it."
            )
    detach_members(db, team_id)
    audit(
        db,
        actor.user_id,
        "team.delete",
        team.id,
        team.id,
        organization_id=org_id,
        details={"changes": {"name": {"before": team.name, "after": None}}},
    )
    db.delete(team)
    result = {"ok": True}
    if actor.team_id == team_id:
        report_selection(db, actor, request, result)
    db.commit()
    return result


@router.delete("/admin/organizations/{org_id}")
def delete_empty_organization(
    org_id: str, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    org = organization(db, org_id, write=True)
    if db.scalar(select(Team.id).filter_by(organization_id=org_id).limit(1)):
        raise HTTPException(
            409, "Move or delete all teams and clear Trash before deleting this club."
        )
    db.execute(
        delete(AccountToken).where(
            AccountToken.organization_id == org_id, AccountToken.kind == "invite"
        )
    )
    db.execute(delete(OrganizationAdmin).filter_by(organization_id=org_id))
    db.execute(delete(OrganizationMembership).filter_by(organization_id=org_id))
    audit(
        db,
        actor.user_id,
        "organization.delete",
        org_id,
        organization_id=org_id,
        details={"changes": {"name": {"before": org.name, "after": None}}},
    )
    db.delete(org)
    db.commit()
    return {"ok": True}


router.include_router(clubs)
