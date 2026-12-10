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
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from . import config
from .db import get_db
from .models import Film, Game, PlayPreset, PlaybookOption
from .account_models import (
    INITIAL_TEAM,
    AccountToken,
    Audit,
    LoginSession,
    Membership,
    Team,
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


def audit(db, actor, action, target, team_id=None, *, actor_name="", details=None):
    db.add(
        Audit(
            id=str(uuid4()),
            actor=actor,
            action=action,
            target=target,
            team_id=team_id,
            actor_name=actor_name,
            details=details or {},
        )
    )


class Identity(BaseModel):
    username: str
    role: str
    mode: str
    email: str = ""
    is_maintainer: bool = False
    team_id: str | None = INITIAL_TEAM
    team_name: str | None = None
    user_id: str | None = None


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
    membership = db.scalar(
        select(Membership).where(Membership.user_id == user.id).order_by(Membership.team_id)
    )
    return Identity(
        username=user.name,
        role=membership.role if membership else "player",
        mode="accounts",
        email=user.email,
        is_maintainer=user.is_maintainer,
        team_id=membership.team_id if membership else None,
        user_id=user.id,
    )


def default_team(db):
    team = db.get(Team, INITIAL_TEAM) or db.scalar(select(Team).order_by(Team.id).limit(1))
    if not team:
        raise HTTPException(409, "No team is available.")
    return team.id


def identity(request: Request, db: Session = Depends(get_db)):
    csrf(request)
    if config.AUTH_MODE == "accounts":
        return account_identity(request, db)
    if config.AUTH_MODE == "development":
        return Identity(username="dev-coach", role="coach", mode="development")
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
    return Identity(
        username=username,
        role="coach" if username in config.FILMHUB_COACH_USERS else "player",
        mode="proxy",
    )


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
        if "@" not in value or any(c.isspace() for c in value):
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


class DirectMember(BaseModel):
    username: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=12, max_length=1024)
    team_id: str = Field(min_length=1, max_length=36)
    role: Literal["coach", "player"] = "player"

    @field_validator("username")
    @classmethod
    def normalize_username(cls, value):
        value = value.strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9_.-]{0,119}", value):
            raise ValueError("Use letters, numbers, dots, underscores or hyphens for the username.")
        return value


class Password(BaseModel):
    token: str = Field(max_length=200)
    password: str = Field(min_length=12, max_length=1024)


class Accept(Password):
    name: str = Field(min_length=1, max_length=120)


class Invite(Email):
    team_id: str | None = None
    role: Literal["coach", "player"] = "player"


class UserChange(BaseModel):
    team_id: str | None = None
    disabled: bool | None = None
    is_maintainer: bool | None = None
    role: Literal["coach", "player"] | None = None


