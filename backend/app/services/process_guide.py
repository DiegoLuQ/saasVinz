"""Guía «Proceso de cremación» para las familias (todos los planes).

Es una explicación del proceso técnico (horno, tiempo según el peso, restos óseos,
cremulador, cenizas) y NO depende del Flujo Operativo del crematorio.

- El SuperAdmin sube una imagen predeterminada (Admin → Configuración → Crematorios →
  «Proceso de cremación»): `sys_saas_config.process_guide` = {image_url, email_image_url,
  ratio, title, intro}.
- Cada crematorio la ACTIVA (apagada por defecto) en Configuración → Formulario y Pesos →
  Bienvenida y avisos: `tenant.form_config["process_guide"]` = {enabled, source
  ("default" | "own"), image_url, email_image_url, ratio, title, intro}. Puede usar la de
  Vinzer o subir la suya. Sin activar no se muestra aunque exista la predeterminada.
- Se muestra en la pantalla final del formulario (botón → modal), en el tracking con
  `?proceso=1` y como bloque en el correo de confirmación (solo ese correo).

Imágenes: vertical 2:3, cuadrada 1:1 u horizontal 16:9. Se guardan en WebP para la web y
una copia JPG liviana para el correo (Outlook y otros no muestran WebP).
"""
from __future__ import annotations

import io
import logging
import os
import tempfile
import uuid
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

RATIOS = {"2:3": 2 / 3, "1:1": 1.0, "16:9": 16 / 9}
RATIO_TOLERANCE = 0.04  # 4 %: el navegador recorta, esto solo evita imágenes deformes
MAX_UPLOAD = 10 * 1024 * 1024
WEB_MAX_SIDE = 2000
EMAIL_MAX_WIDTH = 1200  # se ve a 520 px; 2x para pantallas retina
MAX_TITLE = 80
MAX_INTRO = 400
DEFAULT_TITLE = "Así es el proceso de cremación"
SOURCES = ("default", "own")


def _text(v: Any, limit: int) -> str | None:
    s = " ".join(str(v or "").split()) if limit <= MAX_TITLE else str(v or "").replace("\r\n", "\n").strip()
    return s[:limit] or None


def _url(v: Any) -> str | None:
    s = str(v or "").strip()
    return s[:600] if s.startswith(("https://", "http://", "/storage/")) else None


def _image(raw: dict) -> dict:
    return {
        "image_url": _url(raw.get("image_url")),
        "email_image_url": _url(raw.get("email_image_url")),
        "ratio": raw.get("ratio") if raw.get("ratio") in RATIOS else None,
    }


def clean_tenant(raw: Any) -> dict:
    """Forma de form_config["process_guide"]."""
    raw = raw if isinstance(raw, dict) else {}
    return {
        "enabled": bool(raw.get("enabled", False)),
        "source": raw.get("source") if raw.get("source") in SOURCES else "default",
        **_image(raw),
        "title": _text(raw.get("title"), MAX_TITLE),
        "intro": _text(raw.get("intro"), MAX_INTRO),
    }


def clean_default(raw: Any) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    return {**_image(raw), "title": _text(raw.get("title"), MAX_TITLE), "intro": _text(raw.get("intro"), MAX_INTRO)}


def _config_row(db: Session, create: bool = False):
    from app import models
    cfg = db.query(models.SaaSConfig).first()
    if not cfg and create:
        cfg = models.SaaSConfig(name="SaaS Crematorio")
        db.add(cfg)
    return cfg


def get_default(db: Session) -> dict:
    cfg = _config_row(db)
    return clean_default(getattr(cfg, "process_guide", None) if cfg else None)


def tenant_config(tenant) -> dict:
    fc = tenant.form_config if isinstance(tenant.form_config, dict) else {}
    return clean_tenant(fc.get("process_guide"))


def _set_tenant_config(tenant, cfg: dict) -> None:
    fc = dict(tenant.form_config) if isinstance(tenant.form_config, dict) else {}
    fc["process_guide"] = cfg
    tenant.form_config = fc  # nueva referencia: SQLAlchemy detecta el cambio del JSON


