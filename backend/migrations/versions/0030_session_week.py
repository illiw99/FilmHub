"""Add optional session week numbers without guessing from titles or tags."""

from alembic import op
import sqlalchemy as sa

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "games",
        sa.Column(
            "week",
            sa.Integer(),
            sa.CheckConstraint(
                "week BETWEEN 1 AND 999 AND week = CAST(week AS INTEGER)", name="valid_session_week"
            ),
            nullable=True,
        ),
    )


def downgrade():
    op.drop_column("games", "week")
