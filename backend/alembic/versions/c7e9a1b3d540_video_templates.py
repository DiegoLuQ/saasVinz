"""plantillas de video: sys_image_templates.kind acepta 'video'

Plantilla con fondo, adornos, datos del crematorio y UN marco «Foto de la mascota»:
el video de homenaje de fotos pasa cada foto por ese marco (se arma en el navegador).

Revision ID: c7e9a1b3d540
Revises: b5c7d9e1f328
"""
from alembic import op

revision = "c7e9a1b3d540"
down_revision = "b5c7d9e1f328"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE sys_image_templates DROP CONSTRAINT IF EXISTS ck_sys_image_templates_kind")
    op.execute("ALTER TABLE sys_image_templates ADD CONSTRAINT ck_sys_image_templates_kind "
               "CHECK (kind IN ('social', 'collage', 'video'))")


def downgrade() -> None:
    op.execute("UPDATE sys_image_templates SET kind = 'social' WHERE kind = 'video'")
    op.execute("ALTER TABLE sys_image_templates DROP CONSTRAINT IF EXISTS ck_sys_image_templates_kind")
    op.execute("ALTER TABLE sys_image_templates ADD CONSTRAINT ck_sys_image_templates_kind "
               "CHECK (kind IN ('social', 'collage'))")
