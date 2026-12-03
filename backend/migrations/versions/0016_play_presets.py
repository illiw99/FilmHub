"""Add durable team-scoped playbook presets."""

from alembic import op
import sqlalchemy as sa

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "play_presets",
        sa.Column("team_id", sa.String(36), sa.ForeignKey("teams.id"), nullable=False),
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("unit", sa.String(1), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("fields", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_play_presets_team_id", "play_presets", ["team_id"])


def downgrade():
    op.drop_index("ix_play_presets_team_id", table_name="play_presets")
    op.drop_table("play_presets")
