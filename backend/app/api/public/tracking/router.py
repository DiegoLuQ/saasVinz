import json
import logging

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload
from app.database import get_db
from app import models
from app import schemas
from app.core.rate_limiter import limiter
from datetime import datetime
from pydantic import BaseModel, Field
from typing import List, Optional
from app.api.public.tenants.router import resolve_farewell_template

logger = logging.getLogger(__name__)

router = APIRouter()


def _is_ultra(tenant) -> bool:
    from app.services.plan_features import plan_code
    plan = getattr(tenant, "effective_plan", None) or getattr(tenant, "subscription_plan", None)
    return "ULTRA" in (plan_code(plan) if plan else (getattr(tenant, "plan", "") or "").upper())


# Mensaje único para cualquier fallo de resolución: no revelar si el código
# existe, si el formato es válido, ni a qué tenant pertenece.
_RESOLVE_NOT_FOUND = "No encontramos un seguimiento con ese código"


def _show_brand(tenant) -> bool:
    from app.services.plan_features import show_vinzer_brand
    return show_vinzer_brand(tenant)


def _names_match(url_name: str, db_name: str) -> bool:
    """Comparación laxa de nombres (igual criterio que el endpoint de tracking)."""
    a = (url_name or "").lower().strip().replace("-", " ")
    b = (db_name or "").lower().strip()
    if not a or not b:
        return False
    return a in b or b in a


@router.get("/resolve/{code}")
@limiter.limit("10/minute")
def resolve_tracking_code(request: Request, code: str, db: Session = Depends(get_db)):
    """
    Resuelve un código de seguimiento a (slug, pet_name) para la web pública de
    tracking, donde la familia solo ingresa el código.

    Acepta verification_code (10 chars), tracking_token (UUID) o el código de una
    solicitud de formulario pendiente. La búsqueda es entre todos los crematorios
    (bypass RLS) porque estos identificadores son únicos globalmente.
    """
    from app.core.tenant_context import apply_bypass_rls

    code = (code or "").strip()
    if not code:
        raise HTTPException(status_code=404, detail=_RESOLVE_NOT_FOUND)

    # Búsqueda cross-tenant: los códigos son únicos a nivel global.
    apply_bypass_rls(db)

    cremation = db.query(models.Cremation).outerjoin(
        models.CremationDetails, models.Cremation.id == models.CremationDetails.cremation_id
    ).filter(
        or_(
            models.Cremation.verification_code == code,
            models.CremationDetails.tracking_token == code,
        )
    ).first()

    if cremation:
        tenant = db.query(models.Tenant).filter(models.Tenant.id == cremation.tenant_id).first()
        pet = db.query(models.Pet).filter(models.Pet.id == cremation.pet_id).first()
        if tenant and pet:
            return {"tenant_slug": tenant.slug, "pet_name": pet.name, "code": code}

    # Solicitud de formulario pendiente (aún sin orden creada)
    submission = db.query(models.FormSubmission).filter(
        models.FormSubmission.code == code,
        models.FormSubmission.status != "deleted",
    ).first()
    if submission:
        tenant = db.query(models.Tenant).filter(models.Tenant.id == submission.tenant_id).first()
        pet_data = submission.pet_data or {}
        pet_name = (pet_data.get("name") or "mascota").strip()
        if tenant:
            return {"tenant_slug": tenant.slug, "pet_name": pet_name, "code": code}

    raise HTTPException(status_code=404, detail=_RESOLVE_NOT_FOUND)


