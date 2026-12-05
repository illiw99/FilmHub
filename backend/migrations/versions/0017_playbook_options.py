"""Add reusable team playbook field options."""

from alembic import op
import sqlalchemy as sa

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "playbook_options",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("team_id", sa.String(36), sa.ForeignKey("teams.id"), nullable=False),
        sa.Column("field", sa.String(40), nullable=False),
        sa.Column("value", sa.String(120), nullable=False),
        sa.UniqueConstraint("team_id", "field", "value", name="uq_playbook_option"),
    )
    op.create_index("ix_playbook_options_team_id", "playbook_options", ["team_id"])


def downgrade():
    op.drop_index("ix_playbook_options_team_id", table_name="playbook_options")
    op.drop_table("playbook_options")
