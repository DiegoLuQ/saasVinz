"""form_backgrounds

Fondos del formulario de las familias (los crea el SuperAdmin en Admin → Configuración →
«Fondos del formulario»; los elige el crematorio con plan ULTRA). Ver app/services/form_backgrounds.py.
- sys_saas_config.form_backgrounds: lista JSON (NULL = ninguno; el formulario usa el cielo animado).
- Categoría «Fondos de formulario» (`fondos_formulario`) en la Biblioteca de medios.

Revision ID: e7b9d1f3a5c6
Revises: d5f7a9b1c3e8
Create Date: 2026-11-30 19:00:00.000000

"""
from typing import Sequence, Union
from alembic import op

revision: str = 'e7b9d1f3a5c6'
down_revision: Union[str, Sequence[str], None] = 'd5f7a9b1c3e8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE sys_saas_config ADD COLUMN IF NOT EXISTS form_backgrounds JSON;")
    op.execute("""
        INSERT INTO web_media_categories (key, label, sort_order, is_active, created_at)
        SELECT 'fondos_formulario', 'Fondos de formulario', COALESCE(MAX(sort_order), 0) + 10, TRUE, NOW()
        FROM web_media_categories
        WHERE NOT EXISTS (SELECT 1 FROM web_media_categories WHERE key = 'fondos_formulario')
    """)


def downgrade() -> None:
    op.execute("DELETE FROM web_media_categories WHERE key = 'fondos_formulario'")
    op.execute("ALTER TABLE sys_saas_config DROP COLUMN IF EXISTS form_backgrounds;")
