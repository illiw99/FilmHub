"""Store session matchups and seed team season choices once, without rewriting games."""

from uuid import uuid4

from alembic import op
import sqlalchemy as sa

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None


def upgrade():
    for side in ("home_team", "away_team"):
        op.add_column("games", sa.Column(side, sa.String(58), nullable=False, server_default=""))
    op.add_column("playbook_options", sa.Column("season_key", sa.String(360), nullable=True))
    op.create_index(
        "uq_team_season_key", "playbook_options", ["team_id", "season_key"], unique=True
    )

    db = op.get_bind()
    choices = {}
    for team, season in db.execute(
        sa.text(
            "SELECT DISTINCT team_id, season FROM games WHERE season <> '' ORDER BY team_id, season"
        )
    ):
        value = season.strip()
        if value:
            key = value.casefold()
            choices.setdefault((team, key), dict(id=str(uuid4()), team=team, value=value, key=key))
    if choices:
        db.execute(
            sa.text(
                "INSERT INTO playbook_options (id, team_id, field, value, season_key) "
                "VALUES (:id, :team, 'season', :value, :key)"
            ),
            list(choices.values()),
        )


def downgrade():
    op.execute("DELETE FROM playbook_options WHERE field = 'season'")
    op.drop_index("uq_team_season_key", table_name="playbook_options")
    op.drop_column("playbook_options", "season_key")
    op.drop_column("games", "away_team")
    op.drop_column("games", "home_team")
