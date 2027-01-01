"""Línea de tiempo del memorial (planes con `timeline`: Eterno, Infinito).

La familia arma los momentos desde la gestión (PIN): fecha opcional, título, texto y una
foto propia (aparte de la galería, no cuenta para `max_images`). Tope `max_timeline` del plan.
Orden: por fecha (los sin fecha al final) y luego por `orden`/creación.
"""
from __future__ import annotations

import os
import shutil
from datetime import date
from uuid import uuid4

from fastapi import HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.api.internal.memorials import models as mem_models
from app.services import memorial_plans
from app.utils.r2 import normalize_image_url
from app.utils.sanitize import sanitize_text

MAX_TITLE = 80
MAX_TEXT = 500
EXPIRED_MOMENTS = 3  # vista reducida de un memorial vencido


def settings(db: Session, memorial: mem_models.Memorial) -> tuple[bool, int]:
    f = memorial_plans.limits(db, memorial)
    return bool(f.get("timeline")), int(f.get("max_timeline") or 0)


def moments(db: Session, memorial_id: int) -> list[mem_models.TimelineMoment]:
    rows = db.query(mem_models.TimelineMoment).filter(mem_models.TimelineMoment.id_recuerdo == memorial_id).all()
    return sorted(rows, key=lambda m: (m.fecha is None, m.fecha or date.max, m.orden or 0, m.id))


def serialize(m: mem_models.TimelineMoment) -> dict:
    return {
        "id": m.id,
        "fecha": m.fecha.isoformat() if m.fecha else None,
        "titulo": m.titulo,
        "texto": m.texto,
        "image_url": normalize_image_url(m.image_url) if m.image_url else None,
    }


def public_list(db: Session, memorial: mem_models.Memorial) -> list[dict]:
    enabled, _ = settings(db, memorial)
    return [serialize(m) for m in moments(db, memorial.id)] if enabled else []


def clean(titulo: str | None, texto: str | None, fecha: str | None) -> dict:
    t = sanitize_text((titulo or "").strip(), max_length=200)
    if not t:
        raise HTTPException(400, "Escribe un título para el momento.")
    if len(t) > MAX_TITLE:
        raise HTTPException(400, f"El título puede tener hasta {MAX_TITLE} caracteres.")
    x = sanitize_text((texto or "").strip(), max_length=2000) or None
    if x and len(x) > MAX_TEXT:
        raise HTTPException(400, f"El texto puede tener hasta {MAX_TEXT} caracteres.")
    d = None
    if fecha:
        try:
            d = date.fromisoformat(fecha[:10])
        except ValueError:
            raise HTTPException(400, "Fecha inválida.")
        if d > date.today():
            raise HTTPException(400, "La fecha no puede ser futura.")
    return {"titulo": t, "texto": x, "fecha": d}


def upload_photo(db: Session, memorial: mem_models.Memorial, file: UploadFile) -> str:
    """Foto propia del momento (no cuenta para la galería). WebP optimizado, proporción original."""
    from app.api.internal.common.media_service import MediaService
    if not (file.content_type or "").startswith("image/"):
        raise HTTPException(400, "La foto debe ser una imagen.")
    os.makedirs("temp_uploads", exist_ok=True)
    temp_path = os.path.join("temp_uploads", f"{uuid4()}_{os.path.basename(file.filename or 'foto')}")
    with open(temp_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)
    try:
        pet = memorial.pet.name if memorial.pet else "Mascota"
        item = MediaService.upload_media(
            db=db, local_path=temp_path, media_type="image", category="recuerdos", ratio="original",
            description=f"Momento de la línea de tiempo de {pet}", alt_text=f"Momento de {pet}",
            processing_mode="optimized", custom_prefix="timeline", tenant_id=memorial.id_tenant,
        )
        return normalize_image_url(item.url)
    finally:
        if os.path.exists(temp_path):
            os.remove(temp_path)


def used(db: Session, memorial: mem_models.Memorial) -> int:
    return db.query(mem_models.TimelineMoment).filter(mem_models.TimelineMoment.id_recuerdo == memorial.id).count()


def check_can_add(db: Session, memorial: mem_models.Memorial) -> None:
    enabled, cap = settings(db, memorial)
    if not enabled:
        raise HTTPException(403, "La línea de tiempo está incluida en los planes Eterno e Infinito.")
    if used(db, memorial) >= cap:
        raise HTTPException(400, f"Alcanzaste el máximo de {cap} momentos de tu plan.")
