"""Compra de créditos con Mercado Pago: datos del cobro en la misma solicitud de compra.

Revision ID: c3e5a7b9d2f4
Revises: b1d3f5a7c9e6
"""
from alembic import op

revision = "c3e5a7b9d2f4"
down_revision = "b1d3f5a7c9e6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE sys_ai_credit_purchases
            ADD COLUMN IF NOT EXISTS payment_ref UUID,
            ADD COLUMN IF NOT EXISTS mp_payment_id VARCHAR(40),
            ADD COLUMN IF NOT EXISTS checkout_url VARCHAR(500),
            ADD COLUMN IF NOT EXISTS status_detail VARCHAR(300),
            ADD COLUMN IF NOT EXISTS refunded_amount INTEGER NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS duplicates JSON,
            ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ;
        CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_credit_purchases_payment_ref ON sys_ai_credit_purchases(payment_ref);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_credit_purchases_mp_payment ON sys_ai_credit_purchases(mp_payment_id);
    """)


def downgrade() -> None:
    op.execute("""
        DROP INDEX IF EXISTS uq_ai_credit_purchases_payment_ref;
        DROP INDEX IF EXISTS uq_ai_credit_purchases_mp_payment;
        ALTER TABLE sys_ai_credit_purchases
            DROP COLUMN IF EXISTS payment_ref, DROP COLUMN IF EXISTS mp_payment_id, DROP COLUMN IF EXISTS checkout_url,
            DROP COLUMN IF EXISTS status_detail, DROP COLUMN IF EXISTS refunded_amount,
            DROP COLUMN IF EXISTS duplicates, DROP COLUMN IF EXISTS checked_at;
    """)
