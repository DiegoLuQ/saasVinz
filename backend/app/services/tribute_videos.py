"""Videos de homenaje (Documentos → Diseños para Redes → Video de homenaje).

El video se crea en el NAVEGADOR (WebCodecs + mp4-muxer, lib/video/ del frontend): el
servidor solo entrega las fotos (las mismas del collage: foto principal de cada mascota con
orden entregada y autorización de la familia) y cobra. Nunca se codifica video aquí: el VPS
tiene 2 núcleos y ffmpeg frenaría toda la app.

- Tipos: `photos` (1 foto por orden) y `layouts` (collages de una plantilla kind=collage).
- Precio por tramos, editable por el SuperAdmin (`sys_saas_config.video_credit_cost`,
  NULL = DEFAULT_COST): `base` créditos cubren hasta `included` unidades y cada bloque de
  `step` unidades extra (o fracción) suma `step_cost`. Unidad = foto (video de fotos) o
  collage (video de layouts; collages = fotos ÷ casillas de la plantilla, calculado aquí,
  nunca con lo que diga el navegador). El SuperAdmin los crea gratis.
- Solo planes con la característica `certificados:video_homenaje` (PRO y ULTRA por defecto).
- Cobrar el MISMO video (misma huella: tipo + plantilla + mascotas en su orden) de nuevo
  dentro de REUSE_HOURS no vuelve a cobrar (si el navegador falló o se descarga otra vez).
"""
from __future__ import annotations

import hashlib
import math
import re
import secrets
from datetime import timedelta
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app import models
from app.services import ai_credits
from app.services.plan_features import tenant_has
from app.utils import tz

FEATURE = "certificados:video_homenaje"
KINDS = ("photos", "layouts")
KIND_LABELS = {"photos": "Video de fotos", "layouts": "Video de layouts"}
UNIT_LABELS = {"photos": ("foto", "fotos"), "layouts": ("collage", "collages")}
# 5 créditos hasta 40 fotos, +2 por cada 10 más (90 fotos = 15).
# 3 créditos hasta 10 collages, +1 por cada 5 más.
DEFAULT_COST = {
    "photos": {"base": 5, "included": 40, "step": 10, "step_cost": 2},
    "layouts": {"base": 3, "included": 10, "step": 5, "step_cost": 1},
}
RULE_LIMITS = {"base": (0, 100), "included": (1, 90), "step": (1, 90), "step_cost": (0, 100)}
MAX_COST = 100
MAX_PHOTOS = 90
REUSE_HOURS = 24


def not_in_plan() -> HTTPException:
    return HTTPException(status_code=403, detail={
        "error": "Característica no incluida en tu plan", "feature": FEATURE, "code": "feature_not_in_plan",
        "message": "Los videos de homenaje no están incluidos en tu plan.",
    })


def allowed(tenant) -> bool:
    return bool(tenant) and tenant_has(tenant, FEATURE)


def _int(v) -> Optional[int]:
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def _clean_rule(raw, default: dict) -> dict:
    """Regla guardada → regla completa. Un número suelto (formato anterior) = precio base."""
    out = dict(default)
    if _int(raw) is not None and 0 <= raw <= MAX_COST:
        out["base"] = raw
    elif isinstance(raw, dict):
        for key, (lo, hi) in RULE_LIMITS.items():
            v = _int(raw.get(key))
            if v is not None and lo <= v <= hi:
                out[key] = v
    return out


def costs(db: Session) -> dict:
    cfg = db.query(models.SaaSConfig).first()
    raw = getattr(cfg, "video_credit_cost", None) if cfg else None
    raw = raw if isinstance(raw, dict) else {}
    return {k: _clean_rule(raw.get(k), DEFAULT_COST[k]) for k in KINDS}


def save_costs(db: Session, values: dict) -> dict:
    cfg = db.query(models.SaaSConfig).first()
    if cfg is None:
        raise HTTPException(status_code=404, detail="Configuración global no inicializada")
    clean = {}
    for k in KINDS:
        rule = values.get(k)
        if not isinstance(rule, dict):
            raise HTTPException(status_code=400, detail=f"Falta la regla de precio ({k}).")
        clean[k] = {}
        for key, (lo, hi) in RULE_LIMITS.items():
            v = _int(rule.get(key))
            if v is None or not lo <= v <= hi:
                raise HTTPException(status_code=400, detail=f"Valor inválido ({k}.{key}: {lo} a {hi}).")
            clean[k][key] = v
    cfg.video_credit_cost = clean
    db.commit()
    return clean


def price(rule: dict, units: int) -> dict:
    """Créditos de un video con `units` fotos/collages según la regla, con su desglose."""
    extra = max(0, units - rule["included"])
    blocks = math.ceil(extra / rule["step"]) if extra else 0
    return {"units": units, "included": min(units, rule["included"]), "extra": extra, "blocks": blocks,
            "base": rule["base"], "extra_cost": blocks * rule["step_cost"],
            "total": rule["base"] + blocks * rule["step_cost"]}


