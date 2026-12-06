"""whatsapp_families_feature

Operaciones → «WhatsApp familias» (services/whatsapp_families.py) es una característica de
plan propia: `operaciones:whatsapp_familias`. Se guarda en cada plan el valor de la regla por
defecto (PRO y ULTRA sí, el resto no), así el menú del crematorio y la API coinciden desde el
primer día y el SuperAdmin la cambia en Admin → Planes. No toca valores ya guardados.

Índice parcial para leer rápido los registros a los que se les ofreció Moon por período.

Revision ID: b1d3f5a7c9e4
Revises: a9c1e3f5b7d2
Create Date: 2026-11-28 23:00:00.000000

"""
from typing import Sequence, Union
import json

from alembic import op
import sqlalchemy as sa

revision: str = 'b1d3f5a7c9e4'
down_revision: Union[str, Sequence[str], None] = 'a9c1e3f5b7d2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

KEY = "operaciones:whatsapp_familias"
PLANS = {"PRO", "ULTRA"}


def upgrade() -> None:
    conn = op.get_bind()
    rows = conn.execute(sa.text("SELECT id, code, name, features FROM sys_subscription_plans")).fetchall()
    for plan_id, code, name, features in rows:
        if isinstance(features, str):
            features = json.loads(features or "{}")
        features = dict(features) if isinstance(features, dict) else {}
        if KEY in features:
            continue
        features[KEY] = (code or name or "").strip().upper() in PLANS
        conn.execute(sa.text("UPDATE sys_subscription_plans SET features = CAST(:f AS json) WHERE id = :id"),
                     {"f": json.dumps(features), "id": plan_id})
    op.execute("CREATE INDEX IF NOT EXISTS ix_web_form_submissions_wa_offered "
               "ON web_form_submissions (tenant_id, created_at) WHERE wa_code IS NOT NULL")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_web_form_submissions_wa_offered")
    conn = op.get_bind()
    rows = conn.execute(sa.text("SELECT id, features FROM sys_subscription_plans")).fetchall()
    for plan_id, features in rows:
        if isinstance(features, str):
            features = json.loads(features or "{}")
        if isinstance(features, dict) and KEY in features:
            features.pop(KEY, None)
            conn.execute(sa.text("UPDATE sys_subscription_plans SET features = CAST(:f AS json) WHERE id = :id"),
                         {"f": json.dumps(features), "id": plan_id})
