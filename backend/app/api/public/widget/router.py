"""
Endpoints públicos para el Motor de Widgets Embebibles.

Seguridad:
  - La petición debe traer una API key (query param `api_key` o header `X-API-Key`).
  - La clave se resuelve bajo bypass RLS (es única globalmente) y luego se fija
    el tenant de la clave para TODAS las consultas siguientes (aislamiento).
  - Validación de Origin ESTRICTA: el host del header Origin/Referer debe estar
    en `allowed_domains`. Sin dominios autorizados, se deniega.
  - Se devuelve `Access-Control-Allow-Origin` con el origin validado para que el
    navegador permita leer la respuesta desde el sitio del cliente.

Nota: el widget consume estos endpoints con un GET simple + query param (sin
headers personalizados) para evitar el preflight CORS.
"""
import hashlib
import json
from typing import Optional
from urllib.parse import quote, urlparse

from fastapi import APIRouter, Depends, HTTPException, Request, Response, Query, Header
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload, selectinload

from app.database import get_db
from app import models
from app.core.config import settings
from app.utils import tz
from app.utils.r2 import normalize_image_url
from app.core.client_ip import get_client_ip
from app.core.rate_limiter import limiter
from app.core.tenant_context import apply_bypass_rls, apply_tenant_rls
from app.api.internal.integrations.models import TenantApiKey
from app.api.internal.integrations.services import tenant_can_use_widget, tenant_can_use_form_embed
from app.services.family_notices import _tracking_base
from app.services.memorial_notifications import _memorial_base_url, slugify
from app.services.public_form_config import get_weight_tiers, uses_price_table

router = APIRouter()

# Segundos entre actualizaciones de last_used_at: evita un UPDATE+commit por
# request en el hot path (el dato es informativo, no necesita precisión).
LAST_USED_THROTTLE_SECONDS = 300

# TTL del catálogo en el navegador. Corto para que un plan o producto nuevo se
# vea en ~1 min con F5; después el navegador revalida con ETag (304 sin cuerpo).
CATALOG_MAX_AGE_SECONDS = 60

# Límites: por visitante (clave + IP) y un tope por sitio (clave). Antes el límite
# era solo por clave: todos los visitantes de la web del crematorio compartían
# 60/min y un sitio con tráfico se quedaba sin catálogo.
VISITOR_LIMIT = "60/minute"
SITE_LIMIT = "1200/minute"
TRACKING_VISITOR_LIMIT = "15/minute"
TRACKING_SITE_LIMIT = "300/minute"

_MESES_CORTOS = (
    "Ene", "Feb", "Mar", "Abr", "May", "Jun",
    "Jul", "Ago", "Sep", "Oct", "Nov", "Dic",
)


def _request_key(request: Request) -> str:
    return (request.headers.get("x-api-key") or request.query_params.get("api_key") or "").strip()[:80]


def _widget_rate_key(request: Request) -> str:
    """Límite por visitante: clave + IP (un visitante no agota el cupo del sitio)."""
    key = _request_key(request)
    ip = get_client_ip(request)
    return f"widget:{key}:{ip}" if key else ip


def _widget_site_key(request: Request) -> str:
    """Tope por sitio (clave): frena a quien use la clave pública desde muchas IP."""
    key = _request_key(request)
    return f"widgetsite:{key}" if key else get_client_ip(request)


def _domain_variants(host: str) -> set[str]:
    """«mi-crematorio.cl» y «www.mi-crematorio.cl» son el mismo sitio."""
    host = (host or "").lower()
    if not host:
        return set()
    bare = host[4:] if host.startswith("www.") else host
    return {bare, f"www.{bare}"}


def allowed_hosts(domains) -> set[str]:
    out: set[str] = set()
    for d in domains or []:
        out |= _domain_variants(str(d))
    return out


def _host_from_origin(origin: Optional[str]) -> Optional[str]:
    if not origin:
        return None
    value = origin.strip().lower()
    if "://" not in value:
        value = "//" + value
    parsed = urlparse(value)
    host = (parsed.netloc or parsed.path).split("@")[-1].split(":")[0].strip("/")
    return host or None


