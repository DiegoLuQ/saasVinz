"""garden_places

Jardín Vinzer (services/garden.py): lugar de cada memorial y aceptación del crematorio.
rec_garden_places no lleva RLS, igual que las demás tablas rec_*.

Revision ID: b3d5f7a9c1e2
Revises: a1c3e5f7b9d8
Create Date: 2026-12-28 00:00:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'b3d5f7a9c1e2'
down_revision: Union[str, Sequence[str], None] = 'a1c3e5f7b9d8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("sys_tenants", sa.Column("garden_accepted_at", sa.DateTime(timezone=True), nullable=True))
    op.create_table(
        "rec_garden_places",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("id_recuerdo", sa.Integer(), sa.ForeignKey("rec_recuerdos.id", ondelete="SET NULL"),
                  nullable=True, unique=True),
        sa.Column("garden_key", sa.String(20), nullable=False),
        sa.Column("plot", sa.Integer(), nullable=False),
        sa.Column("authorized", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("authorized_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("look", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint("garden_key", "plot", name="uix_garden_plot"),
    )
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
                GRANT SELECT, INSERT, UPDATE, DELETE ON rec_garden_places TO "{app_user}";
                GRANT USAGE, SELECT ON SEQUENCE rec_garden_places_id_seq TO "{app_user}";
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.drop_table("rec_garden_places")
    op.drop_column("sys_tenants", "garden_accepted_at")
