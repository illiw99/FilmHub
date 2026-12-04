"""Persist an idle deadline for account login sessions."""

from alembic import op
import sqlalchemy as sa

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "login_sessions",
        sa.Column("idle_expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    # Sessions created before idle tracking must not remain valid indefinitely.
    op.execute("UPDATE login_sessions SET idle_expires_at = '1970-01-01 00:00:00+00:00'")
    with op.batch_alter_table("login_sessions") as batch:
        batch.alter_column(
            "idle_expires_at", existing_type=sa.DateTime(timezone=True), nullable=False
        )


def downgrade():
    op.drop_column("login_sessions", "idle_expires_at")