def _public_image_url(request: Request, raw_url: Optional[str]) -> Optional[str]:
    """Garantiza URL absoluta para imágenes consumidas desde sitios externos."""
    if not raw_url or not isinstance(raw_url, str):
        return None
    norm = normalize_image_url(raw_url.strip())
    if not norm:
        return None
    if norm.startswith(("http://", "https://")):
        return norm
    base = str(request.base_url).rstrip("/")
    path = norm if norm.startswith("/") else f"/{norm}"
    return f"{base}{path}"


def _format_death_date(death_date, precision: Optional[str] = "day") -> tuple[Optional[str], Optional[str]]:
    """Formatea la fecha de fallecimiento según precisión ('day', 'month', 'year').
    Retorna (texto_legible, iso_parcial) o (None, None) si no tiene fecha."""
    if not death_date:
        return None, None
    try:
        prec = (precision or "day").strip().lower()
        year = death_date.year
        month = death_date.month
        day = death_date.day
        mes_txt = _MESES_CORTOS[month - 1] if 1 <= month <= 12 else ""
        if prec == "year":
            return f"{year:04d}", f"{year:04d}"
        if prec == "month":
            return f"{mes_txt} {year:04d}", f"{year:04d}-{month:02d}"
        return f"{day:02d} {mes_txt} {year:04d}", f"{year:04d}-{month:02d}-{day:02d}"
    except Exception:
        return None, None


def _frontend_root_url() -> str:
    parsed = urlparse(settings.FRONTEND_URL)
    host = parsed.netloc[4:] if parsed.netloc.startswith("www.") else parsed.netloc
    return f"{parsed.scheme or 'https'}://{host}".rstrip("/")


def validate_widget_key(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    api_key: Optional[str] = Query(None),
    x_api_key: Optional[str] = Header(None, alias="X-API-Key"),
) -> TenantApiKey:
    """
    Valida API key + Origin y deja la sesión fijada al tenant de la clave.
    Devuelve el objeto TenantApiKey (ya con tenant RLS aplicada).
    """
    key_value = (x_api_key or api_key or "").strip()
    if not key_value:
        raise HTTPException(status_code=401, detail="Falta la API key.")

    # 1. Búsqueda global de la clave (única) bajo bypass RLS.
    apply_bypass_rls(db)
    key = (
        db.query(TenantApiKey)
        .filter(TenantApiKey.api_key == key_value, TenantApiKey.is_active.is_(True))
        .first()
    )
    if not key:
        raise HTTPException(status_code=401, detail="API key inválida o inactiva.")

    # 1b. Gating por plan en runtime: si el tenant baja de PRO/ULTRA (o vence
    #     su demo), sus claves dejan de funcionar aunque sigan activas.
    if not tenant_can_use_widget(key.tenant):
        raise HTTPException(status_code=403, detail="El plan del crematorio no incluye el widget.")
    # Crematorio suspendido o inactivo: su widget deja de publicar datos.
    if key.tenant.status in (models.TenantStatus.inactive, models.TenantStatus.suspended):
        raise HTTPException(status_code=403, detail="Crematorio no disponible.")

    # 2. Validación de Origin contra la whitelist del tenant.
    #    - Si la petición trae Origin/Referer (navegador embebiendo el widget),
    #      DEBE estar en la whitelist: protege contra incrustación no autorizada.
    #    - Si NO trae Origin (navegación directa, curl, server-to-server), se
    #      permite: no es un escenario de incrustación y el Origin no es
    #      verificable fuera del navegador.
    allowed = allowed_hosts(key.allowed_domains)
    if not allowed:
        # Una clave sin dominios queda inactiva para cualquier cliente
        # (también curl / server-to-server), no solo para navegadores.
        raise HTTPException(status_code=403, detail="API key sin dominios autorizados.")
    origin_header = request.headers.get("origin")
    origin_host = _host_from_origin(origin_header) or _host_from_origin(
        request.headers.get("referer")
    )

    is_dev_local_origin = (
        not settings.IS_PRODUCTION
        and (
            origin_header == "null"
            or origin_host in ("null", "localhost", "127.0.0.1")
            or (origin_host and origin_host.endswith(".lvh.me"))
        )
    )

    if origin_host:
        if origin_host not in allowed and not is_dev_local_origin:
            raise HTTPException(status_code=403, detail="Origen no autorizado para esta API key.")
        # Cabeceras CORS para el origin validado (permite leer la respuesta).
        if origin_header:
            response.headers["Access-Control-Allow-Origin"] = origin_header
            response.headers["Vary"] = "Origin"
    elif is_dev_local_origin and origin_header:
        response.headers["Access-Control-Allow-Origin"] = origin_header
        response.headers["Vary"] = "Origin"

    # 4. Marcar uso (best-effort, con throttle para no escribir en cada request)
    #    y fijar tenant para consultas siguientes.
    now = tz.get_now()
    if not key.last_used_at or (now - key.last_used_at).total_seconds() > LAST_USED_THROTTLE_SECONDS:
        key.last_used_at = now
        db.commit()
    apply_tenant_rls(db, key.tenant_id)
    return key


