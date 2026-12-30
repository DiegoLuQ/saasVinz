"""order_payment

Marca de cobro de una orden: `payment_status` pending | paid (NULL = sin registro: órdenes ya
cerradas antes de existir la marca), cuándo, cómo y cuánto se cobró. Las órdenes abiertas parten
«por cobrar». `oc_financial` ya tiene su política RLS.

Revision ID: a9c1d3e5f7b8
Revises: f8b0c2d4e6a7
Create Date: 2026-12-30 16:00:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'a9c1d3e5f7b8'
down_revision: Union[str, Sequence[str], None] = 'f8b0c2d4e6a7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('oc_financial', sa.Column('payment_status', sa.String(length=10), nullable=True))
    op.add_column('oc_financial', sa.Column('payment_method', sa.String(length=20), nullable=True))
    op.add_column('oc_financial', sa.Column('paid_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('oc_financial', sa.Column('paid_amount', sa.Float(), nullable=True))
    op.execute("SELECT set_config('app.bypass_rls', 'true', true)")
    op.execute("""
        UPDATE oc_financial f SET payment_status = 'pending'
        FROM oc_cremations c
        WHERE c.id = f.cremation_id AND lower(trim(coalesce(c.status, ''))) NOT IN
              ('entregado', 'completado', 'completed', 'delivered', 'cancelado', 'canceled', 'cancelled')""")


def downgrade() -> None:
    for column in ('paid_amount', 'paid_at', 'payment_method', 'payment_status'):
        op.drop_column('oc_financial', column)
