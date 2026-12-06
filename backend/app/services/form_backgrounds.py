"""Fondos del formulario de las familias.

El SuperAdmin los crea en Admin → Configuración → «Fondos del formulario» (lista en
sys_saas_config.form_backgrounds; las imágenes salen de la Biblioteca de medios, categoría
`fondos_formulario`). Cada fondo tiene una imagen vertical 9:16 (celulares) y una horizontal
16:9 (computador); si falta una se usa la otra. Puede ser global o exclusivo de un crematorio.

El crematorio con la característica `configuracion:fondo_formulario` (por defecto ULTRA) elige
uno en Configuración → Formulario y Pesos: para el formulario principal y, si quiere, otro por
formulario personalizado. Lo elegido vive en tenant.form_config["backgrounds"]:
    {"main": <id> | None, "<id del formulario>": <id> | "sky"}
None / "sky" = el cielo animado de siempre (el fondo por defecto). Un formulario personalizado
sin clave usa el del principal. Nunca suben imágenes propias.

Si el fondo se desactiva, se borra, deja de ser de ese crematorio o el plan pierde la
característica, el formulario vuelve solo al cielo (nada se borra de su configuración).
"""
from __future__ import annotations

import re
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

FEATURE_KEY = "configuracion:fondo_formulario"
MEDIA_CATEGORY = "fondos_formulario"
SKY = "sky"
MAX_BACKGROUNDS = 30
MAX_NAME = 60
MAX_URL = 600
ACCENTS = ("gold", "sky", "none")  # borde leve de los campos: dorado, celeste o ninguno
DEFAULT_ACCENT = "gold"
DEFAULT_VEIL = 25  # % del velo de lectura sobre la imagen
MAX_VEIL = 70
_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")


def _url(v: Any) -> str | None:
    s = str(v or "").strip()
    if not s:
        return None
    if len(s) > MAX_URL or not re.match(r"^https?://", s, re.IGNORECASE):
        raise HTTPException(status_code=400, detail="Las imágenes del fondo deben ser enlaces http(s) de la biblioteca")
    return s


def _slug(text: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:32] or "fondo"


def clean(raw: Any, tenant_ids: set[int] | None = None) -> list[dict]:
    """Valida la lista del SuperAdmin. `tenant_ids` = crematorios existentes (para los exclusivos)."""
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail="Formato de fondos inválido")
    if len(raw) > MAX_BACKGROUNDS:
        raise HTTPException(status_code=400, detail=f"Máximo {MAX_BACKGROUNDS} fondos")
    out, ids = [], set()
    for i, item in enumerate(raw):
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail="Formato de fondos inválido")
        name = " ".join(str(item.get("name") or "").split())[:MAX_NAME]
        if not name:
            raise HTTPException(status_code=400, detail=f"El fondo {i + 1} necesita un nombre")
        portrait, landscape = _url(item.get("portrait_url")), _url(item.get("landscape_url"))
        if not portrait and not landscape:
            raise HTTPException(status_code=400, detail=f"«{name}» necesita al menos una imagen")
        bid = str(item.get("id") or "").strip().lower()
        if not _ID_RE.match(bid) or bid == SKY:
            bid = _slug(name)
        base, n = bid, 2
        while bid in ids or bid == SKY:
            bid = f"{base[:36]}-{n}"
            n += 1
        ids.add(bid)
        accent = item.get("accent") if item.get("accent") in ACCENTS else DEFAULT_ACCENT
        try:
            veil = max(0, min(MAX_VEIL, int(item.get("veil", DEFAULT_VEIL))))
        except (TypeError, ValueError):
            veil = DEFAULT_VEIL
        tid = item.get("tenant_id")
        try:
            tid = int(tid) if tid not in (None, "", 0, "0") else None
        except (TypeError, ValueError):
            tid = None
        if tid is not None and tenant_ids is not None and tid not in tenant_ids:
            raise HTTPException(status_code=400, detail=f"«{name}»: el crematorio elegido no existe")
        out.append({
            "id": bid, "name": name,
            "portrait_url": portrait, "landscape_url": landscape,
            "accent": accent, "veil": veil,
            "active": bool(item.get("active", True)),
            "tenant_id": tid,
        })
    return out