def _catalog_response(request: Request, response: Response, payload: dict):
    """Aplica Cache-Control + ETag. Devuelve 304 si el cliente ya tiene la versión."""
    etag = '"' + hashlib.md5(
        json.dumps(payload, sort_keys=True, default=str).encode()
    ).hexdigest() + '"'
    response.headers["Cache-Control"] = f"public, max-age={CATALOG_MAX_AGE_SECONDS}"
    response.headers["ETag"] = etag
    if request.headers.get("if-none-match") == etag:
        # Conservar cabeceras ya fijadas (CORS del origin validado + caché).
        return Response(status_code=304, headers=dict(response.headers))
    return payload


def _plans_scope(db: Session, tenant):
    """Planes que muestra el widget = los del catálogo de planes OFICIAL del crematorio
    (sus grupos y su tabla de precios). Sin enlace oficial: todos los activos con la General."""
    from app.services import official_links
    from app.services.price_lists import effective_for_token
    tok = official_links._valid_token(db, tenant.id, official_links._config(tenant)["plans_token_id"], "plans")
    if tok is None:
        return None, None
    return (tok.plan_groups or None), effective_for_token(db, tok)


def _plan_from_price(db: Session, tenant, plan, price_list, tiers) -> tuple[Optional[float], bool]:
    """(precio «desde», varía según tamaño). Tabla por plan y peso: el menor precio de los
    tramos (celda vacía = precio base). Recargo por tramo: base + el menor recargo."""
    from app.services.price_lists import plan_weight_prices
    base = float(plan.price or 0)
    if not tiers:
        return base, False
    if uses_price_table(tenant) or price_list is not None:
        wp = plan_weight_prices(price_list, plan)
        values = []
        for t in tiers:
            v = wp.get(str(t.id))
            try:
                values.append(float(v) if v not in (None, "") else base)
            except (TypeError, ValueError):
                values.append(base)
    else:
        values = [base + float(t.price or 0) for t in tiers]
    return min(values), len(set(values)) > 1


