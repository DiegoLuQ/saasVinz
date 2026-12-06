"""Temas del catálogo público de planes (PRO / ULTRA).

El SuperAdmin crea los temas en Admin → Configuración → «Temas de catálogo» (lista en
sys_saas_config.catalog_themes): nombre, imagen de portada vertical 9:16 (celulares) y horizontal
16:9 (computador) de la Biblioteca (categoría `temas_catalogo`), velo de lectura y diseño de los
planes: `rows` (filas), `cards` (tarjetas) o `featured` (plan destacado + tarjetas). Puede ser
global o exclusivo de un crematorio. El crematorio elige cuál usar (o el predeterminado) en
Configuración → Catálogo online (sys_tenants.catalog_theme_id); el SuperAdmin también puede asignarlo
desde la ficha del crematorio → Marca.

Además el crematorio edita sus textos (sys_tenants.catalog_hero): título y frase de la portada y
los 4 sellos de confianza (ícono de una lista fija + 2 líneas). Lo que deja vacío usa el texto por
defecto, para que nunca quede en blanco.

Sin la característica `configuracion:tema_catalogo` (por defecto PRO y ULTRA), sin tema asignado
o con el tema desactivado / borrado, el catálogo se ve con el diseño de siempre.
"""
from __future__ import annotations

import re
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

FEATURE_KEY = "configuracion:tema_catalogo"
MEDIA_CATEGORY = "temas_catalogo"
LAYOUTS = ("rows", "cards", "featured")
DEFAULT_LAYOUT = "rows"
MAX_THEMES = 20
MAX_NAME = 60
MAX_URL = 600
DEFAULT_VEIL = 15
MAX_VEIL = 70

# Textos del crematorio
TITLE_MAX = 60
SUBTITLE_MAX = 60
BADGE_TITLE_MAX = 28
BADGE_TEXT_MAX = 40
BADGES = 4
BADGE_ICONS = ("heart", "shield", "leaf", "map", "clock", "star", "paw", "eye")

DEFAULT_TITLE = "Homenaje eterno a quienes nos dan amor"
DEFAULT_SUBTITLE = "Porque su recuerdo merece lo mejor"
_DEFAULT_BADGES = [
    {"icon": "heart", "title": "Honramos su amor", "text": "y cuidamos su recuerdo"},
    {"icon": "shield", "title": "Servicio con respeto", "text": "y profesionalismo"},
    {"icon": "eye", "title": "Seguimiento en línea", "text": "de cada etapa del servicio"},
    {"icon": "map", "title": "Cerca de ti", "text": "te acompañamos en todo momento"},
]
_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")


def _one_line(v: Any, limit: int) -> str:
    return " ".join(str(v or "").split())[:limit]


def _url(v: Any) -> str | None:
    s = str(v or "").strip()
    if not s:
        return None
    if len(s) > MAX_URL or not re.match(r"^https?://", s, re.IGNORECASE):
        raise HTTPException(status_code=400, detail="Las imágenes del tema deben ser enlaces http(s) de la biblioteca")
    return s


def _slug(text: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:32] or "tema"


# ---------------------------------------------------------------- temas (SuperAdmin)

def clean(raw: Any, tenant_ids: set[int] | None = None) -> list[dict]:
    """Valida la lista del SuperAdmin. `tenant_ids` = crematorios existentes (para los exclusivos)."""
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail="Formato de temas inválido")
    if len(raw) > MAX_THEMES:
        raise HTTPException(status_code=400, detail=f"Máximo {MAX_THEMES} temas")
    out, ids = [], set()
    for i, item in enumerate(raw):
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail="Formato de temas inválido")
        name = _one_line(item.get("name"), MAX_NAME)
        if not name:
            raise HTTPException(status_code=400, detail=f"El tema {i + 1} necesita un nombre")
        portrait, landscape = _url(item.get("portrait_url")), _url(item.get("landscape_url"))
        if not portrait and not landscape:
            raise HTTPException(status_code=400, detail=f"«{name}» necesita al menos una imagen de portada")
        bid = str(item.get("id") or "").strip().lower()
        if not _ID_RE.match(bid):
            bid = _slug(name)
        base, n = bid, 2
        while bid in ids:
            bid = f"{base[:36]}-{n}"
            n += 1
        ids.add(bid)
        layout = item.get("layout") if item.get("layout") in LAYOUTS else DEFAULT_LAYOUT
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
            "id": bid, "name": name, "layout": layout,
            "portrait_url": portrait, "landscape_url": landscape, "veil": veil,
            "active": bool(item.get("active", True)), "tenant_id": tid,
        })
    return out


def get(db: Session) -> list[dict]:
    from app import models
    cfg = db.query(models.SaaSConfig).first()
    data = getattr(cfg, "catalog_themes", None) if cfg else None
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
    cfg.catalog_themes = items or None
    db.commit()
    return get(db)


def allowed(tenant) -> bool:
    from app.services.plan_features import tenant_has
    return tenant_has(tenant, FEATURE_KEY)


def available(db: Session, tenant) -> list[dict]:
    """Temas que se le pueden asignar a este crematorio: activos, globales o exclusivos suyos."""
    return [t for t in get(db) if t["active"] and t["tenant_id"] in (None, tenant.id)]


