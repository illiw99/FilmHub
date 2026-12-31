"""Team field definitions and per-play values, keyed by stable IDs."""

from alembic import op
import sqlalchemy as sa

revision = "0032"
down_revision = "0031"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "play_fields",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("team_id", sa.String(36), sa.ForeignKey("teams.id"), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("label", sa.String(120), nullable=False),
        sa.Column("label_key", sa.String(360), nullable=False),
        sa.Column("options", sa.JSON(), nullable=False),
        sa.UniqueConstraint("team_id", "label_key", name="uq_team_field_label"),
    )
    op.add_column(
        "films", sa.Column("custom_fields", sa.JSON(), nullable=False, server_default="{}")
    )


def downgrade():
    # Earlier clients would lose both the definitions and the meaning of preset IDs.
    if op.get_bind().scalar(sa.text("SELECT 1 FROM play_fields LIMIT 1")):
        raise RuntimeError("Cannot downgrade while team fields are in use.")
    op.drop_column("films", "custom_fields")
    op.drop_table("play_fields")