def _serialize_catalog(db: Session, tenant_id: int, request: Optional[Request] = None) -> dict:
    """Catálogo público del crematorio con las mismas reglas que el catálogo y el formulario:
    servicios visibles en el formulario, «precio a cotizar», productos con descuento /
    «a pedido» / agotado / etiqueta, planes del catálogo oficial con su precio «desde».
    Las claves antiguas (id, nombre, descripcion, precio, imagen, servicios) se mantienen:
    hay sitios que leen este JSON directamente."""
    from app.services import official_links
    from app.services.official_links import official_form_preset
    from app.services.plan_groups import plan_matches
    from app.services.plan_features import show_vinzer_brand

    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    img = (lambda u: _public_image_url(request, u)) if request else normalize_image_url

    services = (
        db.query(models.Service)
        .filter(models.Service.tenant_id == tenant_id, models.Service.is_active.is_(True),
                models.Service.show_in_form.isnot(False))
        .order_by(models.Service.name.asc())
        .all()
    )
    products = (
        db.query(models.Product)
        .filter(models.Product.tenant_id == tenant_id, models.Product.is_active.is_(True))
        .order_by(models.Product.name.asc())
        .all()
    )
    groups, price_list = _plans_scope(db, tenant) if tenant else (None, None)
    plans = (
        db.query(models.Plan)
        .options(selectinload(models.Plan.services), selectinload(models.Plan.products),
                 selectinload(models.Plan.plan_links))
        .filter(models.Plan.tenant_id == tenant_id, models.Plan.is_active.is_(True))
        .order_by(models.Plan.sort_order.asc(), models.Plan.price.asc(), models.Plan.name.asc())
        .all()
    )
    plans = [p for p in plans if plan_matches(p.group_name, groups)]
    tiers = get_weight_tiers(db, tenant_id, price_list.id if price_list else None) if tenant else []

    form_url = None
    if tenant and tenant.slug and tenant.public_token:
        form_url = f"{_frontend_root_url()}/{quote(tenant.slug)}/form?token={quote(tenant.public_token)}"
        preset = official_form_preset(tenant)
        if preset:
            form_url += f"&form={quote(preset)}"

    def service_row(s):
        on_request = bool(s.price_on_request)
        return {
            "id": s.id, "nombre": s.name, "descripcion": s.description,
            "precio": None if on_request else s.price,
            "precio_a_cotizar": on_request,
            "especial": bool(s.is_special),
            "nota": s.important_note if s.is_special else None,
            "imagen": img(s.image_url) if s.is_special and s.image_url else None,
        }

    def product_row(p):
        base = float(p.sale_price or 0)
        pct = float(getattr(p, "discount_percentage", 0) or 0)
        final = round(base * (1 - pct / 100)) if 0 < pct < 100 else base
        made = bool(p.made_to_order)
        return {
            "id": p.id, "nombre": p.name, "descripcion": p.description,
            "precio": final,
            "precio_original": base if final != base else None,
            "descuento": pct if final != base else None,
            "imagen": img(p.image_url),
            "etiqueta": (p.badge or "").strip() or None,
            "nota": p.note,
            "a_pedido": made,
            "disponible": made or int(p.stock or 0) > 0,
        }

    def plan_row(pl):
        price, varies = _plan_from_price(db, tenant, pl, price_list, tiers)
        optional = set(pl.optional_service_ids or [])
        return {
            "id": pl.id, "nombre": pl.name, "descripcion": pl.description,
            "precio": price,
            "desde": varies,
            "precio_texto": (pl.price_label or "").strip() or None,
            "destacado": bool(pl.is_featured),
            "nota": pl.important_note,
            "peso_maximo": pl.max_weight,
            "peso_minimo": pl.min_weight,
            "imagen": img(pl.image_url),
            "servicios": [s.name for s in (pl.services or []) if s.is_active and s.id not in optional],
            "productos": [pr.name for pr in (pl.products or []) if pr.is_active],
        }

    return {
        "tenant": {
            "name": tenant.name if tenant else None,
            "slug": tenant.slug if tenant else None,
            "phone": (tenant.phone or "").strip() or None if tenant else None,
            "form_url": form_url,
            "products_url": official_links.products_catalog_url(db, tenant) if tenant else None,
            "show_vinzer_brand": bool(show_vinzer_brand(tenant)) if tenant else False,
        },
        "services": [service_row(s) for s in services],
        "products": [product_row(p) for p in products],
        "plans": [plan_row(pl) for pl in plans],
    }


@router.get("/products-services")
@limiter.limit(SITE_LIMIT, key_func=_widget_site_key)
@limiter.limit(VISITOR_LIMIT, key_func=_widget_rate_key)
def get_products_services(
    request: Request,
    response: Response,
    key: TenantApiKey = Depends(validate_widget_key),
    db: Session = Depends(get_db),
):
    """Lista productos, servicios y planes ACTIVOS del tenant (estructura plana)."""
    return _catalog_response(request, response, _serialize_catalog(db, key.tenant_id, request))


