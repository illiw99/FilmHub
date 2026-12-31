from datetime import date, datetime, timezone
from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    JSON,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    Index,
    String,
    Text,
    UniqueConstraint,
    select,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.orm.collections import attribute_keyed_dict
from .db import Base
from .account_models import INITIAL_TEAM


class Game(Base):
    __tablename__ = "games"
    team_id: Mapped[str] = mapped_column(
        ForeignKey("teams.id"), default=INITIAL_TEAM, server_default=INITIAL_TEAM, index=True
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    title: Mapped[str] = mapped_column(String(120))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    purge_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    opponent: Mapped[str] = mapped_column(String(120), default="")
    home_team: Mapped[str] = mapped_column(String(58), default="", server_default="")
    away_team: Mapped[str] = mapped_column(String(58), default="", server_default="")
    session_type: Mapped[str] = mapped_column(String(20), default="match", server_default="match")
    event: Mapped[str] = mapped_column(String(120), default="", server_default="")
    participants: Mapped[str] = mapped_column(String(240), default="", server_default="")
    season: Mapped[str] = mapped_column(String(120), default="", server_default="")
    week: Mapped[int | None] = mapped_column(
        Integer,
        CheckConstraint(
            "week BETWEEN 1 AND 999 AND week = CAST(week AS INTEGER)", name="valid_session_week"
        ),
        nullable=True,
    )
    played_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="", server_default="")
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class Opponent(Base):
    __tablename__ = "opponents"
    __table_args__ = (CheckConstraint("revision >= 1", name="ck_opponent_revision"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    aliases: Mapped[list[str]] = mapped_column(JSON)
    former_names: Mapped[list[str]] = mapped_column(JSON)
    notes: Mapped[str] = mapped_column(Text)
    revision: Mapped[int] = mapped_column()
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class GameMatchup(Base):
    __tablename__ = "game_matchups"
    __table_args__ = (
        CheckConstraint("revision >= 1", name="ck_matchup_revision"),
        CheckConstraint(
            "(home_id IS NULL AND away_id IS NULL AND offense_id IS NULL) OR "
            "(home_id IS NOT NULL AND away_id IS NOT NULL AND home_id <> away_id AND "
            "(offense_id IS NULL OR offense_id IN (home_id, away_id)))",
            name="ck_matchup_participants",
        ),
    )
    id: Mapped[str] = mapped_column(
        "game_id", ForeignKey("games.id", ondelete="CASCADE"), primary_key=True
    )
    home_id: Mapped[str | None] = mapped_column(ForeignKey("opponents.id"), index=True)
    away_id: Mapped[str | None] = mapped_column(ForeignKey("opponents.id"), index=True)
    offense_id: Mapped[str | None] = mapped_column(ForeignKey("opponents.id"))
    revision: Mapped[int] = mapped_column()
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class PossessionSheet(Base):
    __tablename__ = "possession_sheets"
    __table_args__ = (
        CheckConstraint("revision >= 1", name="ck_possession_revision"),
        CheckConstraint("red_zone BETWEEN 0 AND 1000", name="ck_possession_red_zone"),
    )
    game_id: Mapped[str] = mapped_column(
        ForeignKey("games.id", ondelete="CASCADE"), primary_key=True
    )
    revision: Mapped[int] = mapped_column()
    red_zone: Mapped[int | None]
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class PossessionPlay(Base):
    __tablename__ = "possession_plays"
    __table_args__ = (
        CheckConstraint("to_goal BETWEEN 0 AND 1000", name="ck_possession_to_goal"),
        CheckConstraint("gain BETWEEN -1000 AND 1000", name="ck_possession_gain"),
        CheckConstraint("points BETWEEN 0 AND 1000", name="ck_possession_points"),
    )
    film_id: Mapped[str] = mapped_column(
        ForeignKey("films.id", ondelete="CASCADE"), primary_key=True
    )
    drive: Mapped[str] = mapped_column(String(60))
    to_goal: Mapped[int | None]
    gain: Mapped[int | None]
    points: Mapped[int | None]
    outcome: Mapped[str] = mapped_column(String(120))
    target_id: Mapped[str | None] = mapped_column(
        ForeignKey("roster_players.id", ondelete="SET NULL")
    )


class RosterPlayer(Base):
    # A guest can have a history across seasons without ever holding an account.
    __tablename__ = "roster_players"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)


class RosterEntry(Base):
    __tablename__ = "roster_entries"
    __table_args__ = (
        CheckConstraint("revision >= 1", name="ck_roster_revision"),
        CheckConstraint("name <> '' OR number <> ''", name="ck_roster_identity"),
    )
    id: Mapped[str] = mapped_column(
        ForeignKey("roster_players.id", ondelete="CASCADE"), primary_key=True
    )
    season: Mapped[str] = mapped_column(String(120), primary_key=True)
    revision: Mapped[int] = mapped_column()
    name: Mapped[str] = mapped_column(String(120))
    number: Mapped[str] = mapped_column(String(120))
    position: Mapped[str] = mapped_column(String(120))
    active: Mapped[bool]
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class FilmPlayerLink(Base):
    __tablename__ = "film_player_links"
    __table_args__ = (
        ForeignKeyConstraint(
            ["player_id", "season"],
            ["roster_entries.id", "roster_entries.season"],
            ondelete="CASCADE",
        ),
        Index("ix_film_player_season", "player_id", "season"),
    )
    film_id: Mapped[str] = mapped_column(
        ForeignKey("films.id", ondelete="CASCADE"), primary_key=True
    )
    field: Mapped[str] = mapped_column(String(43), primary_key=True)
    player_id: Mapped[str] = mapped_column(String(36))
    season: Mapped[str] = mapped_column(String(120))


class Film(Base):
    __tablename__ = "films"
    team_id: Mapped[str] = mapped_column(
        ForeignKey("teams.id"), default=INITIAL_TEAM, server_default=INITIAL_TEAM, index=True
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    title: Mapped[str] = mapped_column(String(120))
    opponent: Mapped[str] = mapped_column(String(120), default="")
    game_id: Mapped[str | None] = mapped_column(
        ForeignKey("games.id", name="fk_films_game_id_games"), index=True, nullable=True
    )
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    notes: Mapped[str] = mapped_column(Text, default="")
    down: Mapped[int | None] = mapped_column(Integer, nullable=True)  # 0 = PAT; 1–4 = down
    distance: Mapped[int | None] = mapped_column(Integer, nullable=True)
    formation: Mapped[str] = mapped_column(String(120), default="", server_default="")
    offense_call: Mapped[str] = mapped_column(String(120), default="", server_default="")
    defense_call: Mapped[str] = mapped_column(String(120), default="", server_default="")
    result: Mapped[str] = mapped_column(String(120), default="", server_default="")
    pass_outcome: Mapped[str | None] = mapped_column(String(20), nullable=True)
    custom_fields: Mapped[dict[str, str | int | float | bool]] = mapped_column(
        JSON, default=dict, server_default="{}"
    )
    scout: Mapped[dict[str, str]] = mapped_column(JSON, default=dict, server_default="{}")
    participants: Mapped[dict[str, FilmPlayerLink]] = relationship(
        collection_class=attribute_keyed_dict("field"), cascade="all, delete-orphan"
    )
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")
    comment: Mapped[str] = mapped_column(Text, default="", server_default="")
    filename: Mapped[str] = mapped_column(String(50), unique=True)
    source_sha256: Mapped[str | None] = mapped_column(String(64), index=True)
    content_type: Mapped[str] = mapped_column(String(40))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(20), default="queued", server_default="original")
    preview_status: Mapped[str | None] = mapped_column(
        String(12),
        CheckConstraint(
            "preview_status IN ('queued','processing','ready','failed','skipped')",
            name="ck_preview_status",
        ),
        index=True,
    )
    preview_stamp: Mapped[str | None] = mapped_column(String(64))
    processing_progress: Mapped[float | None] = mapped_column(Float, nullable=True)
    processing_error: Mapped[str] = mapped_column(String(200), default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    @property
    def player_links(self):
        return {key: link.player_id for key, link in self.participants.items()}


def outside_session_trash():
    # Use the Core table: the request's active-only Game criterion must not
    # also be applied to this subquery for *trashed* IDs.
    games = Game.__table__.c
    return Film.game_id.is_(None) | Film.game_id.not_in(
        select(games.id).where(games.deleted_at.is_not(None))
    )


class FilterPreset(Base):
    __tablename__ = "filter_presets"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    filters: Mapped[dict] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(Integer, default=1, server_default="1")


class TeamMetric(Base):
    __tablename__ = "metrics"
    __table_args__ = (
        UniqueConstraint("team_id", "name_key", name="uq_team_metric_name"),
        CheckConstraint("revision >= 1", name="ck_metric_revision"),
        CheckConstraint("(name IS NULL) = (name_key IS NULL)", name="ck_metric_name"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"))
    revision: Mapped[int] = mapped_column()
    # A deleted definition reserves its ID, never its name or conditions.
    name: Mapped[str | None] = mapped_column(String(120))
    name_key: Mapped[str | None] = mapped_column(String(360))
    qualify: Mapped[list[dict]] = mapped_column(JSON)
    count: Mapped[list[dict]] = mapped_column(JSON)
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class PlayPreset(Base):
    __tablename__ = "play_presets"
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id"), index=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    unit: Mapped[str] = mapped_column(String(1))
    name: Mapped[str] = mapped_column(String(120))
    fields: Mapped[dict[str, str]] = mapped_column(JSON, default=dict, server_default="{}")
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class PlaybookOption(Base):
    __tablename__ = "playbook_options"
    __table_args__ = (
        UniqueConstraint("team_id", "field", "value", name="uq_playbook_option"),
        Index("uq_team_season_key", "team_id", "season_key", unique=True),
    )
    # Only seasons are case-insensitive. Leave play choices case-sensitive.
    season_key: Mapped[str | None] = mapped_column(String(360))
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id"), index=True)
    field: Mapped[str] = mapped_column(String(40))
    value: Mapped[str] = mapped_column(String(120))


class PlayField(Base):
    __tablename__ = "play_fields"
    __table_args__ = (UniqueConstraint("team_id", "label_key", name="uq_team_field_label"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id"))
    version: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(20))
    label: Mapped[str] = mapped_column(String(120))
    label_key: Mapped[str] = mapped_column(String(360))
    options: Mapped[list[dict[str, str]]] = mapped_column(JSON)


class TeamTemplate(Base):
    __tablename__ = "team_templates"
    __table_args__ = (
        UniqueConstraint("team_id", "revision", name="uq_team_template_revision"),
        UniqueConstraint("team_id", "season_key", name="uq_team_template_season"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id"))
    revision: Mapped[int] = mapped_column(Integer)
    season: Mapped[str] = mapped_column(String(120))
    # NULL allows multiple historical revisions of the team default.
    season_key: Mapped[str | None] = mapped_column(String(360))
    setup: Mapped[dict] = mapped_column(JSON)


# Scope the entire library consistently for requests, team merges and removal.
TEAM_CONTENT = (
    Game,
    Film,
    PlayPreset,
    PlaybookOption,
    FilterPreset,
    TeamMetric,
    Opponent,
    PlayField,
    TeamTemplate,
    RosterPlayer,
)


class TeachingBoard(Base):
    # Unlike transferable TEAM_CONTENT, a teaching catalog stays with its original team.
    __tablename__ = "teaching_boards"
    __table_args__ = (
        CheckConstraint("kind IN ('playlist','collection')", name="ck_teaching_board_kind"),
        CheckConstraint("revision >= 1", name="ck_teaching_board_revision"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10))
    # Deletion clears the name and all links but reserves the client-issued ID against retries.
    name: Mapped[str | None] = mapped_column(String(120))
    revision: Mapped[int] = mapped_column(Integer)


class TeachingItem(Base):
    __tablename__ = "teaching_items"
    __table_args__ = (
        CheckConstraint("position BETWEEN 0 AND 499", name="ck_teaching_position"),
        CheckConstraint("film_id IS NULL OR game_id IS NULL", name="ck_teaching_source"),
        UniqueConstraint("board_id", "position", name="uq_teaching_position"),
        UniqueConstraint("board_id", "game_id", name="uq_teaching_session"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    board_id: Mapped[str] = mapped_column(ForeignKey("teaching_boards.id", ondelete="CASCADE"))
    # A missing position means removed. A missing source keeps its place as unavailable.
    position: Mapped[int | None] = mapped_column(Integer)
    film_id: Mapped[str | None] = mapped_column(
        ForeignKey("films.id", ondelete="SET NULL"), index=True
    )
    game_id: Mapped[str | None] = mapped_column(
        ForeignKey("games.id", ondelete="SET NULL"), index=True
    )


class Clip(Base):
    __tablename__ = "clips"
    __table_args__ = (
        CheckConstraint(
            "start_seconds >= 0 AND end_seconds > start_seconds", name="valid_clip_range"
        ),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    film_id: Mapped[str] = mapped_column(ForeignKey("films.id"), index=True)
    title: Mapped[str] = mapped_column(String(120))
    start_seconds: Mapped[float] = mapped_column(Float)
    end_seconds: Mapped[float] = mapped_column(Float)
    tag: Mapped[str] = mapped_column(String(40), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class Comment(Base):
    __tablename__ = "comments"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    film_id: Mapped[str] = mapped_column(ForeignKey("films.id"), index=True)
    author: Mapped[str] = mapped_column(String(120))
    author_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class DrawingScene(Base):
    __tablename__ = "video_drawings"
    __table_args__ = (
        CheckConstraint("time_us >= 0 AND time_us <= 86400000000", name="valid_drawing_time"),
        CheckConstraint("schema_version = 1", name="valid_drawing_schema"),
        CheckConstraint("revision >= 1", name="valid_drawing_revision"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    film_id: Mapped[str] = mapped_column(ForeignKey("films.id", ondelete="CASCADE"), index=True)
    time_us: Mapped[int] = mapped_column(BigInteger)
    schema_version: Mapped[int] = mapped_column(Integer)
    shapes: Mapped[list[dict]] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    author: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
