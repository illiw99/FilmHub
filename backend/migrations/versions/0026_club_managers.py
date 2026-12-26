"""Club-level management, team-level stat editing and club-issued join codes."""

from alembic import op
import sqlalchemy as sa

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def _join_codes(*columns):
    # Join codes last only 24 hours. Never transfer an unused credential to a
    # different issuer (or back to an old team role on downgrade).
    op.drop_table("team_join_codes")
    op.create_table(
        "team_join_codes",
        sa.Column("digest", sa.String(64), primary_key=True),
        *columns,
        sa.Column("role", sa.String(10), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )


def _reference(name, target):
    return sa.Column(
        name, sa.String(36), sa.ForeignKey(target, ondelete="CASCADE"), nullable=False, index=True
    )


def upgrade():
    op.add_column(
        "teams",
        sa.Column(
            "members_can_edit_stats", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )
    # A legacy team manager may coach their own team, not automatically
    # administer an entire club. Club manager grants remain explicit.
    op.execute("UPDATE memberships SET role='coach' WHERE role='manager'")
    op.execute("UPDATE account_tokens SET used=true, role='coach' WHERE role='manager'")
    for table in ("memberships", "account_tokens"):
        with op.batch_alter_table(table) as batch:
            batch.create_check_constraint(
                "ck_" + table + "_team_role", "role IN ('coach', 'player')"
            )
    _join_codes(_reference("issuer_user_id", "users.id"), _reference("team_id", "teams.id"))


def downgrade():
    _join_codes(_reference("issuer_id", "memberships.id"))
    for table in ("memberships", "account_tokens"):
        with op.batch_alter_table(table) as batch:
            batch.drop_constraint("ck_" + table + "_team_role", type_="check")
    with op.batch_alter_table("teams") as batch:
        batch.drop_column("members_can_edit_stats")
