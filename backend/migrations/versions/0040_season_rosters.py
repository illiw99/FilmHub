"""Season rosters and explicit play attributions, independent of user accounts."""

from alembic import op
import sqlalchemy as sa

revision = "0040"
down_revision = "0039"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "roster_players",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "team_id", sa.String(36), sa.ForeignKey("teams.id", ondelete="CASCADE"), nullable=False
        ),
    )
    op.create_index("ix_roster_players_team_id", "roster_players", ["team_id"])
    op.create_table(
        "roster_entries",
        sa.Column(
            "id",
            sa.String(36),
            sa.ForeignKey("roster_players.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("season", sa.String(120), primary_key=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("number", sa.String(120), nullable=False),
        sa.Column("position", sa.String(120), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.CheckConstraint("revision >= 1", name="ck_roster_revision"),
        sa.CheckConstraint("name <> '' OR number <> ''", name="ck_roster_identity"),
    )
    op.create_table(
        "film_player_links",
        sa.Column(
            "film_id",
            sa.String(36),
            sa.ForeignKey("films.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("field", sa.String(43), primary_key=True),
        sa.Column("player_id", sa.String(36), nullable=False),
        sa.Column("season", sa.String(120), nullable=False),
        sa.ForeignKeyConstraint(
            ["player_id", "season"],
            ["roster_entries.id", "roster_entries.season"],
            ondelete="CASCADE",
        ),
    )
    op.create_index("ix_film_player_season", "film_player_links", ["player_id", "season"])


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT 1 FROM roster_players LIMIT 1")):
        raise RuntimeError("Cannot downgrade while roster players exist.")
    op.drop_table("film_player_links")
    op.drop_table("roster_entries")
    op.drop_table("roster_players")
