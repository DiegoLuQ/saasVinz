"""Nombre de lago para el jardín de un crematorio que ya no participa (decisión 31-12-2026).

Sus mascotas conservan su lugar, pero el jardín deja de mostrar quién era: en vez de su nombre se ve
«Jardín Lago Ranco». Cada crematorio recibe uno distinto y para siempre (`sys_tenants.garden_lake`),
para que la familia lo reconozca. Si vuelve a participar, recupera su nombre.
"""
from __future__ import annotations

from sqlalchemy import text

from app import models
from app.core.tenant_context import apply_bypass_rls, clear_rls

ADVISORY_LOCK = 815011
LAKES = ("Ranco", "Llanquihue", "Villarrica", "Calafquén", "Panguipulli", "Riñihue", "Puyehue", "Rupanco", "Caburgua",
         "Colico", "Pirihueico", "Neltume", "Maihue", "Lanalhue", "Lleulleu", "Icalma", "Galletué", "Budi", "Vichuquén",
         "Rapel", "Chungará", "Todos los Santos", "Chapo", "Yelcho", "Cucao", "Huillinco", "Natri", "Tepuhueico",
         "General Carrera", "Bertrand", "Cochrane", "Elizalde", "Lapparent", "Tarahuín", "Pellaifa", "Tinquilco",
         "Conguillío", "Laja", "Grey", "Nordenskjöld", "Pehoé", "Sarmiento", "del Toro", "Fagnano")


def display_name(lake: str) -> str:
    return f"Jardín Lago {lake}"


def _free(used: set[str]) -> str:
    turn = 1
    while True:
        for lake in LAKES:
            name = lake if turn == 1 else f"{lake} {turn}"
            if name not in used:
                return name
        turn += 1


def assign(tenant_ids: list[int]) -> dict[int, str]:
    """{crematorio: lago}; al que no tiene le da el siguiente libre. En su propia sesión: se llama en medio
    de una lectura y no debe vencer lo que esa lectura ya cargó."""
    from app.database import SessionLocal
    with SessionLocal() as db:
        apply_bypass_rls(db)
        try:
            db.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": ADVISORY_LOCK})
            T = models.Tenant
            used = {lake for (lake,) in db.query(T.garden_lake).filter(T.garden_lake.isnot(None))}
            out = {}
            for tid, lake in db.query(T.id, T.garden_lake).filter(T.id.in_(tenant_ids)).order_by(T.id).all():
                if not lake:
                    lake = _free(used)
                    used.add(lake)
                    db.query(T).filter(T.id == tid).update({"garden_lake": lake}, synchronize_session=False)
                out[tid] = lake
            db.commit()
            return out
        finally:
            db.rollback()
            clear_rls(db)