def start_session(db, response, user):
    token = secrets.token_urlsafe(32)
    current = now()
    db.add(
        LoginSession(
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


def token_link(db, email, kind, role="player", team_id=None):
    team_id = team_id or default_team(db)
    db.execute(
        update(AccountToken)
        .where(
            AccountToken.email == email,
            AccountToken.kind == kind,
        )
        .values(used=True)
    )
    raw = secrets.token_urlsafe(32)
    token = AccountToken(
        id=str(uuid4()),
        digest=digest(raw),
        kind=kind,
        email=email,
        team_id=team_id,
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
    user = db.scalar(select(User).where(User.email == payload.email))
    valid = verify(payload.password, user.password_hash if user else DUMMY)
    if not user or not valid or user.disabled:
        rate_limit(account_key, 10)
        raise HTTPException(401, "Invalid email or password.")
    with _attempt_lock:
        _attempts.pop(account_key, None)
    start_session(db, response, user)
    audit(db, user.id, "login", user.id)
    db.commit()
    membership = db.scalar(
        select(Membership).where(Membership.user_id == user.id).order_by(Membership.team_id)
    )
    return Identity(
        username=user.name,
        role=membership.role if membership else "player",
        mode="accounts",
        email=user.email,
        is_maintainer=user.is_maintainer,
        team_id=membership.team_id if membership else None,
        user_id=user.id,
    )


@router.post("/auth/logout", dependencies=[Depends(account_mode)])
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    session_digest = digest(request.cookies.get(COOKIE, ""))
    session = db.get(LoginSession, session_digest)
    user = (
        db.get(User, session.user_id)
        if session and unexpired(session.expires_at) and unexpired(session.idle_expires_at)
        else None
    )
    if user and not user.disabled:
        audit(db, user.id, "logout", user.id)
    db.execute(delete(LoginSession).where(LoginSession.digest == session_digest))
    db.commit()
    response.delete_cookie(
        COOKIE, path="/", secure=config.AUTH_COOKIE_SECURE, httponly=True, samesite="lax"
    )
    return {"ok": True}


@router.post("/auth/accept-invite", dependencies=[Depends(account_mode)])
def accept(payload: Accept, response: Response, db: Session = Depends(get_db)):
    token = consume(db, payload.token, "invite")
    if db.scalar(select(User).where(User.email == token.email)):
        raise HTTPException(409, "This account already exists. Ask a maintainer for access.")
    user = User(
        id=str(uuid4()),
        email=token.email,
        name=payload.name.strip(),
        password_hash=password_hash(payload.password),
        disabled=False,
        is_maintainer=False,
    )
    if not user.name:
        raise HTTPException(422, "Please enter a name.")
    db.add(user)
    db.flush()
    db.add(Membership(id=str(uuid4()), user_id=user.id, team_id=token.team_id, role=token.role))
    start_session(db, response, user)
    audit(db, user.id, "invitation.accept", token.id, token.team_id)
    db.commit()
    return Identity(
        username=user.name,
        email=user.email,
        role=token.role,
        mode="accounts",
        team_id=token.team_id,
        user_id=user.id,
    )


@router.post("/auth/forgot-password", dependencies=[Depends(account_mode)])
def forgot(payload: Email, db: Session = Depends(get_db)):
    if config.SMTP_HOST:
        user = db.scalar(select(User).where(User.email == payload.email, User.disabled.is_(False)))
        if user:
            token, link = token_link(db, user.email, "reset")
            db.commit()
            deliver(user.email, link, "Password reset")
    return {"ok": True}


@router.post("/auth/reset-password", dependencies=[Depends(account_mode)])
def reset(payload: Password, db: Session = Depends(get_db)):
    token = consume(db, payload.token, "reset")
    user = db.scalar(
        select(User).where(User.email == token.email, User.disabled.is_(False)).with_for_update()
    )
    if not user:
        raise HTTPException(400, "This link is invalid or expired.")
    user.password_hash = password_hash(payload.password)
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    audit(db, user.id, "password.reset", user.id)
    db.commit()
    return {"ok": True}


class TeamName(BaseModel):
    name: str = Field(min_length=1, max_length=120)

    @field_validator("name", mode="before")
    @classmethod
    def trim(cls, name):
        return name.strip() if isinstance(name, str) else name


@router.get("/admin/teams")
def list_teams(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    return [
        dict(id=t.id, name=t.name) for t in db.scalars(select(Team).order_by(Team.name, Team.id))
    ]


@router.post("/admin/teams", status_code=201)
def create_team(
    payload: TeamName, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    team = Team(id=str(uuid4()), name=payload.name)
    db.add(team)
    db.flush()
    audit(db, actor.user_id, "team.create", team.id, team.id)
    db.commit()
    return dict(id=team.id, name=team.name)


@router.patch("/admin/teams/{team_id}")
def rename_team(
    team_id: str,
    payload: TeamName,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    team = db.get(Team, team_id)
    if not team:
        raise HTTPException(404, "Team not found.")
    team.name = payload.name
    audit(db, actor.user_id, "team.rename", team.id, team.id)
    db.commit()
    return dict(id=team.id, name=team.name)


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
        .where(Team.id.in_([team_id, payload.destination_team_id]))
        .order_by(Team.id)
        .with_for_update()
    ).all()
    if len(teams) != 2:
        raise HTTPException(404, "Team not found.")

    source_members = db.scalars(
        select(Membership).where(Membership.team_id == team_id).with_for_update()
    ).all()
    member_ids = [member.user_id for member in source_members]
    if member_ids and db.scalar(
        select(Membership.id)
        .where(
            Membership.team_id == payload.destination_team_id, Membership.user_id.in_(member_ids)
        )
        .limit(1)
    ):
        raise HTTPException(409, "A member already belongs to the destination team.")
    source_options = db.scalars(
        select(PlaybookOption).where(PlaybookOption.team_id == team_id)
    ).all()
    destination_options = {
        (option.field, option.value.casefold())
        for option in db.scalars(
            select(PlaybookOption).where(PlaybookOption.team_id == payload.destination_team_id)
        )
    }
    try:
        # Choices have no metadata beyond field and value; retain destination duplicates.
        for option in source_options:
            if (option.field, option.value.casefold()) in destination_options:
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
        for model in (Game, Film, PlayPreset, PlaybookOption, Membership):
            db.execute(
                update(model)
                .where(model.team_id == team_id)
                .values(team_id=payload.destination_team_id)
            )
        audit(
            db,
            actor.user_id,
            "team.delete",
            team_id,
            team_id,
            details={"destination_team_id": payload.destination_team_id},
        )
        db.delete(next(team for team in teams if team.id == team_id))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "The team changed during transfer. Refresh and try again.")
    return {"ok": True}


def user_out(db, user):
    membership = db.scalar(
        select(Membership).where(Membership.user_id == user.id).order_by(Membership.team_id)
    )
    return dict(
        id=user.id,
        email=user.email,
        name=user.name,
        disabled=user.disabled,
        is_maintainer=user.is_maintainer,
        role=membership.role if membership else None,
        team_id=membership.team_id if membership else None,
        membership_id=membership.id if membership else None,
        tags=membership.tags if membership else [],
        tags_version=membership.tags_version if membership else None,
    )


class PrivateValidationRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def safe_handler(request):
            try:
                return await handler(request)
            except RequestValidationError:
                return JSONResponse(status_code=422, content={"detail": "Invalid member details."})

        return safe_handler


member_creation_router = APIRouter(route_class=PrivateValidationRoute)


@member_creation_router.post("/admin/users", status_code=201)
def create_member(
    payload: DirectMember, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)
):
    if not db.get(Team, payload.team_id):
        raise HTTPException(404, "Team not found.")
    if db.scalar(select(User).where(User.email == payload.username)):
        raise HTTPException(409, "This username is already in use.")
    user = User(
        id=str(uuid4()),
        email=payload.username,
        name=payload.username,
        password_hash=password_hash(payload.password),
        disabled=False,
        is_maintainer=False,
    )
    db.add(user)
    try:
        db.flush()
        db.add(
            Membership(id=str(uuid4()), user_id=user.id, team_id=payload.team_id, role=payload.role)
        )
        audit(db, actor.user_id, "user.create", user.id, payload.team_id)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This username is already in use.")
    return user_out(db, user)


router.include_router(member_creation_router)


@router.get("/admin/users")
def users(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    return [user_out(db, u) for u in db.scalars(select(User).order_by(User.email))]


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
    # Lock all maintainers in consistent order so concurrent removals cannot remove both.
    maintainers = db.scalars(
        select(User).where(User.is_maintainer.is_(True)).order_by(User.id).with_for_update()
    ).all()
    user = db.get(User, user_id)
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
    if disabled != user.disabled:
        audit(db, actor.user_id, "user.disable" if disabled else "user.enable", user.id)
    if maintaining != user.is_maintainer:
        audit(
            db, actor.user_id, "maintainer.grant" if maintaining else "maintainer.revoke", user.id
        )
    user.disabled = disabled
    user.is_maintainer = maintaining
    if payload.role or payload.team_id is not None:
        memberships = db.scalars(
            select(Membership)
            .where(Membership.user_id == user.id)
            .order_by(Membership.team_id)
            .with_for_update()
        ).all()
        membership = memberships[0] if memberships else None
        old_team = membership.team_id if membership else None
        team_id = payload.team_id if payload.team_id is not None else old_team or default_team(db)
        if not db.get(Team, team_id):
            raise HTTPException(404, "Team not found.")
        if len(memberships) > 1 and team_id != old_team:
            raise HTTPException(
                409, "This account has multiple memberships and cannot be transferred here."
            )
        previous = membership.role if membership else "none"
        role = payload.role or (membership.role if membership else "player")
        if previous != role:
            audit(db, actor.user_id, "role.change." + previous + "." + role, user.id, team_id)
        if old_team != team_id:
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
            membership.role = role
            if old_team != team_id:
                membership.tags = []
                membership.tags_version += 1
            membership.team_id = team_id
        else:
            db.add(Membership(id=str(uuid4()), user_id=user.id, team_id=team_id, role=role))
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
    if not user or user.disabled:
        raise HTTPException(404, "User not found.")
    token, link = token_link(db, user.email, "reset")
    audit(db, actor.user_id, "reset.issue", user_id)
    db.commit()
    delivered = deliver(user.email, link, "Password reset") if "@" in user.email else False
    return dict(link=link, expires_at=token.expires_at, delivered=delivered)


def invite_out(t):
    return dict(
        id=t.id, email=t.email, role=t.role, expires_at=t.expires_at, used=t.used, team_id=t.team_id
    )


@router.get("/admin/invitations")
def invitations(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    return [
        invite_out(t)
        for t in db.scalars(
            select(AccountToken)
            .where(AccountToken.kind == "invite")
            .order_by(AccountToken.expires_at.desc())
        )
    ]


@router.post("/admin/invitations", status_code=201)
def invite(payload: Invite, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    if db.scalar(select(User).where(User.email == payload.email)):
        raise HTTPException(409, "Account already exists; edit its membership instead.")
    team_id = payload.team_id or actor.team_id or default_team(db)
    if not db.get(Team, team_id):
        raise HTTPException(404, "Team not found.")
    token, link = token_link(db, payload.email, "invite", payload.role, team_id)
    audit(db, actor.user_id, "invitation.issue", token.id, team_id)
    db.commit()
    return {
        **invite_out(token),
        "link": link,
        "delivered": deliver(payload.email, link, "Team invitation"),
    }


@router.delete("/admin/invitations/{token_id}")
def cancel(token_id: str, actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    token = db.get(AccountToken, token_id)
    if not token or token.kind != "invite":
        raise HTTPException(404, "Invitation not found.")
    token.used = True
    audit(db, actor.user_id, "invitation.cancel", token.id, token.team_id)
    db.commit()
    return {"ok": True}


@router.get("/admin/audit")
def events(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Audit, User.name)
        .outerjoin(User, Audit.actor == User.id)
        .order_by(Audit.created_at.desc(), Audit.id)
        .limit(500)
    )
    return [
        dict(
            id=a.id,
            created_at=a.created_at,
            actor=a.actor,
            actor_name=a.actor_name or name or a.actor,
            action=a.action,
            target=a.target,
            team_id=a.team_id,
            details=a.details,
        )
        for a, name in rows
    ]


@router.get("/admin/diagnostics")
def diagnostics(actor: Identity = Depends(maintainer), db: Session = Depends(get_db)):
    from .models import Film

    return dict(
        email_configured=bool(config.SMTP_HOST),
        email_delivery_failed=_delivery_failed,
        processing_failures=[
            dict(id=f.id, team_id=f.team_id, error=f.processing_error)
            for f in db.scalars(select(Film).where(Film.status == "failed").limit(100))
        ],
    )


_delivery_failed = False


def deliver(email, link, subject):
    global _delivery_failed
    if not config.SMTP_HOST:
        return False
    import smtplib
    import ssl
    from email.message import EmailMessage

    msg = EmailMessage()
    msg["From"] = config.SMTP_FROM
    msg["To"] = email
    msg["Subject"] = subject
    msg.set_content(f"{subject}\n\n{link}\n\nThis link expires and can be used once.")
    try:
        with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=10) as smtp:
            if config.SMTP_STARTTLS:
                smtp.starttls(context=ssl.create_default_context())
            if config.SMTP_USERNAME:
                smtp.login(config.SMTP_USERNAME, config.SMTP_PASSWORD)
            smtp.send_message(msg)
        _delivery_failed = False
        return True
    except (OSError, smtplib.SMTPException):
        _delivery_failed = True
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
        if not db.get(Team, INITIAL_TEAM):
            parser.error("Run the reviewed schema migration first.")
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
        db.add(user)
        db.flush()
        db.add(Membership(id=str(uuid4()), user_id=user.id, team_id=INITIAL_TEAM, role="coach"))
        audit(db, user.id, "maintainer.bootstrap", user.id, INITIAL_TEAM)
        db.commit()
    print("Initial maintainer and coach membership created.")


if __name__ == "__main__":
    bootstrap()


@router.get("/auth/status")
def auth_status():
    return {"mode": config.AUTH_MODE}
