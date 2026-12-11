"""WhatsApp «angelito»: la familia inicia la conversación al terminar el formulario.

1. submit-form → `offer()`: si el crematorio tiene WhatsApp automático, el registro recibe
   un código de activación (VZ-XXXXXXX, un solo uso, vence en 7 días) y la pantalla final
   muestra el botón «Conoce a tu angelito» (wa.me al número activo de EvoAPI con el texto
   ya escrito).
2. La familia envía el mensaje → webhook `message.inbound` → `handle_inbound()`: valida el
   código, marca la activación (registro + cliente; el número que escribió pasa a ser el de
   los avisos) y responde la plantilla `welcome` del angelito con el resumen.

Lo valida solo Vinzer: EvoAPI reenvía el texto. Al activar se pide el opt-in limitado a esa
cuenta (V2.10). Un mensaje sin código de un número ya activado recibe `auto_reply` (1 cada 12 h).
"""
from __future__ import annotations

import logging
import re
import secrets
from datetime import timedelta
from urllib.parse import quote

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import models
from app.services import evoapi
from app.utils import tz

logger = logging.getLogger(__name__)

CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # sin 0/O/1/I/L
CODE_LEN = 7  # VZ-XXXXXXX (30-11-2026; antes 5). 31^7 ≈ 27.500 M combinaciones
# Los códigos VZ-XXXXX (5) ya entregados se siguen aceptando hasta que venzan (7 días).
CODE_RE = re.compile(r"\bVZ[-\s]?([A-Z2-9]{7}|[A-Z2-9]{5})\b", re.IGNORECASE)
CODE_TTL = timedelta(days=7)
REPLY_MAX_AGE = timedelta(minutes=30)  # eventos recuperados más viejos: se activa sin responder
MAX_INBOUND_PER_HOUR = 20  # intentos con código por número
DEFAULT_ASSISTANT = "Moon"  # nombre del bot de Vinzer (25-11-2026)
WELCOME_SET = "angelito_v1"  # único juego con `welcome` hoy (V2.10)
MAX_LINES = 8


def assistant_name(tenant) -> str:
    """Nombre del angelito (bot_name). PRO (número compartido) = siempre «Moon»: la identidad
    del canal compartido es una sola. ULTRA (chip propio) = el que se configure."""
    cfg = tenant.evoapi_config if isinstance(getattr(tenant, "evoapi_config", None), dict) else {}
    if cfg.get("mode") != "dedicated_ultra":
        return DEFAULT_ASSISTANT
    return (cfg.get("assistant_name") or "").strip()[:30] or DEFAULT_ASSISTANT


def _new_code(db: Session) -> str:
    for _ in range(20):
        code = "VZ-" + "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LEN))
        taken = db.query(models.FormSubmission.id).filter(models.FormSubmission.wa_code == code).first()
        if not taken:
            return code
    raise RuntimeError("No se pudo generar un código de activación único")


def _first_name(full: str | None) -> str:
    return (full or "").strip().split(" ")[0][:40] or "Hola"


def _clp(value) -> str:
    try:
        return "$" + f"{round(float(value)):,}".replace(",", ".")
    except (TypeError, ValueError):
        return ""


def summary(submission) -> tuple[list[str], str | None]:
    """Líneas del resumen + total formateado (None si no hay precio que mostrar)."""
    services = submission.selected_services if isinstance(submission.selected_services, list) else []
    pet = submission.pet_data if isinstance(submission.pet_data, dict) else {}
    owner = submission.owner_data if isinstance(submission.owner_data, dict) else {}
    lines: list[str] = []
    total = 0.0
    for s in services:
        if not isinstance(s, dict) or not s.get("name"):
            continue
        name = str(s["name"])[:60]
        if s.get("price_on_request"):
            lines.append(f"{name} (a cotizar)")
            continue
        price = float(s.get("price") or 0)
        total += price
        lines.append(name)
    tier = pet.get("weightTier") if isinstance(pet.get("weightTier"), dict) else {}
    if tier.get("label") or pet.get("size"):
        lines.append(f"Tamaño: {str(tier.get('label') or pet.get('size'))[:50]}")
        total += float(tier.get("price") or 0)
    transport = owner.get("transport") if isinstance(owner.get("transport"), dict) else None
    if transport and transport.get("show_prices") and not transport.get("uncovered"):
        total += float(transport.get("total") or 0)
        lines.append("Traslado")
    lines = [ln[:80] for ln in lines][:MAX_LINES]
    return lines, (_clp(total) if total > 0 else None)


