"""Preserve actor names and operation details in audit history."""

from alembic import op
import sqlalchemy as sa

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "audit_events", sa.Column("actor_name", sa.String(120), nullable=False, server_default="")
    )
    op.add_column(
        "audit_events", sa.Column("details", sa.JSON(), nullable=False, server_default="{}")
    )


def downgrade():
    with op.batch_alter_table("audit_events") as batch:
        batch.drop_column("details")
        batch.drop_column("actor_name")
