import logging
import os
import tempfile
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session
from app.database import get_db
from app import models
from app import schemas
from app import auth
from app.api.deps import get_tenant_id, get_current_user
from app.auth import get_current_admin
from app.api.internal.admin.rbac.router import check_permission
from app.api.internal.admin.maintenance import backups
from app.core.tenant_context import apply_tenant_rls, apply_bypass_rls
from typing import Dict, List, Optional, Any
from pydantic import BaseModel, Field
from app.services.public_form_config import (
    DEFAULT_FIELDS, MAX_WEIGHT_TIERS, WEIGHT_PRICING_MODES, clean_weight_prices, form_config_with_meta,
    get_weight_tiers, normalize_form_config, uses_price_table, resolve_tier_inputs,
    clean_tier_examples, clean_tier_icon,
)
from app.services import form_video
from app.api.deps_features import check_feature

logger = logging.getLogger(__name__)

# Configuración → "Formulario y Pesos" es una característica del plan (sin flag = permitido).
FORM_FEATURE = check_feature("configuracion:formulario", default=True)

router = APIRouter()

router.include_router(backups.router, prefix="/backups", tags=["Backups"])

# ===== TABLE CONFIGURATION ENDPOINTS =====

@router.get("/table-config/{table_name}", response_model=schemas.TableConfigInDB)
def get_table_config(
    table_name: str,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    admin: models.User = Depends(check_permission("configuracion", "view"))
):
    """Get column configuration for a specific table"""
    config = db.query(models.TableConfiguration).filter(
        models.TableConfiguration.tenant_id == tenant_id,
        models.TableConfiguration.table_name == table_name
    ).first()
    
    if not config:
        raise HTTPException(status_code=404, detail="Configuration not found")
    
    return config

@router.post("/table-config", response_model=schemas.TableConfigInDB)
def create_or_update_table_config(
    config_in: schemas.TableConfigCreate,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    admin: models.User = Depends(check_permission("configuracion", "view"))
):
    """Create or update table column configuration"""
    existing = db.query(models.TableConfiguration).filter(
        models.TableConfiguration.tenant_id == tenant_id,
        models.TableConfiguration.table_name == config_in.table_name
    ).first()
    
    if existing:
        existing.columns_config = config_in.columns_config
        db.commit()
        apply_bypass_rls(db)
        db.refresh(existing)
        apply_tenant_rls(db, tenant_id)
        return existing
    else:
        new_config = models.TableConfiguration(
            tenant_id=tenant_id,
            table_name=config_in.table_name,
            columns_config=config_in.columns_config
        )
        db.add(new_config)
        db.commit()
        apply_bypass_rls(db)
        db.refresh(new_config)
        apply_tenant_rls(db, tenant_id)
        return new_config

# ===== WEIGHT PRICING ENDPOINTS =====
# Tramos "hasta X kg" (máx. MAX_WEIGHT_TIERS). Los usa el recargo por peso de
# las órdenes internas y el selector de tamaño del formulario/catálogo público.

@router.get("/weight-pricing", response_model=List[schemas.WeightPricingInDB])
def get_weight_pricing_rules(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(auth.get_current_user)  # Lo consumen los formularios de orden de varios roles
):
    """Tramos de peso ordenados por límite superior (el abierto al final)."""
    return get_weight_tiers(db, tenant_id)

