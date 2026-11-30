"""Store per-play scouting fields."""

from alembic import op
import sqlalchemy as sa

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("films", sa.Column("scout", sa.JSON(), nullable=False, server_default="{}"))


def downgrade():
    op.drop_column("films", "scout")
