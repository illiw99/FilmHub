"""Add structured metadata to plays while preserving existing library data."""

from alembic import op
import sqlalchemy as sa

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade():
    for column in [
        sa.Column("down", sa.Integer(), nullable=True),
        sa.Column("distance", sa.Integer(), nullable=True),
        *[
            sa.Column(name, sa.String(120), nullable=False, server_default="")
            for name in ["formation", "offense_call", "defense_call", "result"]
        ],
        sa.Column("tags", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("comment", sa.Text(), nullable=False, server_default=""),
    ]:
        op.add_column("films", column)


def downgrade():
    with op.batch_alter_table("films") as batch:
        for name in [
            "comment",
            "tags",
            "result",
            "defense_call",
            "offense_call",
            "formation",
            "distance",
            "down",
        ]:
            batch.drop_column(name)
