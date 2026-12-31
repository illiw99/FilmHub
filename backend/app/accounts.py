"""Accounts and administration. Raw credentials and tokens never enter audit records."""

import hashlib
import hmac
import re
import secrets
from datetime import timedelta, timezone
from typing import Literal
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field, ValidationError, field_validator, model_validator
from sqlalchemy import case, delete, or_, select, text, update
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from . import config, health, health_alerts
from .db import get_db
from .organization_memberships import ensure_affiliation, registration_scope
from .models import TEAM_CONTENT, outside_session_trash, Film, PlayField, PlaybookOption, TeamMetric
from .highlight_models import retire_exports
from .template_names import check_template_merge
from .opponent_links import check_opponent_merge, refresh_unit_mapping
from .staff_access import StaffAccess, invalidate_member, staff_access
from .presentation_models import retire_logins
from .workspace_settings import ActiveWorkspace, active_workspace
from .account_models import (
    INITIAL_TEAM,
    ORGANIZATION_AUDIT_PREFIXES,
    Organization,
    OrganizationAdmin,
    OrganizationMembership,
    AccountToken,
    Audit,
    LoginSession,
    Membership,
    ProfileAvatar,
    Team,
    TeamJoinCode,
    User,
    now,
)

from collections import OrderedDict
from threading import Lock
from time import monotonic

_attempts = OrderedDict()
_attempt_lock = Lock()


def rate_limit(key, limit, *, increment=True):
    current = monotonic()
    with _attempt_lock:
        count, until = _attempts.get(key, (0, current + 900))
        if current > until:
            count, until = 0, current + 900
        if count >= limit:
            raise HTTPException(
                429,
                "Too many attempts. Try again later.",
                headers={"Retry-After": str(max(1, int(until - current)))},
            )
        if increment:
            _attempts[key] = (count + 1, until)
            _attempts.move_to_end(key)
            while len(_attempts) > 10000:
                _attempts.popitem(last=False)


def throttle(request: Request):
    # Shared reverse-proxy peers get a generous coarse budget. Ignore XFF.
    if request.url.path in {
        "/auth/login",
        "/auth/forgot-password",
        "/auth/accept-invite",
        "/auth/reset-password",
    }:
        rate_limit(("peer", request.client.host if request.client else "unknown"), 300)


router = APIRouter()
COOKIE = "filmhub_session"


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def password_hash(value):
    salt = secrets.token_bytes(16)
    return salt.hex() + ":" + hashlib.scrypt(value.encode(), salt=salt, n=16384, r=8, p=1).hex()


def verify(value, encoded):
    try:
        salt, expected = encoded.split(":")
        return hmac.compare_digest(
            hashlib.scrypt(value.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex(),
            expected,
        )
    except (ValueError, TypeError):
        return False


DUMMY = password_hash("invalid dummy password")


def unexpired(value):
    return value.replace(tzinfo=timezone.utc) > now()


def member_label(name: str, user_id: str | None) -> str:
    """Distinguish unnamed members in shared views without exposing login emails."""
    return name or ("#" + user_id[:8].upper() if user_id else "")


def audit(
    db, actor, action, target, team_id=None, *, organization_id=None, actor_name="", details=None
):
    identity = db.info.get("audit_identity")
    if not actor_name and identity and identity.user_id == actor:
        actor_name = identity.member_label
    db.add(
        Audit(
            id=str(uuid4()),
            actor=actor,
            action=action,
            target=target,
            team_id=team_id,
            actor_name=actor_name,
            organization_id=organization_id,
            details=details or {},
        )
    )


class PersonalDetails(BaseModel, extra="forbid"):
    first_name: str | None = Field(default=None, max_length=120)
    last_name: str | None = Field(default=None, max_length=120)
    jersey_number: str | None = Field(default=None, max_length=3)
    position: str | None = Field(default=None, max_length=60)


def personal_details(user: User):
    return {key: getattr(user, key) for key in PersonalDetails.model_fields}


TeamRole = Literal["coach", "player"]
# Only the effective identity can carry a club manager grant. All assignment
# and invitation schemas use TeamRole, never EffectiveRole.
EffectiveRole = Literal["manager", "coach", "player"]


class Club(BaseModel):
    id: str
    name: str
    is_admin: bool
    color: str | None
    logo_version: str | None


class TeamMembership(BaseModel):
    organization_id: str
    organization_name: str
    color: str | None
    logo_version: str | None
    team_id: str
    team_name: str
    role: EffectiveRole
    members_can_edit_stats: bool


class Identity(PersonalDetails):
    username: str
    role: EffectiveRole | None
    can_edit_stats: bool = False
    staff_access: StaffAccess | None = None
    workspace: ActiveWorkspace | None = None
    mode: str
    email: str = ""
    is_maintainer: bool = False
    team_id: str | None = INITIAL_TEAM
    team_name: str | None = None
    user_id: str | None = None
    avatar_version: str | None = None
    organizations: list[Club] = Field(default_factory=list)
    memberships: list[TeamMembership] = Field(default_factory=list)
    default_team_id: str | None = None

    @property
    def member_label(self):
        return member_label(self.username, self.user_id)

    @property
    def can_coach(self):
        return self.role in ("coach", "manager")

    @property
    def upload_only(self):
        return self.staff_access is not None and self.staff_access.mode == "upload"

    def avatar_owner(self) -> dict[str, str]:
        if self.mode == "accounts":
            if not self.user_id:
                raise HTTPException(401, "Please sign in.")
            return {"account_id": self.user_id}
        return {"external_id": f"{self.mode}:{self.username}"}


def profile_identity(user: Identity, db: Session):
    # Only profile responses need the revision; avoid loading images on ordinary API requests.
    version = db.scalar(select(ProfileAvatar.version).filter_by(**user.avatar_owner()))
    if user.mode != "accounts":
        team = (
            db.scalar(select(Team).where(Team.id == user.team_id, Team.deleted_at.is_(None)))
            if user.team_id
            else None
        )
        return user.model_copy(
            update={
                "team_name": team.name if team else None,
                "avatar_version": version,
                "can_edit_stats": user.can_coach,
            }
        )
    access = db.execute(
        effective_teams(user.user_id)
        .add_columns(
            Team.name,
            Team.organization_id,
            Organization.name.label("organization_name"),
            Team.color,
            Team.logo_version,
            Team.workspace_defaults,
        )
        .join(Organization, Organization.id == Team.organization_id)
        .order_by(Organization.name, Organization.id, Team.name, Team.id)
    ).all()
    memberships = [
        TeamMembership(
            team_id=row.team_id,
            team_name=row.name,
            role=row.role,
            members_can_edit_stats=row.members_can_edit_stats,
            organization_id=row.organization_id,
            organization_name=row.organization_name,
            color=row.color,
            logo_version=row.logo_version,
        )
        for row in access
    ]
    clubs = [
        Club(
            id=org.id,
            name=org.name,
            is_admin=is_admin,
            color=org.color,
            logo_version=org.logo_version,
        )
        for org, is_admin in db.execute(
            select(Organization, OrganizationAdmin.user_id.is_not(None))
            .outerjoin(
                OrganizationAdmin,
                (OrganizationAdmin.organization_id == Organization.id)
                & (OrganizationAdmin.user_id == user.user_id),
            )
            .join(OrganizationMembership, OrganizationMembership.organization_id == Organization.id)
            .where(OrganizationMembership.user_id == user.user_id)
            .order_by(Organization.name, Organization.id)
        )
    ]
    by_team = {item.team_id: item for item in memberships}
    default = (
        user.default_team_id
        if user.default_team_id in by_team
        else min(
            (row.team_id for row in access if row.assigned), default=min(by_team, default=None)
        )
    )
    selected = by_team.get(user.team_id) or by_team.get(default)
    active = next((row for row in access if selected and row.team_id == selected.team_id), None)
    return user.model_copy(
        update={
            "memberships": memberships,
            "organizations": clubs,
            "default_team_id": default,
            "team_id": selected.team_id if selected else None,
            "team_name": selected.team_name if selected else None,
            "role": selected.role if selected else None,
            "can_edit_stats": can_edit_stats(active) if active else False,
            "staff_access": staff_access(db, active),
            "workspace": active_workspace(active),
            "avatar_version": version,
        }
    )


def csrf(request: Request):
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        if config.AUTH_MODE == "accounts":
            if origin not in config.CORS_ORIGINS:
                raise HTTPException(403, "A trusted Origin header is required.")
        elif (origin and origin not in config.CORS_ORIGINS) or request.headers.get(
            "sec-fetch-site"
        ) == "cross-site":
            raise HTTPException(403, "Cross-origin changes are not allowed.")


def account_identity(request, db):
    session = db.get(LoginSession, digest(request.cookies.get(COOKIE, "")))
    user = (
        db.get(User, session.user_id)
        if session and unexpired(session.expires_at) and unexpired(session.idle_expires_at)
        else None
    )
    if not user or user.disabled:
        raise HTTPException(401, "Please sign in.")
    result = signed_in_identity(db, user, session.active_team_id)
    expected = request.headers.get("X-Filmhub-Team")
    if expected is not None and expected != (result.team_id or ""):
        raise HTTPException(409, "Active team changed. Reload Film Hub.")
    return result


def visible_memberships():
    return select(Membership).join(Team).where(Team.deleted_at.is_(None))


def effective_teams(user_id, *, include_hidden=False):
    """Roster assignments and club grants are independent paths to a team."""
    manager = OrganizationAdmin.user_id.is_not(None)
    assigned = Membership.id.is_not(None)
    query = (
        select(
            Team.id.label("team_id"),
            case((manager, "manager"), else_=Membership.role).label("role"),
            Team.members_can_edit_stats,
            Membership.id.label("membership_id"),
            Membership.staff_mode,
            Membership.staff_revision,
            assigned.label("assigned"),
        )
        .select_from(Team)
        .outerjoin(Membership, (Membership.team_id == Team.id) & (Membership.user_id == user_id))
        .outerjoin(
            OrganizationAdmin,
            (OrganizationAdmin.organization_id == Team.organization_id)
            & (OrganizationAdmin.user_id == user_id),
        )
        .where(assigned | manager)
    )
    return query if include_hidden else query.where(Team.deleted_at.is_(None))


def can_edit_stats(access):
    if access.role in ("coach", "manager"):
        return True
    if access.staff_mode != "member":
        return access.staff_mode == "analyst"
    return access.members_can_edit_stats


def preferred_membership(db, user, active_team_id=None):
    # Preserve the user's explicit team, then their default, then prefer an
    # assigned team to a club-wide fallback when no preference has been set.
    return db.execute(
        effective_teams(user.id)
        .order_by(
            (Team.id == active_team_id).desc(),
            (Team.id == user.default_team_id).desc(),
            Membership.id.is_not(None).desc(),
            Team.id,
        )
        .limit(1)
    ).first()


def signed_in_identity(db, user, active_team_id=None):
    membership = preferred_membership(db, user, active_team_id)
    return Identity(
        username=user.name,
        **personal_details(user),
        role=membership.role if membership else None,
        can_edit_stats=can_edit_stats(membership) if membership else False,
        staff_access=staff_access(db, membership),
        mode="accounts",
        email=user.email,
        is_maintainer=user.is_maintainer,
        default_team_id=user.default_team_id,
        team_id=membership.team_id if membership else None,
        user_id=user.id,
    )


def identity(request: Request, db: Session = Depends(get_db)):
    csrf(request)
    if config.AUTH_MODE == "accounts":
        user = account_identity(request, db)
        db.info["audit_identity"] = user
        return user
    if config.AUTH_MODE == "development":
        user = Identity(username="dev-coach", role="coach", mode="development")
        db.info["audit_identity"] = user
        return user
    if config.AUTH_MODE != "proxy" or not config.FILMHUB_PROXY_KEY:
        raise HTTPException(503, "Authentication is not configured.")
    if not hmac.compare_digest(
        request.headers.get("X-Filmhub-Proxy-Key", "").encode(), config.FILMHUB_PROXY_KEY.encode()
    ):
        raise HTTPException(401, "Trusted proxy authentication required.")
    import re

    username = request.headers.get("X-Filmhub-User", "")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.@-]{0,119}", username):
        raise HTTPException(401, "Invalid proxy identity.")
    user = Identity(
        username=username,
        role="coach" if username in config.FILMHUB_COACH_USERS else "player",
        mode="proxy",
    )
    db.info["audit_identity"] = user
    return user


