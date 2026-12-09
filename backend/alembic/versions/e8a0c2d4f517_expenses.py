"""expenses

Centro de costos de Vinzer: gastos (sys_expenses) y sus pagos (sys_expense_payments). Solo
SuperAdmin, tablas globales sin RLS.
Además corrige el número de los recibos de órdenes ya guardados: se guardaban con el id interno
de la orden y se imprimían con el número de OC.

Revision ID: e8a0c2d4f517
Revises: d6f8a0c2e395
Create Date: 2026-12-08 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

revision: str = 'e8a0c2d4f517'
down_revision: Union[str, Sequence[str], None] = 'd6f8a0c2e395'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# En dos pasos: el número nuevo de un recibo puede ser el antiguo de otro (único por crematorio).
# Si aun así se repitiera, se distingue con el id del documento.
RENUMBER_STEP_1 = """
    UPDATE ops_certificates SET number = 'TMP-REC-' || id
    WHERE type = 'Recibo' AND cremation_id IN (SELECT id FROM oc_cremations)
"""
RENUMBER_STEP_2 = """
    WITH target AS (
        SELECT c.id, c.tenant_id,
               'REC-' || CASE WHEN COALESCE(o.oc_number, o.id) < 10000
                              THEN LPAD(COALESCE(o.oc_number, o.id)::text, 4, '0')
                              ELSE COALESCE(o.oc_number, o.id)::text END AS number
        FROM ops_certificates c JOIN oc_cremations o ON o.id = c.cremation_id
        WHERE c.type = 'Recibo'
    ), ranked AS (
        SELECT t.id, t.number,
               ROW_NUMBER() OVER (PARTITION BY t.tenant_id, t.number ORDER BY t.id DESC) AS rn,
               EXISTS (SELECT 1 FROM ops_certificates x
                       WHERE x.tenant_id = t.tenant_id AND x.number = t.number) AS taken
        FROM target t
    )
    UPDATE ops_certificates c
    SET number = CASE WHEN r.rn = 1 AND NOT r.taken THEN r.number ELSE r.number || '-' || c.id END
    FROM ranked r WHERE r.id = c.id
"""


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS sys_expenses (
            id SERIAL PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            category VARCHAR(30) NOT NULL DEFAULT 'otros',
            frequency VARCHAR(20) NOT NULL DEFAULT 'monthly',
            currency VARCHAR(3) NOT NULL DEFAULT 'CLP',
            amount NUMERIC(14, 2) NOT NULL,
            start_date DATE NOT NULL,
            next_payment_on DATE,
            due_day SMALLINT,
            notes TEXT,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_by INTEGER REFERENCES sys_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS sys_expense_payments (
            id SERIAL PRIMARY KEY,
            expense_id INTEGER NOT NULL REFERENCES sys_expenses(id) ON DELETE RESTRICT,
            due_on DATE,
            paid_on DATE NOT NULL,
            currency VARCHAR(3) NOT NULL,
            amount NUMERIC(14, 2) NOT NULL,
            exchange_rate NUMERIC(12, 4),
            amount_clp INTEGER NOT NULL,
            notes TEXT,
            file_key VARCHAR(300),
            file_name VARCHAR(200),
            file_type VARCHAR(60),
            file_size INTEGER,
            created_by INTEGER REFERENCES sys_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            CONSTRAINT uix_expense_payment_due UNIQUE (expense_id, due_on)
        );
        CREATE INDEX IF NOT EXISTS ix_sys_expense_payments_expense_id ON sys_expense_payments(expense_id);
        CREATE INDEX IF NOT EXISTS ix_sys_expense_payments_paid_on ON sys_expense_payments(paid_on);
    """)

    from sqlalchemy.engine.url import make_url
    from app.core.config import settings

    app_user = make_url(settings.SQLALCHEMY_DATABASE_URL).username or ''
    if app_user.replace('_', '').isalnum():
        op.execute(f"""
            DO $$
            BEGIN
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{app_user}') THEN
                    GRANT SELECT, INSERT, UPDATE, DELETE ON sys_expenses, sys_expense_payments TO "{app_user}";
                    GRANT USAGE, SELECT ON SEQUENCE sys_expenses_id_seq, sys_expense_payments_id_seq TO "{app_user}";
                END IF;
            END $$;
        """)

    op.execute("SELECT set_config('app.bypass_rls', 'true', true)")
    op.execute(RENUMBER_STEP_1)
    op.execute(RENUMBER_STEP_2)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS sys_expense_payments;")
    op.execute("DROP TABLE IF EXISTS sys_expenses;")
