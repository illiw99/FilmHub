"""Add optional season label to games."""

from alembic import op
import sqlalchemy as sa

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("games", sa.Column("season", sa.String(120), nullable=False, server_default=""))


def downgrade():
    op.drop_column("games", "season")