def offer(db: Session, tenant, submission, renew: bool = False) -> dict | None:
    """Asigna el código y devuelve lo que necesita el botón. None = sin WhatsApp automático.
    El texto del mensaje es SIEMPRE el mismo para un registro (mismo código): es la constancia
    de que la familia aceptó los avisos. renew=True (correos posteriores) da 7 días más a un
    código vencido que nunca se usó, sin cambiarlo."""
    if not evoapi.active_mode(tenant) or not evoapi.tenant_config(tenant)["offer_moon"]:
        return None
    channel = evoapi.moon_channel(tenant)  # nunca el teléfono del crematorio
    if not channel:
        return None
    code = submission.wa_code or _new_code(db)
    submission.wa_code = code
    state = dict(submission.wa_state or {})
    exp = evoapi_dt(state.get("expires_at")) if state.get("expires_at") else None
    if not exp or (renew and exp < tz.get_now() and not state.get("activated_at")):
        state["expires_at"] = (tz.get_now() + CODE_TTL).isoformat()
    submission.wa_state = state
    db.commit()
    owner = submission.owner_data or {}
    pet = submission.pet_data or {}
    message = (f"Hola, soy {_first_name(owner.get('fullName'))}. Registré a {(pet.get('name') or 'mi mascota')[:40]} "
               f"con {tenant.name}. Código {code}")
    url = f"https://wa.me/{channel['phone']}?text={quote(message)}"
    from app.services.whatsapp_families import click_url
    return {
        "code": code,
        "assistant_name": assistant_name(tenant),
        "phone": channel["phone"],
        "url": url,
        # QR del computador: pasa por /api/public/moon/r/... para contar el escaneo
        # (en local no hay host público → directo a WhatsApp)
        "qr_url": click_url(tenant, code, "qr") or url,
    }


# --- Mensaje entrante ----------------------------------------------------------------

def _recent_inbound(db: Session, phone: str) -> int:
    """Intentos con código del mismo número en la última hora (los demás mensajes no cuentan)."""
    return db.execute(text("""
        SELECT count(*) FROM sys_evoapi_events
        WHERE event_type = 'message.inbound' AND received_at > now() - interval '1 hour'
          AND (payload->'data'->>'from' = :p OR payload->'data'->>'phone' = :p)
          AND payload->'data'->>'text' ~* 'VZ[- ]?[A-Z2-9]{5}'
    """), {"p": phone}).scalar() or 0


def _send(payload: dict, key: str) -> dict | None:
    try:
        _, r = evoapi.send_message(payload, idempotency_key=key)
        return r
    except evoapi.EvoApiError as e:
        logger.warning("Respuesta del angelito no enviada (%s): %s", e.code, e.message)
        return {"error": f"{e.code}: {e.message}"[:200]}


def _reply_invalid(account_code: str | None, phone: str, inbound_id: str | None, tenant=None) -> None:
    if not account_code or not evoapi.recipient_allowed(phone):
        return
    _send({"account_code": account_code, "to": phone, "template": "code_invalid", "template_set": WELCOME_SET,
           "variables": {"assistant_name": assistant_name(tenant) if tenant else DEFAULT_ASSISTANT,
                         **({"support_phone": _support_phone(tenant)} if tenant else {})},
           "reply_to": inbound_id, "send_now": True, "timezone": "America/Santiago",
           "metadata": {"kind": "code_invalid"}}, key=f"vinzer_codeinv_{inbound_id or secrets.token_hex(6)}")


def _tracking_url(tenant, submission) -> str:
    from app.services.form_submission_notifications import _tracking_base
    pet = (submission.pet_data or {}).get("name") or "mascota"
    return f"{_tracking_base()}/{tenant.slug}/track/{quote(pet)}/{submission.code}"