def resolve(db: Session, tenant, default: dict | None = None) -> dict | None:
    """Lo que ve la familia, o None (apagada / sin imagen)."""
    cfg = tenant_config(tenant)
    if not cfg["enabled"]:
        return None
    d = default if default is not None else get_default(db)
    img = cfg if cfg["source"] == "own" and cfg["image_url"] else d
    if not img.get("image_url"):
        return None
    return {
        "title": cfg["title"] or d.get("title") or DEFAULT_TITLE,
        "intro": cfg["intro"] or d.get("intro"),
        "image_url": img["image_url"],
        # Sin copia JPG (imagen antigua) el correo usa la web
        "email_image_url": img.get("email_image_url") or img["image_url"],
        "ratio": img.get("ratio") or "1:1",
    }


# ---------- Imagen ----------

def process_image(content: bytes) -> tuple[bytes, bytes, str]:
    """(webp, jpg, ratio). 400 si no es imagen o la proporción no es 2:3 / 1:1 / 16:9."""
    from PIL import Image, ImageOps
    if len(content) > MAX_UPLOAD:
        raise HTTPException(status_code=400, detail="La imagen supera 10 MB.")
    try:
        img = Image.open(io.BytesIO(content))
        img.load()
        img = ImageOps.exif_transpose(img)
    except Exception:
        raise HTTPException(status_code=400, detail="El archivo no es una imagen válida (usa PNG, JPG o WebP).")
    w, h = img.size
    if w < 300 or h < 300:
        raise HTTPException(status_code=400, detail="La imagen es muy pequeña (mínimo 300 px por lado).")
    ratio = next((k for k, r in RATIOS.items() if abs((w / h) - r) / r <= RATIO_TOLERANCE), None)
    if not ratio:
        raise HTTPException(status_code=400, detail="La imagen debe ser vertical 2:3, cuadrada 1:1 u horizontal 16:9.")

    has_alpha = img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info)
    web = img.convert("RGBA" if has_alpha else "RGB")
    if max(w, h) > WEB_MAX_SIDE:
        web.thumbnail((WEB_MAX_SIDE, WEB_MAX_SIDE), Image.LANCZOS)
    web_buf = io.BytesIO()
    web.save(web_buf, "WEBP", quality=85, method=6)

    flat = img.convert("RGBA")
    bg = Image.new("RGB", flat.size, (255, 255, 255))
    bg.paste(flat, mask=flat.split()[3])  # el JPG no tiene transparencia: fondo blanco
    if bg.width > EMAIL_MAX_WIDTH:
        bg = bg.resize((EMAIL_MAX_WIDTH, round(bg.height * EMAIL_MAX_WIDTH / bg.width)), Image.LANCZOS)
    jpg_buf = io.BytesIO()
    bg.save(jpg_buf, "JPEG", quality=82, optimize=True, progressive=True)
    return web_buf.getvalue(), jpg_buf.getvalue(), ratio


def _store(data: bytes, key: str, content_type: str) -> str:
    from app.core.config import settings
    if settings.USE_R2:
        from app.utils.r2 import upload_file_to_r2
        tmp = os.path.join(tempfile.gettempdir(), f"proc_{uuid.uuid4().hex}")
        try:
            with open(tmp, "wb") as f:
                f.write(data)
            url = upload_file_to_r2(tmp, settings.R2_BUCKET_NAME, key, content_type=content_type)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        if not url:
            raise HTTPException(status_code=500, detail="No se pudo guardar la imagen. Intenta de nuevo.")
        return url
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "static", "storage"))
    path = os.path.join(root, *key.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)
    return f"/storage/{key}"


def store_image(content: bytes, tenant_id: int | None) -> dict:
    webp, jpg, ratio = process_image(content)
    base = f"{f'tenant_{tenant_id}' if tenant_id else 'global'}/proceso/{uuid.uuid4().hex}"
    return {
        "image_url": _store(webp, f"{base}.webp", "image/webp"),
        "email_image_url": _store(jpg, f"{base}.jpg", "image/jpeg"),
        "ratio": ratio,
    }


def delete_files(*urls: str | None) -> None:
    """Borra archivos propios que ya no se usan (nunca falla)."""
    from app.core.config import settings
    for url in urls:
        if not url:
            continue
        try:
            if url.startswith("/storage/"):
                root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "static", "storage"))
                path = os.path.abspath(os.path.join(root, *url[len("/storage/"):].split("/")))
                if path.startswith(root) and os.path.isfile(path):
                    os.remove(path)
            elif settings.USE_R2:
                from app.utils.r2 import delete_file_from_r2, own_key
                key = own_key(url)
                if key and "/proceso/" in f"/{key}":
                    delete_file_from_r2(settings.R2_BUCKET_NAME, key)
        except Exception as e:  # pragma: no cover
            logger.warning("No se pudo borrar %s: %s", url, e)


