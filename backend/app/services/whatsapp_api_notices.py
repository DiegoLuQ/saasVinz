"""Aviso de etapa por WhatsApp automático (EvoAPI) desde el modal de avance o la orden.

- PRO (`shared_pro`): plantilla `step_update` (texto fijo, solo lectura) + pie de baja.
- ULTRA (`dedicated_ultra`): texto libre del operador + `variables` de respaldo (si el
  chip se cae, EvoAPI manda la plantilla por el número compartido).
- Entre 21:30 y 08:30 (hora del crematorio) EvoAPI lo deja «diferido» hasta las 08:30,
  salvo «Enviar ahora».
- Sin cuenta / plan sin la característica → el panel sigue usando wa.me (family_notices).

Cada intento es una fila en ops_family_notices (channel='whatsapp_api') creada ANTES de
llamar a EvoAPI: su id va como Idempotency-Key y en metadata.notice_id, y los webhooks
actualizan su estado (services/evoapi_webhooks.py).
"""
from __future__ import annotations

import logging
from datetime import time as dtime

from sqlalchemy.orm import Session

from app import models
from app.services import evoapi
from app.services import family_notices as fn

logger = logging.getLogger(__name__)

CHANNEL = "whatsapp_api"
QUIET_START = dtime(21, 30)
QUIET_END = dtime(8, 30)

ERROR_MESSAGES = {
    "contact_opted_out": "La familia pidió no recibir avisos por WhatsApp (respondió BAJA).",
    "account_suspended": "El WhatsApp automático de tu crematorio está suspendido. Contacta a Vinzer.",
    "template_required": "En tu plan el aviso usa el texto oficial: no se puede enviar texto libre.",
    "rate_limit_exceeded": "Se enviaron demasiados avisos en poco tiempo. Intenta en unos segundos.",
    "recipient_not_allowed_in_test": "Ambiente de pruebas: ese número no está autorizado para recibir WhatsApp.",
    "invalid_number": "El celular del cliente no es válido para WhatsApp.",
    "network_error": "El servicio de WhatsApp no respondió. Intenta nuevamente.",
    "not_configured": "El WhatsApp automático no está configurado.",
    "idempotency_conflict": "Ese aviso ya se envió con otro contenido.",
    "not_activated": "La familia aún no escribe al angelito: el WhatsApp automático se habilita cuando lo active desde el formulario.",
}


def _tenant_tz(tenant) -> str:
    return (getattr(tenant, "timezone", None) or "America/Santiago").strip() or "America/Santiago"


def _now(db: Session, tenant):
    from app.utils.time import get_tenant_now
    return get_tenant_now(db, tenant.id)


def is_quiet_hours(now) -> bool:
    t = now.time()
    return t >= QUIET_START or t < QUIET_END


def _step(db: Session, cremation, step_id: int | None):
    sid = step_id or (cremation.technical.step_id if cremation.technical else None)
    return db.query(models.WorkflowStep).filter(models.WorkflowStep.id == sid,
                                                models.WorkflowStep.tenant_id == cremation.tenant_id).first() if sid else None


def _is_finished(cremation, finish: bool = False) -> bool:
    """Aviso de cierre: la orden ya está entregada, o se está por concluir (vista previa del
    modal «Finalizar», antes de marcarla entregada)."""
    return bool(finish) or cremation.status in ("entregado", "completado")


def _variables(tenant, cremation, step, finish: bool = False) -> dict:
    finished = _is_finished(cremation, finish)
    from app.services.whatsapp_activation import assistant_name
    customer = fn._customer(cremation)
    return {
        "pet_name": (cremation.pet.name if cremation.pet else None) or "su mascota",
        "family_name": fn._first_name(customer.name if customer else None) or "Hola",
        "assistant_name": assistant_name(tenant),
        "step_name": step.name if step and not finished else "Fase final",
        "tracking_url": fn.tracking_url(tenant, cremation) or "",
        # Códigos que la familia ve (recibo / seguimiento). El id interno va solo en metadata.
        **order_codes(cremation),
    }


