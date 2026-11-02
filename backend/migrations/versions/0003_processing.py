"""Persistent transcoding state; existing originals remain playable."""

from alembic import op
import sqlalchemy as sa

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("films") as batch:
        batch.alter_column(
            "size_bytes", existing_type=sa.Integer(), type_=sa.BigInteger(), existing_nullable=False
        )
    op.add_column(
        "films", sa.Column("status", sa.String(20), nullable=False, server_default="original")
    )
    op.add_column(
        "films", sa.Column("processing_error", sa.String(200), nullable=False, server_default="")
    )


def downgrade():
    op.drop_column("films", "processing_error")
    op.drop_column("films", "status")
    with op.batch_alter_table("films") as batch:
        batch.alter_column(
            "size_bytes", existing_type=sa.BigInteger(), type_=sa.Integer(), existing_nullable=False
        )
