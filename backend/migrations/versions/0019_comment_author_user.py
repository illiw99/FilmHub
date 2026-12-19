"""Track comment ownership by immutable account id; preserve legacy comments."""

from alembic import op
import sqlalchemy as sa

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("comments") as batch:
        batch.add_column(sa.Column("author_user_id", sa.String(36), nullable=True))
        batch.create_foreign_key(
            "fk_comments_author_user_id_users",
            "users",
            ["author_user_id"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade():
    with op.batch_alter_table("comments") as batch:
        batch.drop_constraint("fk_comments_author_user_id_users", type_="foreignkey")
        batch.drop_column("author_user_id")
