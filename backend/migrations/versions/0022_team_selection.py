"""Remember an account's default and each session's active team, and support team codes."""

from alembic import op
import sqlalchemy as sa

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None

selection = (("users", "default_team_id"), ("login_sessions", "active_team_id"))


def upgrade():
    for table, field in selection:
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column(field, sa.String(36)))
            batch.create_foreign_key(
                f"fk_{table}_{field}", "teams", [field], ["id"], ondelete="SET NULL"
            )
    # Match the previous implicit team choice, including for active sessions.
    op.execute(
        "UPDATE users SET default_team_id = (SELECT min(team_id) FROM memberships WHERE user_id = users.id)"
    )
    op.execute(
        "UPDATE login_sessions SET active_team_id = (SELECT default_team_id FROM users WHERE id = login_sessions.user_id)"
    )
    op.create_table(
        "team_join_codes",
        sa.Column("digest", sa.String(64), primary_key=True),
        sa.Column(
            "issuer_id",
            sa.String(36),
            sa.ForeignKey("memberships.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("role", sa.String(10), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    op.drop_table("team_join_codes")
    # Old versions only recognize the two original team roles.
    for table in ("memberships", "account_tokens"):
        op.execute(f"UPDATE {table} SET role='coach' WHERE role='manager'")
    for table, field in reversed(selection):
        with op.batch_alter_table(table) as batch:
            batch.drop_constraint(f"fk_{table}_{field}", type_="foreignkey")
            batch.drop_column(field)
