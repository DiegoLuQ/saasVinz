"""Avisos a la familia desde el panel (y resumen de la antigua encuesta de satisfacción, ya sin uso).

Prefijo /api/internal/operations (mismo que el panel de trabajo). La lógica de
envío vive en app/services/family_notices.py.
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app import models
from app.api.deps import get_current_user, get_tenant_id
from app.database import get_db
from app.services import family_notices as fn
from app.services import google_review as gr
from app.services import whatsapp_api_notices as wa

router = APIRouter()


def _order(db: Session, cremation_id: int, tenant_id: int):
    c = db.query(models.Cremation).filter(models.Cremation.id == cremation_id, models.Cremation.tenant_id == tenant_id).first()
    if not c:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    return c


@router.get("/ops/orders/{cremation_id}/family-notices")
def list_family_notices(
    cremation_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Avisos enviados a la familia de esta orden y con qué datos de contacto se cuenta."""
    c = _order(db, cremation_id, tenant_id)
    customer = c.pet.customer if c.pet and c.pet.customer else None
    rows = db.query(models.FamilyNotice).filter(models.FamilyNotice.cremation_id == c.id) \
        .order_by(models.FamilyNotice.created_at.desc()).all()
    steps = {s.id: s.name for s in db.query(models.WorkflowStep).filter(models.WorkflowStep.tenant_id == tenant_id).all()}
    step_id = c.technical.step_id if c.technical else None
    # Etapa a la que pasaría al avanzar (None = ya está en la última: se concluye)
    active = db.query(models.WorkflowStep).filter(models.WorkflowStep.tenant_id == tenant_id,
                                                  models.WorkflowStep.is_active == True) \
        .order_by(models.WorkflowStep.order_index).all()  # noqa: E712
    idx = next((i for i, s in enumerate(active) if s.id == step_id), -1)
    nxt = active[idx + 1] if idx + 1 < len(active) else None
    pet_name = c.pet.name if c.pet else "tu mascota"
    return {
        "enabled": fn.feature_on(c.tenant),
        "email": (customer.email or None) if customer else None,
        "phone": (customer.phone or None) if customer else None,
        "owner_name": customer.name if customer else None,
        "tenant_name": c.tenant.name if c.tenant else None,  # remitente en la vista previa de WhatsApp
        "pet_name": c.pet.name if c.pet else None,
        "pet_photo": fn.pet_photo(c),
        "step_id": step_id,
        "step_name": steps.get(step_id) if step_id else None,
        "next_step_id": nxt.id if nxt else None,
        "next_step_name": nxt.name if nxt else None,
        "next_message": fn.default_step_message(customer.name if customer else None, pet_name, nxt.name) if nxt else None,
        # Modal «Finalizar»: texto propuesto del aviso de cierre (WhatsApp manual / ULTRA)
        "finish_message": fn.default_finish_message(customer.name if customer else None, pet_name),
        # Invitación a reseña de Google programada (Configuración → Reseñas en Google)
        # + config del crematorio: el modal «Finalizar» ofrece la invitación a reseña (opcional)
        "review": {**gr.order_status(db, c), "enabled": gr.config(c.tenant)["enabled"],
                   "delay_days": gr.config(c.tenant)["delay_days"]},
        # WhatsApp automático (EvoAPI): disponible solo con cuenta activa y plan con la característica
        "whatsapp_api": wa.order_status(db, c),
        "notices": [{
            "id": r.id, "kind": r.kind, "channel": r.channel, "sent_to": r.sent_to,
            "status": r.status or "sent", "error": r.error,
            "step_id": r.step_id, "step_name": steps.get(r.step_id), "created_at": r.created_at,
            "delivery_status": r.delivery_status, "scheduled_for": r.scheduled_for,
            "fallback_applied": r.fallback_applied, "delivered_at": r.delivered_at, "read_at": r.read_at,
        } for r in rows if r.status != gr.CANCELLED],
    }


class WaApiRequest(BaseModel):
    step_id: Optional[int] = None
    # Aviso de cierre (modal «Finalizar»): plantilla finish aunque la orden aún no esté entregada
    finish: bool = False
    # Solo ULTRA (texto libre); en PRO se ignora y sale la plantilla oficial
    message: Optional[str] = Field(default=None, max_length=fn.MAX_MESSAGE)
    # Fuera de horario (21:30-08:30): True = enviar igual (caso urgente)
    send_now: bool = False


