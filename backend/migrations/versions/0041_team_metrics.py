"""Team-defined metrics store typed rules, never snapshots of the sample."""

from alembic import op
import sqlalchemy as sa

revision = "0041"
down_revision = "0040"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "metrics",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "team_id", sa.String(36), sa.ForeignKey("teams.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(120)),
        sa.Column("name_key", sa.String(360)),
        sa.Column("qualify", sa.JSON(), nullable=False),
        sa.Column("count", sa.JSON(), nullable=False),
        sa.UniqueConstraint("team_id", "name_key", name="uq_team_metric_name"),
        sa.CheckConstraint("revision >= 1", name="ck_metric_revision"),
        sa.CheckConstraint("(name IS NULL) = (name_key IS NULL)", name="ck_metric_name"),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT 1 FROM metrics LIMIT 1")):
        raise RuntimeError("Cannot downgrade while saved metrics or their deletion records exist.")
    op.drop_table("metrics")
