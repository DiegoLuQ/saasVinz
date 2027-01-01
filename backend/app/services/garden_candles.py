"""Velas del Jardín Vinzer. Contrato: docs/JARDIN_VISITAS.md, parte 3.

Son las mismas del memorial (`rec_rituals`, kind «vela»): encendida en un lado, cuenta en los dos. En el
jardín dura 24 horas y cada visitante enciende una por mascota en ese plazo; repetir no suma ni da error.
Al encender NO se avisa al jardín: actualiza su caché con la respuesta. Tampoco se envían correos.
"""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app.api.internal.memorials import models as mem
from app.core.tenant_context import apply_bypass_rls, clear_rls
from app.services import garden
from app.utils import tz

LASTS = timedelta(hours=24)
KIND = mem.RitualKind.vela.value
ADVISORY_LOCK = 815012
NONE = {"today": 0, "total": 0, "last_at": None}


def by_memorial(db: Session, memorial_ids: list[int]) -> dict[int, dict]:
    """{memorial: {today, total, last_at}} en una sola consulta. Sin velas no aparece: usar NONE."""
    if not memorial_ids:
        return {}
    R = mem.Ritual
    rows = (db.query(R.id_recuerdo, func.count(R.id).filter(R.created_at > tz.get_now() - LASTS),
                     func.count(R.id), func.max(R.created_at))
            .filter(R.id_recuerdo.in_(memorial_ids), R.kind == KIND).group_by(R.id_recuerdo))
    return {mid: {"today": today, "total": total, "last_at": garden.iso(last)} for mid, today, total, last in rows}


def light(db: Session, recuerdo_uuid, visitor: str) -> tuple[bool, dict]:
    """(se encendió una nueva, respuesta). `visitor` = huella de la IP. También con el memorial vencido."""
    apply_bypass_rls(db)
    try:
        m, _ = garden.visible_or_404(db, recuerdo_uuid)
        memorial_id, R = m.id, mem.Ritual
        # Dos toques a la vez del mismo visitante encienden una sola
        db.execute(text("SELECT pg_advisory_xact_lock(:k, :m)"), {"k": ADVISORY_LOCK, "m": memorial_id})
        lit = (db.query(R.id).filter(R.id_recuerdo == memorial_id, R.kind == KIND, R.ip_hash == visitor,
                                     R.created_at > tz.get_now() - LASTS).first())
        if not lit:
            db.add(R(id_recuerdo=memorial_id, kind=KIND, ip_hash=visitor))
        db.commit()
        return not lit, {"candles": by_memorial(db, [memorial_id])[memorial_id]}
    finally:
        db.rollback()
        clear_rls(db)
