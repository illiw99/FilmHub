"""Store versioned video drawing metadata separately from footage."""

from alembic import op
import sqlalchemy as sa

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "video_drawings",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "film_id", sa.String(36), sa.ForeignKey("films.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("time_us", sa.BigInteger(), nullable=False),
        sa.Column("schema_version", sa.Integer(), nullable=False),
        sa.Column("shapes", sa.JSON(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("author", sa.String(120), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("time_us >= 0 AND time_us <= 86400000000", name="valid_drawing_time"),
        sa.CheckConstraint("schema_version = 1", name="valid_drawing_schema"),
        sa.CheckConstraint("revision >= 1", name="valid_drawing_revision"),
    )
    op.create_index("ix_video_drawings_film_id", "video_drawings", ["film_id"])


def downgrade():
    op.drop_index("ix_video_drawings_film_id", table_name="video_drawings")
    op.drop_table("video_drawings")