def get(db: Session) -> list[dict]:
    from app import models
    cfg = db.query(models.SaaSConfig).first()
    data = getattr(cfg, "form_backgrounds", None) if cfg else None
    try:
        return clean(data) if isinstance(data, list) else []
    except HTTPException:
        return []


def save(db: Session, payload: Any) -> list[dict]:
    from app import models
    tenant_ids = {tid for (tid,) in db.query(models.Tenant.id).all()}
    items = clean(payload, tenant_ids)
    cfg = db.query(models.SaaSConfig).first()
    if not cfg:
        cfg = models.SaaSConfig(name="SaaS Crematorio")
        db.add(cfg)
    cfg.form_backgrounds = items or None
    db.commit()
    return get(db)


def allowed(tenant) -> bool:
    from app.services.plan_features import tenant_has
    return tenant_has(tenant, FEATURE_KEY)


def available(db: Session, tenant) -> list[dict]:
    """Fondos que este crematorio puede elegir: activos, globales o exclusivos suyos."""
    return [b for b in get(db) if b["active"] and b["tenant_id"] in (None, tenant.id)]


def clean_choices(raw: Any) -> dict:
    """Forma de form_config["backgrounds"] (sin validar contra la lista: eso lo hace set_choices)."""
    if not isinstance(raw, dict):
        return {"main": None}
    out: dict = {"main": None}
    for k, v in raw.items():
        key = str(k)[:80]
        val = str(v).strip()[:40] if v not in (None, "") else None
        if key == "main":
            out["main"] = None if val in (None, SKY) else val
        elif val:
            out[key] = val
    return out


def choices(tenant) -> dict:
    cfg = tenant.form_config if isinstance(getattr(tenant, "form_config", None), dict) else {}
    return clean_choices(cfg.get("backgrounds"))


def set_choices(db: Session, tenant, payload: Any) -> dict:
    """Guarda lo elegido. payload = {"main": id|None, "forms": {form_id: id|"sky"|None}}
    (None en un formulario = igual que el principal)."""
    from app.services.public_form_config import normalize_form_config
    if not allowed(tenant):
        raise HTTPException(status_code=403, detail="Tu plan no incluye elegir el fondo del formulario")
    payload = payload if isinstance(payload, dict) else {}
    ok_ids = {b["id"] for b in available(db, tenant)}

    def check(v):
        if v in (None, "", SKY):
            return v or None
        if v not in ok_ids:
            raise HTTPException(status_code=400, detail="Ese fondo no está disponible")
        return v

    cfg = normalize_form_config(tenant.form_config)
    form_ids = {str(cf.get("id")) for cf in cfg.get("custom_forms") or [] if cf.get("id")}
    new: dict = {"main": check(payload.get("main"))}
    if new["main"] == SKY:
        new["main"] = None
    forms = payload.get("forms") if isinstance(payload.get("forms"), dict) else {}
    for fid, v in forms.items():
        fid = str(fid)
        if fid not in form_ids:
            continue
        v = check(v)
        if v:
            new[fid] = v
    cfg["backgrounds"] = new
    tenant.form_config = cfg
    db.commit()
    return new


def public_out(bg: dict) -> dict:
    portrait = bg.get("portrait_url") or bg.get("landscape_url")
    landscape = bg.get("landscape_url") or bg.get("portrait_url")
    return {"id": bg["id"], "portrait_url": portrait, "landscape_url": landscape,
            "accent": bg["accent"], "veil": bg["veil"]}


def resolve(db: Session, tenant, form: str | None) -> dict | None:
    """Fondo que ve la familia en ese formulario; None = cielo animado."""
    if not allowed(tenant):
        return None
    from app.services.form_funnel import resolve_form_id
    ch = choices(tenant)
    form_id = resolve_form_id(tenant, form)
    wanted = ch.get(form_id) if form_id != "main" and form_id in ch else ch.get("main")
    if not wanted or wanted == SKY:
        return None
    for b in available(db, tenant):
        if b["id"] == wanted:
            return public_out(b)
    return None