@router.get("/{slug}/{pet_name}/{token}", response_model=schemas.PublicTrackingResponse)
@limiter.limit("30/minute")
def get_tracking_info(
    request: Request,
    slug: str,
    pet_name: str,
    token: str,
    db: Session = Depends(get_db)
):
    """
    Obtiene información de seguimiento utilizando Token Seguro + Slug + Nombre Mascota.
    """
    # 1. Validar Tenant por Slug (con planes cargados para evitar queries perezosas posteriores)
    tenant = db.query(models.Tenant).options(
        joinedload(models.Tenant.subscription_plan),
        joinedload(models.Tenant.demo_plan),
    ).filter(models.Tenant.slug == slug).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")

    # Configurar tenant_id en la sesión para que RLS permita leer las tablas del inquilino
    from app.core.tenant_context import apply_tenant_rls
    apply_tenant_rls(db, tenant.id)

    # 2. Buscar Cremación por Token (vía tabla oc_details) o por verification_code.
    cremation = db.query(models.Cremation).outerjoin(
        models.CremationDetails, models.Cremation.id == models.CremationDetails.cremation_id
    ).options(
        joinedload(models.Cremation.technical),
        joinedload(models.Cremation.evidence),
        joinedload(models.Cremation.details)
    ).filter(
        models.Cremation.tenant_id == tenant.id,
        or_(
            models.CremationDetails.tracking_token == token,
            models.Cremation.verification_code == token
        )
    ).first()

    if not cremation:
        # Buscar si es una solicitud de formulario pendiente (FormSubmission)
        submission = db.query(models.FormSubmission).filter(
            models.FormSubmission.code == token,
            models.FormSubmission.tenant_id == tenant.id,
            models.FormSubmission.status != "deleted",
        ).first()

        if not submission:
            raise HTTPException(status_code=404, detail="Información de seguimiento no encontrada")

        # Validar Nombre de Mascota (Seguridad)
        pet_data = submission.pet_data or {}
        pet_name_db = pet_data.get("name", "").strip()
        normalized_url_name = pet_name.lower().strip().replace("-", " ")
        normalized_db_name = pet_name_db.lower().strip()

        if normalized_url_name not in normalized_db_name and normalized_db_name not in normalized_url_name:
            raise HTTPException(status_code=404, detail="No se encontró información para esta mascota")

        # Construir línea de tiempo simulada usando los pasos de flujo del tenant
        steps = db.query(models.WorkflowStep).filter(
            models.WorkflowStep.tenant_id == tenant.id,
            models.WorkflowStep.is_active == True
        ).order_by(models.WorkflowStep.order_index).all()

        timeline_events = []
        for idx, step in enumerate(steps):
            event_status = "current" if idx == 0 else "pending"
            completed_at = submission.created_at if idx == 0 else None

            timeline_events.append(schemas.TrackingTimelineEvent(
                step_name=step.name,
                status=event_status,
                completed_at=completed_at,
                evidence=None
            ))

        pet_image_url = None
        if submission.images and isinstance(submission.images, list) and len(submission.images) > 0:
            pet_image_url = submission.images[0]

        raw_breed = pet_data.get("breed")
        pet_breed = None if not raw_breed or str(raw_breed).strip().upper() == "N/A" else raw_breed

        owner_data = submission.owner_data or {}
        owner_name = owner_data.get("fullName") or owner_data.get("name") or None

        from app.services.catalog_funnel import record_link_view
        record_link_view(db, tenant.id, "tracking", str(token))
        farewell_tpl = resolve_farewell_template(db, tenant.id)

        tenant_website = None
        if isinstance(tenant.social_media, dict):
            tenant_website = tenant.social_media.get("website") or tenant.social_media.get("instagram")

        active_tpl = "classic"
        tpl_config = None
        try:
            from app.services.tracking_templates import resolve_tracking_template, resolve_tracking_template_config
            active_tpl = resolve_tracking_template(db, tenant)
            tpl_config = resolve_tracking_template_config(db, active_tpl)
        except Exception:
            db.rollback()
            active_tpl = "classic"
            tpl_config = None

        tenant_plan_name = ""
        is_ultra = False
        try:
            plan_obj = getattr(tenant, "effective_plan", None) or getattr(tenant, "subscription_plan", None)
            tenant_plan_name = (getattr(plan_obj, "name", "") or getattr(tenant, "plan", "") or "").upper()
            is_ultra = _is_ultra(tenant)
        except Exception:
            db.rollback()
            tenant_plan_name = (getattr(tenant, "plan", "") or "").upper()
            is_ultra = "ULTRA" in tenant_plan_name

        return schemas.PublicTrackingResponse(
            timezone=tenant.timezone or "America/Santiago",
            pet_images=_tracking_photos(None, submission.images),
            pet_name=pet_name_db,
            pet_species=pet_data.get("type") or pet_data.get("species") or "Canino",
            pet_breed=pet_breed,
            pet_image_url=pet_image_url,
            pet_weight=float(pet_data.get("weight")) if pet_data.get("weight") else None,
            customer_name=owner_name,
            service_status="pending",
            timeline=timeline_events,
            tenant_name=tenant.name,
            tenant_logo=tenant.logo_url,
            tenant_website=tenant_website,
            tenant_social_media=tenant.social_media if isinstance(tenant.social_media, dict) else None,
            pet_dedication=pet_data.get("dedication"),
            farewell_template_config=farewell_tpl.config if farewell_tpl else None,
            is_ultra_plan=is_ultra,
            tenant_plan=tenant_plan_name,
            show_vinzer_brand=_show_brand(tenant),
            souvenir_store_url=_store_url(db, tenant, token),
            process_guide=_process_guide(db, tenant),
            tracking_template=active_tpl,
            tracking_template_config=tpl_config,
        )

    # 3. Validar Nombre de Mascota (Seguridad Adicional + UX)
    pet = db.query(models.Pet).filter(models.Pet.id == cremation.pet_id).first()
    
    if not pet:
        raise HTTPException(status_code=404, detail="Datos de mascota no encontrados")

    normalized_url_name = pet_name.lower().strip().replace("-", " ")
    normalized_db_name = pet.name.lower().strip()

    if normalized_url_name not in normalized_db_name and normalized_db_name not in normalized_url_name:
        raise HTTPException(status_code=404, detail="No se encontró información para esta mascota")

    # Construir Timeline
    steps = db.query(models.WorkflowStep).filter(
        models.WorkflowStep.tenant_id == tenant.id,
        models.WorkflowStep.is_active == True
    ).order_by(models.WorkflowStep.order_index).all()
    
    evidence_map = {ev.step_id: ev for ev in cremation.evidence} 
    
    timeline_events = []
    
    current_step_id = cremation.technical.step_id if cremation.technical else None
    current_step_index = -1
    
    for idx, s in enumerate(steps):
        if s.id == current_step_id:
            current_step_index = idx
            break
            
    is_order_finished = cremation.status == "delivered" or (cremation.status == "entregado")
    
    for idx, step in enumerate(steps):
        event_status = "pending"
        
        if is_order_finished:
            event_status = "completed"
        elif current_step_id:
            if idx < current_step_index:
                event_status = "completed"
            elif idx == current_step_index:
                event_status = "current"
            else:
                event_status = "pending"
        else:
            if step.id in evidence_map:
                event_status = "completed"
            elif idx == 0:
                event_status = "current"
            
        ev_data = None
        if step.id in evidence_map:
            db_ev = evidence_map[step.id]
            ev_data = schemas.OrderEvidenceInDB.model_validate(db_ev) 
            
        tech = cremation.technical
        meta_timestamp = None
        if tech and tech.timeline:
            step_meta = tech.timeline.get(str(step.id))
            if step_meta and "completed_at" in step_meta:
                meta_timestamp = datetime.fromisoformat(step_meta["completed_at"])

        timeline_events.append(schemas.TrackingTimelineEvent(
            step_name=step.name,
            status=event_status,
            completed_at=meta_timestamp, 
            evidence=ev_data
        ))
    
    owner_name = pet.customer.name if pet.customer else None

    # Se guarda en qué estado estaba la orden (KPIs: En proceso / Entregadas / Todas).
    from app.services.catalog_funnel import record_link_view, tracking_stage
    record_link_view(db, tenant.id, "tracking", str(token), stage=tracking_stage(cremation.status))
    farewell_tpl = resolve_farewell_template(db, tenant.id)

    tenant_website = None
    if isinstance(tenant.social_media, dict):
        tenant_website = tenant.social_media.get("website") or tenant.social_media.get("instagram")

    # Encuesta de satisfacción: al entregar, si el plan incluye los avisos a la familia.
    from app.services.family_notices import feature_on
    delivered = cremation.status in ("entregado", "completado")
    fb = db.query(models.ServiceFeedback).filter(models.ServiceFeedback.cremation_id == cremation.id).first() if delivered else None

    active_tpl = "classic"
    tpl_config = None
    try:
        from app.services.tracking_templates import resolve_tracking_template, resolve_tracking_template_config
        active_tpl = resolve_tracking_template(db, tenant)
        tpl_config = resolve_tracking_template_config(db, active_tpl)
    except Exception:
        db.rollback()
        active_tpl = "classic"
        tpl_config = None

    tenant_plan_name = ""
    is_ultra = False
    try:
        plan_obj = getattr(tenant, "effective_plan", None) or getattr(tenant, "subscription_plan", None)
        tenant_plan_name = (getattr(plan_obj, "name", "") or getattr(tenant, "plan", "") or "").upper()
        is_ultra = _is_ultra(tenant)
    except Exception:
        db.rollback()
        tenant_plan_name = (getattr(tenant, "plan", "") or "").upper()
        is_ultra = "ULTRA" in tenant_plan_name

    ai_design = _resolve_pet_ai_design(db, tenant, pet)
    return schemas.PublicTrackingResponse(
        timezone=tenant.timezone or "America/Santiago",
        verification_code=cremation.verification_code,
        pet_name=pet.name,
        pet_species=pet.species,
        pet_breed=pet.breed,
        pet_image_url=pet.image_url,
        pet_images=_tracking_photos(pet.image_url, pet.images),
        pet_weight=cremation.weight,
        customer_name=owner_name,
        service_status=cremation.status,
        timeline=timeline_events,
        tenant_name=tenant.name,
        tenant_logo=tenant.logo_url,
        tenant_website=tenant_website,
        tenant_social_media=tenant.social_media if isinstance(tenant.social_media, dict) else None,
        # Carta de despedida de la orden (oc_details.dedication; la mascota no tiene ese campo)
        pet_dedication=((cremation.details.dedication if cremation.details else None) or None),
        farewell_template_config=farewell_tpl.config if farewell_tpl else None,
        ai_design=ai_design,
        ai_illustration=_extra_illustration(db, tenant, pet, ai_design),
        pet_collage=_pet_collage(db, tenant, pet),
        is_ultra_plan=is_ultra,
        tenant_plan=tenant_plan_name,
        show_vinzer_brand=_show_brand(tenant),
        feedback_enabled=delivered and feature_on(tenant),
        feedback={"rating": fb.rating, "comment": fb.comment} if fb else None,
        souvenir_store_url=_store_url(db, tenant, token),
        process_guide=_process_guide(db, tenant),
        tracking_template=active_tpl,
        tracking_template_config=tpl_config,
    )