@router.post("/ops/orders/{cremation_id}/family-notices/whatsapp-api/preview")
def whatsapp_api_preview(
    cremation_id: int,
    data: WaApiRequest,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Texto exacto que recibirá la familia (PRO: plantilla oficial de EvoAPI)."""
    c = _order(db, cremation_id, tenant_id)
    return wa.preview(db, c, data.step_id, data.message, finish=data.finish)


@router.post("/ops/orders/{cremation_id}/family-notices/whatsapp-api")
def whatsapp_api_send(
    cremation_id: int,
    data: WaApiRequest,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Envía el aviso por WhatsApp automático (EvoAPI). Fuera de horario queda programado."""
    c = _order(db, cremation_id, tenant_id)
    if not fn.feature_on(c.tenant):
        raise HTTPException(status_code=403, detail="Los avisos a la familia no están incluidos en tu plan")
    try:
        return wa.send(db, c, data.step_id, data.message, data.send_now, current_user.id, finish=data.finish)
    except wa.SendError as e:
        raise HTTPException(status_code=e.status, detail={"error_code": e.code, "message": e.message})


class NoticeRequest(BaseModel):
    step_id: Optional[int] = None
    # Texto escrito en el panel (opcional; vacío = mensaje por defecto)
    message: Optional[str] = Field(default=None, max_length=fn.MAX_MESSAGE)


@router.post("/ops/orders/{cremation_id}/family-notices/whatsapp")
def whatsapp_notice(
    cremation_id: int,
    data: NoticeRequest,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Arma el mensaje de WhatsApp (link wa.me) y lo deja registrado."""
    c = _order(db, cremation_id, tenant_id)
    if not fn.feature_on(c.tenant):
        raise HTTPException(status_code=403, detail="Los avisos a la familia no están incluidos en tu plan")
    step_id = data.step_id or (c.technical.step_id if c.technical else None)  # sin indicar = fase actual
    result = fn.whatsapp_message(db, c.id, step_id, data.message)
    if not result.get("url"):
        raise HTTPException(status_code=422, detail="El cliente no tiene un celular válido registrado")
    fn.record_whatsapp(db, c.id, step_id, current_user.id)
    return result


@router.post("/ops/orders/{cremation_id}/family-notices/email")
async def email_notice(
    cremation_id: int,
    data: NoticeRequest,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Envía (o reenvía) el correo a la familia: de la fase indicada o, si la orden
    está entregada, el de agradecimiento con la invitación a la reseña de Google."""
    c = _order(db, cremation_id, tenant_id)
    if c.status in ("entregado", "completado") and not data.step_id:
        result = await fn.send_finish_email(db, c.id, current_user.id, force=True)
    else:
        step_id = data.step_id or (c.technical.step_id if c.technical else None)
        if not step_id:
            raise HTTPException(status_code=422, detail="La orden aún no tiene una fase")
        result = await fn.send_step_email(db, c.id, step_id, current_user.id, force=True, message=data.message)
    if not result.get("sent"):
        reasons = {"no_email": "El cliente no tiene correo registrado",
                   "plan": "Los avisos a la familia no están incluidos en tu plan"}
        raise HTTPException(status_code=422, detail=reasons.get(result.get("reason"), "No se pudo enviar el aviso"))
    return result


class NoticesConfig(BaseModel):
    on_finish: bool


def _config_out(tenant) -> dict:
    """Config + si el crematorio tiene enlace de reseña de Google (sin él, el correo final no lo invita)."""
    sm = tenant.social_media if tenant is not None and isinstance(tenant.social_media, dict) else {}
    return {**fn.notices_config(tenant), "enabled": fn.feature_on(tenant),
            "google_review": bool((sm.get("google_review") or "").strip())}


@router.get("/family-notices/config")
def get_notices_config(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    return _config_out(tenant)


@router.put("/family-notices/config")
def update_notices_config(
    data: NoticesConfig,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    if current_user.role not in (models.UserRole.admin, models.UserRole.creator):
        raise HTTPException(status_code=403, detail="Solo el administrador puede cambiar los avisos")
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    tenant.family_notices = {**(tenant.family_notices or {}), "on_finish": data.on_finish}
    db.commit()
    return _config_out(tenant)


@router.get("/feedback/summary")
def feedback_summary(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Promedio de la encuesta de las familias, distribución y últimos comentarios."""
    fb = models.ServiceFeedback
    avg, count = db.query(func.avg(fb.rating), func.count(fb.id)).filter(fb.tenant_id == tenant_id).one()
    dist = dict(db.query(fb.rating, func.count(fb.id)).filter(fb.tenant_id == tenant_id).group_by(fb.rating).all())
    recent = db.query(fb, models.Pet.name).join(models.Cremation, models.Cremation.id == fb.cremation_id) \
        .outerjoin(models.Pet, models.Pet.id == models.Cremation.pet_id) \
        .filter(fb.tenant_id == tenant_id).order_by(fb.created_at.desc()).limit(5).all()
    return {
        "average": round(float(avg), 2) if avg else None,
        "count": count,
        "distribution": {str(i): dist.get(i, 0) for i in range(1, 6)},
        "recent": [{"rating": r.rating, "comment": r.comment, "pet_name": pet, "created_at": r.created_at,
                    "cremation_id": r.cremation_id} for r, pet in recent],
    }


# --- Reseñas en Google (services/google_review.py) ----------------------------

class ReviewConfig(BaseModel):
    enabled: bool
    delay_days: int = Field(gr.DEFAULT_DELAY, ge=1, le=2)


def _review_config_out(tenant) -> dict:
    return {**gr.config(tenant), "available": gr.feature_on(tenant), "has_link": bool(gr.review_link(tenant)),
            "send_hour": gr.SEND_HOUR, "delays": list(gr.DELAYS)}


@router.get("/review-config")
def get_review_config(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    return _review_config_out(tenant)


@router.put("/review-config")
def update_review_config(
    data: ReviewConfig,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    if current_user.role not in (models.UserRole.admin, models.UserRole.creator):
        raise HTTPException(status_code=403, detail="Solo el administrador puede cambiar esta configuración")
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not gr.feature_on(tenant):
        raise HTTPException(status_code=403, detail="Las reseñas en Google no están incluidas en tu plan")
    try:
        gr.save_config(tenant, data.enabled, data.delay_days)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    db.commit()
    return _review_config_out(tenant)


@router.post("/ops/orders/{cremation_id}/family-notices/review")
async def send_review_now(
    cremation_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """«Enviar ahora»: adelanta la invitación a la reseña de Google."""
    c = _order(db, cremation_id, tenant_id)
    result = await gr.send_review_email(db, c.id, current_user.id, force=True)
    if not result.get("sent"):
        reasons = {"no_email": "El cliente no tiene correo registrado",
                   "no_link": "Falta el enlace de reseñas de Google en Perfil → Redes y reseñas",
                   "plan": "Las reseñas en Google no están incluidas en tu plan"}
        if result.get("reason") == "smtp_error":
            raise HTTPException(status_code=502, detail=f"El servidor de correo rechazó el envío: {result.get('error')}")
        raise HTTPException(status_code=422, detail=reasons.get(result.get("reason"), "No se pudo enviar la invitación"))
    return result


class ReviewAuto(BaseModel):
    enabled: bool


@router.put("/ops/orders/{cremation_id}/family-notices/review-auto")
def set_review_auto(
    cremation_id: int,
    data: ReviewAuto,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Check de la orden / «Cancelar envío»: activa o cancela la invitación automática
    a reseña de Google de esta orden. El aviso de fase final se envía igual."""
    c = _order(db, cremation_id, tenant_id)
    if not gr.feature_on(c.tenant):
        raise HTTPException(status_code=403, detail="Las reseñas en Google no están incluidas en tu plan")
    gr.set_auto(db, c, data.enabled, current_user.id)
    return gr.order_status(db, c)


@router.get("/review-emails")
def list_review_emails(
    state: Optional[str] = None,
    days: int = 30,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Invitaciones a reseña de las órdenes entregadas en los últimos `days` días:
    programadas, enviadas ✓ (el servidor de correo las aceptó), con error o que no saldrán."""
    if state not in (None, "", "sent", "scheduled", "failed", "skipped", gr.CANCELLED):
        raise HTTPException(status_code=400, detail="Estado inválido")
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not gr.feature_on(tenant):
        raise HTTPException(status_code=403, detail="Las reseñas en Google no están incluidas en tu plan")
    return gr.tenant_list(db, tenant, state or None, days=max(1, min(days, 90)))


class TrackingDesignUpdate(BaseModel):
    tracking_template: Optional[str] = None


def _tracking_design_out(db: Session, tenant: models.Tenant) -> dict:
    from app.services import tracking_templates as tt
    global_default = tt.get_global_default_template(db)
    available = tt.can_customize_tracking_design(tenant)
    active = tt.resolve_tracking_template(db, tenant)
    return {
        "active_template": active,
        "tenant_template": getattr(tenant, "tracking_template", None),
        "global_default": global_default,
        "available": available,
        "templates": tt.get_template_catalog(db, tenant),
    }


@router.get("/tracking-design-config")
def get_tracking_design_config(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Configuración del diseño visual de la página pública de seguimiento."""
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    return _tracking_design_out(db, tenant)


@router.put("/tracking-design-config")
def update_tracking_design_config(
    data: TrackingDesignUpdate,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    from app.services import tracking_templates as tt
    if current_user.role not in (models.UserRole.admin, models.UserRole.creator):
        raise HTTPException(status_code=403, detail="Solo el administrador puede cambiar esta configuración")
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tt.can_customize_tracking_design(tenant):
        raise HTTPException(
            status_code=403,
            detail="Personalizar la plantilla de seguimiento está disponible en planes PRO y ULTRA",
        )
    tpl = (data.tracking_template or "").strip().lower()
    valid_slugs = tt.get_all_valid_template_slugs(db)
    if tpl and tpl not in valid_slugs and tpl not in getattr(tt, "VALID_TEMPLATES", ()):
        raise HTTPException(status_code=400, detail="Plantilla inválida")
    tenant.tracking_template = tpl or None
    db.commit()
    db.refresh(tenant)
    return _tracking_design_out(db, tenant)


@router.get("/whatsapp-evo")
def whatsapp_evo_overview(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Configuración → WhatsApp Evo del crematorio (solo lectura; lo configura Vinzer)."""
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")
    return wa.tenant_overview(db, tenant)


# --- Operaciones → «WhatsApp familias» (services/whatsapp_families.py) ---------------

WHATSAPP_FAMILIES_ROLES = {"admin", "recepcion", "creator"}


@router.get("/whatsapp-families")
def whatsapp_families(
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    state: Optional[str] = None,
    q: Optional[str] = None,
    page: int = 1,
    page_size: int = 25,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user: models.User = Depends(get_current_user),
):
    """Qué familias aceptaron los avisos por WhatsApp con Moon, cuáles no y por dónde llegaron.
    Característica de plan `operaciones:whatsapp_familias`; roles admin / recepción."""
    from datetime import date, datetime, time, timedelta
    from zoneinfo import ZoneInfo
    from app.services import whatsapp_families as wf

    role = getattr(current_user.role, "value", current_user.role)
    if str(role).lower() not in WHATSAPP_FAMILIES_ROLES:
        raise HTTPException(status_code=403, detail="Solo administración y recepción ven esta sección")
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")
    if str(role).lower() != "creator" and not wf.tenant_allows(tenant):
        raise HTTPException(status_code=403, detail={
            "error": "Característica no incluida en tu plan", "feature": wf.FEATURE,
            "message": "Tu plan actual no incluye el seguimiento de familias por WhatsApp."})
    zone = ZoneInfo(tenant.timezone or "America/Santiago")

    def parse(v: Optional[str], plus_day: bool = False):
        if not v:
            return None
        try:
            d = date.fromisoformat(v)
        except ValueError:
            raise HTTPException(status_code=400, detail="Fecha inválida (AAAA-MM-DD)")
        return datetime.combine(d + timedelta(days=1 if plus_day else 0), time.min, tzinfo=zone)

    return wf.tenant_report(db, tenant, parse(date_from), parse(date_to, True), state=state,
                            q=(q or "")[:60] or None, page=page, page_size=page_size)
