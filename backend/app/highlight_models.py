"""Approval belongs to the source team. Jobs belong to one exporting account."""

from datetime import datetime

from sqlalchemy import JSON, CheckConstraint, DateTime, ForeignKey, Index, String, text, update
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


class Nomination(Base):
    __tablename__ = "highlight_nominations"
    __table_args__ = (
        CheckConstraint("revision >= 1", name="ck_nomination_revision"),
        CheckConstraint("nominated OR (NOT approved AND NOT consent)", name="ck_nomination_checks"),
    )
    film_id: Mapped[str] = mapped_column(
        ForeignKey("films.id", ondelete="CASCADE"), primary_key=True
    )
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    revision: Mapped[int] = mapped_column()
    nominated: Mapped[bool]
    consent: Mapped[bool]
    approved: Mapped[bool]
    source_stamp: Mapped[str] = mapped_column(String(64))
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class HighlightJob(Base):
    __tablename__ = "highlight_jobs"
    __table_args__ = (
        Index("ix_highlight_history", "owner", "team_id", "created_at"),
        Index("ix_highlight_queue", "state", "created_at"),
        Index(
            "uq_highlight_active",
            "owner",
            unique=True,
            postgresql_where=text("state IN ('queued','processing')"),
            sqlite_where=text("state IN ('queued','processing')"),
        ),
        CheckConstraint(
            "state IN ('queued','processing','ready','failed','unavailable')",
            name="ck_highlight_state",
        ),
        CheckConstraint("attempts BETWEEN 0 AND 2", name="ck_highlight_attempts"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    owner: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    state: Mapped[str] = mapped_column(String(16))
    reason: Mapped[str | None] = mapped_column(String(16))
    # Immutable ordered references include the exact approval revision, never film metadata.
    items: Mapped[list[dict]] = mapped_column(JSON)
    attempts: Mapped[int]
    artifact: Mapped[str] = mapped_column(String(36), unique=True)
    output_stamp: Mapped[str | None] = mapped_column(String(64))


def revoke_highlights(db, team_id, film_ids=None, *, destination=None):
    """Retain a generation even across move-away/move-back or trash/restore."""
    query = update(Nomination).where(Nomination.team_id == team_id)
    if film_ids is not None:
        query = query.where(Nomination.film_id.in_(film_ids))
    if destination:
        query = query.values(team_id=destination, nominated=False, source_stamp="")
    db.execute(query.values(approved=False, consent=False, revision=Nomination.revision + 1))


def retire_exports(db, owner, teams=None):
    query = update(HighlightJob).where(
        HighlightJob.owner == owner, HighlightJob.state.in_(("queued", "processing", "ready"))
    )
    if teams is not None:
        query = query.where(HighlightJob.team_id.in_(teams))
    db.execute(query.values(state="unavailable", reason="access"))