def _resolve_pet_ai_design(db: Session, tenant: models.Tenant, pet: models.Pet) -> Optional[schemas.PublicAiDesign]:
    """Busca la plantilla de diseño con IA (o ilustración IA como respaldo) generada para esta mascota."""
    try:
        from app.services import image_template_ai as ai
        exports = (
            db.query(models.TemplateExport)
            .filter(
                models.TemplateExport.tenant_id == tenant.id,
                models.TemplateExport.pet_id == pet.id,
                models.TemplateExport.kind.in_(["design", "illustration"]),
            )
            .order_by(models.TemplateExport.created_at.desc(), models.TemplateExport.id.desc())
            .all()
        )
        if not exports:
            return None

        # Priorizar diseño con plantilla (incluye la ilustración IA + marco/texto)
        design_exp = next((e for e in exports if e.kind == "design"), None)
        if design_exp:
            if design_exp.media_url:
                return schemas.PublicAiDesign(
                    id=design_exp.id, kind="design", title=design_exp.title, url=design_exp.media_url
                )
            if design_exp.meta and design_exp.template_id:
                tpl = db.query(models.ImageTemplate).filter(models.ImageTemplate.id == design_exp.template_id).first()
                if tpl and tpl.definition:
                    bindings = ai.template_bindings(pet, pet.customer, tenant)
                    # En track público omitimos teléfono/correo del tutor y RUT del crematorio si no son públicos
                    bindings["owner_phone"] = ""
                    bindings["owner_email"] = ""
                    return schemas.PublicAiDesign(
                        id=design_exp.id,
                        kind="design",
                        title=design_exp.title,
                        meta=design_exp.meta,
                        template_definition=tpl.definition,
                        render_data=bindings,
                    )

        # Respaldo: ilustración IA directa si no hay plantilla compilada
        ill_exp = next((e for e in exports if e.kind == "illustration" and e.media_url), None)
        if ill_exp:
            return schemas.PublicAiDesign(
                id=ill_exp.id, kind="illustration", title=ill_exp.title, url=ill_exp.media_url
            )
    except Exception:
        db.rollback()
        return None
    return None