def maintainer(user: Identity = Depends(identity)):
    if user.mode != "accounts" or not user.is_maintainer:
        raise HTTPException(403, "Maintainer access required.")
    return user


def account_mode(request: Request):
    if config.AUTH_MODE != "accounts":
        raise HTTPException(404, "Account authentication is not enabled.")
    csrf(request)
    throttle(request)


class Email(BaseModel):
    email: str = Field(min_length=3, max_length=254)

    @field_validator("email")
    @classmethod
    def normalized(cls, value):
        value = value.strip().lower()
        local, separator, domain = value.rpartition("@")
        if (
            not separator
            or not local
            or len(local) > 64
            or not re.fullmatch(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]+", local)
            or local.startswith(".")
            or local.endswith(".")
            or ".." in local
            or len(domain) > 253
            or "." not in domain
            or any(
                not label
                or len(label) > 63
                or label.startswith("-")
                or label.endswith("-")
                or not re.fullmatch(r"[a-z0-9-]+", label)
                for label in domain.split(".")
            )
        ):
            raise ValueError("Enter a valid email address.")
        return value


class Login(BaseModel):
    # The historical email field is also the login identifier for direct accounts.
    email: str = Field(min_length=1, max_length=254)
    password: str = Field(max_length=1024)

    @field_validator("email")
    @classmethod
    def normalize_identifier(cls, value):
        value = value.strip().lower()
        if not value or any(c.isspace() for c in value):
            raise ValueError("Enter a valid username or email.")
        return value


class DirectMember(Email):
    password: str = Field(min_length=12, max_length=1024)
    team_id: str = Field(min_length=1, max_length=36)
    role: TeamRole = "player"


class PlatformMember(DirectMember):
    organization_id: str | None = Field(default=None, min_length=1, max_length=36)
    team_id: str | None = Field(min_length=1, max_length=36)

    @model_validator(mode="after")
    def require_team_for_role(self):
        if self.team_id is None and self.role != "player":
            raise ValueError("A role requires a team.")
        return self


class Password(BaseModel):
    token: str = Field(max_length=200)
    password: str = Field(min_length=12, max_length=1024)


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=1024)
    password: str = Field(min_length=12, max_length=1024)


class Accept(Password):
    name: str = Field(min_length=1, max_length=120)


class Invite(Email):
    team_id: str | None = Field(default=None, min_length=1, max_length=36)
    role: TeamRole = "player"


class PlatformInvite(Invite):
    organization_id: str | None = Field(default=None, min_length=1, max_length=36)


class UserChange(BaseModel):
    team_id: str | None = None
    disabled: bool | None = None
    is_maintainer: bool | None = None
    role: TeamRole | None = None


