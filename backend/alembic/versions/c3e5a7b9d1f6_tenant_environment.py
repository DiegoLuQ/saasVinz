"""tenant_environment

`sys_tenants.environment` = 'production' (todos) | 'demo' (crematorio de demostración para
vender, hoy Cielo Norte). Un crematorio demo se rellena y se restablece con
`scripts/demo/demo_tenant.py` y no cuenta en las métricas del SuperAdmin.

Revision ID: c3e5a7b9d1f6
Revises: b1d3f5a7c9e4
Create Date: 2026-11-30 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'c3e5a7b9d1f6'
down_revision: Union[str, Sequence[str], None] = 'b1d3f5a7c9e4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("sys_tenants", sa.Column("environment", sa.String(12), nullable=False, server_default="production"))
    op.create_check_constraint("ck_sys_tenants_environment", "sys_tenants", "environment IN ('production', 'demo')")


def downgrade() -> None:
    op.drop_constraint("ck_sys_tenants_environment", "sys_tenants", type_="check")
    op.drop_column("sys_tenants", "environment")
