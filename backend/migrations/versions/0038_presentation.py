"""Private teaching cues and short-lived, login-bound presentations."""

from alembic import op
import sqlalchemy as sa

revision = "0038"
down_revision = "0037"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "teaching_cues",
        sa.Column(
            "item_id",
            sa.String(36),
            sa.ForeignKey("teaching_items.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "owner", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column(
            "film_id", sa.String(36), sa.ForeignKey("films.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("prompt", sa.String(2000), nullable=False),
        sa.Column("layers", sa.JSON(), nullable=False),
        sa.CheckConstraint("revision >= 1", name="ck_cue_revision"),
    )
    op.create_index("ix_teaching_cues_owner", "teaching_cues", ["owner"])
    op.create_index("ix_teaching_cues_film_id", "teaching_cues", ["film_id"])
    op.create_table(
        "presentations",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "login_digest",
            sa.String(64),
            sa.ForeignKey("login_sessions.digest", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("role", sa.String(10), nullable=False),
        sa.Column(
            "item_id",
            sa.String(36),
            sa.ForeignKey("teaching_items.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("board_revision", sa.Integer(), nullable=False),
        sa.Column("cue_revision", sa.Integer(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("playing", sa.Boolean(), nullable=False),
        sa.Column("time", sa.Float(), nullable=False),
        sa.Column("revealed", sa.Integer(), nullable=False),
        sa.Column("clock_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deadline", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "revision >= 1 AND board_revision >= 1 AND cue_revision >= 0",
            name="ck_presentation_revisions",
        ),
        sa.CheckConstraint("revealed BETWEEN 0 AND 20", name="ck_presentation_layers"),
        sa.CheckConstraint("time BETWEEN 0 AND 86400", name="ck_presentation_clock"),
    )
    for column in ("login_digest", "item_id", "expires_at"):
        op.create_index("ix_presentations_" + column, "presentations", [column])
    op.create_table(
        "presentation_commands",
        sa.Column(
            "presentation_id",
            sa.String(36),
            sa.ForeignKey("presentations.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("command_id", sa.String(36), primary_key=True),
        sa.Column("expected", sa.Integer(), nullable=False),
        sa.Column("action", sa.String(10), nullable=False),
        sa.Column("time", sa.Float()),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT 1 FROM teaching_cues LIMIT 1")):
        raise RuntimeError("Cannot downgrade while private teaching cues exist.")
    op.drop_table("presentation_commands")
    op.drop_table("presentations")
    op.drop_table("teaching_cues")
