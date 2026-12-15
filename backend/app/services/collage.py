"""Collage de las últimas mascotas despedidas (Documentos → Diseños para Redes → Collage).

Toma la foto principal de cada mascota con orden ENTREGADA, en un mes o las
últimas N (con `offset` para llegar a las anteriores: 26 a 50, 51 a 75…), y solo si la familia autorizó usarla (crm_pets.photo_consent = true).
Las que no se preguntaron (NULL) se devuelven aparte como «pendientes» para que
el crematorio confirme la autorización; las que dijeron que no (false) se omiten.
"""
from __future__ import annotations

from datetime import datetime
from typing import Optional
from zoneinfo import ZoneInfo

from sqlalchemy import func
from sqlalchemy.orm import Session

from app import models

FINAL_STATUSES = ("entregado", "delivered", "completado", "completed")
MAX_MONTH = 60
MAX_LAST = 40
# Video de homenaje (services/tribute_videos.py): hasta 90 fotos (90 × 2 s = 3 min, tope de Reels).
MAX_VIDEO = 90
MAX_PENDING = 30

MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
          "septiembre", "octubre", "noviembre", "diciembre"]


def _tz(tenant) -> ZoneInfo:
    try:
        return ZoneInfo((tenant.timezone if tenant else None) or "America/Santiago")
    except Exception:
        return ZoneInfo("America/Santiago")


def parse_month(value: str) -> tuple[int, int]:
    try:
        y, m = (int(x) for x in value.split("-", 1))
        if not (2000 <= y <= 2100 and 1 <= m <= 12):
            raise ValueError
        return y, m
    except Exception:
        raise ValueError("Mes inválido (usa AAAA-MM)")


def month_label(y: int, m: int) -> str:
    return f"{MONTHS[m - 1].capitalize()} {y}"


def main_photo(pet) -> Optional[str]:
    if pet.image_url:
        return pet.image_url
    imgs = [i for i in (pet.images or []) if isinstance(i, str) and i]
    return imgs[0] if imgs else None


def delivered_photos(db: Session, tenant, *, month: Optional[str] = None, last: Optional[int] = None,
                     offset: int = 0, cap: Optional[int] = None, unused: bool = False) -> dict:
    """{label, mode, photos: [{pet_id, pet_name, url, delivered_at}], pending: [...], declined,
    total, offset}. `total` = fotos autorizadas del periodo (en «últimas»: todas las entregadas),
    para que el crematorio elija el bloque (1 a 25, 26 a 50…). `cap` sube el tope (videos: MAX_VIDEO).
    `unused` = solo mascotas que nunca salieron en un collage del mes ni en un video de homenaje
    (las usadas no cuentan en `total`; `skipped_used` dice cuántas se saltaron)."""
    from app.services import pet_appearances
    C, S, P = models.Cremation, models.CremationScheduling, models.Pet
    closed = func.coalesce(S.completed_at, C.created_at)
    q = (db.query(C.id, closed.label("closed"), P)
         .join(P, P.id == C.pet_id)
         .outerjoin(S, S.cremation_id == C.id)
         .filter(C.tenant_id == tenant.id, func.lower(C.status).in_(FINAL_STATUSES)))

    if month:
        y, m = parse_month(month)
        tz = _tz(tenant)
        start = datetime(y, m, 1, tzinfo=tz)
        end = datetime(y + (m == 12), m % 12 + 1, 1, tzinfo=tz)
        q = q.filter(closed >= start, closed < end)
        label, mode, limit = month_label(y, m), "month", cap or MAX_MONTH
        offset = 0
    else:
        limit = max(1, min(int(last or 12), cap or MAX_LAST))
        offset = max(0, int(offset or 0))
        mode = "last"

    photos, pending, declined, seen, total, skipped_used = [], [], 0, set(), 0, 0
    used_ids = pet_appearances.used_pet_ids(db, tenant.id) if unused else set()

    for _cid, closed_at, pet in q.order_by(closed.desc(), C.id.desc()).yield_per(200):
        if pet.id in seen:
            continue
        seen.add(pet.id)
        url = main_photo(pet)
        if not url:
            continue
        item = {"pet_id": pet.id, "pet_name": pet.name, "url": url,
                "delivered_at": closed_at.isoformat() if closed_at else None}
        if pet.photo_consent is True:
            if pet.id in used_ids:
                skipped_used += 1
                continue
            # Se recorre todo para contar el total; solo se guardan las del bloque pedido.
            if offset <= total < offset + limit:
                photos.append(item)
            total += 1
        elif pet.photo_consent is None:
            if len(pending) < MAX_PENDING:
                pending.append(item)
        else:
            declined += 1
    if mode == "last":
        label = (f"Últimos {len(photos)} angelitos" if offset == 0
                 else f"Angelitos {offset + 1} a {offset + len(photos)}")
    if used_ids:
        pending = [p for p in pending if p["pet_id"] not in used_ids]
    # «Ya usada»: en cuántos collages / videos salió cada mascota (services/pet_appearances.py)
    used = pet_appearances.counts(db, tenant.id, [p["pet_id"] for p in photos + pending])
    for item in photos + pending:
        item["used"] = used.get(item["pet_id"])
    return {"label": label, "mode": mode, "photos": photos, "pending": pending, "declined": declined,
            "total": total, "offset": offset, "unused": bool(unused), "skipped_used": skipped_used}
