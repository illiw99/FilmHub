"""Optional session possessions, scoring and explicit receiver confirmations."""

from alembic import op
import sqlalchemy as sa

revision = "0043"
down_revision = "0042"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "possession_sheets",
        sa.Column(
            "game_id",
            sa.String(36),
            sa.ForeignKey("games.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("red_zone", sa.Integer()),
        sa.CheckConstraint("revision >= 1", name="ck_possession_revision"),
        sa.CheckConstraint("red_zone BETWEEN 0 AND 1000", name="ck_possession_red_zone"),
    )
    op.create_table(
        "possession_plays",
        sa.Column(
            "film_id",
            sa.String(36),
            sa.ForeignKey("films.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("drive", sa.String(60), nullable=False),
        sa.Column("to_goal", sa.Integer()),
        sa.Column("gain", sa.Integer()),
        sa.Column("points", sa.Integer()),
        sa.Column("outcome", sa.String(120), nullable=False),
        sa.Column(
            "target_id", sa.String(36), sa.ForeignKey("roster_players.id", ondelete="SET NULL")
        ),
        sa.CheckConstraint("to_goal BETWEEN 0 AND 1000", name="ck_possession_to_goal"),
        sa.CheckConstraint("gain BETWEEN -1000 AND 1000", name="ck_possession_gain"),
        sa.CheckConstraint("points BETWEEN 0 AND 1000", name="ck_possession_points"),
    )


def downgrade():
    for table in ("possession_plays", "possession_sheets"):
        if op.get_bind().scalar(sa.text(f"SELECT 1 FROM {table} LIMIT 1")):
            raise RuntimeError("Cannot downgrade while possession data exists.")
    op.drop_table("possession_plays")
    op.drop_table("possession_sheets")
