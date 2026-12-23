"""Group existing teams without granting any new permissions."""

from alembic import op
import sqlalchemy as sa

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None

INITIAL_ORGANIZATION = "00000000-0000-0000-0000-000000000002"


ORGANIZATION_AUDIT_PREFIXES = (
    "organization.",
    "teams.",
    "team.",
    "membership.",
    "memberships.",
    "role.",
    "invitation.",
    "films.",
    "film.",
    "games.",
    "comments.",
    "clips.",
    "drawing.",
    "play_presets.",
    "playbook_options.",
)


def branding_columns():
    return [
        sa.Column("color", sa.String(7)),
        sa.Column("logo_version", sa.String(36)),
        sa.Column("logo", sa.LargeBinary()),
    ]


def upgrade():
    organizations = op.create_table(
        "organizations",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
        *branding_columns(),
    )
    op.bulk_insert(organizations, [{"id": INITIAL_ORGANIZATION, "name": "Default organization"}])
    op.create_table(
        "organization_admins",
        sa.Column(
            "organization_id", sa.String(36), sa.ForeignKey("organizations.id"), primary_key=True
        ),
        sa.Column(
            "user_id", sa.String(36), sa.ForeignKey("users.id"), primary_key=True, index=True
        ),
    )
    op.add_column("teams", sa.Column("organization_id", sa.String(36)))
    op.execute(
        sa.text("UPDATE teams SET organization_id=:org").bindparams(org=INITIAL_ORGANIZATION)
    )
    with op.batch_alter_table("teams") as batch:
        batch.alter_column("organization_id", existing_type=sa.String(36), nullable=False)
        batch.create_foreign_key(
            "fk_teams_organization_id", "organizations", ["organization_id"], ["id"]
        )
        batch.create_index("ix_teams_organization_id", ["organization_id"])
        for column in branding_columns():
            batch.add_column(column)
    op.add_column("audit_events", sa.Column("organization_id", sa.String(36)))
    # Events without a known team (including deleted legacy teams) stay platform-only.
    # Some older account events carry an incidental team ID. Account changes,
    # credentials and global privileges must remain exclusively in platform history.
    history = sa.table(
        "audit_events", sa.column("team_id"), sa.column("organization_id"), sa.column("action")
    )
    teams = sa.table("teams", sa.column("id"), sa.column("organization_id"))
    owner = (
        sa.select(teams.c.organization_id).where(teams.c.id == history.c.team_id).scalar_subquery()
    )
    op.execute(
        history.update()
        .where(
            history.c.team_id.is_not(None),
            sa.or_(
                *(
                    history.c.action.startswith(prefix, autoescape=True)
                    for prefix in ORGANIZATION_AUDIT_PREFIXES
                )
            ),
        )
        .values(organization_id=owner)
    )
    op.create_index("ix_audit_events_organization_id", "audit_events", ["organization_id"])


def downgrade():
    op.drop_index("ix_audit_events_organization_id", table_name="audit_events")
    with op.batch_alter_table("audit_events") as batch:
        batch.drop_column("organization_id")
    with op.batch_alter_table("teams") as batch:
        batch.drop_index("ix_teams_organization_id")
        batch.drop_constraint("fk_teams_organization_id", type_="foreignkey")
        batch.drop_column("organization_id")
        for column in branding_columns():
            batch.drop_column(column.name)
    op.drop_table("organization_admins")
    op.drop_table("organizations")
