"""group_alerts_pro

Alertas PUSH a grupos de WhatsApp: desde 2026-12-10 publica el bot administrador del grupo en
EvoAPI, así que sirven con número compartido (PRO) y con chip propio (ULTRA). Decisión: la
característica `operaciones:whatsapp_grupo` queda en PRO y ULTRA (se guarda explícita en esos
dos; el resto conserva lo guardado o queda en no).

Revision ID: d9f1a3c5e724
Revises: c7e9a1b3d540
Create Date: 2026-12-10 23:30:00.000000

"""
from typing import Sequence, Union
import json

from alembic import op
import sqlalchemy as sa

revision: str = 'd9f1a3c5e724'
down_revision: Union[str, Sequence[str], None] = 'c7e9a1b3d540'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

KEY = "operaciones:whatsapp_grupo"
PLANS = {"PRO", "ULTRA"}


def upgrade() -> None:
    conn = op.get_bind()
    rows = conn.execute(sa.text("SELECT id, code, name, features FROM sys_subscription_plans")).fetchall()
    for plan_id, code, name, features in rows:
        if isinstance(features, str):
            features = json.loads(features or "{}")
        features = dict(features) if isinstance(features, dict) else {}
        if (code or name or "").strip().upper() in PLANS:
            features[KEY] = True
        elif KEY not in features:
            features[KEY] = False
        else:
            continue
        conn.execute(sa.text("UPDATE sys_subscription_plans SET features = CAST(:f AS json) WHERE id = :id"),
                     {"f": json.dumps(features), "id": plan_id})


def downgrade() -> None:
    pass
