"""tribute_videos

Videos de homenaje (Documentos → Diseños para Redes → Video de homenaje): se crean en el
navegador y se pagan con créditos. Esta migración agrega:
- sys_saas_config.video_credit_cost: créditos que cuesta cada video, editable por el
  SuperAdmin (NULL = {"photos": 5, "layouts": 3}).
- sys_video_exports (RLS): registro de cada video cobrado (sin archivo: el video no se guarda).
- La característica de plan certificados:video_homenaje guardada explícita: solo PRO y ULTRA.

Revision ID: a4b6c8d0e217
Revises: e8a0c2d4f517
Create Date: 2026-12-10 12:00:00.000000

"""
from typing import Sequence, Union
import json

from alembic import op
import sqlalchemy as sa

revision: str = 'a4b6c8d0e217'
down_revision: Union[str, Sequence[str], None] = 'e8a0c2d4f517'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

FEATURE = "certificados:video_homenaje"
PLANS_WITH = {"PRO", "ULTRA"}


def upgrade() -> None:
    op.execute("ALTER TABLE sys_saas_config ADD COLUMN IF NOT EXISTS video_credit_cost JSON")
    op.execute("""
        CREATE TABLE IF NOT EXISTS sys_video_exports (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES sys_tenants(id) ON DELETE CASCADE,
            kind VARCHAR(20) NOT NULL,
            template_id INTEGER REFERENCES sys_image_templates(id) ON DELETE SET NULL,
            photos_count INTEGER NOT NULL DEFAULT 0,
            label VARCHAR(120),
            credits INTEGER NOT NULL DEFAULT 0,
            by_creator BOOLEAN NOT NULL DEFAULT FALSE,
            fingerprint VARCHAR(64) NOT NULL,
            charge_token VARCHAR(64) NOT NULL UNIQUE,
            expires_at TIMESTAMPTZ NOT NULL,
            downloads INTEGER NOT NULL DEFAULT 0,
            created_by INTEGER REFERENCES sys_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS ix_sys_video_exports_tenant ON sys_video_exports(tenant_id, created_at);
        CREATE INDEX IF NOT EXISTS ix_sys_video_exports_fp ON sys_video_exports(tenant_id, fingerprint);

        ALTER TABLE sys_video_exports ENABLE ROW LEVEL SECURITY;
        ALTER TABLE sys_video_exports FORCE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS tenant_isolation_policy ON sys_video_exports;
        CREATE POLICY tenant_isolation_policy ON sys_video_exports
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
    rows = conn.execute(sa.text("SELECT id, code, name, features FROM sys_subscription_plans")).fetchall()
    for plan_id, code, name, features in rows:
        if isinstance(features, str):
            features = json.loads(features or "{}")
        features = dict(features) if isinstance(features, dict) else {}
        if FEATURE in features:
            continue
        features[FEATURE] = (code or name or "").strip().upper() in PLANS_WITH
        conn.execute(sa.text("UPDATE sys_subscription_plans SET features = CAST(:f AS json) WHERE id = :id"),
                     {"f": json.dumps(features), "id": plan_id})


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
                GRANT SELECT, INSERT, UPDATE, DELETE ON sys_video_exports TO "{app_user}";
                GRANT USAGE, SELECT ON SEQUENCE sys_video_exports_id_seq TO "{app_user}";
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS sys_video_exports")
    op.execute("ALTER TABLE sys_saas_config DROP COLUMN IF EXISTS video_credit_cost")
    conn = op.get_bind()
    rows = conn.execute(sa.text("SELECT id, features FROM sys_subscription_plans")).fetchall()
    for plan_id, features in rows:
        if isinstance(features, str):
            features = json.loads(features or "{}")
        if isinstance(features, dict) and FEATURE in features:
            features.pop(FEATURE)
            conn.execute(sa.text("UPDATE sys_subscription_plans SET features = CAST(:f AS json) WHERE id = :id"),
                         {"f": json.dumps(features), "id": plan_id})
