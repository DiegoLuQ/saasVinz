"""catalog_themes

Temas del catálogo público de planes (PRO / ULTRA). Ver app/services/catalog_themes.py.
- sys_saas_config.catalog_themes: lista JSON de temas que crea el SuperAdmin (imagen de portada
  vertical/horizontal, velo y diseño de planes: filas / tarjetas / destacado). NULL = ninguno.
- sys_tenants.catalog_theme_id: tema que el SuperAdmin asigna al crematorio (NULL = diseño de siempre).
- sys_tenants.catalog_hero: textos que edita el crematorio (título, frase y 4 sellos); NULL = por defecto.
- Categoría «Temas de catálogo» (`temas_catalogo`) en la Biblioteca de medios.

Revision ID: f1a3c5e7b9d2
Revises: e7b9d1f3a5c6
Create Date: 2026-12-01 10:00:00.000000

"""
from typing import Sequence, Union
from alembic import op

revision: str = 'f1a3c5e7b9d2'
down_revision: Union[str, Sequence[str], None] = 'e7b9d1f3a5c6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE sys_saas_config ADD COLUMN IF NOT EXISTS catalog_themes JSON;")
    op.execute("ALTER TABLE sys_tenants ADD COLUMN IF NOT EXISTS catalog_theme_id VARCHAR(40);")
    op.execute("ALTER TABLE sys_tenants ADD COLUMN IF NOT EXISTS catalog_hero JSON;")
    op.execute("""
        INSERT INTO web_media_categories (key, label, sort_order, is_active, created_at)
        SELECT 'temas_catalogo', 'Temas de catálogo', COALESCE(MAX(sort_order), 0) + 10, TRUE, NOW()
        FROM web_media_categories
        WHERE NOT EXISTS (SELECT 1 FROM web_media_categories WHERE key = 'temas_catalogo')
    """)


def downgrade() -> None:
    op.execute("DELETE FROM web_media_categories WHERE key = 'temas_catalogo'")
    op.execute("ALTER TABLE sys_tenants DROP COLUMN IF EXISTS catalog_hero;")
    op.execute("ALTER TABLE sys_tenants DROP COLUMN IF EXISTS catalog_theme_id;")
    op.execute("ALTER TABLE sys_saas_config DROP COLUMN IF EXISTS catalog_themes;")