@router.get("/catalog")
@limiter.limit(SITE_LIMIT, key_func=_widget_site_key)
@limiter.limit(VISITOR_LIMIT, key_func=_widget_rate_key)
def get_catalog_grouped(
    request: Request,
    response: Response,
    key: TenantApiKey = Depends(validate_widget_key),
    db: Session = Depends(get_db),
):
    """
    Catálogo activo del tenant ORGANIZADO EN GRUPOS (planes, servicios, productos).
    Pensado para iterar fácilmente: cada grupo trae tipo, título, total e items.
    """
    data = _serialize_catalog(db, key.tenant_id, request)
    grupos = [
        {"tipo": "planes", "titulo": "Planes", "total": len(data["plans"]), "items": data["plans"]},
        {"tipo": "servicios", "titulo": "Servicios", "total": len(data["services"]), "items": data["services"]},
        {"tipo": "productos", "titulo": "Productos", "total": len(data["products"]), "items": data["products"]},
    ]
    payload = {
        "tenant": data["tenant"],
        "total": len(data["plans"]) + len(data["services"]) + len(data["products"]),
        "grupos": grupos,
    }
    return _catalog_response(request, response, payload)


def _serialize_recent_pets(
    db: Session,
    tenant_id: int,
    limit: int = 8,
    request: Optional[Request] = None,
) -> dict:
    """Últimas mascotas del tenant para el widget En Memoria (solo con autorización de fotos)."""
    from app.services.plan_features import show_vinzer_brand
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()

    # Solo mascotas cuya familia autorizó usar sus fotos (crm_pets.photo_consent = true,
    # la misma regla del Collage). Sin respuesta (NULL) o «no» = no se publican.
    pets = (
        db.query(models.Pet)
        .filter(models.Pet.tenant_id == tenant_id, models.Pet.photo_consent.is_(True))
        .order_by(models.Pet.created_at.desc(), models.Pet.id.desc())
        .limit(limit)
        .all()
    )

    pet_ids = [p.id for p in pets]

    # Buscar memoriales públicos activos asociados a estas mascotas (opcional)
    memorials_by_pet: dict[int, models.Memorial] = {}
    if pet_ids:
        memorials = (
            db.query(models.Memorial)
            .filter(
                models.Memorial.id_tenant == tenant_id,
                models.Memorial.id_mascota.in_(pet_ids),
                models.Memorial.status == models.MemorialStatus.active,
                models.Memorial.es_privado.is_(False),
            )
            .all()
        )
        for m in memorials:
            memorials_by_pet[m.id_mascota] = m

    items = []
    mem_base = _memorial_base_url()
    tenant_slug = slugify(tenant.slug or tenant.name or "memorial") if tenant else "memorial"

    for p in pets:
        raw_img = p.image_url
        if not raw_img and isinstance(p.images, list) and p.images:
            raw_img = next((i for i in p.images if isinstance(i, str) and i.strip()), None)

        mem = memorials_by_pet.get(p.id)
        if not raw_img and mem:
            raw_img = mem.main_image_url or (mem.lista_imagenes[0] if isinstance(mem.lista_imagenes, list) and mem.lista_imagenes else None)

        death_label, death_iso = _format_death_date(p.death_date, getattr(p, "death_date_precision", "day"))

        mem_url = None
        if mem and mem.id_recuerdo:
            pet_slug = slugify(p.name or "mascota")
            mem_url = (f"{mem_base}/{tenant_slug}/{pet_slug}-{mem.short_code}" if getattr(mem, "short_code", None)
                       else f"{mem_base}/memorials/v/{tenant_slug}/{pet_slug}/{mem.id_recuerdo}")

        raw_breed = (p.breed or "").strip()
        clean_breed = None if not raw_breed or raw_breed.upper() == "N/A" else raw_breed

        items.append({
            "id": p.id,
            "nombre": (p.name or "Mascota").strip(),
            "especie": (p.species or "").strip() or None,
            "raza": clean_breed,
            "imagen": _public_image_url(request, raw_img) if request else normalize_image_url(raw_img),
            "fecha_fallecimiento": death_label,
            "fecha_fallecimiento_iso": death_iso,
            "memorial_url": mem_url,
        })

    return {
        "tenant": {
            "name": tenant.name if tenant else None,
            "slug": tenant.slug if tenant else None,
        },
        "show_vinzer_brand": bool(show_vinzer_brand(tenant)) if tenant else False,
        "total": len(items),
        "mascotas": items,
    }


