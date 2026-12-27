from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, status, Request
from sqlalchemy.orm import Session
from app.database import get_db
from app import models
from app.api.internal.partners.models import PartnerLinkV2 as PartnerLink
from app.api.internal.catalog.models import CatalogShareToken
import asyncio
import json
import logging
import os
from datetime import datetime, timedelta
from app.utils import tz
import re
import uuid
from app.api.internal.common.media_service import MediaService
from app.core.rate_limiter import limiter
from app.services.recaptcha import verify_recaptcha
from app.services.form_submission_notifications import failed_photos_text
from app.services.public_form_config import apply_form_config_to_submission, family_notice_for, normalize_form_config
from app.core.tenant_context import apply_tenant_rls, apply_bypass_rls
from app.utils.upload_validation import read_and_validate_image, enforce_max_files, MAX_PUBLIC_FORM_PHOTOS

logger = logging.getLogger(__name__)
from app.core.config import settings
from app.utils.sanitize import sanitize_email, validate_email_strict, format_title_case_name
from app.api.internal.integrations.models import TenantApiKey
from app.api.internal.integrations.services import tenant_can_use_form_embed

router = APIRouter()

@router.get("/verify-token")
def verify_token(token: str, tenant_slug: str, db: Session = Depends(get_db)):
    """Verifica si un token es válido y no ha expirado."""
    tenant = db.query(models.Tenant).filter(models.Tenant.slug == tenant_slug).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
        
    # Configurar tenant_id en la sesión para que RLS permita leer las tablas del inquilino
    apply_tenant_rls(db, tenant.id)

    temp_token = db.query(models.TemporaryFormToken).filter(
        models.TemporaryFormToken.token == token,
        models.TemporaryFormToken.tenant_id == tenant.id,
        models.TemporaryFormToken.is_active == True
    ).first()
    
    if not temp_token:
        # Check permanent public token
        if tenant.public_token == token:
            return {"valid": True, "expires_at": None, "expired": False}
        catalog_token = db.query(CatalogShareToken).filter(
            CatalogShareToken.token == token,
            CatalogShareToken.tenant_id == tenant.id,
            CatalogShareToken.is_active == True
        ).first()
        if catalog_token:
            now = tz.get_now()
            is_expired = bool(catalog_token.expires_at and now > catalog_token.expires_at)
            return {
                "valid": not is_expired,
                "expired": is_expired,
                "expires_at": catalog_token.expires_at,
                "message": "Enlace de catálogo expirado" if is_expired else "Token de catálogo válido"
            }
        return {"valid": False, "expired": True, "message": "Token inválido"}
        
    now = datetime.utcnow()
    is_expired = temp_token.expires_at <= now
    
    return {
        "valid": not is_expired,
        "expired": is_expired,
        "expires_at": temp_token.expires_at,
        "message": "Token expirado" if is_expired else "Token válido"
    }

@router.post("/extend-token")
@limiter.limit("5/minute")
def extend_token(request: Request, token: str, tenant_slug: str, db: Session = Depends(get_db)):
    """Extiende la vida de un token por 1 hora (solo si sigue vigente)."""
    tenant = db.query(models.Tenant).filter(models.Tenant.slug == tenant_slug).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")

    # Configurar tenant_id en la sesión para que RLS permita leer las tablas del inquilino
    apply_tenant_rls(db, tenant.id)

    temp_token = db.query(models.TemporaryFormToken).filter(
        models.TemporaryFormToken.token == token,
        models.TemporaryFormToken.tenant_id == tenant.id,
        models.TemporaryFormToken.is_active == True
    ).first()

    if not temp_token:
        raise HTTPException(status_code=404, detail="Token no encontrado o inactivo")

    # Respetar la expiración: no revivir tokens ya vencidos (debe solicitarse uno nuevo).
    if temp_token.expires_at <= datetime.utcnow():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El enlace ya expiró. Solicite un nuevo enlace a la empresa."
        )

    # Extender 1 hora desde ahora.
    new_expiration = tz.get_now() + timedelta(hours=1)
    temp_token.expires_at = new_expiration
    db.commit()
    
    return {
        "message": "Enlace extendido por 1 hora adicional",
        "expires_at": new_expiration
    }

