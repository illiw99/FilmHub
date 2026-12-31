"""Append-only team defaults and season snapshots, without changing stored plays."""

from alembic import op
import sqlalchemy as sa

revision = "0033"
down_revision = "0032"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "team_templates",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("team_id", sa.String(36), sa.ForeignKey("teams.id"), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("season", sa.String(120), nullable=False),
        sa.Column("season_key", sa.String(360)),
        sa.Column("setup", sa.JSON(), nullable=False),
        sa.UniqueConstraint("team_id", "revision", name="uq_team_template_revision"),
        sa.UniqueConstraint("team_id", "season_key", name="uq_team_template_season"),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT 1 FROM team_templates LIMIT 1")):
        raise RuntimeError("Cannot downgrade while team template history is in use.")
    op.drop_table("team_templates")
