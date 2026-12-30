"""El memorial sigue a las fotos de la ficha de la mascota.

El memorial guarda su propia copia de las direcciones de las fotos (`lista_imagenes`, `main_image_url`).
Al cambiar, quitar o reordenar fotos en Mascotas o en la orden hay que llevar el cambio al memorial. Se respeta
lo que decide la familia: las fotos que subió ella se conservan, y si eligió otra foto principal que sigue
disponible, no se toca."""
from __future__ import annotations

from sqlalchemy.orm import Session

from app import models
from app.api.internal.memorials.models import Memorial
from app.utils.r2 import normalize_image_url, own_key

# Carpetas de las fotos de la ficha; las que sube la familia en gestión van a «recuerdos»
RECORD_FOLDERS = ("/library/submissions/", "/library/pets/")


def _key(url: str | None) -> str | None:
    """Mismo archivo aunque cambie la dirección pública (r2.dev / media.vinzer.cl)."""
    url = normalize_image_url(url)
    return own_key(url) or url


def snapshot(pet: models.Pet) -> dict:
    """Fotos de la ficha antes del cambio."""
    return {"main": _key(pet.image_url), "all": {_key(u) for u in [pet.image_url, *(pet.images or [])] if u}}


def follow_pet(db: Session, pet: models.Pet, before: dict) -> list[Memorial]:
    """Lleva las fotos actuales de la ficha a sus memoriales. No hace commit; devuelve los que cambiaron."""
    from app.services import memorial_plans
    photos = {_key(u): normalize_image_url(u) for u in [pet.image_url, *(pet.images or [])] if u}
    changed = []
    for m in db.query(Memorial).filter(Memorial.id_mascota == pet.id).all():
        limit = memorial_plans.limits(db, m)["max_images"]
        images = dict(list(photos.items())[:limit])
        for u in m.lista_imagenes or []:
            k = _key(u)
            from_record = k in before["all"] or k in photos or any(f in f"/{k}" for f in RECORD_FOLDERS)
            if not from_record:
                images[k] = u  # la subió la familia
        main = _key(m.main_image_url)
        if main == before["main"] or main not in images:
            main = _key(pet.image_url) or next(iter(images), None)
        new_list, new_main = list(images.values()), images.get(main)
        if new_list != (m.lista_imagenes or []) or new_main != m.main_image_url:
            m.lista_imagenes, m.main_image_url = new_list, new_main
            changed.append(m)
    return changed


def notify_garden(memorials: list[Memorial]) -> None:
    """Después del commit: el jardín muestra la foto nueva sin esperar su caché."""
    from app.services import garden
    for m in memorials:
        garden.notify(m)
