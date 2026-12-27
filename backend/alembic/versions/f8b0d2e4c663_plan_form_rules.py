"""plan_form_rules (qué pide el formulario según el plan elegido)

srv_plans.form_rules JSON {pickup_at_local, delivery_at_local, hide_memories}; NULL = formulario
completo. Ej. «Colectivo»: la familia lleva a su mascota al local y retira ahí las cenizas, así
que no se piden direcciones ni recuerdos. Lógica en app/services/plan_form_rules.py.

Revision ID: f8b0d2e4c663
Revises: e6a8c0d2f451
Create Date: 2026-12-27 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

revision: str = 'f8b0d2e4c663'
down_revision: Union[str, Sequence[str], None] = 'e6a8c0d2f451'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE srv_plans ADD COLUMN IF NOT EXISTS form_rules JSON")


def downgrade() -> None:
    op.execute("ALTER TABLE srv_plans DROP COLUMN IF EXISTS form_rules")
