from datetime import datetime, timezone
from sqlalchemy import (
    CheckConstraint,
    LargeBinary,
    Boolean,
    DateTime,
    false,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column
from .db import Base

INITIAL_ORGANIZATION = "00000000-0000-0000-0000-000000000002"
INITIAL_TEAM = "00000000-0000-0000-0000-000000000001"


def now():
    return datetime.now(timezone.utc)


class Branding:
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    color: Mapped[str | None] = mapped_column(String(7))
    logo_version: Mapped[str | None] = mapped_column(String(36))
    logo: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)


class Organization(Branding, Base):
    __tablename__ = "organizations"


class OrganizationMembership(Base):
    __tablename__ = "organization_memberships"
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True, index=True)


class OrganizationAdmin(Base):
    __tablename__ = "organization_admins"
    __table_args__ = (
        ForeignKeyConstraint(
            ["organization_id", "user_id"],
            ["organization_memberships.organization_id", "organization_memberships.user_id"],
            name="fk_organization_admin_member",
        ),
    )
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True, index=True)


class Team(Branding, Base):
    __tablename__ = "teams"
    # Presentation stays with this team, even when film or memberships move.
    workspace_defaults: Mapped[dict | None] = mapped_column(JSON(none_as_null=True), deferred=True)
    members_can_edit_stats: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    purge_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    organization_id: Mapped[str] = mapped_column(
        ForeignKey("organizations.id"), default=INITIAL_ORGANIZATION, index=True
    )


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    first_name: Mapped[str | None] = mapped_column(String(120))
    last_name: Mapped[str | None] = mapped_column(String(120))
    jersey_number: Mapped[str | None] = mapped_column(String(3))
    position: Mapped[str | None] = mapped_column(String(60))
    password_hash: Mapped[str] = mapped_column(Text)
    disabled: Mapped[bool] = mapped_column(Boolean, default=False)
    is_maintainer: Mapped[bool] = mapped_column(Boolean, default=False)
    default_team_id: Mapped[str | None] = mapped_column(ForeignKey("teams.id", ondelete="SET NULL"))


class ProfileAvatar(Base):
    __tablename__ = "profile_avatars"
    __table_args__ = (
        CheckConstraint(
            "(account_id IS NULL) <> (external_id IS NULL)", name="ck_profile_avatar_owner"
        ),
    )
    version: Mapped[str] = mapped_column(String(36), primary_key=True)
    account_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True
    )
    external_id: Mapped[str | None] = mapped_column(String(140), unique=True)
    image: Mapped[bytes] = mapped_column(LargeBinary)


class PersonalDesk(Base):
    # Private preferences are neither shared TEAM_CONTENT nor audit material.
    __tablename__ = "personal_desks"
    owner: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    team_id: Mapped[str] = mapped_column(
        ForeignKey("teams.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    revision: Mapped[int] = mapped_column(Integer)
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}
    preferences: Mapped[dict] = mapped_column(JSON)
    last: Mapped[str | None] = mapped_column(
        ForeignKey("films.id", ondelete="SET NULL"), index=True
    )


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (
        UniqueConstraint("user_id", "team_id"),
        CheckConstraint("role IN ('coach', 'player')", name="ck_memberships_team_role"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id"))
    role: Mapped[str] = mapped_column(String(10))
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")
    tags_version: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    staff_mode: Mapped[str] = mapped_column(
        String(10),
        CheckConstraint("staff_mode IN ('member','upload','analyst')", name="ck_staff_mode"),
        default="member",
        server_default="member",
    )
    staff_revision: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class StaffGame(Base):
    __tablename__ = "staff_games"
    membership_id: Mapped[str] = mapped_column(
        ForeignKey("memberships.id", ondelete="CASCADE"), primary_key=True
    )
    game_id: Mapped[str] = mapped_column(
        ForeignKey("games.id", ondelete="CASCADE"), primary_key=True, index=True
    )


class LoginSession(Base):
    __tablename__ = "login_sessions"
    digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    idle_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    active_team_id: Mapped[str | None] = mapped_column(ForeignKey("teams.id", ondelete="SET NULL"))


class TeamJoinCode(Base):
    __tablename__ = "team_join_codes"
    digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    issuer_user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(10))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AccountToken(Base):
    __tablename__ = "account_tokens"
    __table_args__ = (
        CheckConstraint("role IN ('coach', 'player')", name="ck_account_tokens_team_role"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64), unique=True)
    kind: Mapped[str] = mapped_column(String(12))
    email: Mapped[str] = mapped_column(String(254))
    team_id: Mapped[str | None] = mapped_column(ForeignKey("teams.id"))
    organization_id: Mapped[str | None] = mapped_column(ForeignKey("organizations.id"), index=True)
    role: Mapped[str] = mapped_column(String(10))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[bool] = mapped_column(Boolean, default=False)


ORGANIZATION_AUDIT_PREFIXES = (
    "organization.",
    "teams.",
    "team.",
    "membership.",
    "memberships.",
    "role.",
    "invitation.",
    "films.",
    "film.",
    "games.",
    "comments.",
    "clips.",
    "drawing.",
    "filter_presets.",
    "metrics.",
    "opponents.",
    "game_matchups.",
    "possessions.",
    "play_fields.",
    "team_templates.",
    "teaching.",
    "roster.",
    "play_presets.",
    "playbook_options.",
)


class Audit(Base):
    __tablename__ = "audit_events"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    actor: Mapped[str] = mapped_column(String(120))
    action: Mapped[str] = mapped_column(String(80))
    target: Mapped[str] = mapped_column(String(120))
    team_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    # Snapshot, not a join: deleted or reassigned teams retain their original history.
    organization_id: Mapped[str | None] = mapped_column(String(36), index=True)
    actor_name: Mapped[str] = mapped_column(String(120), default="", server_default="")
    details: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")
