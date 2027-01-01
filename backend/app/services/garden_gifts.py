"""Regalos y dedicatorias que las visitas dejan en el Jardín Vinzer. Contrato: docs/JARDIN_REGALOS.md.

- El regalo se ve siempre; su nombre y mensaje solo cuando la familia los aprueba, o al instante si
  ella lo activó (`auto_publish`; docs/JARDIN_REGALOS_ABIERTOS.md). Gratis en todos los planes, también con el memorial vencido.
- Las dedicatorias son las del memorial (services/memorial_dedications.py), con su mismo cupo.
- Al crear NO se avisa al jardín: actualiza su caché con la respuesta. Tampoco se envían correos.
"""
from __future__ import annotations

from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.internal.memorials import models as mem
from app.core.tenant_context import apply_bypass_rls, clear_rls
from app.core.window_limiter import WindowLimiter
from app.services import garden, memorial_dedications
from app.utils import tz
from app.utils.sanitize import sanitize_text

# Claves exactas del jardín: un valor distinto no se dibuja
KINDS = ("hueso", "pelota", "peluche", "raton", "pescado", "ramo", "corazon", "estrella")
SHOWN = 8  # los que se ven en el pasto
NAME_MAX, TEXT_MAX, TRIBUTE_MAX = 40, 140, 500
WINDOW = timedelta(minutes=15)  # regalos
TRIBUTE_WINDOW = timedelta(hours=24)  # corridas; las pendientes ocupan cupo del memorial
MAX_PER_VISITOR = 10
AUTO_PUBLISH_KEY = "auto_publicar_regalos"  # en `diseno`; solo lo cambia la familia o el SuperAdmin

# Dedicatorias por visitante y memorial: rec_dedicatoria no guarda IP. En memoria (una sola instancia).
_tributes = WindowLimiter(TRIBUTE_WINDOW.total_seconds())
reset_attempts = _tributes.reset


def auto_publish(memorial) -> bool:
    """¿Los textos de un regalo nuevo se ven al instante? Si la familia no eligió, vale lo que decidió
    para las dedicatorias."""
    own = (memorial.diseno or {}).get(AUTO_PUBLISH_KEY)
    return own if isinstance(own, bool) else memorial_dedications.auto_publish(memorial)


# --------------------------------------------------------------------------- lectura
def _public(g) -> dict:
    return {"id": str(g.id), "kind": g.kind,
            "from": g.from_name if g.approved else None,
            "text": g.message if g.approved else None,
            "at": garden.iso(g.created_at)}


def recent_by_memorial(db: Session, memorial_ids: list[int], limit: int | None = SHOWN) -> dict[int, dict]:
    """{memorial: {gift_total, gifts}} en una sola consulta, del más nuevo al más antiguo.
    `limit` None = todos."""
    if not memorial_ids:
        return {}
    G = mem.GardenGift
    ranked = (db.query(G.id,
                       func.row_number().over(partition_by=G.id_recuerdo,
                                              order_by=(G.created_at.desc(), G.id)).label("rn"),
                       func.count().over(partition_by=G.id_recuerdo).label("total"))
              .filter(G.id_recuerdo.in_(memorial_ids)).subquery())
    q = db.query(G, ranked.c.total).join(ranked, ranked.c.id == G.id).order_by(G.id_recuerdo, ranked.c.rn)
    if limit is not None:
        q = q.filter(ranked.c.rn <= limit)
    out: dict[int, dict] = {}
    for g, total in q:
        out.setdefault(g.id_recuerdo, {"gift_total": total, "gifts": []})["gifts"].append(_public(g))
    return out


# --------------------------------------------------------------------------- visitas
def _text(value: str | None, maximum: int, label: str) -> str | None:
    clean = " ".join(sanitize_text(value or "", max_length=5000).split())
    if len(clean) > maximum:
        raise HTTPException(400, f"{label} puede tener hasta {maximum} caracteres.")
    return clean or None


