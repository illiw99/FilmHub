"""Per-film roster roles, private selection, lesson quiz and account Q&A."""

from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


class ParticipantSet(Base):
    __tablename__ = "participant_sets"
    __table_args__ = (CheckConstraint("revision >= 1", name="ck_participant_set_revision"),)
    film_id: Mapped[str] = mapped_column(
        ForeignKey("films.id", ondelete="CASCADE"), primary_key=True
    )
    revision: Mapped[int] = mapped_column()
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class ParticipantTag(Base):
    __tablename__ = "participant_tags"
    __table_args__ = (
        ForeignKeyConstraint(
            ["player_id", "season"],
            ["roster_entries.id", "roster_entries.season"],
            ondelete="CASCADE",
        ),
        Index("ix_participant_roster", "player_id", "season"),
        UniqueConstraint("film_id", "player_id", "role", name="uq_participant_role"),
        CheckConstraint("position BETWEEN 0 AND 39", name="ck_participant_position"),
        CheckConstraint("role <> ''", name="ck_participant_role"),
    )
    film_id: Mapped[str] = mapped_column(
        ForeignKey("participant_sets.film_id", ondelete="CASCADE"), primary_key=True
    )
    position: Mapped[int] = mapped_column(primary_key=True)
    player_id: Mapped[str] = mapped_column(String(36))
    season: Mapped[str] = mapped_column(String(120))
    role: Mapped[str] = mapped_column(String(60))


class PersonalParticipant(Base):
    __tablename__ = "personal_participants"
    owner: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    team_id: Mapped[str] = mapped_column(
        ForeignKey("teams.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    player_id: Mapped[str] = mapped_column(
        ForeignKey("roster_players.id", ondelete="CASCADE"), index=True
    )


class TeachingQuiz(Base):
    __tablename__ = "teaching_quizzes"
    __table_args__ = (
        CheckConstraint("revision >= 1", name="ck_quiz_revision"),
        CheckConstraint("seconds >= 0 AND seconds < 86400", name="ck_quiz_seconds"),
    )
    item_id: Mapped[str] = mapped_column(
        ForeignKey("teaching_items.id", ondelete="CASCADE"), primary_key=True
    )
    film_id: Mapped[str] = mapped_column(ForeignKey("films.id", ondelete="CASCADE"), index=True)
    # A removed quiz retains only its version, so an old answer cannot unlock a later quiz.
    question: Mapped[str | None] = mapped_column(String(1000))
    explanation: Mapped[str] = mapped_column(String(2000))
    seconds: Mapped[float] = mapped_column(Float)
    revision: Mapped[int] = mapped_column()
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class FilmQuestion(Base):
    __tablename__ = "film_questions"
    __table_args__ = (
        CheckConstraint("seconds >= 0 AND seconds < 86400", name="ck_question_seconds"),
        CheckConstraint(
            "answer IS NOT NULL OR (answered_by IS NULL AND NOT read)", name="ck_question_reply"
        ),
        Index("ix_question_inbox", "team_id", "created_at"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"))
    film_id: Mapped[str] = mapped_column(ForeignKey("films.id", ondelete="CASCADE"), index=True)
    owner: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    seconds: Mapped[float] = mapped_column(Float)
    question: Mapped[str] = mapped_column(String(1000))
    answer: Mapped[str | None] = mapped_column(String(2000))
    answered_by: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), index=True
    )
    read: Mapped[bool] = mapped_column(default=False)