@router.put("/weight-pricing", response_model=List[schemas.WeightPricingInDB])
def replace_weight_pricing_rules(
    payload: schemas.WeightPricingReplace,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    admin: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    """Guarda la tabla completa de tramos.

    Cada tramo trae su rango "desde – hasta" escrito por el crematorio (ej.
    0–4, 4,1–7). Ningún tramo puede empezar antes de que termine el anterior
    (sin solapes). Solo el último puede quedar abierto (max_weight = null →
    "X kg o más"). Si un tramo no trae min_weight se usa el máximo del
    anterior (clientes antiguos). Las filas existentes se reutilizan por
    posición para conservar sus IDs (borradores del formulario público).
    """
    tiers = payload.tiers
    resolved = resolve_tier_inputs(tiers)  # (tramo, min_weight)

    existing = get_weight_tiers(db, tenant_id)
    for idx, (t, min_w) in enumerate(resolved):
        row = existing[idx] if idx < len(existing) else models.WeightPricing(tenant_id=tenant_id)
        row.label = (t.label or "").strip() or None
        row.min_weight = min_w
        row.max_weight = t.max_weight
        row.price = t.price
        row.icon_url = clean_tier_icon(t.icon_url)
        row.examples = clean_tier_examples(t.examples)
        if idx >= len(existing):
            db.add(row)
    for row in existing[len(tiers):]:
        db.delete(row)

    db.commit()
    apply_tenant_rls(db, tenant_id)
    return get_weight_tiers(db, tenant_id)


# ===== PRECIO POR PLAN Y PESO =====
# Modo "table" (form_config.weight_pricing_mode): cada plan tiene su precio por
# tramo en srv_plans.weight_prices. Celda vacía = precio base del plan.

class PlanWeightPricesRow(BaseModel):
    plan_id: int
    prices: Dict[str, Optional[float]] = Field(default_factory=dict)


class PlanWeightPricesUpdate(BaseModel):
    plans: List[PlanWeightPricesRow] = Field(default_factory=list)


def _plan_weight_prices_payload(db: Session, tenant_id: int) -> dict:
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    plans = db.query(models.Plan).filter(models.Plan.tenant_id == tenant_id).order_by(
        models.Plan.sort_order.asc(), models.Plan.price.asc(), models.Plan.name.asc()
    ).all()
    tier_ids = {t.id for t in get_weight_tiers(db, tenant_id)}
    return {
        "mode": "table" if uses_price_table(tenant) else "surcharge",
        "plans": [
            {"plan_id": p.id, "name": p.name, "group_name": p.group_name, "price": p.price or 0, "is_active": bool(p.is_active),
             "prices": clean_weight_prices(p.weight_prices, tier_ids) or {}}
            for p in plans
        ],
    }


@router.get("/plan-weight-prices")
def get_plan_weight_prices(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(auth.get_current_user)  # lo usa el formulario de orden
):
    """Modo de precio por peso y la tabla plan × tramo."""
    return _plan_weight_prices_payload(db, tenant_id)


@router.put("/plan-weight-prices")
def update_plan_weight_prices(
    payload: PlanWeightPricesUpdate,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    admin: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    """Guarda los precios por tramo de los planes enviados (los demás no cambian)."""
    tier_ids = {t.id for t in get_weight_tiers(db, tenant_id)}
    ids = [r.plan_id for r in payload.plans]
    plans = {p.id: p for p in db.query(models.Plan).filter(
        models.Plan.tenant_id == tenant_id, models.Plan.id.in_(ids or [0])
    ).all()}
    for row in payload.plans:
        plan = plans.get(row.plan_id)
        if not plan:
            raise HTTPException(status_code=404, detail="Plan no encontrado")
        plan.weight_prices = clean_weight_prices(row.prices, tier_ids)
    db.commit()
    apply_tenant_rls(db, tenant_id)
    return _plan_weight_prices_payload(db, tenant_id)


# ===== PUBLIC FORM CONFIGURATION =====

class FormFieldSetting(BaseModel):
    visible: bool = True
    required: bool = False

class FormConfigUpdate(BaseModel):
    phases: Dict[str, bool] = Field(default_factory=dict)
    fields: Dict[str, FormFieldSetting] = Field(default_factory=dict)
    show_weight_prices: bool = False
    show_service_prices: bool = False
    show_plan_request_button: bool = True  # catálogo de planes: botón «Solicitar este plan»
    weight_pricing_mode: str = "surcharge"  # "surcharge" (recargo por tramo) | "table" (precio por plan y peso)
    price_list_id: Optional[int] = None  # tabla de precios (rangos de peso) del formulario; None = General
    memories: Dict[str, bool] = Field(default_factory=dict)
    delivery_notice: Optional[str] = None
    family_notice: Optional[str] = None  # «Ten en cuenta» (horarios, entrega…)
    welcome_modal: Optional[Dict[str, Any]] = None
    custom_forms: Optional[List[Dict[str, Any]]] = None

@router.get("/form-templates")
def get_form_templates(
    db: Session = Depends(get_db),
    _: models.User = Depends(check_permission("configuracion", "view"))
):
    """Plantillas activas de Vinzer para crear un formulario personalizado (services/form_templates.py)."""
    from app.services import form_templates
    return {"templates": form_templates.active(db)}


@router.get("/form-background")
def get_form_background(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(check_permission("configuracion", "view"))
):
    """Fondos que el crematorio puede elegir para su formulario y lo elegido (services/form_backgrounds.py)."""
    from app.services import form_backgrounds as fb
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    ok = fb.allowed(tenant)
    return {
        "allowed": ok,
        "backgrounds": [{**fb.public_out(b), "name": b["name"], "exclusive": b["tenant_id"] is not None}
                        for b in fb.available(db, tenant)] if ok else [],
        "choices": fb.choices(tenant),
    }


@router.put("/form-background")
def update_form_background(
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    """{"main": id|null, "forms": {form_id: id|"sky"|null}}; null/"sky" = cielo animado."""
    from app.services import form_backgrounds as fb
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    return {"choices": fb.set_choices(db, tenant, payload)}


@router.get("/garden")
def get_garden(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(check_permission("configuracion", "view"))
):
    """Jardín Vinzer: si el plan lo incluye y si el crematorio aceptó aparecer."""
    from app.services import garden
    return garden.tenant_status(db, tenant_id)


@router.put("/garden")
def update_garden(
    payload: Dict[str, bool],
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(get_current_admin)
):
    """{accepted: bool}. Solo el administrador del crematorio."""
    from app.services import garden
    return garden.set_accepted(db, tenant_id, bool(payload.get("accepted")))


@router.get("/process-guide")
def get_process_guide(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(check_permission("configuracion", "view"))
):
    """Guía «Proceso de cremación» del crematorio + la imagen predeterminada de Vinzer."""
    from app.services import process_guide as pg
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    return pg.tenant_status(db, tenant)


@router.put("/process-guide")
def update_process_guide(
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    """{enabled, source: default|own, title, intro} (claves ausentes = sin cambio)."""
    from app.services import process_guide as pg
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    return pg.save_tenant(db, tenant, payload or {})


@router.post("/process-guide/image")
def upload_process_guide_image(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    """Imagen propia del proceso (2:3, 1:1 o 16:9): WebP para la web + JPG para el correo."""
    from app.services import process_guide as pg
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    return pg.set_tenant_image(db, tenant, file.file.read(pg.MAX_UPLOAD + 1))


@router.delete("/process-guide/image")
def delete_process_guide_image(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    """Quita la imagen propia: vuelve a la predeterminada de Vinzer."""
    from app.services import process_guide as pg
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    return pg.remove_tenant_image(db, tenant)


@router.get("/catalog-hero")
def get_catalog_hero(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(check_permission("configuracion", "view"))
):
    """Textos de la portada del catálogo de planes (services/catalog_themes.py).
    `saved` = lo que escribió el crematorio (vacío = por defecto), `defaults` = los por defecto."""
    from app.services import catalog_themes as ct
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    allowed = ct.allowed(tenant)
    current = ct.public_theme(db, tenant)
    return {"allowed": allowed, "has_theme": current is not None,
            # Temas que puede elegir (activos, globales o exclusivos suyos); "" / null = predeterminado
            "theme_id": current["id"] if current else None,
            "themes": [{"id": t["id"], "name": t["name"], "layout": t["layout"],
                        "landscape_url": t["landscape_url"] or t["portrait_url"]}
                       for t in ct.available(db, tenant)] if allowed else [],
            "saved": ct.clean_hero(tenant.catalog_hero), "defaults": ct.defaults(tenant),
            "limits": ct.limits()}


@router.put("/catalog-theme")
def update_catalog_theme(
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(check_permission("configuracion", "edit"))
):
    """El crematorio elige el tema de su catálogo de planes: {"theme_id": id | null} (null = predeterminado)."""
    from app.services import catalog_themes as ct
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    if not ct.allowed(tenant):
        raise HTTPException(status_code=403, detail="Tu plan no incluye el diseño del catálogo")
    return {"theme_id": ct.assign(db, tenant, payload.get("theme_id"))}


@router.put("/catalog-hero")
def update_catalog_hero(
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(check_permission("configuracion", "edit"))
):
    """{"title", "subtitle", "badges": [{icon, title, text} x4]}; vacío = texto por defecto."""
    from app.services import catalog_themes as ct
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    return {"saved": ct.save_hero(db, tenant, payload)}


@router.get("/form-config")
def get_form_config(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    admin: models.User = Depends(check_permission("configuracion", "view"))
):
    """Campos configurables del formulario público con su estado actual."""
    from app.services.official_links import official_form_preset
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    return {
        **form_config_with_meta(tenant.form_config),
        "video_allowed": form_video.tenant_can_use_form_video(tenant),
        "official_form": official_form_preset(tenant),
    }

@router.put("/form-config")
def update_form_config(
    payload: FormConfigUpdate,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    admin: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    if payload.weight_pricing_mode not in WEIGHT_PRICING_MODES:
        raise HTTPException(status_code=400, detail="Modo de precio por peso inválido")
    unknown = set(payload.fields) - set(DEFAULT_FIELDS)
    if unknown:
        raise HTTPException(status_code=400, detail=f"Campos desconocidos: {', '.join(sorted(unknown))}")

    # Se guarda normalizado (obligatorio implica visible); claves ausentes = defecto.
    old_cfg = normalize_form_config(tenant.form_config)
    new_cfg = normalize_form_config({
        "phases": payload.phases,
        "fields": {k: v.model_dump() for k, v in payload.fields.items()},
        "show_weight_prices": payload.show_weight_prices,
        "show_service_prices": payload.show_service_prices,
        "show_plan_request_button": payload.show_plan_request_button,
        "weight_pricing_mode": payload.weight_pricing_mode,
        "price_list_id": payload.price_list_id,
        "memories": payload.memories,
        "delivery_notice": payload.delivery_notice,
        "family_notice": payload.family_notice,
        "welcome_modal": payload.welcome_modal,
        "custom_forms": payload.custom_forms,
    })
    # Tablas de precios elegidas: deben ser de este crematorio
    wanted = {new_cfg["price_list_id"], *(cf.get("price_list_id") for cf in new_cfg["custom_forms"])} - {None}
    if wanted:
        own = {pid for (pid,) in db.query(models.PriceList.id).filter(
            models.PriceList.tenant_id == tenant_id, models.PriceList.id.in_(wanted)).all()}
        if wanted - own:
            raise HTTPException(status_code=400, detail="Tabla de precios no encontrada")
    # El fondo del formulario se guarda aparte (PUT /form-background): se conserva
    new_cfg["backgrounds"] = old_cfg.get("backgrounds") or {"main": None}
    # La guía «Proceso de cremación» también se guarda aparte (PUT /process-guide)
    new_cfg["process_guide"] = old_cfg.get("process_guide")
    # Videos nuevos: plan PRO/ULTRA y duración comprobada; los subidos que ya no se usan se borran.
    unused_keys = form_video.validate_new_config(tenant, old_cfg, new_cfg)
    tenant.form_config = new_cfg
    db.commit()
    if unused_keys:
        from app.utils.r2 import delete_file_from_r2
        from app.core.config import settings
        for key in unused_keys:
            delete_file_from_r2(settings.R2_BUCKET_NAME, key)
    return {**form_config_with_meta(tenant.form_config), "video_allowed": form_video.tenant_can_use_form_video(tenant)}


@router.get("/transport")
def get_transport_config(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: models.User = Depends(auth.get_current_user)  # La usan también los formularios de orden
):
    """Cobro de traslado por comuna (zonas). app/services/transport.py"""
    from app.services import transport
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    return {**transport.config_of(tenant), "default_message": transport.DEFAULT_MESSAGE,
            "region": tenant.region, "country": tenant.country or "Chile"}


@router.put("/transport")
def update_transport_config(
    payload: Dict[str, Any],
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    admin: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    """Guarda las zonas de traslado. Una comuna solo puede estar en una zona."""
    from app.services import transport
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    try:
        cfg = transport.clean_config(payload)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    tenant.transport_config = cfg
    db.commit()
    return {**cfg, "default_message": transport.DEFAULT_MESSAGE}


class FormVideoLink(BaseModel):
    url: str = Field(..., max_length=500)


@router.post("/form-video/link")
def check_form_video_link(
    payload: FormVideoLink,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    admin: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    """Valida un enlace de Vimeo / Cloudflare Stream (≤ 30 s). No guarda nada."""
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    form_video.require_form_video_plan(tenant)
    return form_video.check_link(payload.url)


TIER_ICON_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
TIER_ICON_MAX = 2 * 1024 * 1024


@router.post("/weight-icon")
def upload_weight_tier_icon(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    admin: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    """Sube el ícono de un rango de peso (tarjetas de tamaño del catálogo). Devuelve su URL;
    se guarda en el rango al guardar los rangos (General o tabla de precios)."""
    from app.api.internal.common.media_service import MediaService
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in TIER_ICON_EXTS:
        raise HTTPException(status_code=400, detail="Formato no admitido. Usa PNG, JPG o WebP.")
    content = file.file.read(TIER_ICON_MAX + 1)
    if len(content) > TIER_ICON_MAX:
        raise HTTPException(status_code=400, detail="La imagen supera 2 MB.")
    tmp = os.path.join(tempfile.gettempdir(), f"tiericon_{uuid.uuid4().hex}{ext}")
    try:
        with open(tmp, "wb") as out:
            out.write(content)
        item = MediaService.upload_media(
            db=db, local_path=tmp, media_type="image", category="tamanos", ratio="original",
            description="Ícono de rango de peso", alt_text="Ícono de tamaño",
            processing_mode="optimized", custom_prefix="tamano", tenant_id=tenant_id,
        )
        return {"url": item.url}
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("weight-icon upload failed")
        raise HTTPException(status_code=500, detail=f"No se pudo procesar la imagen: {e}")
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


@router.post("/form-video")
def upload_form_video(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    admin: models.User = Depends(check_permission("configuracion", "edit")),
    _f: bool = Depends(FORM_FEATURE)
):
    """Sube el video de bienvenida (≤ 30 s). Se llama al guardar la configuración;
    queda en R2 y se referencia desde form_config en el mismo guardado."""
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    form_video.require_form_video_plan(tenant)
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in {".mp4", ".mov", ".webm", ".m4v"}:
        raise HTTPException(status_code=400, detail="Formato no admitido. Usa MP4, MOV o WebM.")
    tmp = os.path.join(tempfile.gettempdir(), f"formvideo_in_{uuid.uuid4().hex}{ext}")
    try:
        size = 0
        with open(tmp, "wb") as out:
            while chunk := file.file.read(1024 * 1024):
                size += len(chunk)
                if size > form_video.MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="El video pesa más de 80 MB.")
                out.write(chunk)
        return form_video.process_upload(tmp, tenant_id)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Error procesando video de bienvenida (tenant %s)", tenant_id)
        raise HTTPException(status_code=500, detail="No se pudo procesar el video.")
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