def assign(db: Session, tenant, theme_id: Any) -> str | None:
    """Asigna el tema (lo elige el crematorio o el SuperAdmin); None / "" = predeterminado."""
    tid = str(theme_id or "").strip() or None
    if tid and tid not in {t["id"] for t in available(db, tenant)}:
        raise HTTPException(status_code=400, detail="Ese tema no está disponible para este crematorio")
    tenant.catalog_theme_id = tid
    db.commit()
    return tid


def public_theme(db: Session, tenant) -> dict | None:
    """Tema que ve la familia en el catálogo de planes; None = diseño de siempre."""
    tid = getattr(tenant, "catalog_theme_id", None)
    if not tid or not allowed(tenant):
        return None
    for t in available(db, tenant):
        if t["id"] == tid:
            portrait = t.get("portrait_url") or t.get("landscape_url")
            landscape = t.get("landscape_url") or t.get("portrait_url")
            return {"id": t["id"], "layout": t["layout"], "portrait_url": portrait,
                    "landscape_url": landscape, "veil": t["veil"]}
    return None


# ---------------------------------------------------------------- textos (crematorio)

def default_badges(tenant=None) -> list[dict]:
    badges = [dict(b) for b in _DEFAULT_BADGES]
    city = _one_line(getattr(tenant, "city", None), BADGE_TITLE_MAX - 3) if tenant is not None else ""
    if city:
        badges[3] = {"icon": "map", "title": f"En {city}"[:BADGE_TITLE_MAX], "text": "y sus alrededores"}
    return badges


def defaults(tenant=None) -> dict:
    return {"title": DEFAULT_TITLE, "subtitle": DEFAULT_SUBTITLE, "badges": default_badges(tenant)}


def clean_hero(raw: Any) -> dict:
    """Lo que guardó el crematorio, recortado a los límites (vacío = usa el por defecto)."""
    raw = raw if isinstance(raw, dict) else {}
    out = {"title": _one_line(raw.get("title"), TITLE_MAX),
           "subtitle": _one_line(raw.get("subtitle"), SUBTITLE_MAX), "badges": []}
    badges = raw.get("badges") if isinstance(raw.get("badges"), list) else []
    for b in badges[:BADGES]:
        b = b if isinstance(b, dict) else {}
        out["badges"].append({
            "icon": b.get("icon") if b.get("icon") in BADGE_ICONS else "",
            "title": _one_line(b.get("title"), BADGE_TITLE_MAX),
            "text": _one_line(b.get("text"), BADGE_TEXT_MAX),
        })
    while len(out["badges"]) < BADGES:
        out["badges"].append({"icon": "", "title": "", "text": ""})
    return out


def validate_hero(raw: Any) -> dict:
    """Como clean_hero, pero responde 400 si algo supera el límite (lo que manda el panel)."""
    raw = raw if isinstance(raw, dict) else {}
    checks = [("title", TITLE_MAX, "El título"), ("subtitle", SUBTITLE_MAX, "La frase")]
    for key, limit, label in checks:
        if len(" ".join(str(raw.get(key) or "").split())) > limit:
            raise HTTPException(status_code=400, detail=f"{label} admite hasta {limit} caracteres")
    badges = raw.get("badges") if isinstance(raw.get("badges"), list) else []
    if len(badges) > BADGES:
        raise HTTPException(status_code=400, detail=f"Máximo {BADGES} sellos")
    for i, b in enumerate(badges):
        b = b if isinstance(b, dict) else {}
        if len(" ".join(str(b.get("title") or "").split())) > BADGE_TITLE_MAX:
            raise HTTPException(status_code=400, detail=f"Sello {i + 1}: el título admite hasta {BADGE_TITLE_MAX} caracteres")
        if len(" ".join(str(b.get("text") or "").split())) > BADGE_TEXT_MAX:
            raise HTTPException(status_code=400, detail=f"Sello {i + 1}: la segunda línea admite hasta {BADGE_TEXT_MAX} caracteres")
    return clean_hero(raw)


def hero_of(tenant) -> dict:
    """Textos finales: lo del crematorio y, lo vacío, el texto por defecto."""
    saved = clean_hero(getattr(tenant, "catalog_hero", None))
    base = defaults(tenant)
    badges = []
    for i, b in enumerate(saved["badges"]):
        d = base["badges"][i]
        if b["title"] or b["text"]:
            badges.append({"icon": b["icon"] or d["icon"], "title": b["title"], "text": b["text"]})
        else:
            badges.append({"icon": b["icon"] or d["icon"], "title": d["title"], "text": d["text"]})
    return {"title": saved["title"] or base["title"], "subtitle": saved["subtitle"] or base["subtitle"],
            "badges": badges}


def save_hero(db: Session, tenant, payload: Any) -> dict:
    if not allowed(tenant):
        raise HTTPException(status_code=403, detail="Tu plan no incluye el diseño del catálogo")
    hero = validate_hero(payload)
    empty = not hero["title"] and not hero["subtitle"] and not any(
        b["icon"] or b["title"] or b["text"] for b in hero["badges"])
    tenant.catalog_hero = None if empty else hero
    db.commit()
    return hero


def limits() -> dict:
    return {"title": TITLE_MAX, "subtitle": SUBTITLE_MAX, "badge_title": BADGE_TITLE_MAX,
            "badge_text": BADGE_TEXT_MAX, "badges": BADGES, "icons": list(BADGE_ICONS)}