def _extra_illustration(db: Session, tenant, pet, design) -> Optional[schemas.PublicAiDesign]:
    """Última ilustración IA guardada, solo si el diseño mostrado no la incluye en su receta."""
    if design is None or design.kind != "design" or not design.meta:
        return None
    try:
        with db.begin_nested():
            TE = models.TemplateExport
            ill = (db.query(TE).filter(TE.tenant_id == tenant.id, TE.pet_id == pet.id, TE.kind == "illustration",
                                       TE.media_url.isnot(None), TE.media_url != "")
                   .order_by(TE.created_at.desc(), TE.id.desc()).first())
        # Se compara por el nombre del archivo: la receta puede tenerla con otro dominio
        if ill is None or ill.media_url.rsplit("/", 1)[-1] in json.dumps(design.meta):
            return None
        return schemas.PublicAiDesign(id=ill.id, kind="illustration", title=ill.title, url=ill.media_url)
    except Exception as e:
        logger.warning("Ilustración IA del seguimiento no disponible: %s", e)
        return None


def _pet_collage(db: Session, tenant, pet) -> Optional[dict]:
    from app.services import pet_collage
    try:
        with db.begin_nested():
            return pet_collage.public_data(db, tenant, pet)
    except Exception as e:
        logger.warning("Collage del seguimiento no disponible: %s", e)
        return None


