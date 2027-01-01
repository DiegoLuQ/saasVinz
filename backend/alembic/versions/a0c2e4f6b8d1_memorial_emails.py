"""Correos de memoriales configurables, resumen diario del Jardín Vinzer y deseos del lago.

Revision ID: a0c2e4f6b8d1
Revises: f8b0d2e4c6a9
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = 'a0c2e4f6b8d1'
down_revision: Union[str, Sequence[str], None] = 'f8b0d2e4c6a9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("sys_saas_config", sa.Column("memorial_emails", sa.JSON(), nullable=True))
    op.add_column("rec_garden_places", sa.Column("digest", sa.Boolean(), nullable=False, server_default="false"))
    op.add_column("rec_garden_places", sa.Column("digest_sent_at", sa.DateTime(timezone=True), nullable=True))
    op.create_table(
        "rec_garden_wishes",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("message", sa.String(140), nullable=False),
        sa.Column("approved", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("ip_hash", sa.String(64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_rec_garden_wishes_list", "rec_garden_wishes", ["approved", "created_at"])
    _grant_to_app_role()


def _grant_to_app_role() -> None:
    """El rol de la app (sin BYPASSRLS) necesita permisos sobre la tabla nueva."""
    from sqlalchemy.engine.url import make_url
    from app.core.config import settings

    app_user = make_url(settings.SQLALCHEMY_DATABASE_URL).username or ''
    if not app_user.replace('_', '').isalnum():
        return
    op.execute(f"""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{app_user}') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON rec_garden_wishes TO "{app_user}";
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.drop_table("rec_garden_wishes")
    op.drop_column("rec_garden_places", "digest_sent_at")
    op.drop_column("rec_garden_places", "digest")
    op.drop_column("sys_saas_config", "memorial_emails")