def order_codes(cremation) -> dict:
    """«OC 1018» (oc_number) y el código de seguimiento (verification_code, el que se
    busca en track.*). Ambos los conoce la familia; el id interno (ord_56) no."""
    return {
        "order_number": str(cremation.oc_number) if cremation.oc_number is not None else "",
        "tracking_code": cremation.verification_code or "",
    }


def _template(cremation, finish: bool = False) -> str:
    return evoapi.TEMPLATE_FINISH if _is_finished(cremation, finish) else evoapi.TEMPLATE


def default_free_text(cremation, step, finish: bool = False) -> str:
    """Texto propuesto en ULTRA (editable). El enlace de seguimiento se agrega al enviar."""
    customer = fn._customer(cremation)
    pet = (cremation.pet.name if cremation.pet else None) or "tu mascota"
    if _is_finished(cremation, finish):
        return fn.default_finish_message(customer.name if customer else None, pet)
    return fn.default_step_message(customer.name if customer else None, pet, step.name if step else "siguiente")


def _with_link(text: str, url: str | None) -> str:
    text = (text or "").strip()
    if url and url not in text:
        text = f"{text} Puedes seguir el servicio aquí: {url}"
    return text[:fn.MAX_MESSAGE + 300]


def order_status(db: Session, cremation) -> dict:
    """Bloque `whatsapp_api` de GET .../family-notices: si la orden avisa por API y por qué no."""
    tenant = cremation.tenant
    mode = evoapi.active_mode(tenant)
    if not mode:
        return {"available": False, "mode": None}
    customer = fn._customer(cremation)
    from app.services.whatsapp_activation import activation_for, assistant_name
    activation = activation_for(db, cremation)
    # El número que escribió al angelito es el WhatsApp real de la familia
    phone = evoapi.normalize_phone((activation or {}).get("phone") or (customer.phone if customer else None))
    opted = customer.whatsapp_opt_out_at if customer else None
    reason = None
    if not phone:
        reason = "no_phone"
    elif opted:
        reason = "opted_out"
    elif not activation:
        # Sin la confirmación de la familia (escribió el código a Moon) no se le escribe solo
        reason = "not_activated"
    elif not evoapi.recipient_allowed(phone):
        reason = "test_not_allowed"
    elif not evoapi.gateway_up():
        # EvoAPI caído: no se ofrece el automático (el modal propone WhatsApp manual)
        reason = "gateway_down"
    cfg = evoapi.tenant_config(tenant)
    return {
        "available": True,
        "mode": mode,
        "editable": mode == evoapi.MODE_DEDICATED,
        "phone": phone,
        "can_send": reason is None,
        "reason": reason,
        "opted_out_at": opted,
        "opted_out_scope": customer.whatsapp_opt_out_scope if customer else None,
        "quiet_hours": is_quiet_hours(_now(db, tenant)),
        "quiet_window": "21:30 – 08:30",
        "fallback_to_shared": cfg["fallback_to_shared"],
        "activated": bool(activation),
        "activated_at": (activation or {}).get("at"),
        "assistant_name": assistant_name(tenant),  # quién lo envía (Moon en PRO)
    }