def _process_guide(db, tenant):
    try:
        from app.services import process_guide
        g = process_guide.resolve(db, tenant)
        return {k: v for k, v in g.items() if k != "email_image_url"} if g else None
    except Exception:
        return None


def _store_url(db, tenant, ref=None):
    from app.services.official_links import store_url, with_ref
    try:
        return with_ref(store_url(db, tenant), ref)
    except Exception:
        db.rollback()
        return None


class FeedbackIn(BaseModel):
    rating: int = Field(..., ge=1, le=5)
    comment: Optional[str] = Field(default=None, max_length=500)


@router.post("/{slug}/{pet_name}/{token}/feedback")
@limiter.limit("5/minute")
def submit_feedback(
    request: Request,
    slug: str,
    pet_name: str,
    token: str,
    data: FeedbackIn,
    db: Session = Depends(get_db),
):
    """Encuesta de la familia (1–5 estrellas + comentario), una por orden entregada.
    Mismo acceso que el seguimiento: slug + nombre de la mascota + token."""
    from app.core.tenant_context import apply_tenant_rls
    from app.services.family_notices import feature_on

    not_found = HTTPException(status_code=404, detail="Información de seguimiento no encontrada")
    tenant = db.query(models.Tenant).filter(models.Tenant.slug == slug).first()
    if not tenant:
        raise not_found
    apply_tenant_rls(db, tenant.id)
    cremation = db.query(models.Cremation).outerjoin(
        models.CremationDetails, models.Cremation.id == models.CremationDetails.cremation_id
    ).filter(
        models.Cremation.tenant_id == tenant.id,
        or_(models.CremationDetails.tracking_token == token, models.Cremation.verification_code == token),
    ).first()
    pet = db.query(models.Pet).filter(models.Pet.id == cremation.pet_id).first() if cremation else None
    if not cremation or not pet or not _names_match(pet_name, pet.name):
        raise not_found
    if cremation.status not in ("entregado", "completado") or not feature_on(tenant):
        raise HTTPException(status_code=400, detail="La encuesta se habilita al concluir el servicio")
    if db.query(models.ServiceFeedback.id).filter(models.ServiceFeedback.cremation_id == cremation.id).first():
        raise HTTPException(status_code=409, detail="Ya recibimos tu respuesta. ¡Gracias!")

    comment = " ".join((data.comment or "").split())[:500] or None
    db.add(models.ServiceFeedback(tenant_id=tenant.id, cremation_id=cremation.id, rating=data.rating, comment=comment))
    db.commit()
    # Con 4 o 5 estrellas se invita a dejar la reseña en Google, si el crematorio la tiene.
    sm = tenant.social_media if isinstance(tenant.social_media, dict) else {}
    review = (sm.get("google_review") or "").strip() if data.rating >= 4 else ""
    return {"ok": True, "google_review": review or None}


# ---------------------------------------------------------------------------
# Imagen de previsualización (Open Graph) para compartir por WhatsApp
# ---------------------------------------------------------------------------
_OG_W, _OG_H = 1200, 630


TRACKING_PHOTOS_MAX = 3