def leave_gift(db: Session, recuerdo_uuid, visitor: str, kind: str, from_name: str | None, message: str | None) -> dict:
    """`visitor` = huella de la IP (client_ip.hashed_client_ip)."""
    if kind not in KINDS:
        raise HTTPException(400, "Elige uno de los regalos disponibles.")
    name, text = _text(from_name, NAME_MAX, "El nombre"), _text(message, TEXT_MAX, "El mensaje")
    apply_bypass_rls(db)
    try:
        m, _ = garden.visible_or_404(db, recuerdo_uuid)
        used = (db.query(func.count(mem.GardenGift.id))
                .filter(mem.GardenGift.id_recuerdo == m.id, mem.GardenGift.ip_hash == visitor,
                        mem.GardenGift.created_at >= tz.get_now() - WINDOW).scalar())
        if used >= MAX_PER_VISITOR:
            raise HTTPException(429, "Gracias por tanto cariño. Intenta de nuevo en unos minutos.")
        approved = not (name or text) or auto_publish(m)
        db.add(mem.GardenGift(id_recuerdo=m.id, kind=kind, from_name=name, message=text,
                              approved=approved, ip_hash=visitor))
        memorial_id = m.id
        db.commit()
        return {"pending": not approved, **recent_by_memorial(db, [memorial_id])[memorial_id]}
    finally:
        clear_rls(db)


def leave_tribute(db: Session, recuerdo_uuid, visitor: str, author: str | None, message: str | None) -> dict:
    # El mensaje conserva sus saltos de línea; el largo del plan lo revisa memorial_dedications
    name = _text(author, NAME_MAX, "El nombre")
    text = sanitize_text(message or "", max_length=5000)
    if not name or not text:
        raise HTTPException(400, "Escribe tu nombre y tu mensaje.")
    if len(text) > TRIBUTE_MAX:
        raise HTTPException(400, f"El mensaje puede tener hasta {TRIBUTE_MAX} caracteres.")
    apply_bypass_rls(db)
    try:
        m, _ = garden.visible_or_404(db, recuerdo_uuid)
        key = f"{m.id}:{visitor}"
        at = _tributes.reserve((key, MAX_PER_VISITOR))
        if at is None:
            raise HTTPException(429, f"Gracias por tanto cariño. Ya dejaste {MAX_PER_VISITOR} dedicatorias hoy; mañana puedes dejar más.")
        try:
            d = memorial_dedications.create(db, m, name, text, full_detail="Este memorial ya no recibe más mensajes.")
        except Exception:
            _tributes.release(at, key)  # solo cuentan las que se guardaron
            raise
        return {"pending": d.estado == mem.DedicationStatus.pendiente}
    finally:
        clear_rls(db)


# --------------------------------------------------------------------------- familia
def family_rows(db: Session, memorial) -> list:
    return (db.query(mem.GardenGift).filter(mem.GardenGift.id_recuerdo == memorial.id)
            .order_by(mem.GardenGift.approved, mem.GardenGift.created_at.desc(), mem.GardenGift.id).all())


def family_view(g) -> dict:
    return {**_public(g), "from": g.from_name, "text": g.message, "pending": not g.approved}


def family_list(db: Session, memorial) -> dict:
    # Sin jardín (apagado, o su crematorio no participa y aún no tiene lugar) la gestión no muestra nada; los regalos se conservan
    status = garden.family_status(db, memorial)
    rows = family_rows(db, memorial) if status["available"] else []
    # in_garden: la tarjeta se muestra aunque no haya regalos, para que la familia decida antes
    return {"total": len(rows), "in_garden": status["available"] and status["authorized"],
            "gifts": [family_view(g) for g in rows]}


def _own_gift(db: Session, memorial, gift_id):
    """Por su id Y por el memorial del PIN: una familia nunca toca los de otra."""
    g = (db.query(mem.GardenGift)
         .filter(mem.GardenGift.id == gift_id, mem.GardenGift.id_recuerdo == memorial.id).first())
    if not g:
        raise HTTPException(404, "Regalo no encontrado.")
    return g


def approve(db: Session, memorial, gift_id) -> dict:
    _own_gift(db, memorial, gift_id).approved = True
    db.commit()
    garden.notify(memorial)
    return family_list(db, memorial)


def remove(db: Session, memorial, gift_id) -> dict:
    db.delete(_own_gift(db, memorial, gift_id))
    db.commit()
    garden.notify(memorial)
    return family_list(db, memorial)
