"""Store role-specific presentation defaults alongside each team's settings."""

from alembic import op
import sqlalchemy as sa

revision = "0035"
down_revision = "0034"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("teams", sa.Column("workspace_defaults", sa.JSON(), nullable=True))


def downgrade():
    if op.get_bind().scalar(
        sa.text("SELECT 1 FROM teams WHERE workspace_defaults IS NOT NULL LIMIT 1")
    ):
        raise RuntimeError("Cannot downgrade while team workspace settings are in use.")
    op.drop_column("teams", "workspace_defaults")
