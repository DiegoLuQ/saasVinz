from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy.orm import Session
import os
import uuid
from app.database import get_db
from app import schemas, models, auth

router = APIRouter()


@router.get("/tour")
def get_tour_content(
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Contenido de vinzer.cl/tour (null = el original)."""
    from app.services import tour_content
    return {"content": tour_content.get(db), "max_modules": tour_content.MAX_MODULES}


@router.put("/tour")
def update_tour_content(
    payload: dict,
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Guarda el tour; {"content": null} vuelve al contenido original."""
    from app.services import tour_content
    return {"content": tour_content.save(db, payload.get("content")), "max_modules": tour_content.MAX_MODULES}


@router.get("/form-templates")
def get_form_templates(
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Plantillas de formulario para las familias + catálogo de campos y fases."""
    from app.services import form_templates
    templates, is_default = form_templates.get(db)
    return {"templates": templates, "is_default": is_default, **form_templates.catalog()}


@router.put("/form-templates")
def update_form_templates(
    payload: dict,
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Guarda la lista completa; {"templates": null} vuelve a la original."""
    from app.services import form_templates
    templates, is_default = form_templates.save(db, payload.get("templates"))
    return {"templates": templates, "is_default": is_default, **form_templates.catalog()}


@router.get("/process-guide")
def get_process_guide_default(
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Imagen predeterminada de la guía «Proceso de cremación» + cuántos crematorios la activaron."""
    from app.services import process_guide as pg
    return {"default": pg.get_default(db), "default_title": pg.DEFAULT_TITLE, "usage": pg.usage(db),
            "limits": {"title": pg.MAX_TITLE, "intro": pg.MAX_INTRO}}


@router.put("/process-guide")
def update_process_guide_default(
    payload: dict,
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """{title, intro}: textos por defecto (el crematorio puede escribir los suyos)."""
    from app.services import process_guide as pg
    return {"default": pg.save_default_texts(db, payload or {})}


@router.post("/process-guide/image")
def upload_process_guide_default_image(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Imagen predeterminada (2:3, 1:1 o 16:9): WebP para la web + JPG para el correo."""
    from app.services import process_guide as pg
    return {"default": pg.set_default_image(db, file.file.read(pg.MAX_UPLOAD + 1))}


@router.delete("/process-guide/image")
def delete_process_guide_default_image(
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Quita la predeterminada: los crematorios sin imagen propia dejan de mostrar la guía."""
    from app.services import process_guide as pg
    return {"default": pg.remove_default_image(db)}


@router.get("/form-backgrounds")
def get_form_backgrounds(
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Fondos del formulario de las familias + crematorios (para los exclusivos)."""
    from app.services import form_backgrounds as fb
    tenants = db.query(models.Tenant.id, models.Tenant.name).order_by(models.Tenant.name).all()
    return {"backgrounds": fb.get(db), "max": fb.MAX_BACKGROUNDS, "category": fb.MEDIA_CATEGORY,
            "tenants": [{"id": i, "name": n} for i, n in tenants]}


@router.put("/form-backgrounds")
def update_form_backgrounds(
    payload: dict,
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Guarda la lista completa de fondos."""
    from app.services import form_backgrounds as fb
    return {"backgrounds": fb.save(db, payload.get("backgrounds") or []), "max": fb.MAX_BACKGROUNDS,
            "category": fb.MEDIA_CATEGORY}


@router.get("/catalog-themes")
def get_catalog_themes(
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Temas del catálogo de planes + crematorios (exclusivos y quién usa cada tema)."""
    from app.services import catalog_themes as ct
    tenants = db.query(models.Tenant.id, models.Tenant.name, models.Tenant.catalog_theme_id)         .order_by(models.Tenant.name).all()
    return {"themes": ct.get(db), "max": ct.MAX_THEMES, "category": ct.MEDIA_CATEGORY,
            "layouts": list(ct.LAYOUTS),
            "tenants": [{"id": i, "name": n, "theme_id": t} for i, n, t in tenants]}


@router.put("/catalog-themes")
def update_catalog_themes(
    payload: dict,
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Guarda la lista completa de temas."""
    from app.services import catalog_themes as ct
    return {"themes": ct.save(db, payload.get("themes") or []), "max": ct.MAX_THEMES,
            "category": ct.MEDIA_CATEGORY, "layouts": list(ct.LAYOUTS)}


def _tenant_by_slug(db: Session, slug: str) -> models.Tenant:
    tenant = db.query(models.Tenant).filter(models.Tenant.slug == slug).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")
    return tenant


@router.get("/catalog-themes/tenant/{slug}")
def get_tenant_catalog_theme(
    slug: str,
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Ficha del crematorio → Marca: temas que se le pueden asignar y el asignado."""
    from app.services import catalog_themes as ct
    tenant = _tenant_by_slug(db, slug)
    return {"allowed": ct.allowed(tenant), "theme_id": tenant.catalog_theme_id,
            "themes": [{"id": t["id"], "name": t["name"], "layout": t["layout"],
                        "portrait_url": t["portrait_url"] or t["landscape_url"],
                        "landscape_url": t["landscape_url"] or t["portrait_url"],
                        "exclusive": t["tenant_id"] is not None}
                       for t in ct.available(db, tenant)],
            "hero": ct.hero_of(tenant)}


@router.put("/catalog-themes/tenant/{slug}")
def set_tenant_catalog_theme(
    slug: str,
    payload: dict,
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """{"theme_id": id | null}; null = diseño de siempre."""
    from app.services import catalog_themes as ct
    tenant = _tenant_by_slug(db, slug)
    return {"theme_id": ct.assign(db, tenant, payload.get("theme_id"))}


@router.get("/dashboard-slides")
def get_dashboard_slides(
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Carrusel del banner del inicio de los crematorios: principal + extras."""
    from app.services.dashboard_slides import parse, MAX_SLIDES
    config = db.query(models.SaaSConfig).first()
    default, slides = parse(config.dashboard_slides if config else None)
    return {"default": default, "slides": slides, "max": MAX_SLIDES}


@router.put("/dashboard-slides")
def update_dashboard_slides(
    payload: dict,
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    from app.services.dashboard_slides import parse, serialize, MAX_SLIDES
    raw = payload.get("slides")
    if not isinstance(raw, list):
        raise HTTPException(status_code=400, detail="Formato inválido: se espera la lista de diapositivas.")
    if len(raw) > MAX_SLIDES:
        raise HTTPException(status_code=400, detail=f"Máximo {MAX_SLIDES} diapositivas.")
    config = db.query(models.SaaSConfig).first()
    if not config:
        config = models.SaaSConfig(name="SaaS Crematorio")
        db.add(config)
    # default = None vuelve a la diapositiva principal original.
    config.dashboard_slides = serialize(payload.get("default"), raw)
    db.commit()
    default, slides = parse(config.dashboard_slides)
    return {"default": default, "slides": slides, "max": MAX_SLIDES}

@router.get("", response_model=schemas.SaaSConfigInDB)
def get_saas_config(
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Retrieve the global SaaS configuration."""
    config = db.query(models.SaaSConfig).first()
    if not config:
        # Create a default one if it doesn't exist
        config = models.SaaSConfig(
            name="SaaS Crematorio",
            slug="saas-crematorio"
        )
        db.add(config)
        db.commit()
        db.refresh(config)
    return config

@router.put("", response_model=schemas.SaaSConfigInDB)
def update_saas_config(
    config_update: schemas.SaaSConfigUpdate,
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Update the global SaaS configuration."""
    config = db.query(models.SaaSConfig).first()
    if not config:
        config = models.SaaSConfig(name="SaaS Crematorio")
        db.add(config)
    
    update_data = config_update.model_dump(exclude_unset=True)
    if "default_tracking_template" in update_data:
        from app.services.tracking_templates import get_all_valid_template_slugs, VALID_TEMPLATES
        tpl = (update_data["default_tracking_template"] or "").strip().lower()
        valid = get_all_valid_template_slugs(db)
        if tpl not in valid and tpl not in VALID_TEMPLATES:
            raise HTTPException(status_code=400, detail="Plantilla de seguimiento inválida")
        update_data["default_tracking_template"] = tpl
    for field, value in update_data.items():
        setattr(config, field, value)
    
    db.commit()
    db.refresh(config)
    return config

@router.post("/logo")
async def upload_saas_logo(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Upload and set the SaaS logo."""
    config = db.query(models.SaaSConfig).first()
    if not config:
        config = models.SaaSConfig(name="SaaS Crematorio")
        db.add(config)
        db.flush()

    # Save to storage/saas
    from app.api.internal.common.media_service import MediaService
    import shutil
    from datetime import datetime
    
    # Temporary save for processing
    temp_dir = "temp_uploads"
    os.makedirs(temp_dir, exist_ok=True)
    ext = os.path.splitext(file.filename)[1]
    temp_path = os.path.join(temp_dir, f"saas_logo_{uuid.uuid4().hex}{ext}")
    
    with open(temp_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    try:
        # Upload using MediaService.
        # GLOBAL a propósito: logo/config del SaaS (no pertenece a ningún tenant)
        # -> NO se pasa tenant_id (se guarda fuera de tenant_{id}/).
        media_item = MediaService.upload_media(
            db=db,
            local_path=temp_path,
            media_type="image",
            category="saas",
            ratio="original", # Preserve aspect ratio for main logo
            description="SaaS main logo",
            alt_text="SaaS logo",
            processing_mode="original", # Maintain maximum quality
            custom_prefix=config.slug or "saas"
        )
        
        # Update DB
        config.logo = media_item.url
        db.commit()
        db.refresh(config)
        
        return {"logo_url": media_item.url}
    except Exception as e:
        print(f"Error uploading logo: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Error processing image: {str(e)}")
    finally:
        if os.path.exists(temp_path):
            os.remove(temp_path)


@router.post("/test-email")
async def send_test_email(
    payload: dict,
    current_creator: models.User = Depends(auth.get_current_creator)
):
    """Envía un correo de prueba con la cuenta SMTP configurada (MAIL_* del .env).
    Sin `to`, va al «Correo para recibir mensajes». Si falla, devuelve el motivo."""
    import re
    from app.services.email import send_action_email, notification_recipients, MAIL_FROM_NAME

    to = str((payload or {}).get("to") or "").strip()
    recipients = [to] if to else [r for r in notification_recipients() if r]
    if not recipients or any(not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", r) for r in recipients):
        raise HTTPException(status_code=422, detail="Indica un correo válido de destino")
    sender = os.getenv("MAIL_FROM") or os.getenv("MAIL_USERNAME") or ""
    try:
        await send_action_email(
            recipients, "Correo de prueba de Vinzer", "Correo de prueba",
            ["Si estás leyendo esto, Vinzer ya puede enviar correos: confirmaciones de cuenta, recuperación de contraseña, avisos a las familias y alertas.",
             f"Enviado desde {sender} ({os.getenv('MAIL_SERVER', '')}:{os.getenv('MAIL_PORT', '')})."],
            kicker="Configuración",
        )
    except Exception as e:  # noqa: BLE001 - se informa el motivo (sin credenciales)
        raise HTTPException(status_code=502, detail=f"No se pudo enviar: {str(e)[:300]}")
    return {"sent_to": recipients, "from": f"{MAIL_FROM_NAME} <{sender}>"}
