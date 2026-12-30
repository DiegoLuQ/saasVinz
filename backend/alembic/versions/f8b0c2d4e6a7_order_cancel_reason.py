"""order_cancel_reason

Motivo de cancelación de una orden (opcional, ≤ 300). Antes la tarjeta mostraba las notas de la
orden como si fueran el motivo. `oc_details` ya tiene su política RLS.

Revision ID: f8b0c2d4e6a7
Revises: e6a8c0d2f4b5
Create Date: 2026-12-30 12:00:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'f8b0c2d4e6a7'
down_revision: Union[str, Sequence[str], None] = 'e6a8c0d2f4b5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('oc_details', sa.Column('cancel_reason', sa.String(length=300), nullable=True))


def downgrade() -> None:
    op.drop_column('oc_details', 'cancel_reason')