def preview(db: Session, cremation, step_id: int | None, message: str | None = None, finish: bool = False) -> dict:
    """Texto que recibirá la familia. PRO = plantilla oficial (EvoAPI); ULTRA = texto libre."""
    tenant = cremation.tenant
    mode = evoapi.active_mode(tenant)
    if not mode:
        return {"available": False}
    step = _step(db, cremation, step_id)
    variables = _variables(tenant, cremation, step, finish)
    if mode == evoapi.MODE_DEDICATED:
        text = fn._clean_message(message) or default_free_text(cremation, step, finish)
        return {"available": True, "mode": mode, "editable": True, "text": text,
                "full_text": _with_link(text, variables["tracking_url"]), "exact": True}
    try:
        r = evoapi.preview(variables=variables, account_code=tenant.evoapi_account_code,
                           event_at=_now(db, tenant).isoformat(timespec="seconds"), timezone=_tenant_tz(tenant),
                           include_opt_out_footer=True, template=_template(cremation, finish))
        return {"available": True, "mode": mode, "editable": False, "text": r.get("rendered_text") or "",
                "full_text": r.get("rendered_text") or "", "char_count": r.get("char_count"), "exact": True}
    except evoapi.EvoApiError as e:
        # Sin EvoAPI la vista previa es aproximada; no bloquea el avance.
        logger.warning("Vista previa EvoAPI no disponible (orden %s): %s", cremation.id, e.message)
        approx = (f"🕊️ {variables['family_name']}, te cuento que {variables['pet_name']} pasó a la etapa "
                  f"«{variables['step_name']}». Estoy pendiente y te avisaré del siguiente paso.\n\n"
                  f"Sigue el servicio aquí: {variables['tracking_url']}\n— {variables['assistant_name']}, de {tenant.name}"
                  "\n\n_Si no deseas recibir más avisos de este servicio, responde únicamente BAJA._")
        return {"available": True, "mode": mode, "editable": False, "text": approx, "full_text": approx, "exact": False}


class SendError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def send(db: Session, cremation, step_id: int | None, message: str | None, send_now: bool,
         user_id: int | None, finish: bool = False) -> dict:
    """Encola el aviso en EvoAPI. Devuelve el aviso creado; SendError si no salió."""
    tenant = cremation.tenant
    mode = evoapi.active_mode(tenant)
    if not mode:
        raise SendError(422, "not_available", "Este crematorio no tiene WhatsApp automático")
    status = order_status(db, cremation)
    if not status["can_send"]:
        code = {"no_phone": "invalid_number", "opted_out": "contact_opted_out", "not_activated": "not_activated",
                "test_not_allowed": "recipient_not_allowed_in_test", "gateway_down": "network_error"}[status["reason"]]
        raise SendError(409 if code == "contact_opted_out" else 503 if code == "network_error" else 422,
                        code, ERROR_MESSAGES[code])

    step = _step(db, cremation, step_id)
    finished = _is_finished(cremation, finish)
    variables = _variables(tenant, cremation, step, finished)
    phone = status["phone"]
    text = None
    if mode == evoapi.MODE_DEDICATED:
        text = _with_link(fn._clean_message(message) or default_free_text(cremation, step, finished), variables["tracking_url"])

    notice = models.FamilyNotice(
        tenant_id=cremation.tenant_id, cremation_id=cremation.id, step_id=step.id if step else None,
        kind="finish" if finished else "step", channel=CHANNEL, sent_to=phone, created_by=user_id,
        status="sent", delivery_status="queued", message_text=text,
    )
    db.add(notice)
    db.flush()

    payload = {
        "account_code": tenant.evoapi_account_code,
        "to": phone,
        "variables": variables,
        "include_opt_out_footer": mode == evoapi.MODE_SHARED,
        "send_now": bool(send_now),
        "timezone": _tenant_tz(tenant),
        "metadata": {"order_id": f"ord_{cremation.id}", "order_number": variables["order_number"],
                     "tracking_code": variables["tracking_code"], "notice_id": notice.id,
                     "event_at": _now(db, tenant).isoformat(timespec="seconds")},
    }
    if mode == evoapi.MODE_SHARED:
        payload["template"] = _template(cremation, finished)
        payload["template_set"] = evoapi.TEMPLATE_SET
    else:
        payload["message"] = text

    try:
        _, r = evoapi.send_message(payload, idempotency_key=f"vinzer_notice_{notice.id}")
    except evoapi.EvoApiError as e:
        notice.status = "failed"
        notice.delivery_status = "failed"
        notice.error = f"{e.code}: {e.message}"[:300]
        if e.code == "contact_opted_out":
            customer = fn._customer(cremation)
            if customer and not customer.whatsapp_opt_out_at:
                from app.utils import tz
                customer.whatsapp_opt_out_at = tz.get_now()
                customer.whatsapp_opt_out_scope = "order"
        db.commit()
        http = e.status if e.status in (409, 422, 423, 429) else 502
        raise SendError(http, e.code, ERROR_MESSAGES.get(e.code) or e.message)

    notice.provider_message_id = r.get("message_id")
    notice.delivery_status = r.get("status") if r.get("status") in ("queued", "deferred", "sent") else "queued"
    notice.channel_used = (r.get("channel_used") or None)
    notice.fallback_applied = r.get("fallback_applied")
    from app.services.evoapi_webhooks import _parse_dt
    notice.scheduled_for = _parse_dt(r.get("scheduled_for"))
    db.commit()
    return serialize(notice)


