"""Retain sessions and their clips until the 30-day restore deadline."""

from alembic import op
import sqlalchemy as sa

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade():
    for name in ("deleted_at", "purge_started_at"):
        op.add_column("games", sa.Column(name, sa.DateTime(timezone=True), nullable=True))
    op.create_index("ix_games_deleted_at", "games", ["deleted_at"])


def downgrade():
    # Older versions cannot hide retained media, including partial cleanups.
    if op.get_bind().scalar(sa.text("SELECT 1 FROM games WHERE deleted_at IS NOT NULL LIMIT 1")):
        raise RuntimeError("Restore or finish purging sessions in Trash before downgrading.")
    op.drop_index("ix_games_deleted_at", table_name="games")
    op.drop_column("games", "purge_started_at")
    op.drop_column("games", "deleted_at")
