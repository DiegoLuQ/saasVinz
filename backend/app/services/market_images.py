"""Imágenes del Estudio de mercado: fotos de entregas, certificados, instalaciones… tomadas de
reseñas o redes de cada crematorio. Uso interno del SuperAdmin.

Se guardan como WebP (MediaService.process_image) en R2 `market/{crematory_id}/{uuid}.webp`
(o en static/storage/market/ sin R2) y NO entran a la Biblioteca de medios.
- quality «optimized»: hasta 2160 px, calidad 85, ≤ 900 KB.
- quality «original»: mantiene la resolución (tope 3840 px); un WebP sin cambios se sube tal cual.
Ninguno de los dos queda más pesado que el archivo subido (ver process_image).
"""
from __future__ import annotations

import os
import shutil
import uuid

from fastapi import HTTPException

from app.api.internal.common.media_service import MediaService
from app.core.config import settings
from app.utils.r2 import delete_file_from_r2, upload_file_to_r2

KINDS = {
    "entrega": "Entrega",
    "certificado": "Certificado",
    "anfora": "Ánfora / urna",
    "instalaciones": "Instalaciones",
    "vehiculo": "Vehículo",
    "otro": "Otro",
}
SOURCES = {
    "google": "Reseña de Google",
    "instagram": "Instagram",
    "facebook": "Facebook",
    "tiktok": "TikTok",
    "website": "Sitio web",
    "other": "Otro",
}
QUALITY_MODE = {"optimized": "template", "original": "original"}
ALLOWED_EXT = {".jpg", ".jpeg", ".png", ".webp"}
MAX_UPLOAD_BYTES = 15 * 1024 * 1024
MAX_PER_CREMATORY = 80

_STORAGE_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "static", "storage"))


def store(local_path: str, crematory_id: int, quality: str) -> dict:
    """Optimiza a WebP y lo sube. Devuelve url, storage_key, width, height y file_size."""
    from PIL import Image

    try:
        with Image.open(local_path) as im:
            im.verify()
    except Exception:
        raise HTTPException(400, "El archivo no es una imagen válida")

    processed = MediaService.process_image(local_path, "original", processing_mode=QUALITY_MODE.get(quality, "template"))
    try:
        if not processed.lower().endswith(".webp") and processed == local_path:
            # El archivo original no era WebP y no se pudo procesar.
            with Image.open(local_path) as im:
                if (im.format or "").upper() != "WEBP":
                    raise HTTPException(400, "No se pudo convertir la imagen a WebP")
        with Image.open(processed) as im:
            width, height = im.size
        size = os.path.getsize(processed)
        key = f"market/{crematory_id}/{uuid.uuid4()}.webp"
        if settings.USE_R2:
            url = upload_file_to_r2(processed, settings.R2_BUCKET_NAME, key, content_type="image/webp")
            if not url:
                raise HTTPException(502, "No se pudo subir la imagen a R2")
        else:
            dest = os.path.join(_STORAGE_ROOT, *key.split("/"))
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            shutil.copy2(processed, dest)
            url = f"/storage/{key}"
        return {"url": url, "storage_key": key, "width": width, "height": height, "file_size": size}
    finally:
        if processed != local_path and os.path.exists(processed):
            os.remove(processed)


def delete(storage_key: str) -> None:
    """Borra el archivo (R2 o local). Nunca lanza: un archivo que ya no está no impide borrar el registro."""
    if not storage_key or not storage_key.startswith("market/"):
        return
    try:
        if settings.USE_R2:
            delete_file_from_r2(settings.R2_BUCKET_NAME, storage_key)
        else:
            path = os.path.join(_STORAGE_ROOT, *storage_key.split("/"))
            if os.path.exists(path):
                os.remove(path)
    except Exception as e:  # noqa: BLE001
        print(f"[market_images] no se pudo borrar {storage_key}: {e}")


def serialize(img) -> dict:
    return {
        "id": img.id, "url": img.url, "width": img.width, "height": img.height, "file_size": img.file_size,
        "kind": img.kind, "source": img.source, "source_url": img.source_url, "caption": img.caption,
        "taken_on": img.taken_on, "created_at": img.created_at,
    }