_LAYOUT_RE = re.compile(r"^l(\d+)-")


def template_capacity(t: Optional[models.ImageTemplate]) -> int:
    """Fotos por collage (mismo cálculo que collageCapacity del frontend): casillas del
    diseño tipo Layout (su id empieza con l<N>-) o columnas × filas."""
    layers = ((getattr(t, "definition", None) or {}).get("layers") or []) if t else []
    for layer in layers:
        if isinstance(layer, dict) and layer.get("type") == "collage":
            m = _LAYOUT_RE.match(str(layer.get("layout") or ""))
            if m:
                return max(1, int(m.group(1)))
            try:
                return max(1, int(layer.get("cols") or 1)) * max(1, int(layer.get("rows") or 1))
            except (TypeError, ValueError):
                return 1
    return 1


def video_units(db: Session, kind: str, template_id: Optional[int], photos: int) -> int:
    if kind == "photos":
        return photos
    t = db.query(models.ImageTemplate).filter(models.ImageTemplate.id == template_id).first() if template_id else None
    return math.ceil(photos / template_capacity(t))


def video_price(db: Session, kind: str, template_id: Optional[int], photos: int) -> dict:
    return price(costs(db)[kind], video_units(db, kind, template_id, photos))


def fingerprint(kind: str, template_id: Optional[int], pet_ids: list[int]) -> str:
    raw = f"{kind}|{template_id or 0}|{','.join(str(i) for i in pet_ids)}"
    return hashlib.sha256(raw.encode()).hexdigest()


def _clean_request(kind: str, template_id: Optional[int], pet_ids: list[int]) -> list[int]:
    if kind not in KINDS:
        raise HTTPException(status_code=400, detail="Tipo de video inválido.")
    ids = []
    for i in pet_ids or []:
        if isinstance(i, int) and i not in ids:
            ids.append(i)
    if not ids:
        raise HTTPException(status_code=400, detail="Elige al menos una foto.")
    if len(ids) > MAX_PHOTOS:
        raise HTTPException(status_code=400, detail=f"Un video admite hasta {MAX_PHOTOS} fotos.")
    if kind == "layouts" and not template_id:
        raise HTTPException(status_code=400, detail="Elige la plantilla del collage.")
    return ids


def video_frame(t: Optional[models.ImageTemplate]) -> Optional[dict]:
    """Marco «Foto de la mascota» de una plantilla de video (la única capa de foto)."""
    layers = (t.definition or {}).get("layers") if t is not None and isinstance(t.definition, dict) else None
    photos = [l for l in (layers or []) if isinstance(l, dict) and l.get("type") == "photo"]
    return photos[0] if len(photos) == 1 else None


def _check_template(db: Session, tenant_id: int, template_id: Optional[int], kind: str = "layouts") -> None:
    """layouts = plantilla de collage (obligatoria); photos = plantilla de video (opcional)."""
    if not template_id:
        return
    t = db.query(models.ImageTemplate).filter(models.ImageTemplate.id == template_id).first()
    want = "video" if kind == "photos" else "collage"
    if (t is None or not t.is_active or getattr(t, "kind", "social") != want
            or (t.tenant_id is not None and t.tenant_id != tenant_id)
            or (want == "video" and video_frame(t) is None)):
        what = "de video" if want == "video" else "de collage"
        raise HTTPException(status_code=400, detail=f"Plantilla {what} no disponible.")


def _check_pets(db: Session, tenant_id: int, pet_ids: list[int]) -> None:
    """Solo mascotas del crematorio con autorización de la familia para usar su foto."""
    ok = {pid for (pid,) in db.query(models.Pet.id).filter(
        models.Pet.tenant_id == tenant_id, models.Pet.id.in_(pet_ids), models.Pet.photo_consent.is_(True))}
    if len(ok) != len(pet_ids):
        raise HTTPException(status_code=400, detail="Hay fotos sin autorización de la familia o de otro crematorio.")


def _reusable(db: Session, tenant_id: int, fp: str) -> Optional[models.VideoExport]:
    return (db.query(models.VideoExport)
            .filter(models.VideoExport.tenant_id == tenant_id, models.VideoExport.fingerprint == fp,
                    models.VideoExport.expires_at > tz.get_now())
            .order_by(models.VideoExport.id.desc()).first())


def info(v: models.VideoExport) -> dict:
    return {
        "id": v.id, "kind": v.kind, "kind_label": KIND_LABELS.get(v.kind, v.kind), "template_id": v.template_id,
        "photos_count": v.photos_count, "label": v.label, "credits": v.credits, "by_creator": v.by_creator,
        "charge_token": v.charge_token, "expires_at": v.expires_at, "downloads": v.downloads,
        "created_at": v.created_at,
    }


