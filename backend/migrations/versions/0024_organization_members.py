"""Independent organization membership and invitations without film access."""

from alembic import op
import sqlalchemy as sa

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "organization_memberships",
        sa.Column(
            "organization_id", sa.String(36), sa.ForeignKey("organizations.id"), primary_key=True
        ),
        sa.Column(
            "user_id", sa.String(36), sa.ForeignKey("users.id"), primary_key=True, index=True
        ),
    )
    # UNION intentionally deduplicates members with several teams or an admin grant.
    op.execute("""
        INSERT INTO organization_memberships (organization_id, user_id)
        SELECT teams.organization_id, memberships.user_id
        FROM memberships JOIN teams ON teams.id = memberships.team_id
        UNION SELECT organization_id, user_id FROM organization_admins
    """)
    with op.batch_alter_table("organization_admins") as batch:
        batch.create_foreign_key(
            "fk_organization_admin_member",
            "organization_memberships",
            ["organization_id", "user_id"],
            ["organization_id", "user_id"],
        )
    with op.batch_alter_table("account_tokens") as batch:
        batch.alter_column("team_id", existing_type=sa.String(36), nullable=True)
        batch.add_column(sa.Column("organization_id", sa.String(36)))
        batch.create_foreign_key(
            "fk_account_tokens_organization", "organizations", ["organization_id"], ["id"]
        )
        batch.create_index("ix_account_tokens_organization_id", ["organization_id"])
    op.execute("""
        UPDATE account_tokens SET organization_id =
        (SELECT teams.organization_id FROM teams WHERE teams.id=account_tokens.team_id)
        WHERE kind='invite'
    """)
    # Recovery credentials belong to accounts, not to an arbitrary historical team.
    op.execute("UPDATE account_tokens SET team_id=NULL WHERE kind='reset'")


def downgrade():
    # Earlier versions require a team on every token. Never turn a club invitation
    # into a film-access grant. Retain recovery links only when the old schema can.
    op.execute("DELETE FROM account_tokens WHERE team_id IS NULL AND kind='invite'")
    op.execute(
        "UPDATE account_tokens SET team_id=(SELECT min(id) FROM teams) WHERE team_id IS NULL"
    )
    op.execute("DELETE FROM account_tokens WHERE team_id IS NULL")
    with op.batch_alter_table("account_tokens") as batch:
        batch.drop_index("ix_account_tokens_organization_id")
        batch.drop_constraint("fk_account_tokens_organization", type_="foreignkey")
        batch.drop_column("organization_id")
        batch.alter_column("team_id", existing_type=sa.String(36), nullable=False)
    with op.batch_alter_table("organization_admins") as batch:
        batch.drop_constraint("fk_organization_admin_member", type_="foreignkey")
    op.drop_table("organization_memberships")