def _tracking_photos(main, images) -> list[str]:
    """Fotos de la mascota para el seguimiento: la principal primero, sin repetir, máx. 3."""
    out: list[str] = []
    for u in [main, *(images if isinstance(images, list) else [])]:
        if isinstance(u, str) and u.strip() and u not in out:
            out.append(u)
    return out[:TRACKING_PHOTOS_MAX]


def _find_tracking_pet_image(db: Session, slug: str, pet_name: str, token: str):
    """Resuelve (url_imagen, nombre_mascota) validando slug + nombre + token."""
    from app.core.tenant_context import apply_tenant_rls

    tenant = db.query(models.Tenant).filter(models.Tenant.slug == slug).first()
    if not tenant:
        return None, None
    apply_tenant_rls(db, tenant.id)

    cremation = db.query(models.Cremation).outerjoin(
        models.CremationDetails, models.Cremation.id == models.CremationDetails.cremation_id
    ).filter(
        models.Cremation.tenant_id == tenant.id,
        or_(
            models.CremationDetails.tracking_token == token,
            models.Cremation.verification_code == token,
        )
    ).first()

    if cremation:
        pet = db.query(models.Pet).filter(models.Pet.id == cremation.pet_id).first()
        if not pet or not _names_match(pet_name, pet.name):
            return None, None
        url = pet.image_url
        if not url and isinstance(pet.images, list) and pet.images:
            url = pet.images[0]
        return url, pet.name

    submission = db.query(models.FormSubmission).filter(
        models.FormSubmission.code == token,
        models.FormSubmission.tenant_id == tenant.id,
    ).first()
    if submission:
        pet_data = submission.pet_data or {}
        if not _names_match(pet_name, pet_data.get("name", "")):
            return None, None
        imgs = submission.images if isinstance(submission.images, list) else []
        return (imgs[0] if imgs else None), pet_data.get("name")

    return None, None


def _compose_og_card(image_bytes: bytes) -> bytes:
    """Foto de la mascota -> tarjeta 1200x630 JPEG (fondo difuminado + foto centrada)."""
    import io
    from PIL import Image, ImageDraw, ImageFilter, ImageOps

    src = Image.open(io.BytesIO(image_bytes))
    try:
        src = ImageOps.exif_transpose(src)
    except Exception:
        pass
    src = src.convert("RGB")

    bg = ImageOps.fit(src, (_OG_W, _OG_H), Image.Resampling.LANCZOS, centering=(0.5, 0.5))
    bg = bg.filter(ImageFilter.GaussianBlur(28))
    bg = Image.blend(bg, Image.new("RGB", (_OG_W, _OG_H), (16, 16, 20)), 0.45)

    side = 460
    fg = ImageOps.fit(src, (side, side), Image.Resampling.LANCZOS, centering=(0.5, 0.4))
    mask = Image.new("L", (side, side), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, side - 1, side - 1], radius=36, fill=255)
    bg.paste(fg, ((_OG_W - side) // 2, (_OG_H - side) // 2), mask)

    out = io.BytesIO()
    bg.save(out, format="JPEG", quality=85, optimize=True)
    return out.getvalue()


@router.get("/{slug}/{pet_name}/{token}/og-image.jpg")
@limiter.limit("60/minute")
def get_tracking_og_image(
    request: Request,
    slug: str,
    pet_name: str,
    token: str,
    db: Session = Depends(get_db),
):
    """Tarjeta JPEG con la foto de la mascota para el preview de WhatsApp."""
    image_url, _ = _find_tracking_pet_image(db, slug, pet_name, token)
    if not image_url:
        raise HTTPException(status_code=404, detail="Sin imagen disponible")

    if not str(image_url).lower().startswith(("http://", "https://")):
        raise HTTPException(status_code=404, detail="Sin imagen disponible")

    try:
        import requests
        resp = requests.get(image_url, timeout=8)
        if resp.status_code != 200 or not resp.content:
            raise HTTPException(status_code=404, detail="Sin imagen disponible")
        jpeg = _compose_og_card(resp.content)
    except HTTPException:
        raise
    except Exception as e:
        print(f"Error generando og-image de tracking: {e}")
        raise HTTPException(status_code=404, detail="Sin imagen disponible")

    return Response(
        content=jpeg,
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=3600"},
    )
