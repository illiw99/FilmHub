"""Group films by game while retaining unassigned legacy footage."""

from alembic import op
import sqlalchemy as sa

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "games",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("opponent", sa.String(120), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    with op.batch_alter_table("films") as batch:
        batch.add_column(sa.Column("game_id", sa.String(36), nullable=True))
        batch.create_foreign_key("fk_films_game_id_games", "games", ["game_id"], ["id"])
        batch.create_index("ix_films_game_id", ["game_id"])


def downgrade():
    with op.batch_alter_table("films") as batch:
        batch.drop_index("ix_films_game_id")
        batch.drop_constraint("fk_films_game_id_games", type_="foreignkey")
        batch.drop_column("game_id")
    op.drop_table("games")
