"""One pending challenge or paired phone login per live presentation."""

from alembic import op
import sqlalchemy as sa

revision = "0039"
down_revision = "0038"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "presentation_controls",
        sa.Column(
            "presentation_id",
            sa.String(36),
            sa.ForeignKey("presentations.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "login_digest",
            sa.String(64),
            sa.ForeignKey("login_sessions.digest", ondelete="CASCADE"),
        ),
        sa.Column("paired_revision", sa.Integer()),
        sa.Column("challenge_digest", sa.String(64)),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "(login_digest IS NULL AND paired_revision IS NULL "
            "AND challenge_digest IS NOT NULL AND expires_at IS NOT NULL) OR "
            "(login_digest IS NOT NULL AND paired_revision IS NOT NULL AND paired_revision >= 1 "
            "AND challenge_digest IS NULL AND expires_at IS NULL)",
            name="ck_control_pairing",
        ),
    )
    op.create_index(
        "ix_presentation_controls_login_digest", "presentation_controls", ["login_digest"]
    )


def downgrade():
    op.drop_table("presentation_controls")
