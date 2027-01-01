"""Memoriales: precio fundador (primeros 100), renovación cada 2 años y varias mascotas por contrato.

Los memoriales ya contratados no cambian: siguen como pago único, sin vencimiento.

Revision ID: d4f6b8c0e2a5
Revises: c2e4a6b8d0f3
"""
import json
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'd4f6b8c0e2a5'
down_revision: Union[str, Sequence[str], None] = 'c2e4a6b8d0f3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# código: (nombre, normal, fundador, renovación, mascotas)
PLANS = {
    "recuerdo": ("Recuerdo", 28990, 17490, 5990, 1),
    "eterno": ("Eterno", 47990, 28990, 9990, 2),
    "infinito": ("Infinito", 84990, 49990, 14990, 3),
}


def upgrade() -> None:
    op.add_column("rec_plans", sa.Column("founder_price", sa.Float(), nullable=True))
    op.add_column("rec_plans", sa.Column("renewal_price", sa.Float(), nullable=True))

    op.add_column("rec_recuerdos", sa.Column("renewal_price", sa.Float(), nullable=True))
    op.add_column("rec_recuerdos", sa.Column("is_founder", sa.Boolean(), nullable=False, server_default="false"))
    op.add_column("rec_recuerdos", sa.Column("principal_id", sa.Integer(), nullable=True))
    op.create_foreign_key("fk_rec_recuerdos_principal", "rec_recuerdos", "rec_recuerdos",
                          ["principal_id"], ["id"], ondelete="SET NULL")
    op.create_index("ix_rec_recuerdos_principal", "rec_recuerdos", ["principal_id"])

    op.add_column("rec_payments", sa.Column("method", sa.String(20), nullable=False, server_default="mercadopago"))
    op.add_column("rec_payments", sa.Column("founder", sa.Boolean(), nullable=False, server_default="false"))
    op.add_column("rec_payments", sa.Column("valid_until", sa.DateTime(), nullable=True))

    op.create_table(
        "rec_founder_slots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("id_recuerdo", sa.Integer(), sa.ForeignKey("rec_recuerdos.id", ondelete="SET NULL"),
                  nullable=True, unique=True),
        sa.Column("plan_key", sa.String(50), nullable=False),
        sa.Column("reserved_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.add_column("sys_saas_config", sa.Column("memorial_founders", sa.JSON(), nullable=True))

    bind = op.get_bind()
    for key, (name, price, founder, renewal, pets) in PLANS.items():
        row = bind.execute(sa.text("SELECT id, features, description FROM rec_plans WHERE name_db = :k AND kind = 'vinzer'"),
                           {"k": key}).first()
        if not row:
            continue
        features = row.features if isinstance(row.features, dict) else json.loads(row.features or "{}")
        description = row.description
        if key == "infinito" and "siempre" in (description or "").lower():
            description = "Todos sus recuerdos, con su voz y un video."
        bind.execute(sa.text(
            "UPDATE rec_plans SET name = :n, price = :p, founder_price = :f, renewal_price = :r, currency = 'CLP', "
            "billing = 'biennial', description = :d, features = CAST(:ft AS json) WHERE id = :id"),
            {"n": name, "p": price, "f": founder, "r": renewal, "d": description,
             "ft": json.dumps({**features, "max_pets": pets}), "id": row.id})
    _grant_to_app_role()


def _grant_to_app_role() -> None:
    """El rol de la app (sin BYPASSRLS) necesita permisos sobre la tabla nueva."""
    from sqlalchemy.engine.url import make_url
    from app.core.config import settings

    app_user = make_url(settings.SQLALCHEMY_DATABASE_URL).username or ''
    if not app_user.replace('_', '').isalnum():
        return
    op.execute(f"""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{app_user}') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON rec_founder_slots TO "{app_user}";
                GRANT USAGE, SELECT ON SEQUENCE rec_founder_slots_id_seq TO "{app_user}";
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.execute("UPDATE rec_plans SET billing = 'one_time' WHERE billing = 'biennial'")
    op.drop_column("sys_saas_config", "memorial_founders")
    op.drop_table("rec_founder_slots")
    for c in ("valid_until", "founder", "method"):
        op.drop_column("rec_payments", c)
    op.drop_index("ix_rec_recuerdos_principal", table_name="rec_recuerdos")
    op.drop_constraint("fk_rec_recuerdos_principal", "rec_recuerdos", type_="foreignkey")
    for c in ("principal_id", "is_founder", "renewal_price"):
        op.drop_column("rec_recuerdos", c)
    op.drop_column("rec_plans", "renewal_price")
    op.drop_column("rec_plans", "founder_price")
