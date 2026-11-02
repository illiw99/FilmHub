"""Accounts and team ownership; preserve all existing library records."""

from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None
INITIAL = "00000000-0000-0000-0000-000000000001"


def upgrade():
    op.create_table(
        "teams",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
    )
    op.execute(
        sa.text(
            "INSERT INTO teams (id,name) VALUES ('00000000-0000-0000-0000-000000000001','Initial team')"
        )
    )
    op.create_table(
        "users",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("email", sa.String(254), nullable=False, unique=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("password_hash", sa.Text, nullable=False),
        sa.Column("disabled", sa.Boolean, nullable=False),
        sa.Column("is_maintainer", sa.Boolean, nullable=False),
    )
    op.create_table(
        "memberships",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("team_id", sa.String(36), sa.ForeignKey("teams.id"), nullable=False),
        sa.Column("role", sa.String(10), nullable=False),
        sa.UniqueConstraint("user_id", "team_id"),
    )
    op.create_table(
        "login_sessions",
        sa.Column("digest", sa.String(64), primary_key=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "account_tokens",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("digest", sa.String(64), nullable=False, unique=True),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("email", sa.String(254), nullable=False),
        sa.Column("team_id", sa.String(36), sa.ForeignKey("teams.id"), nullable=False),
        sa.Column("role", sa.String(10), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used", sa.Boolean, nullable=False),
    )
    op.create_table(
        "audit_events",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("actor", sa.String(120), nullable=False),
        sa.Column("action", sa.String(80), nullable=False),
        sa.Column("target", sa.String(120), nullable=False),
        sa.Column("team_id", sa.String(36), nullable=True),
    )
    for table in ["games", "films"]:
        with op.batch_alter_table(table) as batch:
            batch.add_column(
                sa.Column("team_id", sa.String(36), nullable=False, server_default=INITIAL)
            )
            batch.create_foreign_key("fk_" + table + "_team_id_teams", "teams", ["team_id"], ["id"])
            batch.create_index("ix_" + table + "_team_id", ["team_id"])


def downgrade():
    for table in ["films", "games"]:
        with op.batch_alter_table(table) as batch:
            batch.drop_index("ix_" + table + "_team_id")
            batch.drop_constraint("fk_" + table + "_team_id_teams", type_="foreignkey")
            batch.drop_column("team_id")
    for table in [
        "audit_events",
        "account_tokens",
        "login_sessions",
        "memberships",
        "users",
        "teams",
    ]:
        op.drop_table(table)