@router.get("/recent-pets")
@limiter.limit(SITE_LIMIT, key_func=_widget_site_key)
@limiter.limit(VISITOR_LIMIT, key_func=_widget_rate_key)
def get_recent_pets(
    request: Request,
    response: Response,
    limit: int = Query(8, ge=1, le=24),
    key: TenantApiKey = Depends(validate_widget_key),
    db: Session = Depends(get_db),
):
    """
    Últimas mascotas registradas del crematorio con foto, nombre y fecha de
    fallecimiento (si está disponible). No expone datos personales del tutor.
    """
    payload = _serialize_recent_pets(db, key.tenant_id, limit, request)
    return _catalog_response(request, response, payload)


@router.get("/form-embed/config")
@limiter.limit(SITE_LIMIT, key_func=_widget_site_key)
@limiter.limit(VISITOR_LIMIT, key_func=_widget_rate_key)
def get_form_embed_config(
    request: Request,
    key: TenantApiKey = Depends(validate_widget_key),
):
    """
    Configuración del formulario incrustable (iframe). La consume el middleware
    de Next (server-side) para resolver el tenant de la clave y armar el header
    `Content-Security-Policy: frame-ancestors` con los dominios autorizados.
    Exclusivo del plan ULTRA.
    """
    if not tenant_can_use_form_embed(key.tenant):
        raise HTTPException(status_code=403, detail="El formulario incrustable está disponible solo en el plan ULTRA.")
    from app.services.official_links import official_form_preset

    return {
        "tenant_slug": key.tenant.slug,
        # Con y sin «www.»: el iframe carga en ambas versiones del sitio.
        "allowed_domains": sorted(allowed_hosts(key.allowed_domains)),
        # Formulario oficial (Configuración → Enlaces oficiales); None = el principal.
        "form": official_form_preset(key.tenant),
    }


@router.get("/tracking/{tracking_code}")
@limiter.limit(TRACKING_SITE_LIMIT, key_func=_widget_site_key)
@limiter.limit(TRACKING_VISITOR_LIMIT, key_func=_widget_rate_key)
def get_tracking_stub(
    request: Request,
    tracking_code: str,
    key: TenantApiKey = Depends(validate_widget_key),
    db: Session = Depends(get_db),
):
    """
    Seguimiento enriquecido para el widget embebible. Busca la orden o solicitud
    por código dentro del tenant de la API key y devuelve estado, etapa real del
    flujo, progreso, foto de la mascota y enlace directo al portal ceremonial.
    """
    data = tracking_payload(db, key.tenant_id, tracking_code, request)
    if data is None:
        raise HTTPException(status_code=404, detail="No se encontró un seguimiento con ese código.")
    return data