PHOTO_ATTEMPTS = 3
PHOTO_RETRY_SECONDS = 0.7  # espera antes del 2.º intento; se duplica en el siguiente


async def _save_submission_photo(db: Session, tenant_id: int, submission_id: int, pet_name: str | None,
                                 content: bytes, ext: str, attempts: int) -> str | None:
    """Guarda una foto ya validada (la extensión viene del contenido real). None = no se pudo."""
    os.makedirs("temp_uploads", exist_ok=True)
    temp_path = os.path.join("temp_uploads", f"sub_{submission_id}_{uuid.uuid4().hex[:6]}.{ext}")
    try:
        with open(temp_path, "wb") as buffer:
            buffer.write(content)
        for attempt in range(1, attempts + 1):
            try:
                return MediaService.upload_media(
                    db=db, local_path=temp_path, media_type="image", category="submissions", ratio="original",
                    description=f"Evidencia de solicitud {submission_id}", alt_text=f"Mascota {pet_name}",
                    processing_mode="optimized", custom_prefix=f"sub_{submission_id}", tenant_id=tenant_id,
                ).url
            except Exception as e:
                logger.warning("Foto del registro %s: intento %s de %s falló: %s", submission_id, attempt, attempts, e)
                db.rollback()
                apply_tenant_rls(db, tenant_id)
                if attempt < attempts:
                    await asyncio.sleep(PHOTO_RETRY_SECONDS * 2 ** (attempt - 1))
        return None
    finally:
        if os.path.exists(temp_path):
            os.remove(temp_path)