def start_session(db, response, user):
    token = secrets.token_urlsafe(32)
    current = now()
    membership = preferred_membership(db, user)
    db.add(
        LoginSession(
            active_team_id=membership.team_id if membership else None,
            digest=digest(token),
            user_id=user.id,
            expires_at=current + timedelta(days=config.AUTH_SESSION_DAYS),
            idle_expires_at=current + timedelta(minutes=config.AUTH_SESSION_IDLE_MINUTES),
        )
    )
    response.set_cookie(
        COOKIE,
        token,
        max_age=config.AUTH_SESSION_DAYS * 86400,
        httponly=True,
        secure=config.AUTH_COOKIE_SECURE,
        samesite="lax",
        path="/",
    )


@router.post("/auth/activity", dependencies=[Depends(account_mode)])
def session_activity(request: Request, db: Session = Depends(get_db)):
    """Extend the idle deadline only after an explicit foreground user action."""
    session = db.get(LoginSession, digest(request.cookies.get(COOKIE, "")))
    current = now()
    if not session or not unexpired(session.expires_at) or not unexpired(session.idle_expires_at):
        raise HTTPException(401, "Please sign in.")
    user = db.get(User, session.user_id)
    if not user or user.disabled:
        raise HTTPException(401, "Please sign in.")
    session.idle_expires_at = current + timedelta(minutes=config.AUTH_SESSION_IDLE_MINUTES)
    db.commit()
    return {"idle_expires_at": session.idle_expires_at}


@router.get("/auth/session")
def session_status(request: Request, db: Session = Depends(get_db)):
    """Report account-session validity without renewing it."""
    if config.AUTH_MODE != "accounts":
        return {"mode": config.AUTH_MODE, "authenticated": False}
    session = db.get(LoginSession, digest(request.cookies.get(COOKIE, "")))
    valid = bool(session and unexpired(session.expires_at) and unexpired(session.idle_expires_at))
    if valid:
        user = db.get(User, session.user_id)
        valid = bool(user and not user.disabled)
    return {"mode": "accounts", "authenticated": valid}


def lock_team_for_reference(db, team_id):
    # Transfers lock Team rows before tokens/memberships; FK writers must do the same.
    return db.scalar(
        select(Team)
        .where(Team.id == team_id, Team.deleted_at.is_(None))
        .with_for_update(read=True, key_share=True)
    )


def lock_registration_emails(db, *emails):
    """Serialize claims to an identifier across teams and registration paths."""
    if db.get_bind().dialect.name != "postgresql":
        return
    keys = sorted(
        {
            int.from_bytes(
                hashlib.sha256(("filmhub:account:" + email.strip().lower()).encode()).digest()[:8],
                "big",
                signed=True,
            )
            for email in emails
        }
    )
    for key in keys:
        db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})


def token_link(
    db, email, kind, role="player", team_id=None, scoped_invites=False, *, organization_id=None
):
    if kind == "invite":
        organization_id = registration_scope(db, team_id, organization_id)
        if not organization_id or (team_id is None and role != "player"):
            raise HTTPException(422, "Choose a club and a team for team roles.")
    lock_registration_emails(db, email)
    conditions = [AccountToken.email == email, AccountToken.kind == kind]
    if scoped_invites and kind == "invite":
        conditions.extend(
            [AccountToken.team_id == team_id, AccountToken.organization_id == organization_id]
        )
    db.execute(update(AccountToken).where(*conditions).values(used=True))
    raw = secrets.token_urlsafe(32)
    token = AccountToken(
        id=str(uuid4()),
        digest=digest(raw),
        kind=kind,
        email=email,
        team_id=team_id,
        organization_id=organization_id,
        role=role,
        expires_at=now() + timedelta(hours=48 if kind == "invite" else 1),
    )
    db.add(token)
    link = config.AUTH_PUBLIC_URL + "/#" + kind + "=" + raw
    return token, link


def consume(db, raw, kind):
    token = db.scalar(
        select(AccountToken)
        .where(AccountToken.digest == digest(raw), AccountToken.kind == kind)
        .with_for_update()
    )
    if not token or token.used or not unexpired(token.expires_at):
        raise HTTPException(400, "This link is invalid or expired.")
    result = db.execute(
        update(AccountToken)
        .where(AccountToken.id == token.id, AccountToken.used.is_(False))
        .values(used=True)
    )
    if result.rowcount != 1:
        raise HTTPException(400, "This link is invalid or expired.")
    return token


@router.post("/auth/login", dependencies=[Depends(account_mode)])
def login(payload: Login, response: Response, request: Request, db: Session = Depends(get_db)):
    account_key = ("login-failure", digest(payload.email))
    rate_limit(account_key, 10, increment=False)
    # Serialize credential verification and session creation with password changes.
    lock_registration_emails(db, payload.email)
    user = db.scalar(
        select(User).where(User.email == payload.email).execution_options(populate_existing=True)
    )
    valid = verify(payload.password, user.password_hash if user else DUMMY)
    if not user or not valid or user.disabled:
        rate_limit(account_key, 10)
        raise HTTPException(401, "Invalid email or password.")
    with _attempt_lock:
        _attempts.pop(account_key, None)
    start_session(db, response, user)
    audit(db, user.id, "login", user.id, actor_name=user.name)
    db.commit()
    return profile_identity(signed_in_identity(db, user), db)


@router.post("/auth/logout", dependencies=[Depends(account_mode)])
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    session_digest = digest(request.cookies.get(COOKIE, ""))
    session = db.get(LoginSession, session_digest)
    user = (
        db.get(User, session.user_id, with_for_update=True)
        if session and unexpired(session.expires_at) and unexpired(session.idle_expires_at)
        else None
    )
    if user and not user.disabled:
        audit(db, user.id, "logout", user.id, actor_name=user.name)
    retire_logins(db, LoginSession.digest == session_digest)
    db.execute(delete(LoginSession).where(LoginSession.digest == session_digest))
    db.commit()
    response.delete_cookie(
        COOKIE, path="/", secure=config.AUTH_COOKIE_SECURE, httponly=True, samesite="lax"
    )
    return {"ok": True}


