"""Collage de la mascota (orden → Imágenes generadas → «Collage de la mascota»).

Hasta 3 fotos de UNA mascota en una plantilla de collage de 1 a 3 casillas, armado en el
navegador y descargado: no se guarda imagen en el servidor. Aquí solo vive la plantilla
predeterminada global que elige el SuperAdmin (`sys_saas_config.pet_collage_template_id`),
con la que la orden muestra el collage ya armado.
"""
from __future__ import annotations

from typing import Optional

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app import models
from app.services.tribute_videos import template_capacity

FEATURE = "certificados:collage_mascota"
MAX_PHOTOS = 3


def fits(t: Optional[models.ImageTemplate]) -> bool:
    """¿Sirve para el collage de una mascota? Collage activo, global, de 1 a 3 casillas."""
    return (t is not None and t.is_active and getattr(t, "kind", "social") == "collage"
            and t.tenant_id is None and 1 <= template_capacity(t) <= MAX_PHOTOS)


def default_template_id(db: Session) -> Optional[int]:
    """Plantilla predeterminada vigente (None si no hay o dejó de servir)."""
    cfg = db.query(models.SaaSConfig).first()
    tid = getattr(cfg, "pet_collage_template_id", None) if cfg else None
    if not tid:
        return None
    t = db.query(models.ImageTemplate).filter(models.ImageTemplate.id == tid).first()
    return tid if fits(t) else None


def _template_for(db: Session, tenant_id: int) -> Optional[models.ImageTemplate]:
    """Misma elección que la orden (lib/tenant/petCollage.ts pickTemplate): la predeterminada o,
    sin ella, la que mejor calce con 3 fotos entre las globales y las propias."""
    IT = models.ImageTemplate
    tid = default_template_id(db)
    if tid:
        return db.query(IT).filter(IT.id == tid).first()
    rows = (db.query(IT).filter(IT.is_active.is_(True), IT.kind == "collage",
                                or_(IT.tenant_id.is_(None), IT.tenant_id == tenant_id))
            .order_by(IT.created_at.desc(), IT.id.desc()).all())
    rows = [t for t in rows if 1 <= template_capacity(t) <= MAX_PHOTOS]
    return min(rows, key=lambda t: MAX_PHOTOS - template_capacity(t), default=None)


def public_data(db: Session, tenant, pet) -> Optional[dict]:
    """Datos para dibujar el collage en el seguimiento público (parte «Homenaje»), o None.
    Mismas reglas que la orden: plan con la función y 3 fotos distintas de la mascota.
    Sin datos de contacto del tutor."""
    from app.services import image_template_ai, plan_features
    from app.utils.r2 import normalize_image_url
    if tenant is None or pet is None or not plan_features.tenant_has(tenant, FEATURE):
        return None
    photos: list[str] = []
    for u in [pet.image_url, *(pet.images if isinstance(pet.images, list) else [])]:
        u = normalize_image_url(u) if isinstance(u, str) and u.strip() else None
        if u and u not in photos:
            photos.append(u)
    if len(photos) < MAX_PHOTOS:
        return None
    t = _template_for(db, tenant.id)
    if t is None:
        return None
    return {
        "template": {"id": t.id, "definition": t.definition,
                     "supported_ratios": t.supported_ratios or ["1:1"], "default_phrase": t.default_phrase},
        "photos": photos[:MAX_PHOTOS],
        "bindings": image_template_ai.template_bindings(pet, None, tenant),
    }


def set_default(db: Session, template_id: Optional[int]) -> Optional[int]:
    cfg = db.query(models.SaaSConfig).first()
    if cfg is None:
        raise HTTPException(status_code=404, detail="Configuración global no inicializada")
    if template_id is not None:
        t = db.query(models.ImageTemplate).filter(models.ImageTemplate.id == template_id).first()
        if not fits(t):
            raise HTTPException(status_code=400, detail=(
                "La plantilla debe ser un collage activo, global y de 1 a 3 fotos."))
    cfg.pet_collage_template_id = template_id
    db.commit()
    return template_id
