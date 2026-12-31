"""Private teaching material, playback clocks and one-use command receipts."""

from datetime import datetime

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    String,
    delete,
    func,
    select,
    update,
)
from sqlalchemy.orm import Mapped, column_property, mapped_column

from .account_models import LoginSession
from .db import Base
from .player_review_models import TeachingQuiz


class TeachingCue(Base):
    __tablename__ = "teaching_cues"
    __table_args__ = (CheckConstraint("revision >= 1", name="ck_cue_revision"),)
    item_id: Mapped[str] = mapped_column(
        ForeignKey("teaching_items.id", ondelete="CASCADE"), primary_key=True
    )
    owner: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    film_id: Mapped[str] = mapped_column(ForeignKey("films.id", ondelete="CASCADE"), index=True)
    revision: Mapped[int] = mapped_column()
    prompt: Mapped[str] = mapped_column(String(2000))
    layers: Mapped[list[dict]] = mapped_column(JSON)
    # A phone needs only the availability of the next reveal, never drawing data.
    layer_count = column_property(func.json_array_length(layers), deferred=True)
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class Presentation(Base):
    # The login binds both owner and active team. Changing the playlist or
    # editing a cue invalidates the authorized view instead of revealing new data.
    __tablename__ = "presentations"
    __table_args__ = (
        CheckConstraint(
            "revision >= 1 AND board_revision >= 1 AND cue_revision >= 0",
            name="ck_presentation_revisions",
        ),
        CheckConstraint("revealed BETWEEN 0 AND 20", name="ck_presentation_layers"),
        CheckConstraint("time BETWEEN 0 AND 86400", name="ck_presentation_clock"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    login_digest: Mapped[str] = mapped_column(
        ForeignKey("login_sessions.digest", ondelete="CASCADE"), index=True
    )
    role: Mapped[str] = mapped_column(String(10))
    item_id: Mapped[str] = mapped_column(
        ForeignKey("teaching_items.id", ondelete="CASCADE"), index=True
    )
    board_revision: Mapped[int]
    cue_revision: Mapped[int]
    revision: Mapped[int] = mapped_column()
    playing: Mapped[bool]
    time: Mapped[float] = mapped_column(Float)
    revealed: Mapped[int]
    clock_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    deadline: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class PresentationCommand(Base):
    __tablename__ = "presentation_commands"
    presentation_id: Mapped[str] = mapped_column(
        ForeignKey("presentations.id", ondelete="CASCADE"), primary_key=True
    )
    command_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    expected: Mapped[int]
    action: Mapped[str] = mapped_column(String(10))
    time: Mapped[float | None] = mapped_column(Float)


class PresentationControl(Base):
    __tablename__ = "presentation_controls"
    __table_args__ = (
        CheckConstraint(
            "(login_digest IS NULL AND paired_revision IS NULL "
            "AND challenge_digest IS NOT NULL AND expires_at IS NOT NULL) OR "
            "(login_digest IS NOT NULL AND paired_revision IS NOT NULL AND paired_revision >= 1 "
            "AND challenge_digest IS NULL AND expires_at IS NULL)",
            name="ck_control_pairing",
        ),
    )
    presentation_id: Mapped[str] = mapped_column(
        ForeignKey("presentations.id", ondelete="CASCADE"), primary_key=True
    )
    login_digest: Mapped[str | None] = mapped_column(
        ForeignKey("login_sessions.digest", ondelete="CASCADE"), index=True
    )
    paired_revision: Mapped[int | None]
    challenge_digest: Mapped[str | None] = mapped_column(String(64))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


def has_controller(db, meeting_id, timestamp):
    actor = db.info["audit_identity"]
    return (
        db.scalar(
            select(PresentationControl.presentation_id)
            .join(LoginSession)
            .where(
                PresentationControl.presentation_id == meeting_id,
                LoginSession.user_id == actor.user_id,
                LoginSession.active_team_id == actor.team_id,
                LoginSession.expires_at > timestamp,
                LoginSession.idle_expires_at > timestamp,
            )
        )
        is not None
    )


def retire_logins(db, *conditions):
    # Invalidate even a brief switch away and back. Logout and account
    # revocation remove the login itself, cascading through command receipts.
    logins = select(LoginSession.digest).where(*conditions)
    # Losing a paired phone leaves the presenter running. Advance its revision
    # so another browser cannot replay an input from the retired pairing.
    unpaired = db.scalars(
        delete(PresentationControl)
        .where(PresentationControl.login_digest.in_(logins))
        .returning(PresentationControl.presentation_id)
    ).all()
    if unpaired:
        db.execute(
            update(Presentation)
            .where(Presentation.id.in_(unpaired))
            .values(revision=Presentation.revision + 1)
        )
    db.execute(delete(Presentation).where(Presentation.login_digest.in_(logins)))


def retire_items(db, items, *, permanent=False):
    # Trash can restore a cue, but it cannot revive a previous live broadcast.
    db.execute(delete(Presentation).where(Presentation.item_id.in_(items)))
    if permanent:
        db.execute(delete(TeachingCue).where(TeachingCue.item_id.in_(items)))
        # A removed occurrence may reference film currently hidden in Trash.
        quizzes = TeachingQuiz.__table__
        db.execute(delete(quizzes).where(quizzes.c.item_id.in_(items)))
