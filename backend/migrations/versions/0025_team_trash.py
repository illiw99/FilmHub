"""Retain removed teams for a reversible 30-day window."""

from alembic import op
import sqlalchemy as sa

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def upgrade():
    # 0023 is already in use. Rename only its untouched seed, never a club
    # someone named explicitly (including a deliberate rename back to this text).
    seed = "00000000-0000-0000-0000-000000000002"
    clubs = sa.table("organizations", sa.column("id"), sa.column("name"))
    events = sa.table(
        "audit_events", sa.column("target"), sa.column("action"), sa.column("details", sa.JSON())
    )
    renamed = (
        sa.select(events.c.target)
        .where(
            events.c.target == seed,
            events.c.action == "organization.update",
            events.c.details["changes"]["name"]["after"].as_string().is_not(None),
        )
        .exists()
    )
    op.execute(
        clubs.update()
        .where(clubs.c.id == seed, clubs.c.name == "Default organization", ~renamed)
        .values(name="Default club")
    )
    op.add_column("teams", sa.Column("deleted_at", sa.DateTime(timezone=True)))
    op.add_column("teams", sa.Column("purge_started_at", sa.DateTime(timezone=True)))
    op.create_index("ix_teams_deleted_at", "teams", ["deleted_at"])


def downgrade():
    # Earlier releases cannot hide removed teams or honor purge deadlines.
    # Refuse to expose retained recordings or partially purged data to users.
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM teams WHERE deleted_at IS NOT NULL")):
        raise RuntimeError("Restore or finish purging teams in Trash before downgrading.")
    op.drop_index("ix_teams_deleted_at", table_name="teams")
    with op.batch_alter_table("teams") as batch:
        batch.drop_column("purge_started_at")
        batch.drop_column("deleted_at")
