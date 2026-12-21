"""Recuerdos que el crematorio ya creó para la mascota, mostrados en su memorial.

- Retrato IA: la última ilustración IA guardada de la mascota (`sys_template_exports`
  kind `illustration`). Aparece sola en la galería del memorial cuando existe (no ocupa
  cupo de fotos del plan) y, con `diseno.retrato_principal`, es la foto principal.
- Tarjeta de homenaje (kind `digital`) y collage de la mascota (plantilla predeterminada del
  SuperAdmin + fotos del memorial): solo para la familia, como descargas en la gestión.

No se copia ni se guarda ningún archivo: se leen al vuelo (1 consulta por tipo). La sesión
ya está acotada al tenant del memorial (`_load_memorial_scoped`), así que RLS se respeta.
"""
from __future__ import annotations

from typing import Optional

from sqlalchemy.orm import Session

from app import models
from app.utils.r2 import normalize_image_url

PORTRAIT_KEY = "retrato_principal"
COLLAGE_FEATURE = "certificados:collage_mascota"


def _latest(db: Session, memorial, kind: str) -> Optional[str]:
    if not getattr(memorial, "id_mascota", None):
        return None
    TE = models.TemplateExport
    url = (db.query(TE.media_url)
           .filter(TE.tenant_id == memorial.id_tenant, TE.pet_id == memorial.id_mascota,
                   TE.kind == kind, TE.media_url.isnot(None), TE.media_url != "")
           .order_by(TE.created_at.desc(), TE.id.desc())
           .limit(1).scalar())
    return normalize_image_url(url) if url else None


def ai_portrait(db: Session, memorial) -> Optional[str]:
    """Última ilustración IA guardada de la mascota (None si no hay)."""
    return _latest(db, memorial, "illustration")


def farewell_card(db: Session, memorial) -> Optional[str]:
    """Última tarjeta de homenaje guardada de la mascota (None si no hay)."""
    return _latest(db, memorial, "digital")


def portrait_is_main(memorial) -> bool:
    d = memorial.diseno if isinstance(getattr(memorial, "diseno", None), dict) else {}
    return d.get(PORTRAIT_KEY) is True


def collage(db: Session, memorial) -> Optional[dict]:
    """Datos para armar el collage de la mascota en el navegador de la familia, o None.
    Requiere la plantilla predeterminada del SuperAdmin, que el plan del crematorio
    incluya el collage de la mascota y que el memorial tenga 3 fotos distintas
    (misma regla que la orden, decisión 2026-12-20)."""
    from app.services import image_template_ai, pet_collage, plan_features
    tenant = getattr(memorial, "tenant", None)
    pet = getattr(memorial, "pet", None)
    if tenant is None or pet is None:
        return None
    if not plan_features.tenant_has(tenant, COLLAGE_FEATURE):
        return None
    tid = pet_collage.default_template_id(db)
    if not tid:
        return None
    tpl = db.query(models.ImageTemplate).filter(models.ImageTemplate.id == tid).first()
    if tpl is None:
        return None
    photos: list[str] = []
    for u in [memorial.main_image_url, *(memorial.lista_imagenes or [])]:
        u = normalize_image_url(u) if u else None
        if u and u.startswith("http") and u not in photos:
            photos.append(u)
    if len(photos) < pet_collage.MAX_PHOTOS:
        return None  # con menos de 3 fotos no se arma el collage
    photos = photos[:pet_collage.MAX_PHOTOS]
    bindings = image_template_ai.template_bindings(pet, None, tenant)
    return {
        "template": {
            "id": tpl.id, "name": tpl.name, "definition": tpl.definition,
            "supported_ratios": tpl.supported_ratios or ["1:1"], "default_phrase": tpl.default_phrase,
        },
        "photos": photos,
        "bindings": bindings,
    }
