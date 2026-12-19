"""Store one private, normalized photo per account or external identity."""

from alembic import op
import sqlalchemy as sa

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "profile_avatars",
        sa.Column("version", sa.String(36), primary_key=True),
        sa.Column(
            "account_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), unique=True
        ),
        sa.Column("external_id", sa.String(140), unique=True),
        sa.Column("image", sa.LargeBinary, nullable=False),
        sa.CheckConstraint(
            "(account_id IS NULL) <> (external_id IS NULL)", name="ck_profile_avatar_owner"
        ),
    )


def downgrade():
    op.drop_table("profile_avatars")
