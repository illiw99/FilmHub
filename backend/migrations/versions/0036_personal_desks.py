"""Private layout, filter and watch preferences for one account and team."""

from alembic import op
import sqlalchemy as sa

revision = "0036"
down_revision = "0035"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "personal_desks",
        sa.Column(
            "owner", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column(
            "team_id",
            sa.String(36),
            sa.ForeignKey("teams.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("preferences", sa.JSON(), nullable=False),
        sa.Column("last", sa.String(36), sa.ForeignKey("films.id", ondelete="SET NULL")),
    )
    op.create_index("ix_personal_desks_team_id", "personal_desks", ["team_id"])
    op.create_index("ix_personal_desks_last", "personal_desks", ["last"])


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT 1 FROM personal_desks LIMIT 1")):
        raise RuntimeError("Cannot downgrade while personal workspaces are in use.")
    op.drop_table("personal_desks")
