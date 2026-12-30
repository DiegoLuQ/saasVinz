"""Dedicatorias (`rec_dedicatoria`): única forma de crearlas, desde el memorial o desde el Jardín Vinzer.

Reglas: cupo y largo del plan del memorial, memorial vencido, limpieza del texto y publicación
automática si la familia la activó.
"""
from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.api.internal.memorials import models as mem
from app.services import memorial_expiry, memorial_plans
from app.utils.sanitize import sanitize_text

# Clave de `diseno` con la que la familia publica los mensajes sin aprobarlos uno a uno.
AUTO_PUBLISH_KEY = "auto_publicar_mensajes"


def auto_publish(memorial) -> bool:
    return (memorial.diseno or {}).get(AUTO_PUBLISH_KEY) is True


def check_length(db: Session, memorial, text: str) -> None:
    max_chars = memorial_plans.limits(db, memorial)["max_dedication_chars"]
    if len((text or "").strip()) > max_chars:
        raise HTTPException(status_code=400, detail=f"El mensaje puede tener hasta {max_chars} caracteres.")


def create(db: Session, memorial, author: str, message: str, full_detail: str | None = None):
    """`full_detail`: texto para el visitante cuando el cupo está lleno (por defecto, el del memorial)."""
    maximum = memorial_plans.limits(db, memorial)["max_dedications"]
    used = db.query(mem.Dedication).filter(
        mem.Dedication.id_recuerdo == memorial.id,
        mem.Dedication.estado.in_((mem.DedicationStatus.aprobado, mem.DedicationStatus.pendiente)),
    ).count()
    if used >= maximum:
        raise HTTPException(status_code=400, detail=full_detail or
                            f"Este memorial ha alcanzado el límite máximo de {maximum} comentarios.")
    check_length(db, memorial, message)
    if memorial_expiry.is_expired(memorial):
        raise HTTPException(status_code=400, detail="El periodo de este memorial venció: por ahora no recibe mensajes nuevos.")
    dedication = mem.Dedication(
        id_recuerdo=memorial.id,
        mensajero=sanitize_text(author) or author,
        mensaje=sanitize_text(message) or message,
        estado=mem.DedicationStatus.aprobado if auto_publish(memorial) else mem.DedicationStatus.pendiente,
    )
    db.add(dedication)
    db.commit()
    db.refresh(dedication)
    return dedication


def not_rejected(db: Session, memorial) -> list:
    return (db.query(mem.Dedication)
            .filter(mem.Dedication.id_recuerdo == memorial.id, mem.Dedication.estado != mem.DedicationStatus.rechazado).all())


def own_or_404(db: Session, memorial, dedication_id: str):
    """Por su id Y por el memorial: nunca se toca una de otro."""
    d = None
    if dedication_id.isascii() and dedication_id.isdigit() and len(dedication_id) < 10:
        d = (db.query(mem.Dedication)
             .filter(mem.Dedication.id_dedicatoria == int(dedication_id), mem.Dedication.id_recuerdo == memorial.id,
                     mem.Dedication.estado != mem.DedicationStatus.rechazado).first())
    if not d:
        raise HTTPException(status_code=404, detail="Dedicatoria no encontrada.")
    return d


def update(db: Session, dedication, changes: dict):
    from app.services import garden
    if changes.get("mensaje"):
        check_length(db, dedication.memorial, changes["mensaje"])
    for key, value in changes.items():
        setattr(dedication, key, value)
    db.commit()
    db.refresh(dedication)
    garden.notify(dedication.memorial)
    return dedication


def remove(db: Session, dedication) -> None:
    from app.services import garden
    memorial = dedication.memorial
    db.delete(dedication)
    db.commit()
    garden.notify(memorial)
