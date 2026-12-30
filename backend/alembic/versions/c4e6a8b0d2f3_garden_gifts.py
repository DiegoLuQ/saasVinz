"""garden_gifts

Regalos que las visitas dejan en el Jardín Vinzer (services/garden_gifts.py).
Sin RLS, igual que las demás tablas rec_*.

Revision ID: c4e6a8b0d2f3
Revises: b3d5f7a9c1e2
Create Date: 2026-12-28 01:00:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = 'c4e6a8b0d2f3'
down_revision: Union[str, Sequence[str], None] = 'b3d5f7a9c1e2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "rec_garden_gifts",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("id_recuerdo", sa.Integer(), sa.ForeignKey("rec_recuerdos.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("from_name", sa.String(40), nullable=True),
        sa.Column("message", sa.String(140), nullable=True),
        sa.Column("approved", sa.Boolean(), nullable=False),
        sa.Column("ip_hash", sa.String(64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_rec_garden_gifts_memorial", "rec_garden_gifts", ["id_recuerdo", "created_at"])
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
                GRANT SELECT, INSERT, UPDATE, DELETE ON rec_garden_gifts TO "{app_user}";
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.drop_table("rec_garden_gifts")
