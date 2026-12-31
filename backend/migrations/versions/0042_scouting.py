"""Team opponent directory and explicit participant identities for matchups."""

from alembic import op
import sqlalchemy as sa

revision = "0042"
down_revision = "0041"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "opponents",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "team_id", sa.String(36), sa.ForeignKey("teams.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("aliases", sa.JSON(), nullable=False),
        sa.Column("former_names", sa.JSON(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.CheckConstraint("revision >= 1", name="ck_opponent_revision"),
    )
    op.create_index("ix_opponents_team_id", "opponents", ["team_id"])
    op.create_table(
        "game_matchups",
        sa.Column(
            "game_id",
            sa.String(36),
            sa.ForeignKey("games.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("home_id", sa.String(36), sa.ForeignKey("opponents.id")),
        sa.Column("away_id", sa.String(36), sa.ForeignKey("opponents.id")),
        sa.Column("offense_id", sa.String(36), sa.ForeignKey("opponents.id")),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.CheckConstraint("revision >= 1", name="ck_matchup_revision"),
        sa.CheckConstraint(
            "(home_id IS NULL AND away_id IS NULL AND offense_id IS NULL) OR "
            "(home_id IS NOT NULL AND away_id IS NOT NULL AND home_id <> away_id AND "
            "(offense_id IS NULL OR offense_id IN (home_id, away_id)))",
            name="ck_matchup_participants",
        ),
    )
    op.create_index("ix_game_matchups_home_id", "game_matchups", ["home_id"])
    op.create_index("ix_game_matchups_away_id", "game_matchups", ["away_id"])


def downgrade():
    for table in ("game_matchups", "opponents"):
        if op.get_bind().scalar(sa.text(f"SELECT 1 FROM {table} LIMIT 1")):
            raise RuntimeError("Cannot downgrade while scouting data exists.")
    op.drop_table("game_matchups")
    op.drop_table("opponents")
