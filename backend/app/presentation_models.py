"""Private teaching material, playback clocks and one-use command receipts."""

from datetime import datetime

from sqlalchemy import JSON, CheckConstraint, DateTime, Float, ForeignKey, String, delete, select
from sqlalchemy.orm import Mapped, mapped_column

from .account_models import LoginSession
from .db import Base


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


def retire_logins(db, *conditions):
    # Invalidate even a brief switch away and back. Logout and account
    # revocation remove the login itself, cascading through command receipts.
    logins = select(LoginSession.digest).where(*conditions)
    db.execute(delete(Presentation).where(Presentation.login_digest.in_(logins)))


def retire_items(db, items, *, permanent=False):
    # Trash can restore a cue, but it cannot revive a previous live broadcast.
    db.execute(delete(Presentation).where(Presentation.item_id.in_(items)))
    if permanent:
        db.execute(delete(TeachingCue).where(TeachingCue.item_id.in_(items)))
