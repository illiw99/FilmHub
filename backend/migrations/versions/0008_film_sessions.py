"""Extend legacy games into film sessions without changing film references."""

from alembic import op
import sqlalchemy as sa

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade():
    # Additive ALTERs preserve games, foreign keys, and existing library ownership.
    for column in [
        sa.Column("session_type", sa.String(20), nullable=False, server_default="match"),
        sa.Column("event", sa.String(120), nullable=False, server_default=""),
        sa.Column("participants", sa.String(240), nullable=False, server_default=""),
        sa.Column("played_on", sa.Date(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("tags", sa.JSON(), nullable=False, server_default="[]"),
    ]:
        op.add_column("games", column)


def downgrade():
    with op.batch_alter_table("games") as batch:
        for name in ["tags", "notes", "played_on", "participants", "event", "session_type"]:
            batch.drop_column(name)