AUTO_REPLY_EVERY = timedelta(hours=12)  # igual que el límite de EvoAPI (doble barrera)


def _support_phone(tenant) -> str:
    return display_phone(evoapi.tenant_config(tenant)["tenant_phone"] or evoapi.normalize_phone(tenant.phone))


def _send_welcome(tenant, sub, phone: str, inbound_id: str | None, state: dict) -> None:
    """Bienvenida de Moon con el resumen. Deja en `state` el id o el motivo si no salió."""
    if not evoapi.recipient_allowed(phone):
        state["welcome_error"] = "recipient_not_allowed_in_test: número no autorizado en el ambiente de pruebas"
        return
    owner = sub.owner_data or {}
    lines, total = summary(sub)
    cfg = evoapi.tenant_config(tenant)
    variables = {
        "family_name": _first_name(owner.get("fullName")),
        "assistant_name": assistant_name(tenant),
        "pet_name": ((sub.pet_data or {}).get("name") or "tu mascota")[:40],
        "tracking_url": _tracking_url(tenant, sub),
        "summary_lines": lines,
        "support_phone": _support_phone(tenant),
    }
    if total:
        variables["total"] = total  # V2.10: EvoAPI arma «Total: …»; sin total la línea se omite
    r = _send({"account_code": tenant.evoapi_account_code, "to": phone, "template": "welcome",
               "template_set": WELCOME_SET, "variables": variables, "reply_to": inbound_id,
               "include_opt_out_footer": cfg["mode"] == evoapi.MODE_SHARED, "send_now": True,
               "timezone": (tenant.timezone or "America/Santiago"),
               "metadata": {"kind": "welcome", "submission_id": sub.id}},
              key=f"vinzer_welcome_{sub.id}")
    if r and r.get("message_id"):
        state["welcome_message_id"] = r["message_id"]
        state.pop("welcome_error", None)
    elif r and r.get("error"):
        state["welcome_error"] = r["error"]


def _opt_in(phone: str, account_code: str | None, inbound_id: str | None, state: dict) -> None:
    """Escribir con su código = acepta avisos de ESE crematorio (V2.10: opt-in por cuenta)."""
    if not account_code:
        return
    try:
        r = evoapi.opt_in(phone, account_code, inbound_id)
        state["opt_in"] = "reactivated" if r.get("previously_opted_out") else "ok"
    except evoapi.EvoApiError as e:
        logger.warning("Opt-in EvoAPI falló (%s): %s", e.code, e.message)
        state["opt_in"] = f"error: {e.code}"[:80]


def _auto_reply(db: Session, phone: str, account_code: str | None, inbound_id: str | None, fresh: bool) -> str:
    """Mensaje sin código: Moon recuerda que solo envía avisos y da el teléfono del equipo.
    Solo si se sabe de qué crematorio es (cuenta del evento o el número ya activó un registro)."""
    # Índice ix_web_form_submissions_wa_phone (expresión, solo registros con código)
    q = db.query(models.FormSubmission).filter(
        models.FormSubmission.wa_code.isnot(None),
        text("(web_form_submissions.wa_state ->> 'phone') = :wa_phone"),
    ).params(wa_phone=phone)
    if account_code:
        tenant_ids = [r.id for r in db.query(models.Tenant.id).filter(models.Tenant.evoapi_account_code == account_code)]
        q = q.filter(models.FormSubmission.tenant_id.in_(tenant_ids or [0]))
    sub = q.order_by(models.FormSubmission.id.desc()).first()
    if not sub:
        return "inbound:no_code"
    tenant = sub.tenant
    state = dict(sub.wa_state or {})
    last = evoapi_dt(state.get("auto_reply_at")) if state.get("auto_reply_at") else None
    now = tz.get_now()
    if (not fresh or not evoapi.active_mode(tenant) or not evoapi.recipient_allowed(phone)
            or (last and now - last < AUTO_REPLY_EVERY)):
        return "inbound:no_code"
    _send({"account_code": tenant.evoapi_account_code, "to": phone, "template": "auto_reply",
           "template_set": WELCOME_SET, "reply_to": inbound_id, "send_now": True,
           "variables": {"assistant_name": assistant_name(tenant), "support_phone": _support_phone(tenant)},
           "timezone": (tenant.timezone or "America/Santiago"),
           "metadata": {"kind": "auto_reply", "submission_id": sub.id}},
          key=f"vinzer_autoreply_{inbound_id or secrets.token_hex(6)}")
    state["auto_reply_at"] = now.isoformat()
    sub.wa_state = state
    return "inbound:auto_reply"


