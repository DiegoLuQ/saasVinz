"""Conexión con EvoAPI editable desde Admin → Configuración → WhatsApp automático.

sys_saas_config.evoapi_connection = {base_url, api_key, admin_key, webhook_secret,
webhook_secret_fallback, updated_at, updated_by}; las claves van cifradas (utils/secrets_box).

Revision ID: f8b0d2e4a6c9
Revises: e6a8c0e2b4d7
"""
import sqlalchemy as sa
from alembic import op

revision = "f8b0d2e4a6c9"
down_revision = "e6a8c0e2b4d7"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("sys_saas_config", sa.Column("evoapi_connection", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("sys_saas_config", "evoapi_connection")
