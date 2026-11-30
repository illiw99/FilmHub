"""Add nullable pass outcome to films."""

from alembic import op
import sqlalchemy as sa

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("films", sa.Column("pass_outcome", sa.String(20), nullable=True))


def downgrade():
    op.drop_column("films", "pass_outcome")
