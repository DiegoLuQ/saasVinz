"""collage de la mascota: característica de plan

- certificados:collage_mascota guardada explícita: solo PRO y ULTRA. El collage (hasta 3
  fotos de la mascota) se arma en el navegador y se descarga; no se guarda en el servidor.
- sys_saas_config.pet_collage_template_id: plantilla predeterminada global (la elige el SuperAdmin).

Revision ID: b5c7d9e1f328
Revises: a4b6c8d0e217
Create Date: 2026-12-10 18:00:00.000000

"""
from typing import Sequence, Union
import json

from alembic import op
import sqlalchemy as sa

revision: str = 'b5c7d9e1f328'
down_revision: Union[str, Sequence[str], None] = 'a4b6c8d0e217'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

FEATURE = "certificados:collage_mascota"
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
        ALTER TABLE sys_saas_config ADD COLUMN IF NOT EXISTS pet_collage_template_id INTEGER
            REFERENCES sys_image_templates(id) ON DELETE SET NULL
    """)
    conn = op.get_bind()
    for plan_id, code, features in _plans(conn):
        if FEATURE not in features:
            features[FEATURE] = code in PLANS_WITH
            _save(conn, plan_id, features)


def downgrade() -> None:
    op.execute("ALTER TABLE sys_saas_config DROP COLUMN IF EXISTS pet_collage_template_id")
    conn = op.get_bind()
    for plan_id, _code, features in _plans(conn):
        if FEATURE in features:
            features.pop(FEATURE)
            _save(conn, plan_id, features)
