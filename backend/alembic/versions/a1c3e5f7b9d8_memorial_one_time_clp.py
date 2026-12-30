"""memorial_one_time_clp

Planes de memorial de Vinzer: pago único en pesos y sin vencimiento
(Recuerdo 24.990, Homenaje/eterno 49.990, Infinito 89.990 CLP).
Los memoriales de crematorios (plan Partner) dejan de vencer; los que ya habían vencido se reactivan.
Los memoriales vendidos antes conservan su contrato (precio, moneda, cobro y vigencia congelados).

Revision ID: a1c3e5f7b9d8
Revises: f8b0d2e4c663
Create Date: 2026-12-27 21:00:00.000000
"""
from typing import Sequence, Union

from alembic import op

revision: str = 'a1c3e5f7b9d8'
down_revision: Union[str, Sequence[str], None] = 'f8b0d2e4c663'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        UPDATE rec_plans SET currency='CLP', billing='one_time',
            price = CASE name_db WHEN 'recuerdo' THEN 24990 WHEN 'eterno' THEN 49990 ELSE 89990 END,
            -- estos son los precios finales: se quita el descuento pensado para los precios en USD
            default_config = (default_config::jsonb - 'discount_percent' - 'discount_label')::json,
            features = (features::jsonb - 'discount_percent' - 'discount_label')::json
        WHERE kind='vinzer' AND name_db IN ('recuerdo', 'eterno', 'infinito');
        UPDATE rec_recuerdos SET valid_until=NULL, expiry_notice_for=NULL,
            status = CASE WHEN status='expired' THEN 'active' ELSE status END
        WHERE plan_billing='included';
    """)


def downgrade() -> None:
    # Las vigencias anteriores de los memoriales de crematorios no se recuperan
    op.execute("""
        UPDATE rec_plans SET currency='USD',
            billing = CASE name_db WHEN 'infinito' THEN 'one_time' ELSE 'yearly' END,
            price = CASE name_db WHEN 'recuerdo' THEN 39 WHEN 'eterno' THEN 79 ELSE 135 END
        WHERE kind='vinzer' AND name_db IN ('recuerdo', 'eterno', 'infinito');
    """)
