"""Store tags on team memberships."""

from alembic import op
import sqlalchemy as sa

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("memberships", sa.Column("tags", sa.JSON(), nullable=False, server_default="[]"))
    op.add_column(
        "memberships", sa.Column("tags_version", sa.Integer(), nullable=False, server_default="0")
    )


def downgrade():
    op.drop_column("memberships", "tags_version")
    op.drop_column("memberships", "tags")
