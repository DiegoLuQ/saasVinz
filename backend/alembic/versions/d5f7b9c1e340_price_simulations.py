"""simulador de precios: escenarios guardados + característica de plan

- srv_price_simulations (RLS): escenarios del simulador (app/services/price_simulator.py).
- dashboard:simulador guardada explícita: solo PRO y ULTRA.

Revision ID: d5f7b9c1e340
Revises: a7c9e1f3b285
Create Date: 2026-12-26 12:00:00.000000

"""
from typing import Sequence, Union
import json

from alembic import op
import sqlalchemy as sa

revision: str = 'd5f7b9c1e340'
down_revision: Union[str, Sequence[str], None] = 'a7c9e1f3b285'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

FEATURE = "dashboard:simulador"
PLANS_WITH = {"PRO", "ULTRA"}


def _plans(conn):
    for plan_id, code, name, features in conn.execute(
            sa.text("SELECT id, code, name, features FROM sys_subscription_plans")).fetchall():
        if isinstance(features, str):
            features = json.loads(features or "{}")
        yield plan_id, (code or name or "").strip().upper(), dict(features) if isinstance(features, dict) else {}


def _save(conn, plan_id, features):
    conn.execute(sa.text("UPDATE sys_subscription_plans SET features = CAST(:f AS json) WHERE id = :id"),
                 {"f": json.dumps(features), "id": plan_id})


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS srv_price_simulations (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES sys_tenants(id) ON DELETE CASCADE,
            name VARCHAR(80) NOT NULL,
            config JSON NOT NULL,
            result JSON NOT NULL,
            created_by INTEGER REFERENCES sys_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS ix_srv_price_simulations_tenant_id ON srv_price_simulations(tenant_id);

        ALTER TABLE srv_price_simulations ENABLE ROW LEVEL SECURITY;
        ALTER TABLE srv_price_simulations FORCE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS tenant_isolation_policy ON srv_price_simulations;
        CREATE POLICY tenant_isolation_policy ON srv_price_simulations
            FOR ALL
            USING (
                (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::integer)
                OR (current_setting('app.bypass_rls', true) IN ('true', 'on', '1'))
            )
            WITH CHECK (
                (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::integer)
                OR (current_setting('app.bypass_rls', true) IN ('true', 'on', '1'))
            );
    """)
    _grant_to_app_role()
    conn = op.get_bind()
    for plan_id, code, features in _plans(conn):
        if FEATURE not in features:
            features[FEATURE] = code in PLANS_WITH
            _save(conn, plan_id, features)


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
                GRANT SELECT, INSERT, UPDATE, DELETE ON srv_price_simulations TO "{app_user}";
                GRANT USAGE, SELECT ON SEQUENCE srv_price_simulations_id_seq TO "{app_user}";
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS srv_price_simulations")
    conn = op.get_bind()
    for plan_id, _code, features in _plans(conn):
        if FEATURE in features:
            features.pop(FEATURE)
            _save(conn, plan_id, features)
