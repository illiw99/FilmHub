"""Fingerprint incoming originals, without reading or rewriting legacy footage."""

from alembic import op
import sqlalchemy as sa

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("films", sa.Column("source_sha256", sa.String(64), nullable=True))
    op.create_index("ix_films_source_sha256", "films", ["source_sha256"])


def downgrade():
    op.drop_index("ix_films_source_sha256", table_name="films")
    op.drop_column("films", "source_sha256")
