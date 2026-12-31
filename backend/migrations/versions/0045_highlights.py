"""Revision-bound highlight approvals and bounded private reel jobs."""

from alembic import op
import sqlalchemy as sa

revision = "0045"
down_revision = "0044"
branch_labels = None
depends_on = None


def reference(name, parent, *, key=False):
    return sa.Column(
        name,
        sa.String(36),
        sa.ForeignKey(parent, ondelete="CASCADE"),
        primary_key=key,
        nullable=False,
    )


def upgrade():
    op.create_table(
        "highlight_nominations",
        reference("film_id", "films.id", key=True),
        reference("team_id", "teams.id"),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("nominated", sa.Boolean(), nullable=False),
        sa.Column("consent", sa.Boolean(), nullable=False),
        sa.Column("approved", sa.Boolean(), nullable=False),
        sa.Column("source_stamp", sa.String(64), nullable=False),
        sa.CheckConstraint("revision >= 1", name="ck_nomination_revision"),
        sa.CheckConstraint(
            "nominated OR (NOT approved AND NOT consent)", name="ck_nomination_checks"
        ),
    )
    op.create_index("ix_highlight_nominations_team_id", "highlight_nominations", ["team_id"])
    op.create_table(
        "highlight_jobs",
        sa.Column("id", sa.String(36), primary_key=True),
        reference("owner", "users.id"),
        reference("team_id", "teams.id"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("reason", sa.String(16)),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("artifact", sa.String(36), nullable=False, unique=True),
        sa.Column("output_stamp", sa.String(64)),
        sa.CheckConstraint(
            "state IN ('queued','processing','ready','failed','unavailable')",
            name="ck_highlight_state",
        ),
        sa.CheckConstraint("attempts BETWEEN 0 AND 2", name="ck_highlight_attempts"),
    )
    op.create_index("ix_highlight_jobs_team_id", "highlight_jobs", ["team_id"])
    op.create_index("ix_highlight_history", "highlight_jobs", ["owner", "team_id", "created_at"])
    op.create_index("ix_highlight_queue", "highlight_jobs", ["state", "created_at"])
    active = sa.text("state IN ('queued','processing')")
    op.create_index(
        "uq_highlight_active",
        "highlight_jobs",
        ["owner"],
        unique=True,
        postgresql_where=active,
        sqlite_where=active,
    )


def downgrade():
    for table in ("highlight_jobs", "highlight_nominations"):
        if op.get_bind().scalar(sa.text(f"SELECT 1 FROM {table} LIMIT 1")):
            raise RuntimeError("Cannot downgrade while highlight data exists.")
    op.drop_table("highlight_jobs")
    op.drop_table("highlight_nominations")
