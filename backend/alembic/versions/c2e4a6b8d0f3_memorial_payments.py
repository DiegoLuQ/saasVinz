"""Pagos en línea de memoriales (Mercado Pago): rec_payments.

Sin RLS, como las demás rec_*. Si se borra el memorial, el registro del pago queda.

Revision ID: c2e4a6b8d0f3
Revises: a9c1d3e5f7b8
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = 'c2e4a6b8d0f3'
down_revision: Union[str, Sequence[str], None] = 'a9c1d3e5f7b8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "rec_payments",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("id_recuerdo", sa.Integer(), sa.ForeignKey("rec_recuerdos.id", ondelete="SET NULL"), nullable=True),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("plan_key", sa.String(50), nullable=False),
        sa.Column("plan_name", sa.String(80), nullable=False),
        sa.Column("from_plan", sa.String(80), nullable=True),
        sa.Column("pet_name", sa.String(120), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("status_detail", sa.String(300), nullable=True),
        sa.Column("mp_preference_id", sa.String(100), nullable=True),
        sa.Column("mp_payment_id", sa.String(40), nullable=True, unique=True),
        sa.Column("checkout_url", sa.String(500), nullable=True),
        sa.Column("live_mode", sa.Boolean(), nullable=True),
        sa.Column("refunded_amount", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("duplicates", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("paid_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("amount > 0", name="ck_rec_payments_amount"),
    )
    op.create_index("ix_rec_payments_memorial", "rec_payments", ["id_recuerdo", "created_at"])
    op.create_index("ix_rec_payments_status", "rec_payments", ["status", "created_at"])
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
                GRANT SELECT, INSERT, UPDATE, DELETE ON rec_payments TO "{app_user}";
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.drop_table("rec_payments")