def handle_subscribed(db: Session, data: dict, account_code: str | None, occurred) -> str:
    """contact.subscribed: EvoAPI ya reconoció el código (data.subscription_code) y a veces NO
    reenvía el message.inbound (caso OC 1018). Activa igual que el mensaje; si llegan los dos,
    el segundo queda «already_active» (sin segunda bienvenida). Código desconocido = no se
    responde nada (el aviso de código inválido lo da el message.inbound, si llega)."""
    code = str(data.get("subscription_code") or "").strip()
    if not CODE_RE.search(code):
        code = ""
    text_ = code or str(data.get("raw_text") or "")
    return handle_inbound(db, {"phone": data.get("phone") or data.get("from"), "text": text_,
                               "message_id": data.get("message_id")},
                          account_code, occurred, reply_invalid=False, auto_reply=False)


def handle_inbound(db: Session, data: dict, account_code: str | None, occurred,
                   reply_invalid: bool = True, auto_reply: bool = True) -> str:
    """Procesa un mensaje de la familia. No hace commit (lo hace quien llama)."""
    phone = evoapi.normalize_phone(data.get("from") or data.get("phone"))
    body = str(data.get("text") or "")
    inbound_id = data.get("message_id")
    if not phone:
        return "inbound:no_phone"
    now = tz.get_now()
    fresh = occurred is None or (now - occurred) <= REPLY_MAX_AGE
    m = CODE_RE.search(body)
    if not m:
        return _auto_reply(db, phone, account_code, inbound_id, fresh) if auto_reply else "inbound:no_code"
    if _recent_inbound(db, phone) > MAX_INBOUND_PER_HOUR:
        return "inbound:flood"
    code = "VZ-" + m.group(1).upper()

    sub = db.query(models.FormSubmission).filter(models.FormSubmission.wa_code == code).first()
    tenant = sub.tenant if sub else None
    state = dict(sub.wa_state or {}) if sub else {}
    expired = bool(state.get("expires_at")) and (evoapi_dt(state["expires_at"]) or now) < now
    wrong_account = bool(account_code and tenant and tenant.evoapi_account_code
                         and account_code != tenant.evoapi_account_code
                         and evoapi.tenant_config(tenant)["mode"] == evoapi.MODE_DEDICATED)
    if not sub or sub.status == "deleted" or expired or wrong_account:
        if reply_invalid:
            _reply_invalid(account_code, phone, inbound_id, tenant)
        return "inbound:code_invalid"
    if state.get("activated_at"):
        if state.get("phone") != phone:
            if reply_invalid:
                _reply_invalid(account_code or tenant.evoapi_account_code, phone, inbound_id, tenant)
            return "inbound:code_used"
        # Mismo número otra vez: si la bienvenida nunca salió, se reintenta
        if state.get("welcome_message_id") or not fresh or not evoapi.active_mode(tenant):
            return "inbound:already_active"
        _send_welcome(tenant, sub, phone, inbound_id, state)
        sub.wa_state = state
        return "inbound:welcome_resent" if state.get("welcome_message_id") else "inbound:already_active"
    if not evoapi.active_mode(tenant):
        return "inbound:tenant_inactive"

    state.update({"activated_at": now.isoformat(), "phone": phone, "inbound_message_id": inbound_id})
    if sub.customer_id:
        customer = db.query(models.Customer).filter(models.Customer.id == sub.customer_id).first()
        if customer:
            mark_customer(customer, phone, now)
    _opt_in(phone, tenant.evoapi_account_code, inbound_id, state)
    if fresh:
        _send_welcome(tenant, sub, phone, inbound_id, state)
    sub.wa_state = state
    return "inbound:activated"


