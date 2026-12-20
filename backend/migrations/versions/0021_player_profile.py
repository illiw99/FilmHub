"""Preserve explicit name boundaries and optional player details."""

from alembic import op
import sqlalchemy as sa

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade():
    # Keep the existing display name intact. Only the account owner or a
    # maintainer can tell us where a compound given or family name begins.
    op.add_column("users", sa.Column("first_name", sa.String(120)))
    op.add_column("users", sa.Column("last_name", sa.String(120)))
    op.add_column("users", sa.Column("jersey_number", sa.String(3)))
    op.add_column("users", sa.Column("position", sa.String(60)))


def downgrade():
    for field in ("position", "jersey_number", "last_name", "first_name"):
        op.drop_column("users", field)