@router.post("/submit-form")
@limiter.limit("5/minute")
async def submit_public_form(
    request: Request,  # Requerido por SlowAPI para el rate-limit por IP
    tenant_id: int = Form(...),
    owner_data: str = Form(...),
    pet_data: str = Form(...),
    selected_services: str = Form(default="[]"),
    token: str | None = Form(None),
    partner_id: int | None = Form(None),  # NEW: Optional partner ID
    widget_key: str | None = Form(None),  # Formulario incrustable (iframe, plan ULTRA)
    form_preset_id: str | None = Form(None),  # NEW: Optional custom form preset
    recaptcha_token: str = Form(default=""),
    files: list[UploadFile] = File(default=[]),
    db: Session = Depends(get_db)
):
    # 0. Anti-bot: verificar reCAPTCHA v3 (falla-cerrado salvo que no haya clave configurada)
    is_human = await verify_recaptcha(recaptcha_token)
    # Local/dev (lvh.me): el dominio no suele estar en la site key o el score sale bajo al
    # probar mucho; igual que contacto/leads, no bloquea fuera de producción.
    if not is_human and not settings.IS_PRODUCTION:
        logger.warning("reCAPTCHA del formulario falló (token %s); se permite en %s",
                       "vacío" if not recaptcha_token else "rechazado", settings.ENVIRONMENT)
        is_human = True
    if not is_human:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Verificación anti-bot fallida. Recargue la página e intente nuevamente."
        )

    # 0.1 Validar archivos ANTES de crear nada en BD: límite de cantidad +
    # tamaño + tipo real (magic bytes). Evita submissions huérfanas y abuso.
    enforce_max_files(files, MAX_PUBLIC_FORM_PHOTOS)
    validated_files = []
    for f in files:
        content, ext = await read_and_validate_image(f)
        validated_files.append((content, ext))

    # 1. Verify Tenant
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Empresa no encontrada")
    
    # Configurar tenant_id en la sesión para que RLS permita leer y guardar en las tablas del inquilino
    apply_tenant_rls(db, tenant.id)

    # 1.0 Check Tenant Status
    if tenant.status in [models.TenantStatus.inactive, models.TenantStatus.suspended]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, 
            detail=f"Acceso denegado. Esta empresa está {tenant.status.value}."
        )

    # 1.1 Autorización: partner activo, API key del widget, o token
    #     (temporal vigente o permanente del tenant). Sin ninguno -> 403.
    token_valid = False
    catalog_token_id = None  # enlace de catálogo de planes (embudo, services/catalog_funnel.py)
    
    # Check Partner First (Stronger or Alternate Auth)
    if partner_id:
        partner_link = db.query(PartnerLink).filter(
            PartnerLink.id == partner_id,
            PartnerLink.tenant_id == tenant_id,
            PartnerLink.status == 'active'
        ).first()
        
        if partner_link:
            token_valid = True
        else:
            raise HTTPException(status_code=404, detail="Partner no encontrado o inactivo")

    # Formulario incrustable: la API key del widget reemplaza al token. El
    # control de dónde se incrusta lo hace el navegador (CSP frame-ancestors).
    if not token_valid and widget_key:
        api_key = db.query(TenantApiKey).filter(
            TenantApiKey.api_key == widget_key.strip(),
            TenantApiKey.tenant_id == tenant.id,
            TenantApiKey.is_active == True
        ).first()
        if not api_key or not api_key.allowed_domains or not tenant_can_use_form_embed(tenant):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Formulario no disponible. Contacte a la empresa."
            )
        token_valid = True

    # If no partner, check standard tokens
    if not token_valid:
        if token:
            # Primero intentar con token temporal
            temp_token = db.query(models.TemporaryFormToken).filter(
                models.TemporaryFormToken.token == token,
                models.TemporaryFormToken.tenant_id == tenant_id,
                models.TemporaryFormToken.is_active == True
            ).first()
            
            if temp_token:
                # Verificar que no esté expirado
                now = datetime.utcnow()
                if temp_token.expires_at > now:
                    token_valid = True
                else:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN, 
                        detail="El enlace ha expirado. Solicite un nuevo enlace a la empresa."
                    )
            else:
                # Fallback: Verificar token permanente
                if tenant.public_token and tenant.public_token == token:
                    token_valid = True
                else:
                    # Fallback: Verificar token de catálogo compartido
                    cat_token = db.query(CatalogShareToken).filter(
                        CatalogShareToken.token == token,
                        CatalogShareToken.tenant_id == tenant_id,
                        CatalogShareToken.is_active == True
                    ).first()
                    if cat_token:
                        now = tz.get_now()
                        is_expired = bool(cat_token.expires_at and now > cat_token.expires_at)
                        if not is_expired:
                            token_valid = True
                            catalog_token_id = cat_token.id
                        else:
                            raise HTTPException(
                                status_code=status.HTTP_403_FORBIDDEN,
                                detail="El enlace del catálogo ha expirado."
                            )
    
    if not token_valid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, 
            detail="Acceso no autorizado: Token inválido"
        )

    # 1.2 Validate Partner if provided
    if partner_id:
        partner_link = db.query(PartnerLink).filter(
            PartnerLink.id == partner_id,
            PartnerLink.tenant_id == tenant_id,
            PartnerLink.status == 'active'
        ).first()
        
        if not partner_link:
            raise HTTPException(status_code=404, detail="Partner no encontrado o inactivo")

    # 2. Parse Data
    try:
        owner_dict = json.loads(owner_data)
        pet_dict = json.loads(pet_data)
        services_list_ids = json.loads(selected_services)

        # Security Validations and Normalization for owner_data
        full_name = format_title_case_name(owner_dict.get("fullName"))
        owner_dict["fullName"] = full_name
        raw_email = str(owner_dict.get("email") or "")
        address = str(owner_dict.get("address") or "")
        rut = str(owner_dict.get("rut") or "")
        phone = str(owner_dict.get("phone") or "").strip()

        if len(full_name) > 50:
            raise HTTPException(status_code=400, detail="Nombre completo no puede exceder 50 caracteres")
        
        if len(raw_email.strip()) > 100:
            raise HTTPException(status_code=400, detail="Email no puede exceder 100 caracteres")
        email = sanitize_email(raw_email)
        if email:
            email_err = validate_email_strict(email)
            if email_err:
                raise HTTPException(status_code=400, detail=email_err)
            owner_dict["email"] = email

        if phone:
            digits = re.sub(r"\D", "", phone)
            if phone.startswith("+56"):
                local_digits = digits[2:] if digits.startswith("56") else digits
                if len(local_digits) != 9 or local_digits.startswith("0"):
                    raise HTTPException(status_code=400, detail="El número celular chileno debe tener 9 dígitos (ej: +56 9 1234 5678)")
            elif len(digits) < 8 or len(digits) > 15:
                raise HTTPException(status_code=400, detail="Teléfono inválido")

        if len(address) > 70:
            raise HTTPException(status_code=400, detail="Dirección no puede exceder 70 caracteres")
        
        if len(rut) > 13:
            raise HTTPException(status_code=400, detail="RUT no puede exceder 13 caracteres")

        # Security Validations and Normalization for pet_dict
        pet_name = format_title_case_name(pet_dict.get("name"))
        pet_dict["name"] = pet_name
        pet_breed = str(pet_dict.get("breed") or "")
        pet_age = str(pet_dict.get("age") or "")
        pet_type = str(pet_dict.get("type") or "")

        if len(pet_name) > 50:
            raise HTTPException(status_code=400, detail="Nombre de mascota no puede exceder 50 caracteres")
        if len(pet_breed) > 20:
            raise HTTPException(status_code=400, detail="Raza no puede exceder 20 caracteres")
        if len(pet_age) > 3:
            raise HTTPException(status_code=400, detail="Edad no puede exceder 3 caracteres")
        
        valid_types = [
            "Canino", "Felino", "Ave", "Mamífero pequeño", "Mamífero Pequeño",
            "Reptil / Anfibio", "Exótico", "Roedor", "Otro"
        ]
        if pet_type and pet_type not in valid_types:
             raise HTTPException(status_code=400, detail="Tipo de mascota inválido")

    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Datos inválidos (JSON)")

    # 2.0 Si el formulario personalizado tiene un servicio/plan asociado predeterminado, asegurarlo en la orden
    if form_preset_id and tenant.form_config:
        cfg = normalize_form_config(tenant.form_config)
        preset = next((p for p in cfg.get("custom_forms", []) if p.get("id") == form_preset_id), None)
        if preset and preset.get("associated_service_id"):
            assoc_id = str(preset["associated_service_id"]).strip()
            if assoc_id and assoc_id not in services_list_ids:
                services_list_ids.append(assoc_id)

    # 2.0b Plan sin retiro / entrega (la familia va al local): no exige ni guarda esas direcciones
    from app.services import plan_form_rules
    plan_rules = plan_form_rules.rules_for(db, tenant_id, services_list_ids)
    plan_form_rules.apply_to_owner(owner_dict, plan_rules, tenant)

    # 2.1 Campos obligatorios configurados por el crematorio + tramo de peso
    apply_form_config_to_submission(db, tenant, owner_dict, pet_dict, form_preset_id=form_preset_id,
                                    photo_count=len(validated_files), plan_rules=plan_rules)
    # 2.1b Traslado por comuna: el servidor calcula y congela el cobro (lo que el navegador
    # mande en owner_data.transport se ignora).
    from app.services import transport as _transport
    owner_dict.pop("transport", None)
    pet_dict.pop("photosFailed", None)  # solo lo escribe el servidor (paso 4)
    _transport.snapshot_into(_transport.config_of(tenant), owner_dict)

    # 3. Enrich Services Data (Snapshot Prices)
    enriched_services = []
    # Precio por plan y peso: el plan se congela con el precio del tramo elegido.
    from app.services.public_form_config import uses_price_table, submission_tier_id, tier_for_weight
    from app.services import price_lists as _pl
    # Promoción del enlace del catálogo (tabla de precios vigente): sus propios rangos y
    # precios por plan; se congelan en la solicitud.
    price_list = None
    if catalog_token_id:
        _tok = db.query(CatalogShareToken).filter(CatalogShareToken.id == catalog_token_id).first()
        price_list = _pl.effective_for_token(db, _tok) if _tok else None
    if price_list is None:
        # Tabla elegida en Configuración para este formulario (personalizado o principal)
        price_list = _pl.effective_for_form(db, tenant, form_preset_id)
    price_table = uses_price_table(tenant) or price_list is not None
    list_tiers = _pl.list_tiers(db, price_list) if price_list is not None else None
    if price_list is not None:
        pet_dict["priceList"] = {"id": price_list.id, "name": price_list.name}
        snap = pet_dict.get("weightTier") if isinstance(pet_dict.get("weightTier"), dict) else None
        if snap:
            snap["price"] = 0  # sin recargo: el peso va en el precio del plan
        elif pet_dict.get("weightKg") not in (None, ""):
            try:
                tier = tier_for_weight(list_tiers, float(str(pet_dict["weightKg"]).replace(",", ".")))
            except ValueError:
                tier = None
            if tier is not None:
                pet_dict["weightTier"] = {"id": tier.id, "label": tier.label, "min_weight": tier.min_weight or 0,
                                          "max_weight": tier.max_weight, "price": 0}
    sub_tier_id = submission_tier_id(db, tenant_id, pet_dict, list_tiers) if price_table else None

    # Peso mínimo / máximo del plan (ej. «Minigarritas» hasta 1 kg): no se acepta para otras mascotas.
    from app.services.public_form_config import plan_fits_weight, plan_weight_text
    _kg = None
    if pet_dict.get("weightKg") not in (None, ""):
        try:
            _kg = float(str(pet_dict["weightKg"]).replace(",", "."))
        except ValueError:
            _kg = None
    _snap = pet_dict.get("weightTier") if isinstance(pet_dict.get("weightTier"), dict) else {}
    _tier_min = _snap.get("min_weight") if _snap else None
    _plan_ids = [int(i.split("_")[1]) for i in services_list_ids
                 if isinstance(i, str) and i.startswith("plan_") and i.split("_")[1].isdigit()]
    if _plan_ids and (_kg is not None or _tier_min is not None):
        for _p in db.query(models.Plan).filter(models.Plan.id.in_(_plan_ids), models.Plan.tenant_id == tenant_id):
            if not plan_fits_weight(_p.max_weight, _tier_min, _kg, _p.min_weight, _snap.get("max_weight")):
                raise HTTPException(
                    status_code=400,
                    detail=f"El plan «{_p.name}» es solo para mascotas {plan_weight_text(_p)}. Elige otro plan.",
                )

    # Pre-fetch lookup to avoid N+1 queries ideally, but for now simple loop is fine for small forms
    from sqlalchemy.orm import joinedload
    
    for item_id in services_list_ids:
        try:
            if item_id.startswith("plan_"):
                pid = int(item_id.split("_")[1])
                # Eager load nested items for snapshot
                plan = db.query(models.Plan).options(
                    joinedload(models.Plan.services),
                    joinedload(models.Plan.products)
                ).filter(models.Plan.id == pid, models.Plan.tenant_id == tenant_id).first()
                
                if plan:
                    # Constructor Plan JSON
                    plan_snapshot = {
                        "type": "plan",
                        "id": plan.id,
                        "name": plan.name,
                        "price": _pl.plan_price(price_list, plan, sub_tier_id, price_table),
                        "cost": plan.cost or 0.0,
                        # Congelamosla imagen en el momento de la selección: si el
                        # crematorio luego la cambia/borra, el registro histórico
                        # conserva la que vio la familia al elegir el plan.
                        "image_url": plan.image_url,
                        "items": []
                    }
                    
                    # Nested items (Price 0 as requested)
                    for s in plan.services:
                        plan_snapshot["items"].append({
                            "type": "service",
                            "origin_id": s.id,
                            "name": s.name,
                            "price": 0.0,
                            "cost": 0.0, # Included in plan cost
                            "quantity": 1
                        })
                    for p in plan.products:
                        plan_snapshot["items"].append({
                            "type": "product",
                            "origin_id": p.id,
                            "name": p.name,
                            "price": 0.0,
                            "cost": 0.0, # Included in plan cost
                            "quantity": 1
                        })
                    
                    enriched_services.append(plan_snapshot)
                    
            elif item_id.startswith("svc_"):
                sid = int(item_id.split("_")[1])
                svc = db.query(models.Service).filter(models.Service.id == sid, models.Service.tenant_id == tenant_id).first()
                if svc:
                    enriched_services.append({
                        "type": "service",
                        "id": svc.id,
                        "name": svc.name,
                        "price": 0.0 if svc.price_on_request else (svc.price or 0.0),
                        "cost": svc.cost or 0.0,
                        "quantity": 1,
                        # Constancia de lo que la familia vio al enviar
                        "price_on_request": bool(svc.price_on_request),
                        "important_note": svc.important_note,
                    })
                    
            elif item_id.startswith("prod_"):
                prid = int(item_id.split("_")[1])
                prod = db.query(models.Product).filter(models.Product.id == prid, models.Product.tenant_id == tenant_id).first()
                if prod:
                    enriched_services.append({
                        "type": "product",
                        "id": prod.id,
                        "name": prod.name,
                        "price": prod.sale_price or 0.0,
                        "cost": prod.cost_price or 0.0,
                        "quantity": 1,
                        # Constancia de la nota especial que vio la familia
                        "important_note": prod.note if prod.is_special else None,
                    })
        except Exception as e:
            print(f"Error enriching item {item_id}: {e}")
            # Fallback: store just the ID if enrichment fails? 
            # Better to skip or store minimal info to avoid breaking the array structure

    # Un servicio (p. ej. especial) que ya viene dentro del plan elegido no se cobra dos veces.
    in_plan_ids = {
        it["origin_id"]
        for e in enriched_services if e.get("type") == "plan"
        for it in e.get("items", []) if it.get("type") == "service"
    }
    enriched_services = [
        e for e in enriched_services
        if not (e.get("type") == "service" and e.get("id") in in_plan_ids)
    ]

    # 4. Create Submission Record (Pending)
    # Store partner_id in owner_data as fallback since model might not have the column enabled
    if partner_id:
        owner_dict['partner_id'] = partner_id
        # Nombre de la veterinaria para la lista de solicitudes (el portal partner
        # ya lo guardaba; el formulario con ?partner= no, y aparecía sin nombre).
        ref_link = db.query(PartnerLink).filter(PartnerLink.id == partner_id).first()
        if ref_link and ref_link.veterinary:
            owner_dict['referral_partner_name'] = ref_link.veterinary.name

    from app.utils.generators import generate_unique_code
    submission = models.FormSubmission(
        tenant_id=tenant_id,
        slug=tenant.slug,
        owner_data=owner_dict,
        pet_data=pet_dict,
        selected_services=enriched_services, # Persist full JSON
        # partner_id=partner_id, # Commented out as per model definition
        status="pending",
        code=generate_unique_code(),
        catalog_token_id=catalog_token_id,
        images=[] 
    )
    db.add(submission)
    db.commit()
    # Refresh con bypass puntual y restauración inmediata del contexto del tenant.
    apply_bypass_rls(db)
    db.refresh(submission)
    apply_tenant_rls(db, tenant_id)

    submission_id = submission.id
    submission_code = submission.code

    # 4. Fotos: se reintenta cada una; si aun así falla, el registro sigue (la familia no
    # pierde su solicitud) y se avisa al crematorio para que se la pida.
    saved_images = []
    failed_photos = 0
    for content, ext in validated_files:
        # Con el almacenamiento caído, solo la primera foto espera todos los reintentos.
        url = await _save_submission_photo(db, tenant_id, submission_id, pet_dict.get("name"), content, ext,
                                           attempts=1 if failed_photos else PHOTO_ATTEMPTS)
        if url:
            saved_images.append(url)
        else:
            failed_photos += 1

    submission.images = saved_images
    if failed_photos:
        pet_dict["photosFailed"] = failed_photos
        submission.pet_data = dict(pet_dict)
        logger.error("Registro %s (tenant %s): %s de %s fotos no se pudieron guardar",
                     submission_id, tenant_id, failed_photos, len(validated_files))
    db.commit()

    # 5. Create Notification for the tenant
    try:
        # Get first service name for display
        service_name = enriched_services[0].get("name") if enriched_services else "N/A"

        # Derivación de una veterinaria (?partner= o /registro/{slug}): la
        # notificación la identifica igual que el portal partner. Antes siempre
        # decía "web_crematorio" aunque la solicitud trajera partner_id.
        vet_name = None
        if partner_id:
            link = db.query(PartnerLink).filter(PartnerLink.id == partner_id).first()
            vet_name = (link.veterinary.name if link and link.veterinary else None) or "Veterinaria"

        notif_data = {
            "submission_id": submission_id,
            "owner_name": owner_dict.get("fullName"),
            "pet_name": pet_dict.get("name"),
            "service_name": service_name,
        }
        if vet_name:
            notif_data["partner_name"] = vet_name
            notif_data["origin"] = "veterinaria"
            message = f"{vet_name} derivó una nueva solicitud para {pet_dict.get('name')} (Tutor: {owner_dict.get('fullName')})."
        else:
            notif_data["origin"] = "web_crematorio"
            message = f"Se ha recibido una nueva solicitud de {owner_dict.get('fullName')} para la mascota {pet_dict.get('name')}."

        if failed_photos:
            notif_data["photos_failed"] = failed_photos
            message += f" {failed_photos_text(failed_photos)}"

        new_notif = models.Notification(
            tenant_id=tenant_id,
            title=f"Nueva Solicitud: {pet_dict.get('name')} ({owner_dict.get('fullName')})",
            message=message,
            type="new_submission",
            audience="ordenes",  # recepción/roles de órdenes procesan la solicitud
            data=notif_data,
        )
        db.add(new_notif)
        db.commit()
    except Exception as e:
        print(f"Error creating notification: {e}")

    # WhatsApp «angelito»: botón para que la familia inicie la conversación (PRO/ULTRA con cuenta)
    whatsapp = None
    wa_card = None  # mismo enlace en el correo de confirmación
    try:
        from app.services import whatsapp_activation
        apply_bypass_rls(db)
        sub = db.query(models.FormSubmission).filter(models.FormSubmission.id == submission_id).first()
        tnt = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
        if sub and tnt:
            whatsapp = whatsapp_activation.offer(db, tnt, sub)
            if whatsapp:
                wa_card = whatsapp_activation.email_card(db, tnt, submission=sub)
    except Exception as e:
        logger.warning("No se pudo preparar el WhatsApp del angelito (registro %s): %s", submission_id, e)
        db.rollback()

    # Alerta al grupo de WhatsApp del equipo del crematorio (ULTRA, en segundo plano)
    try:
        from app.services import whatsapp_group_alerts
        apply_bypass_rls(db)
        tnt = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
        whatsapp_group_alerts.notify_submission(tnt, submission_id)
    except Exception as e:
        logger.warning("No se pudo programar la alerta al grupo (registro %s): %s", submission_id, e)
        db.rollback()

    # 6. Notificaciones automáticas por correo (Familia y Tenant) en segundo plano
    try:
        from app.services.form_submission_notifications import send_submission_notifications
        asyncio.create_task(
            send_submission_notifications(
                tenant_id=tenant_id,
                submission_id=submission_id,
                submission_code=submission_code,
                owner_dict=owner_dict,
                pet_dict=pet_dict,
                enriched_services=enriched_services,
                whatsapp_card=wa_card,
                family_notice=family_notice_for(normalize_form_config(tenant.form_config), form_preset_id),
            )
        )
    except Exception as e:
        print(f"Error launching submission email notifications: {e}")

    return {
        "status": "success",
        "message": "Solicitud recibida correctamente. Pendiente de aprobación.",
        "submission_id": submission_id,
        "code": submission_code,
        "whatsapp": whatsapp,
    }


@router.get("/farewell-messages/random")
@limiter.limit("30/minute")
def random_farewell_message(request: Request, exclude: int | None = None, db: Session = Depends(get_db)):
    """Mensaje de despedida sugerido al azar para la Carta de Despedida del formulario.
    `exclude` evita repetir el que la familia ya está viendo. 404 si no hay mensajes
    activos (el formulario oculta el botón)."""
    from sqlalchemy import func
    q = db.query(models.FarewellMessage).filter(models.FarewellMessage.is_active.is_(True))
    if exclude is not None:
        others = q.filter(models.FarewellMessage.id != exclude)
        if others.count() > 0:
            q = others
    msg = q.order_by(func.random()).first()
    if not msg:
        raise HTTPException(status_code=404, detail="No hay mensajes sugeridos")
    return {"id": msg.id, "text": msg.text}