def display_phone(phone: str | None) -> str:
    """569XXXXXXXX → +56 9 XXXX XXXX (como lo lee una familia)."""
    p = evoapi.normalize_phone(phone)
    return f"+56 9 {p[3:7]} {p[7:]}" if p else ""


def evoapi_dt(value):
    from app.services.evoapi_webhooks import _parse_dt
    return _parse_dt(value)


def mark_customer(customer, phone: str, when) -> None:
    customer.whatsapp_activated_at = when
    customer.whatsapp_phone = phone
    # Volver a escribir con su código = quiere los avisos de este crematorio
    customer.whatsapp_opt_out_at = None
    customer.whatsapp_opt_out_scope = None


def activation_for(db: Session, cremation) -> dict | None:
    """¿La familia de esta orden activó el angelito? {at, phone} o None."""
    from app.services.family_notices import _customer
    customer = _customer(cremation)
    if customer and customer.whatsapp_activated_at:
        return {"at": customer.whatsapp_activated_at, "phone": customer.whatsapp_phone}
    if not cremation.pet_id:
        return None
    sub = db.query(models.FormSubmission).filter(
        models.FormSubmission.tenant_id == cremation.tenant_id,
        models.FormSubmission.pet_id == cremation.pet_id,
        models.FormSubmission.wa_code.isnot(None),
    ).order_by(models.FormSubmission.id.desc()).first()
    st = (sub.wa_state or {}) if sub else {}
    if not st.get("activated_at"):
        return None
    return {"at": st["activated_at"], "phone": st.get("phone")}  # solo lectura


def copy_to_customer(submission, customer) -> None:
    """Al procesar el registro (create-customer): si la familia ya escribió a Moon, el
    cliente queda activado con ese número. Lo guarda quien llama (mismo commit)."""
    st = submission.wa_state if isinstance(getattr(submission, "wa_state", None), dict) else {}
    if customer is not None and st.get("activated_at") and not customer.whatsapp_activated_at:
        mark_customer(customer, st.get("phone"), evoapi_dt(st["activated_at"]) or tz.get_now())


def email_card(db: Session, tenant, submission=None, cremation=None) -> dict | None:
    """Bloque «Deja que Moon acompañe a X» para los correos a la familia (confirmación del
    formulario y avisos de etapa). Mismo enlace y mismo mensaje que la pantalla final
    (offer). None = sin WhatsApp automático, la familia ya activó o la orden no vino de un
    formulario. Un solo recordatorio por correo; si ya activó, no se insiste."""
    try:
        if cremation is not None:
            if activation_for(db, cremation) or not cremation.pet_id:
                return None
            submission = db.query(models.FormSubmission).filter(
                models.FormSubmission.tenant_id == cremation.tenant_id,
                models.FormSubmission.pet_id == cremation.pet_id,
            ).order_by(models.FormSubmission.id.desc()).first()
        st = (submission.wa_state or {}) if submission is not None else {}
        # Ya activó, o tocó «No, gracias» en la pantalla final: no se insiste
        if submission is None or st.get("activated_at") or st.get("declined_at"):
            return None
        off = offer(db, tenant, submission, renew=True)
    except Exception as e:  # noqa: BLE001 - el correo sale igual, sin el bloque
        logger.warning("No se pudo preparar el WhatsApp del angelito para el correo: %s", e)
        db.rollback()
        return None
    if not off:
        return None
    from app.services.whatsapp_families import click_url
    pet = ((submission.pet_data or {}).get("name") or "tu compañero").strip()[:40]
    return {
        "title": f"Deja que {off['assistant_name']} acompañe a {pet}",
        "text": f"Te avisará por WhatsApp en cada etapa, hasta que {pet} vuelva a casa.",
        "button_label": f"Activar los avisos de {pet}",
        "url": click_url(tenant, off["code"], "email") or off["url"],  # cuenta el clic del correo
        "note": "Se abrirá WhatsApp: solo toca Enviar.",
    }
