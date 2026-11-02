"""Expose measured FFmpeg conversion progress."""

from alembic import op
import sqlalchemy as sa

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("films", sa.Column("processing_progress", sa.Float(), nullable=True))


def downgrade():
    op.drop_column("films", "processing_progress")
