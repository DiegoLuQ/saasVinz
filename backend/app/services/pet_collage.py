"""Collage de la mascota (orden → Imágenes generadas → «Collage de la mascota»).

Hasta 3 fotos de UNA mascota en una plantilla de collage de 1 a 3 casillas, armado en el
navegador y descargado: no se guarda imagen en el servidor. Aquí solo vive la plantilla
predeterminada global que elige el SuperAdmin (`sys_saas_config.pet_collage_template_id`),
con la que la orden muestra el collage ya armado.
"""
from __future__ import annotations

from typing import Optional

from fastapi import HTTPException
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
