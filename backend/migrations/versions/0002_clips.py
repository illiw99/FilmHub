"""Add timestamped film clips without duplicating media."""

from alembic import op
import sqlalchemy as sa

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "clips",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("film_id", sa.String(36), sa.ForeignKey("films.id"), nullable=False),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("start_seconds", sa.Float(), nullable=False),
        sa.Column("end_seconds", sa.Float(), nullable=False),
        sa.Column("tag", sa.String(40), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "start_seconds >= 0 AND end_seconds > start_seconds", name="valid_clip_range"
        ),
    )
    op.create_index("ix_clips_film_id", "clips", ["film_id"])


def downgrade():
    op.drop_index("ix_clips_film_id", table_name="clips")
    op.drop_table("clips")