@router.post("/auth/accept-invite", dependencies=[Depends(account_mode)])
def accept(payload: Accept, response: Response, db: Session = Depends(get_db)):
    # Team, email claim, token, user: the same lock order as registration and transfer.
    candidate = db.execute(
        select(AccountToken.team_id, AccountToken.organization_id, AccountToken.email).where(
            AccountToken.digest == digest(payload.token), AccountToken.kind == "invite"
        )
    ).first()
    if not candidate or not candidate.organization_id:
        raise HTTPException(400, "This link is invalid or expired.")
    try:
        registration_scope(db, candidate.team_id, candidate.organization_id)
    except HTTPException as error:
        raise HTTPException(400, "This link is invalid or expired.") from error
    try:
        email = Email(email=candidate.email).email
    except ValidationError:
        raise HTTPException(
            400, "This invitation has an invalid email address. Ask for a new invitation."
        )
    lock_registration_emails(db, email)
    token = consume(db, payload.token, "invite")
    if (
        token.team_id != candidate.team_id
        or token.organization_id != candidate.organization_id
        or token.email != candidate.email
        or (not token.team_id and token.role != "player")
    ):
        raise HTTPException(400, "This link is invalid or expired.")
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "This account already exists. Ask a maintainer for access.")
    user = User(
        id=str(uuid4()),
        email=email,
        name=payload.name.strip(),
        default_team_id=token.team_id,
        password_hash=password_hash(payload.password),
        disabled=False,
        is_maintainer=False,
    )
    if not user.name:
        raise HTTPException(422, "Please enter a name.")
    try:
        db.info["audit_identity"] = Identity(
            username=user.name,
            role=token.role if token.team_id else None,
            mode="accounts",
            team_id=token.team_id,
            user_id=user.id,
        )
        db.add(user)
        db.flush()
        ensure_affiliation(db, token.organization_id, [user.id])
        if token.team_id:
            db.add(
                Membership(id=str(uuid4()), user_id=user.id, team_id=token.team_id, role=token.role)
            )
        start_session(db, response, user)
        audit(
            db,
            user.id,
            "invitation.accept",
            token.id,
            token.team_id,
            organization_id=token.organization_id,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This account already exists. Ask a maintainer for access.")
    return profile_identity(signed_in_identity(db, user), db)


def lock_credential_claims(db, previous, new_email, changing_password):
    emails = [previous, new_email] if new_email else [previous]
    lock_registration_emails(db, *emails)
    if not changing_password and not new_email:
        return []
    return db.scalars(
        select(AccountToken)
        .where(
            AccountToken.email.in_(emails),
            AccountToken.kind.in_(["reset", "invite"] if new_email else ["reset"]),
            AccountToken.used.is_(False),
        )
        .order_by(AccountToken.id)
        .with_for_update()
    ).all()


def lock_current_account(db, request, user, *, new_email=None, changing_password=False):
    """Lock claims, tokens, user, then recheck the session after any competing changes."""
    tokens = lock_credential_claims(db, user.email, new_email, changing_password)
    account = db.scalar(
        select(User)
        .where(User.id == user.user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return account, check_locked_session(db, request, user, account), tokens


def check_locked_session(db, request, user, account):
    current_digest = digest(request.cookies.get(COOKIE, ""))
    current = db.get(LoginSession, current_digest, populate_existing=True, with_for_update=True)
    if (
        not account
        or account.disabled
        or not current
        or current.user_id != user.user_id
        or not unexpired(current.expires_at)
        or not unexpired(current.idle_expires_at)
    ):
        raise HTTPException(401, "Please sign in.")
    if account.email != user.email:
        raise HTTPException(409, "This account changed. Refresh and try again.")
    return current_digest


def verify_current_password(account, password):
    account_key = ("password-change-failure", account.id)
    rate_limit(account_key, 10, increment=False)
    if not password or not verify(password, account.password_hash):
        rate_limit(account_key, 10)
        raise HTTPException(400, "Current password is incorrect.")
    with _attempt_lock:
        _attempts.pop(account_key, None)


def revoke_other_access(db, account, current_digest, tokens):
    # Even the retained login must start a fresh presentation after a
    # password or login email change.
    retire_logins(db, LoginSession.user_id == account.id)
    for token in tokens:
        token.used = True
    db.execute(
        delete(LoginSession).where(
            LoginSession.user_id == account.id, LoginSession.digest != current_digest
        )
    )


@router.post("/auth/change-password", dependencies=[Depends(account_mode)])
def change_password(
    payload: PasswordChange,
    request: Request,
    user: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    account, current_digest, tokens = lock_current_account(
        db, request, user, changing_password=True
    )
    verify_current_password(account, payload.current_password)
    account.password_hash = password_hash(payload.password)
    revoke_other_access(db, account, current_digest, tokens)
    audit(db, account.id, "password.change", account.id, actor_name=account.name)
    db.commit()
    return {"ok": True}


def reset_link(db, user):
    # Revalidate the original recipient under the same lock as profile changes.
    # Otherwise an old address could get a fresh reset link after being released.
    lock_registration_emails(db, user.email)
    if not db.scalar(
        select(User.id).where(
            User.id == user.id, User.email == user.email, User.disabled.is_(False)
        )
    ):
        return None
    return token_link(db, user.email, "reset")


@router.post("/auth/forgot-password", dependencies=[Depends(account_mode)])
def forgot(payload: Email, db: Session = Depends(get_db)):
    if config.SMTP_HOST:
        user = db.scalar(select(User).where(User.email == payload.email, User.disabled.is_(False)))
        if user and (result := reset_link(db, user)):
            token, link = result
            db.commit()
            deliver(token.email, link, "Password reset")
    return {"ok": True}


@router.post("/auth/reset-password", dependencies=[Depends(account_mode)])
def reset(payload: Password, db: Session = Depends(get_db)):
    email = db.scalar(
        select(AccountToken.email).where(
            AccountToken.digest == digest(payload.token), AccountToken.kind == "reset"
        )
    )
    if not email:
        raise HTTPException(400, "This link is invalid or expired.")
    lock_registration_emails(db, email)
    token = consume(db, payload.token, "reset")
    user = db.scalar(
        select(User).where(User.email == token.email, User.disabled.is_(False)).with_for_update()
    )
    if not user:
        raise HTTPException(400, "This link is invalid or expired.")
    user.password_hash = password_hash(payload.password)
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    audit(db, user.id, "password.reset", user.id, actor_name=user.name)
    db.commit()
    return {"ok": True}


class TeamTransfer(BaseModel):
    destination_team_id: str = Field(min_length=1, max_length=36)


@router.post("/admin/teams/{team_id}/delete")
def delete_team(
    team_id: str,
    payload: TeamTransfer,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    if team_id == payload.destination_team_id:
        raise HTTPException(422, "Choose a different destination team.")
    teams = db.scalars(
        select(Team)
        .where(Team.id.in_([team_id, payload.destination_team_id]), Team.deleted_at.is_(None))
        .order_by(Team.id)
        .with_for_update()
    ).all()
    if len(teams) != 2:
        raise HTTPException(404, "Team not found.")

    if teams[0].organization_id != teams[1].organization_id:
        raise HTTPException(409, "Choose a destination in the same club.")

    source_members = db.scalars(
        select(Membership).where(Membership.team_id == team_id).with_for_update()
    ).all()
    destination_members = set(
        db.scalars(
            select(Membership.user_id)
            .where(Membership.team_id == payload.destination_team_id)
            .with_for_update()
        )
    )
    # Matching labels do not imply matching semantics or option IDs.
    destination_labels = select(PlayField.label_key).filter_by(team_id=payload.destination_team_id)
    if db.scalar(
        select(PlayField.id)
        .where(PlayField.team_id == team_id, PlayField.label_key.in_(destination_labels))
        .limit(1)
    ):
        raise HTTPException(409, "Resolve duplicate team field names before merging.")
    destination_metrics = select(TeamMetric.name_key).filter_by(team_id=payload.destination_team_id)
    if db.scalar(
        select(TeamMetric.id)
        .where(TeamMetric.team_id == team_id, TeamMetric.name_key.in_(destination_metrics))
        .limit(1)
    ):
        raise HTTPException(409, "Resolve duplicate metric names before merging.")
    source_options = db.scalars(
        select(PlaybookOption).where(PlaybookOption.team_id == team_id)
    ).all()
    destination_options = {
        (option.field, option.value.casefold())
        for option in db.scalars(
            select(PlaybookOption).where(PlaybookOption.team_id == payload.destination_team_id)
        )
    }
    duplicates = {
        option.id
        for option in source_options
        if (option.field, option.value.casefold()) in destination_options
    }
    check_template_merge(db, team_id, payload.destination_team_id, duplicates)
    check_opponent_merge(db, team_id, payload.destination_team_id)
    try:
        # Retain destination duplicates only if no template needs the source ID.
        for option in source_options:
            if option.id in duplicates:
                db.delete(option)
        db.flush()
        # Existing invitation links must not silently grant access to another team.
        db.execute(
            delete(AccountToken).where(
                AccountToken.team_id == team_id, AccountToken.kind == "invite"
            )
        )
        db.execute(
            update(AccountToken)
            .where(AccountToken.team_id == team_id)
            .values(team_id=payload.destination_team_id)
        )
        # A merge never elevates an existing destination membership or replaces its tags.
        db.execute(delete(TeamJoinCode).where(TeamJoinCode.team_id == team_id))
        for member in source_members:
            invalidate_member(db, member)
            if member.user_id in destination_members:
                db.delete(member)
            else:
                member.team_id = payload.destination_team_id
        db.execute(
            update(User)
            .where(User.default_team_id == team_id)
            .values(default_team_id=payload.destination_team_id)
        )
        db.execute(
            update(LoginSession)
            .where(LoginSession.active_team_id == team_id)
            .values(active_team_id=payload.destination_team_id)
        )
        for model in TEAM_CONTENT:
            for record in db.scalars(select(model).where(model.team_id == team_id)):
                record.team_id = payload.destination_team_id
        db.flush()
        refresh_unit_mapping(db, payload.destination_team_id)
        source = next(team for team in teams if team.id == team_id)
        audit(
            db,
            actor.user_id,
            "team.delete",
            team_id,
            team_id,
            organization_id=source.organization_id,
            details={
                "destination_team_id": payload.destination_team_id,
                "changes": {"name": {"before": source.name, "after": None}},
            },
        )
        db.delete(source)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "The team changed during transfer. Refresh and try again.")
    return {"ok": True}


def membership_out(membership):
    return dict(
        role=membership.role if membership else None,
        team_id=membership.team_id if membership else None,
        membership_id=membership.id if membership else None,
        tags=membership.tags if membership else [],
        tags_version=membership.tags_version if membership else None,
    )


def user_out(db, user, memberships=None, organization_ids=None):
    if organization_ids is None:
        organization_ids = db.scalars(
            select(OrganizationMembership.organization_id)
            .filter_by(user_id=user.id)
            .order_by(OrganizationMembership.organization_id)
        ).all()
    if memberships is None:
        memberships = db.scalars(
            visible_memberships().where(Membership.user_id == user.id).order_by(Membership.team_id)
        ).all()
    primary = next(
        (m for m in memberships if m.team_id == user.default_team_id),
        memberships[0] if memberships else None,
    )
    return dict(
        id=user.id,
        email=user.email,
        name=user.name,
        **personal_details(user),
        disabled=user.disabled,
        is_maintainer=user.is_maintainer,
        organization_ids=organization_ids,
        memberships=[membership_out(m) for m in memberships],
        **membership_out(primary),
    )


class PrivateValidationRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def safe_handler(request):
            try:
                return await handler(request)
            except RequestValidationError:
                if request.url.path.startswith("/api/pcloud/"):
                    return JSONResponse(
                        status_code=422, content={"detail": "Invalid pCloud request."}
                    )
                detail = (
                    "Invalid profile details."
                    if request.url.path == "/api/me"
                    else "Invalid member details."
                )
                return JSONResponse(status_code=422, content={"detail": detail})

        return safe_handler


private_router = APIRouter(route_class=PrivateValidationRoute)


class ProfileFields(PersonalDetails):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    email: str | None = Field(default=None, max_length=254)
    current_password: str | None = Field(default=None, max_length=1024)

    @field_validator("name", "email", "first_name", mode="before")
    @classmethod
    def trim(cls, value):
        if not isinstance(value, str) or not value.strip() or any(ord(char) < 32 for char in value):
            raise ValueError("Invalid profile details.")
        return value.strip()

    @field_validator("last_name", "jersey_number", "position", mode="before")
    @classmethod
    def optional_text(cls, value):
        if not isinstance(value, str) or any(ord(char) < 32 for char in value):
            raise ValueError("Invalid profile details.")
        return value.strip()

    @model_validator(mode="after")
    def valid_personal_details(self):
        if self.first_name is not None or self.last_name is not None:
            if self.name is not None or self.first_name is None or self.last_name is None:
                raise ValueError("Supply both name parts instead of a display name.")
            if len(self.full_name()) > 120:
                raise ValueError("Name too long.")
        if self.jersey_number and not re.fullmatch(r"[0-9]{1,3}", self.jersey_number):
            raise ValueError("Invalid jersey number.")
        return self

    def full_name(self):
        return " ".join(part for part in (self.first_name, self.last_name) if part)

    def changes_details(self):
        return bool(self.model_fields_set.intersection(PersonalDetails.model_fields))

    def apply_to(self, account: User):
        if self.first_name is not None:
            account.first_name = self.first_name
            account.last_name = self.last_name
            account.name = self.full_name()
        elif self.name is not None and self.name != account.name:
            # Older clients only know the display name. Don't leave stale parts.
            account.name = self.name
            account.first_name = account.last_name = None
        if self.jersey_number is not None:
            account.jersey_number = self.jersey_number or None
        if self.position is not None:
            account.position = self.position or None


class ProfileChange(ProfileFields):
    expected_user_id: str | None = Field(default=None, max_length=36)


def changed_email(value, previous):
    if value is None or value.lower() == previous:
        return None
    try:
        return Email(email=value).email
    except ValidationError:
        raise HTTPException(422, "Enter a valid email address.")


def check_email_available(db, email, tokens):
    if db.scalar(select(User.id).where(User.email == email)) or any(
        t.kind == "invite" and t.email == email and unexpired(t.expires_at) for t in tokens
    ):
        raise HTTPException(409, "This email is already in use.")


@private_router.patch("/api/me", dependencies=[Depends(account_mode)], response_model=Identity)
def update_profile(
    payload: ProfileChange,
    request: Request,
    user: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    # A different account might have signed in elsewhere in the same browser.
    if payload.expected_user_id is not None and payload.expected_user_id != user.user_id:
        raise HTTPException(409, "This account changed. Refresh and try again.")
    if not payload.changes_details() and not payload.model_fields_set.intersection(
        {"name", "email"}
    ):
        raise HTTPException(422, "Invalid profile details.")
    # Leave existing username-only logins untouched when just changing a name.
    new_email = changed_email(payload.email, user.email)
    account, current_digest, tokens = lock_current_account(db, request, user, new_email=new_email)
    if new_email:
        verify_current_password(account, payload.current_password)
        check_email_available(db, new_email, tokens)
        revoke_other_access(db, account, current_digest, tokens)
        account.email = new_email
    payload.apply_to(account)
    # The existing User audit hook records just the changed profile fields.
    updated = user.model_copy(
        update={"username": account.name, "email": account.email, **personal_details(account)}
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already in use.")
    return profile_identity(updated, db)


@private_router.post("/admin/users", status_code=201)
def create_member(
    payload: PlatformMember, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    return create_member_for_team(payload, actor, db)


def create_member_for_team(payload, actor, db, *, scoped_invites=False):
    org_id = registration_scope(db, payload.team_id, getattr(payload, "organization_id", None))
    lock_registration_emails(db, payload.email)
    if db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(409, "This email is already in use.")
    user = User(
        id=str(uuid4()),
        email=payload.email,
        name="",
        default_team_id=payload.team_id,
        password_hash=password_hash(payload.password),
        disabled=False,
        is_maintainer=False,
    )
    try:
        conditions = [AccountToken.email == payload.email, AccountToken.kind == "invite"]
        if scoped_invites:
            conditions.append(AccountToken.team_id == payload.team_id)
        token_ids = db.scalars(
            select(AccountToken.id).where(*conditions).order_by(AccountToken.id).with_for_update()
        ).all()
        if token_ids:
            db.execute(update(AccountToken).where(AccountToken.id.in_(token_ids)).values(used=True))
        db.add(user)
        db.flush()
        ensure_affiliation(db, org_id, [user.id])
        if payload.team_id:
            db.add(
                Membership(
                    id=str(uuid4()), user_id=user.id, team_id=payload.team_id, role=payload.role
                )
            )
        audit(db, actor.user_id, "user.create", user.id, payload.team_id)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already in use.")
    return user_out(db, user)


@router.put("/admin/users/{user_id}/email")
def convert_legacy_email(
    user_id: str,
    payload: Email,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    # Reset consumes the token before locking the user; preserve the same order.
    previous = db.scalar(select(User.email).where(User.id == user_id))
    if previous is None:
        raise HTTPException(404, "User not found.")
    if "@" in previous:
        raise HTTPException(409, "This account already has an email address.")
    lock_registration_emails(db, previous, payload.email)
    if db.scalar(select(User.email).where(User.id == user_id)) != previous:
        raise HTTPException(409, "This account changed. Refresh and try again.")
    token_ids = db.scalars(
        select(AccountToken.id)
        .where(AccountToken.email.in_([previous, payload.email]))
        .order_by(AccountToken.id)
        .with_for_update()
    ).all()
    user = db.scalar(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not user:
        raise HTTPException(404, "User not found.")
    if user.email != previous or "@" in user.email:
        raise HTTPException(409, "This account changed. Refresh and try again.")
    if db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(409, "This email is already in use.")
    try:
        if token_ids:
            db.execute(update(AccountToken).where(AccountToken.id.in_(token_ids)).values(used=True))
        user.email = payload.email
        db.execute(delete(LoginSession).where(LoginSession.user_id == user_id))
        audit(
            db,
            actor.user_id,
            "user.email.update",
            user.id,
            details={"previous_identifier": previous, "email": payload.email},
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already in use.")
    return user_out(db, user)


@router.get("/admin/users")
def users(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    # The console may replace a photo, but its private image bytes stay owner-only.
    roster = db.execute(
        select(User, ProfileAvatar.version)
        .outerjoin(ProfileAvatar, ProfileAvatar.account_id == User.id)
        .order_by(User.email)
    )
    memberships = {}
    for member in db.scalars(visible_memberships().order_by(Membership.team_id)):
        memberships.setdefault(member.user_id, []).append(member)
    organizations = {}
    for member in db.scalars(
        select(OrganizationMembership).order_by(OrganizationMembership.organization_id)
    ):
        organizations.setdefault(member.user_id, []).append(member.organization_id)
    return [
        dict(
            user_out(db, user, memberships.get(user.id, []), organizations.get(user.id, [])),
            avatar_version=version,
        )
        for user, version in roster
    ]


class ManagedProfileChange(ProfileFields):
    expected_actor_id: str = Field(min_length=1, max_length=36)
    expected_profile: PersonalDetails | None = None
    expected_name: str = Field(max_length=120)
    expected_email: str = Field(max_length=254)
    new_password: str | None = Field(default=None, min_length=12, max_length=1024)


def lock_managed_account(db, request, actor, expected_actor_id, user_id):
    # Match the order of the role/last-maintainer guard, including two admins
    # editing each other. Check the authorizing session again after locking.
    if actor.user_id != expected_actor_id:
        raise HTTPException(409, "This account changed. Refresh and try again.")
    locked = db.scalars(
        select(User)
        .where(User.id.in_([actor.user_id, user_id]))
        .order_by(User.is_maintainer.desc(), User.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    accounts = {user.id: user for user in locked}
    acting = accounts.get(actor.user_id)
    current_digest = check_locked_session(db, request, actor, acting)
    if not acting.is_maintainer:
        raise HTTPException(403, "Maintainer access required.")
    if user_id not in accounts:
        raise HTTPException(404, "User not found.")
    return acting, accounts[user_id], current_digest


@private_router.patch("/admin/users/{user_id}/profile")
def edit_member_profile(
    user_id: str,
    payload: ManagedProfileChange,
    request: Request,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    new_email = changed_email(payload.email, payload.expected_email)
    sensitive = new_email is not None or payload.new_password is not None
    if not sensitive and payload.name is None and not payload.changes_details():
        raise HTTPException(422, "Invalid profile details.")
    # Use the same lock order as sign-in, self-service profile changes and password resets.
    tokens = lock_credential_claims(
        db, payload.expected_email, new_email, bool(payload.new_password)
    )
    acting, target, current_digest = lock_managed_account(
        db, request, actor, payload.expected_actor_id, user_id
    )
    if (
        target.email != payload.expected_email
        or target.name != payload.expected_name
        or (
            payload.changes_details()
            and (
                payload.expected_profile is None
                or payload.expected_profile.model_dump() != personal_details(target)
            )
        )
    ):
        raise HTTPException(409, "This account changed. Refresh and try again.")
    if sensitive:
        verify_current_password(acting, payload.current_password)
        if new_email:
            check_email_available(db, new_email, tokens)
        # Exempt the acting session only when the maintainer edits their own account.
        revoke_other_access(db, target, current_digest, tokens)
    if new_email:
        target.email = new_email
    payload.apply_to(target)
    if payload.new_password:
        target.password_hash = password_hash(payload.new_password)
        audit(db, acting.id, "user.password.change", target.id, actor_name=actor.username)
    # User's existing audit hook records only allowed name/email differences.
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This email is already in use.")
    return user_out(db, target)


class MembershipTags(BaseModel):
    tags: list[str] = Field(max_length=20)
    version: int = Field(ge=0, strict=True)
    membership_id: str = Field(min_length=1, max_length=36)

    @field_validator("tags")
    @classmethod
    def normalize_tags(cls, tags):
        cleaned = [tag.strip() for tag in tags]
        if any(
            not tag or len(tag) > 40 or "," in tag or any(ord(c) < 32 for c in tag)
            for tag in cleaned
        ):
            raise ValueError("Tags must be 1–40 characters without commas or control characters.")
        if len({tag.casefold() for tag in cleaned}) != len(cleaned):
            raise ValueError("Tags must be unique.")
        return cleaned


@router.put("/admin/teams/{team_id}/members/{user_id}/tags")
def update_membership_tags(
    team_id: str,
    user_id: str,
    payload: MembershipTags,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    if not lock_team_for_reference(db, team_id):
        raise HTTPException(404, "Team not found.")
    membership = db.scalar(
        select(Membership)
        .where(Membership.team_id == team_id, Membership.user_id == user_id)
        .with_for_update()
    )
    if not membership:
        raise HTTPException(404, "Membership not found.")
    if membership.tags_version != payload.version or membership.id != payload.membership_id:
        raise HTTPException(409, "Tags changed. Reload and try again.")
    previous = membership.tags
    if previous != payload.tags:
        result = db.execute(
            update(Membership)
            .where(
                Membership.id == membership.id,
                Membership.team_id == team_id,
                Membership.tags_version == payload.version,
            )
            .values(tags=payload.tags, tags_version=payload.version + 1)
        )
        if result.rowcount != 1:
            raise HTTPException(409, "Tags changed. Reload and try again.")
        audit(
            db,
            actor.user_id,
            "membership.tags.update",
            user_id,
            team_id,
            details={"changes": {"tags": {"before": previous, "after": payload.tags}}},
        )
        db.commit()
        return {"tags": payload.tags, "tags_version": payload.version + 1}
    return {"tags": previous, "tags_version": payload.version}


@router.patch("/admin/users/{user_id}")
def change_user(
    user_id: str,
    payload: UserChange,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    # Use the same team-before-account order as roster mutations. If the list
    # changes while waiting, retry instead of making an unlocked role change.
    affected = set(db.scalars(select(Membership.team_id).filter_by(user_id=user_id)))
    if payload.team_id:
        affected.add(payload.team_id)
    if affected:
        locked = db.scalars(
            select(Team).where(Team.id.in_(affected)).order_by(Team.id).with_for_update()
        ).all()
        if (payload.role or payload.team_id is not None) and any(t.deleted_at for t in locked):
            raise HTTPException(409, "Restore the team before changing its memberships.")
    # Lock all maintainers in consistent order so concurrent removals cannot remove both.
    maintainers = db.scalars(
        select(User).where(User.is_maintainer.is_(True)).order_by(User.id).with_for_update()
    ).all()
    user = db.get(User, user_id, populate_existing=True, with_for_update=True)
    if not user:
        raise HTTPException(404, "User not found.")
    disabled = payload.disabled if payload.disabled is not None else user.disabled
    maintaining = payload.is_maintainer if payload.is_maintainer is not None else user.is_maintainer
    if (
        user.is_maintainer
        and not user.disabled
        and (disabled or not maintaining)
        and len([u for u in maintainers if not u.disabled]) <= 1
    ):
        raise HTTPException(409, "Keep at least one active maintainer.")
    memberships = db.scalars(
        select(Membership)
        .where(Membership.user_id == user.id)
        .order_by(Membership.team_id)
        .with_for_update()
    ).all()
    if any(member.team_id not in affected for member in memberships):
        raise HTTPException(409, "Membership changed. Refresh and try again.")
    if (payload.role or payload.team_id is not None) and len(memberships) > 1:
        raise HTTPException(
            409, "This account has multiple memberships and cannot be transferred here."
        )
    if disabled != user.disabled:
        if disabled:
            retire_exports(db, user.id)
            db.execute(delete(TeamJoinCode).where(TeamJoinCode.issuer_user_id == user_id))
        audit(db, actor.user_id, "user.disable" if disabled else "user.enable", user.id)
    if maintaining != user.is_maintainer:
        audit(
            db, actor.user_id, "maintainer.grant" if maintaining else "maintainer.revoke", user.id
        )
    user.disabled = disabled
    user.is_maintainer = maintaining
    if payload.role or payload.team_id is not None:
        membership = memberships[0] if memberships else None
        old_team = membership.team_id if membership else None
        team_id = payload.team_id if payload.team_id is not None else old_team
        if not team_id:
            raise HTTPException(422, "Choose a team before assigning a role.")
        team = db.get(Team, team_id)
        if not team:
            raise HTTPException(404, "Team not found.")
        ensure_affiliation(db, team.organization_id, [user.id])
        previous = membership.role if membership else "none"
        role = payload.role or (membership.role if membership else "player")
        if previous != role and old_team == team_id:
            audit(db, actor.user_id, "role.change." + previous + "." + role, user.id, team_id)
        if old_team != team_id:
            if old_team:
                audit(db, actor.user_id, "membership.depart", user.id, old_team)
            audit(
                db,
                actor.user_id,
                "membership.assign",
                user.id,
                team_id,
                details={
                    "previous_team": old_team,
                    "removed_tags": membership.tags if membership else [],
                },
            )
        if membership:
            if old_team != team_id or membership.role != role:
                invalidate_member(db, membership)
            membership.role = role
            if old_team != team_id:
                membership.tags = []
                membership.tags_version += 1
            membership.team_id = team_id
        else:
            db.add(Membership(id=str(uuid4()), user_id=user.id, team_id=team_id, role=role))
        user.default_team_id = team_id
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    db.commit()
    return user_out(db, user)


@router.post("/admin/users/{user_id}/revoke-sessions")
def revoke(user_id: str, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    if not db.get(User, user_id):
        raise HTTPException(404, "User not found.")
    db.execute(delete(LoginSession).where(LoginSession.user_id == user_id))
    audit(db, actor.user_id, "sessions.revoke", user_id)
    db.commit()
    return {"ok": True}


@router.post("/admin/users/{user_id}/reset-password")
def issue_reset(user_id: str, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    user = db.get(User, user_id)
    if not user or user.disabled or not (result := reset_link(db, user)):
        raise HTTPException(404, "User not found.")
    token, link = result
    audit(db, actor.user_id, "reset.issue", user_id)
    db.commit()
    delivered = deliver(token.email, link, "Password reset") if "@" in token.email else False
    return dict(link=link, expires_at=token.expires_at, delivered=delivered)


def invite_out(t):
    return dict(
        id=t.id,
        email=t.email,
        role=t.role if t.team_id else None,
        expires_at=t.expires_at,
        used=t.used,
        team_id=t.team_id,
        organization_id=t.organization_id,
    )


@router.get("/admin/invitations")
def invitations(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    return [
        invite_out(t)
        for t in db.scalars(
            select(AccountToken)
            .where(
                AccountToken.kind == "invite",
                or_(
                    AccountToken.team_id.is_(None),
                    AccountToken.team_id.in_(select(Team.id).where(Team.deleted_at.is_(None))),
                ),
            )
            .order_by(AccountToken.expires_at.desc())
        )
    ]


@router.post("/admin/invitations", status_code=201)
def invite(
    payload: PlatformInvite, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    team_id = payload.team_id
    if payload.model_fields_set.isdisjoint({"organization_id", "team_id"}):
        # Only legacy callers who omitted both keys can mean their own active
        # team. An explicit null never implies a team, even for a maintainer.
        team_id = actor.team_id
    org_id = registration_scope(db, team_id, payload.organization_id)
    if not org_id:
        raise HTTPException(422, "Choose a club.")
    lock_registration_emails(db, payload.email)
    if db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(409, "Account already exists; edit its membership instead.")
    token, link = token_link(
        db,
        payload.email,
        "invite",
        payload.role,
        team_id,
        scoped_invites=True,
        organization_id=org_id,
    )
    audit(db, actor.user_id, "invitation.issue", token.id, team_id, organization_id=org_id)
    db.commit()
    return {
        **invite_out(token),
        "link": link,
        "delivered": deliver(
            payload.email, link, "Team invitation" if team_id else "Club invitation"
        ),
    }


def lock_club_grant(db, actor, team):
    # A team lock fixes the club; hold the grant against concurrent revocation.
    if not db.scalar(
        select(OrganizationAdmin.user_id)
        .where(
            OrganizationAdmin.user_id == actor.user_id,
            OrganizationAdmin.organization_id == team.organization_id,
        )
        .with_for_update(read=True)
    ):
        raise HTTPException(403, "Club manager access required.")


def team_manager(actor: Identity = Depends(identity), db: Session = Depends(get_db)):
    if actor.mode != "accounts" or actor.role != "manager" or not actor.team_id:
        raise HTTPException(403, "Club manager access required.")
    team = lock_team_for_reference(db, actor.team_id)
    if not team:
        raise HTTPException(403, "Club manager access required.")
    lock_club_grant(db, actor, team)
    return actor


def prevent_cross_team_invite(db, email, team_id):
    if db.scalar(
        select(AccountToken.id)
        .where(
            AccountToken.email == email,
            AccountToken.kind == "invite",
            AccountToken.used.is_(False),
            AccountToken.expires_at > now(),
            or_(AccountToken.team_id.is_(None), AccountToken.team_id != team_id),
        )
        .limit(1)
    ):
        raise HTTPException(409, "Unable to create account. Contact a maintainer.")


@private_router.post("/api/team/members", status_code=201)
def create_team_member(
    payload: DirectMember, actor: Identity = Depends(team_manager), db: Session = Depends(get_db)
):
    if payload.team_id != actor.team_id:
        raise HTTPException(403, "Club manager access required.")
    lock_registration_emails(db, payload.email)
    prevent_cross_team_invite(db, payload.email, actor.team_id)
    try:
        return create_member_for_team(payload, actor, db, scoped_invites=True)
    except HTTPException as error:
        if error.status_code == 409:
            raise HTTPException(409, "Unable to create account. Contact a maintainer.")
        raise


@router.post("/api/team/invitations", status_code=201)
def invite_team_member(
    payload: Invite, actor: Identity = Depends(team_manager), db: Session = Depends(get_db)
):
    if payload.team_id != actor.team_id:
        raise HTTPException(403, "Club manager access required.")
    lock_registration_emails(db, payload.email)
    if db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(409, "Unable to issue invitation. Contact a maintainer.")
    token, link = token_link(
        db, payload.email, "invite", payload.role, actor.team_id, scoped_invites=True
    )
    audit(db, actor.user_id, "invitation.issue", token.id, actor.team_id)
    db.commit()
    return {
        **invite_out(token),
        "link": link,
        "delivered": deliver(payload.email, link, "Team invitation"),
    }


router.include_router(private_router)


@router.delete("/admin/invitations/{token_id}")
def cancel(token_id: str, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    token = db.get(AccountToken, token_id)
    if (
        not token
        or token.kind != "invite"
        or (token.team_id and not lock_team_for_reference(db, token.team_id))
    ):
        raise HTTPException(404, "Invitation not found.")
    token.used = True
    audit(
        db,
        actor.user_id,
        "invitation.cancel",
        token.id,
        token.team_id,
        organization_id=token.organization_id,
    )
    db.commit()
    return {"ok": True}


@router.get("/admin/audit")
def events(
    organization_id: str | None = None,
    platform_only: bool = False,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    if organization_id is not None and platform_only:
        raise HTTPException(422, "Choose either a club or platform-only history.")
    return audit_history(db, organization_id, platform_only=platform_only)


def audit_history(db, organization_id=None, *, scoped=False, platform_only=False):
    statement = select(Audit, User.name).outerjoin(User, Audit.actor == User.id)
    if organization_id is not None:
        statement = statement.where(Audit.organization_id == organization_id)
    if platform_only:
        statement = statement.where(Audit.organization_id.is_(None))
    if scoped:
        # Positive allowlist: never project global credentials, private profile
        # records or unrelated historical actions into a club's event stream.
        statement = statement.where(
            or_(
                *(
                    Audit.action.startswith(prefix, autoescape=True)
                    for prefix in ORGANIZATION_AUDIT_PREFIXES
                    if prefix != "role."
                )
            )
        )
    rows = db.execute(statement.order_by(Audit.created_at.desc(), Audit.id).limit(500))
    return [
        dict(
            id=a.id,
            created_at=a.created_at,
            actor=a.actor,
            actor_name=a.actor_name
            or (member_label(name, a.actor) if name is not None else a.actor),
            action=a.action,
            target=a.target,
            team_id=a.team_id,
            organization_id=a.organization_id,
            details=safe_organization_details(a) if scoped else a.details,
        )
        for a, name in rows
    ]


def safe_organization_details(event):
    # Never pass free-form media contents, account identifiers from earlier
    # teams, or out-of-organization role/transfer details through this view.
    if event.action in {"games.move", "games.copy"}:
        return {
            key: event.details[key]
            for key in ("source_team_id", "destination_team_id", "film_count")
            if key in event.details
        }
    if event.action in {"team.trash", "team.restore", "team.purge"}:
        return {
            key: event.details[key]
            for key in ("title", "deleted_at", "purge_at")
            if key in event.details
        }
    if event.action.startswith(("memberships.", "teams.", "organization.", "team.")):
        changes = event.details.get("changes", {})
        if event.action == "memberships.update" and "team_id" in changes:
            return {}
        allowed = {
            key: changes[key]
            for key in ("name", "color", "role", "members_can_edit_stats")
            if key in changes
        }
        if allowed:
            return {"changes": allowed}
    return {}


@router.get("/admin/diagnostics/storage")
def diagnostics_storage(
    response: Response, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    response.headers["Cache-Control"] = "private, no-store"
    return health.team_storage(db)


@router.get("/admin/diagnostics")
def diagnostics(
    response: Response, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    response.headers["Cache-Control"] = "private, no-store"
    return dict(
        checked_at=now(),
        disk=health.disk_status(),
        worker=health.worker_status(),
        queue=health.queue_status(db),
        backups=health.backup_status(),
        alerts=health_alerts.status(),
        email_configured=bool(config.SMTP_HOST),
        email_delivery_failed=_delivery_failed,
        processing_failures=[
            dict(id=film_id, team_id=team_id, error="Processing failed.")
            for film_id, team_id in db.execute(
                select(Film.id, Film.team_id)
                .join(Team)
                .where(Film.status == "failed", Team.deleted_at.is_(None), outside_session_trash())
                .order_by(Film.created_at.desc(), Film.id)
                .limit(100)
            )
        ],
    )


_delivery_failed = False


def deliver(email, link, subject):
    global _delivery_failed
    if not config.SMTP_HOST:
        return False
    delivered = send_email(
        email, subject, f"{subject}\n\n{link}\n\nThis link expires and can be used once."
    )
    _delivery_failed = not delivered
    return delivered


def send_email(email, subject, body):
    import smtplib
    import ssl
    from email.message import EmailMessage

    try:
        msg = EmailMessage()
        msg["From"] = config.SMTP_FROM
        msg["To"] = email
        msg["Subject"] = subject
        msg.set_content(body)
        with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=10) as smtp:
            if config.SMTP_STARTTLS:
                smtp.starttls(context=ssl.create_default_context())
            if config.SMTP_USERNAME:
                smtp.login(config.SMTP_USERNAME, config.SMTP_PASSWORD)
            smtp.send_message(msg)
        return True
    except (OSError, ValueError, smtplib.SMTPException):
        return False


def bootstrap():
    import argparse, getpass
    from .db import SessionLocal

    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["bootstrap"])
    parser.add_argument("--email", required=True)
    parser.add_argument("--name", required=True)
    args = parser.parse_args()
    email = Email(email=args.email).email
    password = getpass.getpass("Password (12+ characters): ")
    if len(password) < 12 or len(password) > 1024:
        parser.error("Password must be 12–1024 characters.")
    with SessionLocal() as db:
        if db.scalar(select(User).where(User.is_maintainer.is_(True), User.disabled.is_(False))):
            parser.error("An active maintainer already exists. Use administration.")
        # A platform maintainer can recover a completely empty installation.
        # The schema, rather than a particular seed club, is the prerequisite.
        db.execute(select(OrganizationMembership.user_id).limit(1))
        if db.scalar(select(User).where(User.email == email)):
            parser.error("Account already exists.")
        user = User(
            id=str(uuid4()),
            email=email,
            name=args.name,
            password_hash=password_hash(password),
            is_maintainer=True,
            disabled=False,
        )
        db.info["audit_identity"] = Identity(
            username=user.name, role=None, mode="accounts", team_id=None, user_id=user.id
        )
        db.add(user)
        db.flush()
        audit(
            db,
            user.id,
            "users.create",
            user.id,
            actor_name=user.name,
            details={
                "changes": {
                    "email": {"before": None, "after": user.email},
                    "name": {"before": None, "after": user.name},
                    "disabled": {"before": None, "after": False},
                    "is_maintainer": {"before": None, "after": True},
                }
            },
        )
        audit(db, user.id, "maintainer.bootstrap", user.id)
        db.commit()
    print("Initial platform maintainer created without team access.")


if __name__ == "__main__":
    bootstrap()


@router.get("/auth/status")
def auth_status():
    return {"mode": config.AUTH_MODE}
