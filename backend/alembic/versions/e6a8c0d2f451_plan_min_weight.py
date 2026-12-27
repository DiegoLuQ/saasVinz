"""plan_min_weight (peso mínimo opcional de un plan)

srv_plans.min_weight (kg, NULL = sin mínimo): un plan solo para mascotas desde cierto peso
(ej. «Colectivo» desde 1 kg) se oculta en el catálogo y el formulario para tamaños menores, y
submit-form rechaza la solicitud si llega igual. Complementa a max_weight (f6c8e0a2b419).

Revision ID: e6a8c0d2f451
Revises: d5f7b9c1e340
Create Date: 2026-12-26 20:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

revision: str = 'e6a8c0d2f451'
down_revision: Union[str, Sequence[str], None] = 'd5f7b9c1e340'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE srv_plans ADD COLUMN IF NOT EXISTS min_weight DOUBLE PRECISION")


def downgrade() -> None:
    op.execute("ALTER TABLE srv_plans DROP COLUMN IF EXISTS min_weight")