def tracking_payload(db: Session, tenant_id: int, tracking_code: str, request: Optional[Request] = None) -> Optional[dict]:
    """Datos del seguimiento de una orden o registro del crematorio (None = no existe).
    Lo usan el widget público y la vista previa del SuperAdmin."""
    code = (tracking_code or "").strip()
    if not code:
        return None

    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    steps = (
        db.query(models.WorkflowStep)
        .filter(models.WorkflowStep.tenant_id == tenant_id, models.WorkflowStep.is_active.is_(True))
        .order_by(models.WorkflowStep.order_index)
        .all()
    )
    total_steps = len(steps)

    cremation = (
        db.query(models.Cremation)
        .outerjoin(
            models.CremationDetails,
            models.Cremation.id == models.CremationDetails.cremation_id,
        )
        .options(
            joinedload(models.Cremation.technical),
            joinedload(models.Cremation.evidence),
            joinedload(models.Cremation.details),
            joinedload(models.Cremation.pet),
        )
        .filter(
            models.Cremation.tenant_id == tenant_id,
            or_(
                models.Cremation.verification_code == code,
                models.CremationDetails.tracking_token == code,
            ),
        )
        .first()
    )

    if cremation:
        pet = cremation.pet
        pet_name = (pet.name if pet and pet.name else "Mascota").strip()
        pet_species = (pet.species if pet and pet.species else None)
        raw_img = (pet.image_url if pet else None)
        if not raw_img and pet and isinstance(pet.images, list) and pet.images:
            raw_img = next((i for i in pet.images if isinstance(i, str) and i.strip()), None)

        status_raw = (cremation.status or "").lower()
        is_finished = status_raw in ("delivered", "entregado", "completado")
        is_cancelled = status_raw in ("cancelado", "cancelled")
        current_step_id = cremation.technical.step_id if cremation.technical else None
        evidence_step_ids = {ev.step_id for ev in (cremation.evidence or [])}

        current_stage_name = "Recepción"
        completed_count = 0

        if total_steps > 0:
            current_idx = -1
            for idx, s in enumerate(steps):
                if s.id == current_step_id:
                    current_idx = idx
                    break

            if is_finished:
                completed_count = total_steps
                current_stage_name = steps[-1].name
            elif current_idx >= 0:
                completed_count = current_idx
                current_stage_name = steps[current_idx].name
            else:
                completed_count = sum(1 for s in steps if s.id in evidence_step_ids)
                current_stage_name = steps[min(completed_count, total_steps - 1)].name

        progress = 100 if is_finished else (round((completed_count / total_steps) * 100) if total_steps > 0 else 20)
        status_label = "Servicio Finalizado" if is_finished else "Acompañando el proceso"
        if is_cancelled:
            progress, status_label, current_stage_name = 0, "Servicio cancelado", None

        token_for_url = (
            cremation.verification_code
            or (cremation.details.tracking_token if cremation.details else None)
            or code
        )
        track_url = (
            f"{_tracking_base()}/{quote(tenant.slug)}/track/{quote(pet_name)}/{quote(token_for_url)}"
            if tenant and tenant.slug
            else None
        )

        return {
            "found": True,
            "codigo": code,
            "mascota": pet_name,
            "especie": pet_species,
            "imagen": _public_image_url(request, raw_img) if request else normalize_image_url(raw_img),
            "status": status_label,
            "etapa": current_stage_name,
            "progreso": progress,
            "pasos_completados": completed_count,
            "total_pasos": total_steps,
            "tracking_url": track_url,
        }

    # Fallback: Solicitud de formulario aún pendiente de aprobación
    submission = (
        db.query(models.FormSubmission)
        .filter(
            models.FormSubmission.tenant_id == tenant_id,
            models.FormSubmission.code == code,
            models.FormSubmission.status != "deleted",
        )
        .first()
    )
    if submission:
        pet_data = submission.pet_data or {}
        pet_name = (pet_data.get("name") or "Mascota").strip()
        pet_species = pet_data.get("type") or pet_data.get("species") or None
        raw_img = (
            submission.images[0]
            if isinstance(submission.images, list) and submission.images
            else None
        )
        first_stage = steps[0].name if steps else "Solicitud recibida"
        track_url = (
            f"{_tracking_base()}/{quote(tenant.slug)}/track/{quote(pet_name)}/{quote(code)}"
            if tenant and tenant.slug
            else None
        )
        return {
            "found": True,
            "codigo": code,
            "mascota": pet_name,
            "especie": pet_species,
            "imagen": _public_image_url(request, raw_img) if request else normalize_image_url(raw_img),
            "status": "Solicitud en recepción",
            "etapa": first_stage,
            "progreso": 10,
            "pasos_completados": 0,
            "total_pasos": total_steps,
            "tracking_url": track_url,
        }

    return None
