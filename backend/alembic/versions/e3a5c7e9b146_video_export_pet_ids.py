"""video_export_pet_ids

Guarda qué mascotas salieron en cada video de homenaje (sys_video_exports.pet_ids, lista de
ids en el orden del video). Antes solo quedaba la huella (hash) para no cobrar dos veces,
así que los videos anteriores quedan con NULL = «mascotas no registradas».
Los collages del mes ya guardaban sus mascotas en sys_template_exports.meta.photos.

Revision ID: e3a5c7e9b146
Revises: d9f1a3c5e724
Create Date: 2026-12-13 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

revision: str = 'e3a5c7e9b146'
down_revision: Union[str, Sequence[str], None] = 'd9f1a3c5e724'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE sys_video_exports ADD COLUMN IF NOT EXISTS pet_ids JSONB")
    op.execute("CREATE INDEX IF NOT EXISTS ix_sys_video_exports_pet_ids ON sys_video_exports USING GIN (pet_ids)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_sys_video_exports_pet_ids")
    op.execute("ALTER TABLE sys_video_exports DROP COLUMN IF EXISTS pet_ids")
