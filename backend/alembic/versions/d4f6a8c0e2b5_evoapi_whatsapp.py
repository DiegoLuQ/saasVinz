"""evoapi_whatsapp

WhatsApp automático vía EvoAPI Gateway (contrato V2.9.1, services/evoapi.py):
- sys_tenants.evoapi_account_code: código inmutable de la cuenta en EvoAPI (único).
- sys_tenants.evoapi_config: {mode: shared_pro|dedicated_ultra, status: active|suspended,
  fallback_to_shared, channel_name, tenant_phone, channel: {status, phone, checked_at}}.
- crm_customers.whatsapp_opt_out_at / whatsapp_opt_out_scope: la familia respondió BAJA
  (scope 'order' | 'ambiguous'); NULL = puede recibir.
- ops_family_notices: datos del envío por API (message_id, estado de entrega,
  canal usado, respaldo, hora programada, entregado/leído, texto enviado).
- sys_evoapi_events: webhooks recibidos (deduplicación por event_id). Global y sin
  RLS a propósito: incluye eventos de plataforma sin crematorio y solo lo usa el
  receptor del webhook (bypass) y el SuperAdmin.
- sys_saas_config.evoapi_state: cursor de GET /v1/events y último estado del canal compartido.

Revision ID: d4f6a8c0e2b5
Revises: c7e9a1b3d425
Create Date: 2026-11-25 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

revision: str = 'd4f6a8c0e2b5'
down_revision: Union[str, Sequence[str], None] = 'c7e9a1b3d425'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE sys_tenants ADD COLUMN IF NOT EXISTS evoapi_account_code VARCHAR(64);
        ALTER TABLE sys_tenants ADD COLUMN IF NOT EXISTS evoapi_config JSON;
        CREATE UNIQUE INDEX IF NOT EXISTS uix_sys_tenants_evoapi_account_code
            ON sys_tenants (evoapi_account_code) WHERE evoapi_account_code IS NOT NULL;

        ALTER TABLE crm_customers ADD COLUMN IF NOT EXISTS whatsapp_opt_out_at TIMESTAMPTZ;
        ALTER TABLE crm_customers ADD COLUMN IF NOT EXISTS whatsapp_opt_out_scope VARCHAR(20);

        ALTER TABLE ops_family_notices ADD COLUMN IF NOT EXISTS provider_message_id VARCHAR(64);
        ALTER TABLE ops_family_notices ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(20);
        ALTER TABLE ops_family_notices ADD COLUMN IF NOT EXISTS channel_used VARCHAR(40);
        ALTER TABLE ops_family_notices ADD COLUMN IF NOT EXISTS fallback_applied BOOLEAN;
        ALTER TABLE ops_family_notices ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ;
        ALTER TABLE ops_family_notices ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;
        ALTER TABLE ops_family_notices ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
        ALTER TABLE ops_family_notices ADD COLUMN IF NOT EXISTS message_text TEXT;
        CREATE INDEX IF NOT EXISTS ix_ops_family_notices_provider_message_id
            ON ops_family_notices (provider_message_id) WHERE provider_message_id IS NOT NULL;

        CREATE TABLE IF NOT EXISTS sys_evoapi_events (
            event_id VARCHAR(80) PRIMARY KEY,
            event_type VARCHAR(40) NOT NULL,
            account_code VARCHAR(64),
            tenant_id INTEGER REFERENCES sys_tenants(id) ON DELETE SET NULL,
            payload JSON NOT NULL,
            source VARCHAR(10) NOT NULL DEFAULT 'webhook',
            occurred_at TIMESTAMPTZ,
            received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            processed_at TIMESTAMPTZ,
            error VARCHAR(300)
        );
        CREATE INDEX IF NOT EXISTS ix_sys_evoapi_events_tenant_received
            ON sys_evoapi_events (tenant_id, received_at DESC);
        CREATE INDEX IF NOT EXISTS ix_sys_evoapi_events_type_received
            ON sys_evoapi_events (event_type, received_at DESC);

        ALTER TABLE sys_saas_config ADD COLUMN IF NOT EXISTS evoapi_state JSON;
    """)
    _grant_to_app_role()


def _grant_to_app_role() -> None:
    from sqlalchemy.engine.url import make_url
    from app.core.config import settings

    app_user = make_url(settings.SQLALCHEMY_DATABASE_URL).username or ''
    if not app_user.replace('_', '').isalnum():
        return
    op.execute(f"""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{app_user}') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON sys_evoapi_events TO "{app_user}";
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE sys_saas_config DROP COLUMN IF EXISTS evoapi_state;
        DROP TABLE IF EXISTS sys_evoapi_events;
        DROP INDEX IF EXISTS ix_ops_family_notices_provider_message_id;
        ALTER TABLE ops_family_notices DROP COLUMN IF EXISTS message_text;
        ALTER TABLE ops_family_notices DROP COLUMN IF EXISTS read_at;
        ALTER TABLE ops_family_notices DROP COLUMN IF EXISTS delivered_at;
        ALTER TABLE ops_family_notices DROP COLUMN IF EXISTS scheduled_for;
        ALTER TABLE ops_family_notices DROP COLUMN IF EXISTS fallback_applied;
        ALTER TABLE ops_family_notices DROP COLUMN IF EXISTS channel_used;
        ALTER TABLE ops_family_notices DROP COLUMN IF EXISTS delivery_status;
        ALTER TABLE ops_family_notices DROP COLUMN IF EXISTS provider_message_id;
        ALTER TABLE crm_customers DROP COLUMN IF EXISTS whatsapp_opt_out_scope;
        ALTER TABLE crm_customers DROP COLUMN IF EXISTS whatsapp_opt_out_at;
        DROP INDEX IF EXISTS uix_sys_tenants_evoapi_account_code;
        ALTER TABLE sys_tenants DROP COLUMN IF EXISTS evoapi_config;
        ALTER TABLE sys_tenants DROP COLUMN IF EXISTS evoapi_account_code;
    """)
