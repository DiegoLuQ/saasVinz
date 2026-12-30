"""garden_first_places

Jardín Vinzer: los lugares de crematorios que ya existen pasan, por orden de llegada, a la entrada
(«primeros»: 100 en total, 20 por crematorio). Una sola vez y antes de abrir el jardín a las familias:
desde entonces los lugares son perpetuos. Ver docs/JARDIN_PRIMEROS.md y services/garden.py.

Revision ID: e6a8c0d2f4b5
Revises: d5f7b9c1e3a4
Create Date: 2026-12-29 02:00:00.000000
"""
from collections import Counter
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'e6a8c0d2f4b5'
down_revision: Union[str, Sequence[str], None] = 'd5f7b9c1e3a4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TOTAL, PER_TENANT = 100, 20


def move(conn) -> int:
    """Cuántos se mudaron. Solo cambia el espacio y el número; repetirlo no cambia nada."""
    conn.execute(sa.text("SELECT pg_advisory_xact_lock(815010)"))  # el mismo de services/garden.py
    rows = conn.execute(sa.text("""
        SELECT g.id, g.garden_key, g.plot, m.id_tenant
        FROM rec_garden_places g LEFT JOIN rec_recuerdos m ON m.id = g.id_recuerdo
        WHERE g.garden_key <> 'general' ORDER BY g.created_at, g.id""")).fetchall()
    first = [r for r in rows if r.garden_key == "primeros"]
    last = max((r.plot for r in first), default=0)
    mine = Counter(r.id_tenant for r in first)
    moved = 0
    for r in rows:
        if r.garden_key == "primeros" or r.id_tenant is None or last >= TOTAL or mine[r.id_tenant] >= PER_TENANT:
            continue
        last += 1
        moved += 1
        mine[r.id_tenant] += 1
        conn.execute(sa.text("UPDATE rec_garden_places SET garden_key = 'primeros', plot = :p WHERE id = :i"),
                     {"p": last, "i": r.id})
    return moved


def upgrade() -> None:
    move(op.get_bind())


def downgrade() -> None:
    """Los lugares no vuelven atrás: el número anterior no se guarda."""
