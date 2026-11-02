"""Persist uploaded play order and attributed discussion."""

from alembic import op
import sqlalchemy as sa

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("films") as batch:
        batch.add_column(sa.Column("position", sa.Integer(), nullable=False, server_default="0"))
    op.execute(
        sa.text("""
        UPDATE films SET position = (
            SELECT COUNT(*) FROM films AS preceding
            WHERE (preceding.game_id = films.game_id OR
                   (preceding.game_id IS NULL AND films.game_id IS NULL))
              AND (preceding.created_at < films.created_at OR
                   (preceding.created_at = films.created_at AND preceding.id <= films.id))
        )
    """)
    )
    op.create_table(
        "comments",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("film_id", sa.String(36), sa.ForeignKey("films.id"), nullable=False),
        sa.Column("author", sa.String(120), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_comments_film_id", "comments", ["film_id"])


def downgrade():
    op.drop_index("ix_comments_film_id", table_name="comments")
    op.drop_table("comments")
    with op.batch_alter_table("films") as batch:
        batch.drop_column("position")
