"""Deseos del lago del Jardín Vinzer. Contrato: docs/JARDIN_VISITAS.md, parte 6.

Son del jardín completo, no de una mascota, y van sin nombre: no se guardan datos personales (solo la huella
de la IP, para el límite). Ninguno se ve hasta que Ángel Guardián lo aprueba.
"""
from __future__ import annotations

from datetime import timedelta
from uuid import UUID

from fastapi import HTTPException, Request
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app.api.internal.memorials import models as mem
from app.services import garden, garden_care, garden_gifts
from app.utils import tz

W = mem.GardenWish
MAX, SHOWN, PAGE = 140, 30, 200
WINDOW, MAX_PER_VISITOR = timedelta(minutes=15), 3
ADVISORY_LOCK = 815014


def leave(db: Session, visitor: str, message: str | None) -> dict:
    wish = garden_gifts._text(message, MAX, "El deseo")
    if not wish:
        raise HTTPException(400, "Escribe tu deseo.")
    # Varios envíos a la vez del mismo visitante no burlan el límite
    db.execute(text("SELECT pg_advisory_xact_lock(:k, hashtext(:v))"), {"k": ADVISORY_LOCK, "v": visitor})
    used = db.query(func.count(W.id)).filter(W.ip_hash == visitor, W.created_at >= tz.get_now() - WINDOW).scalar()
    if used >= MAX_PER_VISITOR:
        raise HTTPException(429, "El lago ya guardó tus deseos. Puedes dejar otro en unos minutos.")
    db.add(W(message=wish, ip_hash=visitor))
    db.commit()
    return {"pending": True}


def public_list(db: Session) -> dict:
    rows = db.query(W.id, W.message).filter(W.approved.is_(True)).order_by(W.created_at.desc(), W.id).limit(SHOWN)
    return {"wishes": [{"id": str(i), "text": t} for i, t in rows]}


# --------------------------------------------------------------------------- Ángel Guardián
def _guardian(db: Session, token: str):
    actor = garden_care._actor(db, token)
    if not actor.guardian:
        raise garden_care._denied()
    return actor


def _all(db: Session) -> dict:
    """Pendientes primero; luego, de lo más nuevo a lo más antiguo."""
    rows = db.query(W).order_by(W.approved, W.created_at.desc(), W.id).limit(PAGE).all()
    return {"pending": db.query(func.count(W.id)).filter(W.approved.is_(False)).scalar(),
            "wishes": [{"id": str(w.id), "text": w.message, "at": garden.iso(w.created_at), "pending": not w.approved} for w in rows]}


def guardian_list(db: Session, token: str) -> dict:
    with garden_care._bypass(db):
        _guardian(db, token)
        return _all(db)


def moderate(db: Session, token: str, request: Request, wish_id: UUID, approve: bool) -> dict:
    with garden_care._bypass(db):
        actor = _guardian(db, token)
        wish = db.query(W).filter(W.id == wish_id).first()
        if not wish:
            raise HTTPException(404, "Deseo no encontrado.")
        if approve:
            wish.approved = True
        else:
            db.delete(wish)
        garden_care._log(db, actor, request, "garden_wish_approve" if approve else "garden_wish_remove", id=str(wish_id))
        db.commit()
        garden.refresh_garden()
        return _all(db)