def quote(db: Session, tenant: models.Tenant, kind: str, template_id: Optional[int], pet_ids: list[int],
          *, free: bool = False) -> dict:
    ids = _clean_request(kind, template_id, pet_ids)
    detail = video_price(db, kind, template_id, len(ids))
    cost = 0 if free else detail["total"]
    reuse = _reusable(db, tenant.id, fingerprint(kind, template_id, ids))
    available = None if free else ai_credits.summary(db, tenant)["available"]
    return {"cost": 0 if reuse else cost, "list_cost": cost, "price": detail, "reused": bool(reuse), "available": available,
            "enough": free or bool(reuse) or (available or 0) >= cost}


def charge(db: Session, tenant: models.Tenant, *, kind: str, template_id: Optional[int], pet_ids: list[int],
           label: Optional[str], user_id: Optional[int], free: bool = False) -> dict:
    """Cobra el video y devuelve su registro. `free` = SuperAdmin (0 créditos). Si el mismo
    video ya se cobró hace menos de REUSE_HOURS devuelve ese registro sin cobrar."""
    if not allowed(tenant):
        raise not_in_plan()
    ids = _clean_request(kind, template_id, pet_ids)
    _check_template(db, tenant.id, template_id, kind)
    _check_pets(db, tenant.id, ids)
    fp = fingerprint(kind, template_id, ids)

    # Bloquea el saldo antes de buscar un cobro reciente: dos clics simultáneos no cobran dos veces.
    ai_credits.get_balance(db, tenant, lock=True)
    reuse = _reusable(db, tenant.id, fp)
    if reuse:
        reuse.downloads += 1
        if reuse.pet_ids is None:  # cobro anterior al registro de mascotas
            reuse.pet_ids = ids
        db.commit()
        out = info(reuse)
        out.update(reused=True, charged=0, available=None if free else ai_credits.summary(db, tenant)["available"])
        return out

    detail = video_price(db, kind, template_id, len(ids))
    cost = 0 if free else detail["total"]
    one, many = UNIT_LABELS[kind]
    units_text = f"{detail['units']} {one if detail['units'] == 1 else many}"
    v = models.VideoExport(
        tenant_id=tenant.id, kind=kind, template_id=template_id, photos_count=len(ids),
        label=(label or "").strip()[:120] or None, credits=cost, by_creator=free, fingerprint=fp,
        charge_token=secrets.token_urlsafe(32), expires_at=tz.get_now() + timedelta(hours=REUSE_HOURS),
        downloads=1, created_by=user_id, pet_ids=ids,
    )
    db.add(v)
    db.flush()
    if cost:
        ai_credits.spend(db, tenant, cost, reason="video", note=f"{KIND_LABELS[kind]} #{v.id} · {units_text}",
                         user_id=user_id)
    db.commit()
    db.refresh(v)
    out = info(v)
    out.update(reused=False, charged=cost, available=None if free else ai_credits.summary(db, tenant)["available"])
    return out


def history(db: Session, tenant_id: int, limit: int = 20) -> list[dict]:
    rows = (db.query(models.VideoExport).filter(models.VideoExport.tenant_id == tenant_id)
            .order_by(models.VideoExport.id.desc()).limit(limit).all())
    return [info(v) for v in rows]


def report(db: Session, months: int = 6) -> dict:
    """SuperAdmin: videos por mes y créditos cobrados (RLS bypass a cargo de quien llama)."""
    V = models.VideoExport
    since = tz.get_now() - timedelta(days=31 * months)
    month = func.to_char(func.timezone("America/Santiago", V.created_at), "YYYY-MM")
    rows = (db.query(month.label("m"), V.kind, V.by_creator, func.count(V.id), func.coalesce(func.sum(V.credits), 0))
            .filter(V.created_at >= since).group_by("m", V.kind, V.by_creator).all())
    series: dict[str, dict] = {}
    for m, kind, by_creator, n, credits in rows:
        row = series.setdefault(m, {"month": m, "photos": 0, "layouts": 0, "free": 0, "credits": 0})
        row[kind] = row.get(kind, 0) + int(n)
        if by_creator:
            row["free"] += int(n)
        row["credits"] += int(credits)
    top = (db.query(V.tenant_id, models.Tenant.name, func.count(V.id), func.coalesce(func.sum(V.credits), 0))
           .join(models.Tenant, models.Tenant.id == V.tenant_id).filter(V.created_at >= since)
           .group_by(V.tenant_id, models.Tenant.name).order_by(func.count(V.id).desc()).limit(10).all())
    return {
        "series": [series[k] for k in sorted(series)],
        "tenants": [{"tenant_id": t, "name": n, "videos": int(c), "credits": int(cr)} for t, n, c, cr in top],
        "totals": {"videos": sum(r["photos"] + r["layouts"] for r in series.values()),
                   "credits": sum(r["credits"] for r in series.values())},
    }
