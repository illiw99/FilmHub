"""Team playlists and collections with independent, ordered occurrence IDs."""

from alembic import op
import sqlalchemy as sa

revision = "0037"
down_revision = "0036"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "teaching_boards",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "team_id", sa.String(36), sa.ForeignKey("teams.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("name", sa.String(120)),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.CheckConstraint("kind IN ('playlist','collection')", name="ck_teaching_board_kind"),
        sa.CheckConstraint("revision >= 1", name="ck_teaching_board_revision"),
    )
    op.create_index("ix_teaching_boards_team_id", "teaching_boards", ["team_id"])
    op.create_table(
        "teaching_items",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "board_id",
            sa.String(36),
            sa.ForeignKey("teaching_boards.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("position", sa.Integer()),
        sa.Column("film_id", sa.String(36), sa.ForeignKey("films.id", ondelete="SET NULL")),
        sa.Column("game_id", sa.String(36), sa.ForeignKey("games.id", ondelete="SET NULL")),
        sa.CheckConstraint("position BETWEEN 0 AND 499", name="ck_teaching_position"),
        sa.CheckConstraint("film_id IS NULL OR game_id IS NULL", name="ck_teaching_source"),
        sa.UniqueConstraint("board_id", "position", name="uq_teaching_position"),
        sa.UniqueConstraint("board_id", "game_id", name="uq_teaching_session"),
    )
    op.create_index("ix_teaching_items_film_id", "teaching_items", ["film_id"])
    op.create_index("ix_teaching_items_game_id", "teaching_items", ["game_id"])


def downgrade():
    if op.get_bind().scalar(
        sa.text("SELECT 1 FROM teaching_boards WHERE name IS NOT NULL LIMIT 1")
    ):
        raise RuntimeError("Cannot downgrade while teaching boards are in use.")
    op.drop_table("teaching_items")
    op.drop_table("teaching_boards")
