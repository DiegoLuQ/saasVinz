"""tenant_short_name_18

«Nombre corto» del crematorio (sys_tenants.short_name) pasa de 10 a 18 caracteres
(p. ej. «cielo-norte»). Solo agranda la columna: no toca datos.

Revision ID: d5f7a9b1c3e8
Revises: c3e5a7b9d1f6
Create Date: 2026-11-30 16:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'd5f7a9b1c3e8'
down_revision: Union[str, Sequence[str], None] = 'c3e5a7b9d1f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column('sys_tenants', 'short_name', type_=sa.String(18),
                    existing_type=sa.String(10), existing_nullable=True)


def downgrade() -> None:
    op.execute("UPDATE sys_tenants SET short_name = LEFT(short_name, 10) WHERE length(short_name) > 10")
    op.alter_column('sys_tenants', 'short_name', type_=sa.String(10),
                    existing_type=sa.String(18), existing_nullable=True)