def serialize(n) -> dict:
    return {
        "id": n.id, "channel": n.channel, "status": n.status, "delivery_status": n.delivery_status,
        "scheduled_for": n.scheduled_for, "channel_used": n.channel_used, "fallback_applied": n.fallback_applied,
        "delivered_at": n.delivered_at, "read_at": n.read_at, "error": n.error, "sent_to": n.sent_to,
    }


def _assistant(tenant) -> str:
    from app.services.whatsapp_activation import assistant_name
    return assistant_name(tenant)


def tenant_overview(db: Session, tenant) -> dict:
    """Configuración → WhatsApp Evo (solo lectura): lo que Vinzer configuró y cómo van los envíos."""
    from datetime import timedelta
    from sqlalchemy import func
    from app.utils import tz

    cfg = evoapi.tenant_config(tenant)
    mode = evoapi.active_mode(tenant)
    since = tz.get_now() - timedelta(days=30)
    counts = dict(
        db.query(models.FamilyNotice.delivery_status, func.count())
        .filter(models.FamilyNotice.tenant_id == tenant.id, models.FamilyNotice.channel == CHANNEL,
                models.FamilyNotice.created_at >= since)
        .group_by(models.FamilyNotice.delivery_status).all()
    )
    opted_out = db.query(func.count(models.Customer.id)).filter(
        models.Customer.tenant_id == tenant.id, models.Customer.whatsapp_opt_out_at.isnot(None)).scalar() or 0
    if mode:
        state = "active"
    elif not evoapi.plan_allows(tenant):
        state = "not_in_plan"
    elif not tenant.evoapi_account_code:
        state = "pending_setup"
    elif cfg["status"] == "suspended":
        state = "suspended"
    else:
        state = "inactive"
    dedicated = cfg["mode"] == evoapi.MODE_DEDICATED
    return {
        "state": state,
        "plan_allows": evoapi.plan_allows(tenant),
        "mode": cfg["mode"] if tenant.evoapi_account_code else None,
        "editable_text": dedicated,
        "fallback_to_shared": cfg["fallback_to_shared"] if dedicated else False,
        "tenant_phone": cfg["tenant_phone"],
        "channel": {"status": cfg["channel"]["status"], "phone": cfg["channel"]["phone"]} if dedicated else None,
        "quiet_window": "21:30 – 08:30",
        "last_30_days": {
            "total": sum(counts.values()),
            "delivered": counts.get("delivered", 0) + counts.get("read", 0),
            "read": counts.get("read", 0),
            "scheduled": counts.get("deferred", 0),
            "pending": counts.get("queued", 0) + counts.get("sent", 0),
            "failed": counts.get("failed", 0),
        },
        "opted_out_customers": opted_out,
        # Número asignado: desde aquí salen los avisos y a este escribe la familia
        "sender_phone": ((evoapi.moon_channel(tenant) or {}).get("phone")
                         if tenant.evoapi_account_code and mode else None),
        "assistant_name": _assistant(tenant),
    }
