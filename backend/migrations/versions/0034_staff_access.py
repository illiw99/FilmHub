"""Narrow an existing player membership to explicitly assigned sessions."""

from alembic import op
import sqlalchemy as sa

revision = "0034"
down_revision = "0033"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "memberships",
        sa.Column(
            "staff_mode",
            sa.String(10),
            sa.CheckConstraint("staff_mode IN ('member','upload','analyst')", name="ck_staff_mode"),
            nullable=False,
            server_default="member",
        ),
    )
    op.add_column(
        "memberships", sa.Column("staff_revision", sa.Integer(), nullable=False, server_default="0")
    )
    op.create_table(
        "staff_games",
        sa.Column(
            "membership_id",
            sa.String(36),
            sa.ForeignKey("memberships.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "game_id",
            sa.String(36),
            sa.ForeignKey("games.id", ondelete="CASCADE"),
            primary_key=True,
        ),
    )
    op.create_index("ix_staff_games_game_id", "staff_games", ["game_id"])


def downgrade():
    # Even a scoped membership with no sessions must not regain team-wide access.
    if op.get_bind().scalar(
        sa.text("SELECT 1 FROM memberships WHERE staff_mode <> 'member' LIMIT 1")
    ):
        raise RuntimeError("Cannot downgrade while staff access is restricted.")
    op.drop_table("staff_games")
    op.drop_column("memberships", "staff_revision")
    op.drop_column("memberships", "staff_mode")
