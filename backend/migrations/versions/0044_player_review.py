"""Explicit participation, private roster selection and timed questions."""

from alembic import op
import sqlalchemy as sa

revision = "0044"
down_revision = "0043"
branch_labels = None
depends_on = None


def reference(name, parent, *, key=False):
    return sa.Column(
        name,
        sa.String(36),
        sa.ForeignKey(parent, ondelete="CASCADE"),
        primary_key=key,
        nullable=False,
    )


def upgrade():
    op.create_table(
        "participant_sets",
        reference("film_id", "films.id", key=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.CheckConstraint("revision >= 1", name="ck_participant_set_revision"),
    )
    op.create_table(
        "participant_tags",
        reference("film_id", "participant_sets.film_id", key=True),
        sa.Column("position", sa.Integer(), primary_key=True),
        sa.Column("player_id", sa.String(36), nullable=False),
        sa.Column("season", sa.String(120), nullable=False),
        sa.Column("role", sa.String(60), nullable=False),
        sa.ForeignKeyConstraint(
            ["player_id", "season"],
            ["roster_entries.id", "roster_entries.season"],
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("film_id", "player_id", "role", name="uq_participant_role"),
        sa.CheckConstraint("position BETWEEN 0 AND 39", name="ck_participant_position"),
        sa.CheckConstraint("role <> ''", name="ck_participant_role"),
    )
    op.create_index("ix_participant_roster", "participant_tags", ["player_id", "season"])
    op.create_table(
        "personal_participants",
        reference("owner", "users.id", key=True),
        reference("team_id", "teams.id", key=True),
        reference("player_id", "roster_players.id"),
    )
    op.create_index("ix_personal_participants_team_id", "personal_participants", ["team_id"])
    op.create_index("ix_personal_participants_player_id", "personal_participants", ["player_id"])
    op.create_table(
        "teaching_quizzes",
        reference("item_id", "teaching_items.id", key=True),
        reference("film_id", "films.id"),
        sa.Column("question", sa.String(1000)),
        sa.Column("explanation", sa.String(2000), nullable=False),
        sa.Column("seconds", sa.Float(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.CheckConstraint("revision >= 1", name="ck_quiz_revision"),
        sa.CheckConstraint("seconds >= 0 AND seconds < 86400", name="ck_quiz_seconds"),
    )
    op.create_index("ix_teaching_quizzes_film_id", "teaching_quizzes", ["film_id"])
    op.create_table(
        "film_questions",
        sa.Column("id", sa.String(36), primary_key=True),
        reference("team_id", "teams.id"),
        reference("film_id", "films.id"),
        reference("owner", "users.id"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("seconds", sa.Float(), nullable=False),
        sa.Column("question", sa.String(1000), nullable=False),
        sa.Column("answer", sa.String(2000)),
        sa.Column("answered_by", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("read", sa.Boolean(), nullable=False),
        sa.CheckConstraint("seconds >= 0 AND seconds < 86400", name="ck_question_seconds"),
        sa.CheckConstraint(
            "answer IS NOT NULL OR (answered_by IS NULL AND NOT read)", name="ck_question_reply"
        ),
    )
    op.create_index("ix_question_inbox", "film_questions", ["team_id", "created_at"])
    for column in ("film_id", "owner", "answered_by"):
        op.create_index("ix_film_questions_" + column, "film_questions", [column])


def downgrade():
    tables = (
        "film_questions",
        "teaching_quizzes",
        "personal_participants",
        "participant_tags",
        "participant_sets",
    )
    for table in tables:
        if op.get_bind().scalar(sa.text(f"SELECT 1 FROM {table} LIMIT 1")):
            raise RuntimeError("Cannot downgrade while player review data exists.")
    for table in tables:
        op.drop_table(table)
