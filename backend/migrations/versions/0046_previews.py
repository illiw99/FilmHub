"""Optional, independently recoverable mobile previews for individual plays."""

from alembic import op
import sqlalchemy as sa

revision = "0046"
down_revision = "0045"
branch_labels = None
depends_on = None


def upgrade():
    # Older plays remain usable without requiring a library-wide transcode.
    op.add_column(
        "films",
        sa.Column(
            "preview_status",
            sa.String(12),
            sa.CheckConstraint(
                "preview_status IN ('queued','processing','ready','failed','skipped')",
                name="ck_preview_status",
            ),
            nullable=True,
        ),
    )
    op.add_column("films", sa.Column("preview_stamp", sa.String(64), nullable=True))
    op.create_index("ix_films_preview_status", "films", ["preview_status"])


def downgrade():
    if op.get_bind().scalar(
        sa.text("SELECT 1 FROM films WHERE preview_status IS NOT NULL LIMIT 1")
    ):
        raise RuntimeError("Cannot downgrade while mobile previews exist.")
    op.drop_index("ix_films_preview_status", table_name="films")
    op.drop_column("films", "preview_stamp")
    op.drop_column("films", "preview_status")