# ---------- Crematorio ----------

def tenant_status(db: Session, tenant) -> dict:
    d = get_default(db)
    return {
        "config": tenant_config(tenant),
        "default": {"available": bool(d["image_url"]), "image_url": d["image_url"], "ratio": d["ratio"],
                    "title": d["title"] or DEFAULT_TITLE, "intro": d["intro"]},
        "limits": {"title": MAX_TITLE, "intro": MAX_INTRO},
    }


def save_tenant(db: Session, tenant, payload: dict) -> dict:
    """{enabled, source, title, intro}; las imágenes van por set_tenant_image."""
    cfg = tenant_config(tenant)
    if "source" in payload:
        if payload["source"] not in SOURCES:
            raise HTTPException(status_code=400, detail="Origen de imagen inválido")
        cfg["source"] = payload["source"]
    for k, limit in (("title", MAX_TITLE), ("intro", MAX_INTRO)):
        if k in payload:
            cfg[k] = _text(payload.get(k), limit)
    if "enabled" in payload:
        cfg["enabled"] = bool(payload["enabled"])
    if cfg["source"] == "own" and not cfg["image_url"]:
        raise HTTPException(status_code=400, detail="Primero sube tu imagen del proceso.")
    if cfg["enabled"] and cfg["source"] == "default" and not get_default(db)["image_url"]:
        raise HTTPException(status_code=400, detail="Vinzer aún no carga la imagen predeterminada: sube la tuya.")
    _set_tenant_config(tenant, cfg)
    db.commit()
    return tenant_status(db, tenant)


def set_tenant_image(db: Session, tenant, content: bytes) -> dict:
    cfg = tenant_config(tenant)
    old = (cfg["image_url"], cfg["email_image_url"])
    cfg.update(store_image(content, tenant.id))
    cfg["source"] = "own"
    _set_tenant_config(tenant, cfg)
    db.commit()
    delete_files(*old)
    return tenant_status(db, tenant)


def remove_tenant_image(db: Session, tenant) -> dict:
    cfg = tenant_config(tenant)
    old = (cfg["image_url"], cfg["email_image_url"])
    cfg.update({"image_url": None, "email_image_url": None, "ratio": None, "source": "default"})
    if not get_default(db)["image_url"]:
        cfg["enabled"] = False  # sin imagen no hay nada que mostrar
    _set_tenant_config(tenant, cfg)
    db.commit()
    delete_files(*old)
    return tenant_status(db, tenant)


# ---------- SuperAdmin ----------

def save_default_texts(db: Session, payload: dict) -> dict:
    row = _config_row(db, create=True)
    d = clean_default(row.process_guide)
    if "title" in payload:
        d["title"] = _text(payload.get("title"), MAX_TITLE)
    if "intro" in payload:
        d["intro"] = _text(payload.get("intro"), MAX_INTRO)
    row.process_guide = d
    db.commit()
    return get_default(db)


def set_default_image(db: Session, content: bytes) -> dict:
    row = _config_row(db, create=True)
    d = clean_default(row.process_guide)
    old = (d["image_url"], d["email_image_url"])
    d.update(store_image(content, None))
    row.process_guide = d
    db.commit()
    delete_files(*old)
    return get_default(db)


def remove_default_image(db: Session) -> dict:
    row = _config_row(db, create=True)
    d = clean_default(row.process_guide)
    old = (d["image_url"], d["email_image_url"])
    d.update({"image_url": None, "email_image_url": None, "ratio": None})
    row.process_guide = d
    db.commit()
    delete_files(*old)
    return get_default(db)


def usage(db: Session) -> dict:
    """Cuántos crematorios la tienen activa (y con qué imagen), para el panel del SuperAdmin."""
    from app import models
    on = own = 0
    for (fc,) in db.query(models.Tenant.form_config).all():
        cfg = clean_tenant((fc or {}).get("process_guide") if isinstance(fc, dict) else None)
        if cfg["enabled"]:
            on += 1
            own += cfg["source"] == "own" and bool(cfg["image_url"])
    return {"enabled": on, "own_image": own}


def email_card(guide: dict | None, url: str, pet_name: str) -> dict | None:
    if not guide:
        return None
    return {
        "title": guide["title"],
        "text": guide.get("intro") or f"Queremos que sepas, con total transparencia, cómo cuidaremos a {pet_name} en cada etapa.",
        "image_url": guide["email_image_url"],
        "url": url,
        "button_label": "Ver el proceso completo",
    }
