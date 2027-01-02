"""plan_payments

Pago en línea de los planes de los crematorios (services/plan_payments.py):
- sys_plan_subscriptions: cobro automático mensual en Mercado Pago (la tarjeta vive allá).
- sys_plan_payments: cada cobro de un plan (pago único o cargo automático). Ambas con RLS.
- sys_tenants.billing_exempt: plan gratis por un tiempo o para siempre (fundador / socio / cortesía).
- sys_tenants.scheduled_plan: cambio a un plan menor que parte al terminar lo ya pagado.
- sys_tenants.billing_notice: último aviso de vencimiento enviado, para no repetirlo.

Revision ID: e4b6d8f0a2c9
Revises: d2f4a6b8c0e3
Create Date: 2027-01-01 18:00:00.000000
"""
from typing import Sequence, Union
from alembic import op

revision: str = 'e4b6d8f0a2c9'
down_revision: Union[str, Sequence[str], None] = 'd2f4a6b8c0e3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLES = ("sys_plan_subscriptions", "sys_plan_payments")


def upgrade() -> None:
    op.execute("""
        ALTER TABLE sys_tenants ADD COLUMN IF NOT EXISTS billing_exempt JSONB;
        ALTER TABLE sys_tenants ADD COLUMN IF NOT EXISTS scheduled_plan JSONB;
        ALTER TABLE sys_tenants ADD COLUMN IF NOT EXISTS billing_notice VARCHAR(40);

        CREATE TABLE IF NOT EXISTS sys_plan_subscriptions (
            id UUID PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES sys_tenants(id) ON DELETE CASCADE,
            plan_id INTEGER NOT NULL REFERENCES sys_subscription_plans(id),
            amount INTEGER NOT NULL,
            mp_amount INTEGER NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'pending',
            mp_id VARCHAR(60) UNIQUE,
            checkout_url VARCHAR(500),
            start_at TIMESTAMPTZ,
            charges INTEGER NOT NULL DEFAULT 0,
            failed_notice VARCHAR(20),
            created_by INTEGER REFERENCES sys_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            checked_at TIMESTAMPTZ,
            cancelled_at TIMESTAMPTZ
        );
        CREATE INDEX IF NOT EXISTS ix_sys_plan_subscriptions_tenant ON sys_plan_subscriptions(tenant_id, status);

        CREATE TABLE IF NOT EXISTS sys_plan_payments (
            id UUID PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES sys_tenants(id) ON DELETE CASCADE,
            kind VARCHAR(20) NOT NULL,
            plan_id INTEGER NOT NULL REFERENCES sys_subscription_plans(id),
            cycle VARCHAR(12) NOT NULL,
            amount INTEGER NOT NULL,
            contract_amount INTEGER NOT NULL,
            basis VARCHAR(40),
            status VARCHAR(20) NOT NULL DEFAULT 'created',
            status_detail VARCHAR(300),
            mp_payment_id VARCHAR(40) UNIQUE,
            checkout_url VARCHAR(500),
            subscription_id UUID REFERENCES sys_plan_subscriptions(id) ON DELETE SET NULL,
            transaction_id INTEGER REFERENCES sys_billing_transactions(id) ON DELETE SET NULL,
            period_end TIMESTAMPTZ,
            refunded_amount INTEGER NOT NULL DEFAULT 0,
            live_mode BOOLEAN,
            duplicates JSONB,
            created_by INTEGER REFERENCES sys_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            paid_at TIMESTAMPTZ,
            checked_at TIMESTAMPTZ
        );
        CREATE INDEX IF NOT EXISTS ix_sys_plan_payments_tenant ON sys_plan_payments(tenant_id, status);
        CREATE INDEX IF NOT EXISTS ix_sys_plan_payments_transaction ON sys_plan_payments(transaction_id);
    """)
    for t in TABLES:
        rule = ("(tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::integer) "
                "OR (current_setting('app.bypass_rls', true) IN ('true', 'on', '1'))")
        op.execute(f"""
            ALTER TABLE {t} ENABLE ROW LEVEL SECURITY;
            ALTER TABLE {t} FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation_policy ON {t};
            CREATE POLICY tenant_isolation_policy ON {t} FOR ALL USING ({rule}) WITH CHECK ({rule});
        """)
    _grant_to_app_role()


def _grant_to_app_role() -> None:
    from sqlalchemy.engine.url import make_url
    from app.core.config import settings

    app_user = make_url(settings.SQLALCHEMY_DATABASE_URL).username or ''
    if not app_user.replace('_', '').isalnum():
        return
    for t in TABLES:
        op.execute(f"""
            DO $$
            BEGIN
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{app_user}') THEN
                    GRANT SELECT, INSERT, UPDATE, DELETE ON {t} TO "{app_user}";
                END IF;
            END $$;
        """)


def downgrade() -> None:
    op.execute("""
        DROP TABLE IF EXISTS sys_plan_payments;
        DROP TABLE IF EXISTS sys_plan_subscriptions;
        ALTER TABLE sys_tenants DROP COLUMN IF EXISTS billing_notice;
        ALTER TABLE sys_tenants DROP COLUMN IF EXISTS scheduled_plan;
        ALTER TABLE sys_tenants DROP COLUMN IF EXISTS billing_exempt;
    """)
