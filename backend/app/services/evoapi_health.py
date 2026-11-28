"""Vigilancia de EvoAPI: ¿el gateway responde?

Cada 5 min (bloqueo 815006) llama a GET /v1/health con la conexión guardada. Tras
`FAILS_TO_ALERT` fallas seguidas (≈10 min, para no alarmar por un corte de segundos)
avisa UNA vez por caída: notificación en la campana del SuperAdmin (`whatsapp_gateway`)
+ correo a notification_recipients(). Cuando vuelve a responder avisa «volvió» con la
duración. Estado en sys_saas_config.evoapi_state["gateway"] =
{state on|off, fails, since, checked_at, error, alerted}; se escribe con jsonb_set para no
pisar las otras claves que actualiza la recuperación de eventos al mismo tiempo.
"""
from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.services import evoapi
from app.utils import tz

logger = logging.getLogger(__name__)

LOCK_ID = 815006  # backups 815001, saldo IA 815002, memoriales 815003, reseñas 815004, eventos EvoAPI 815005
INTERVAL_SECONDS = 300
FIRST_DELAY_SECONDS = 120
FAILS_TO_ALERT = 2
ACTION_URL = "/dashboard/configuracion"


def _read(db: Session) -> dict:
    raw = db.execute(text("SELECT evoapi_state FROM sys_saas_config ORDER BY id LIMIT 1")).scalar()
    if isinstance(raw, str):
        raw = json.loads(raw or "{}")
    g = (raw or {}).get("gateway") if isinstance(raw, dict) else None
    return dict(g) if isinstance(g, dict) else {}


def _write(db: Session, gateway: dict) -> None:
    db.execute(text("""
        UPDATE sys_saas_config
        SET evoapi_state = jsonb_set(COALESCE(evoapi_state::jsonb, '{}'::jsonb), '{gateway}', CAST(:g AS jsonb))::json
        WHERE id = (SELECT id FROM sys_saas_config ORDER BY id LIMIT 1)
    """), {"g": json.dumps(gateway, ensure_ascii=False, default=str)})


def _duration(since: str | None, now: datetime) -> str:
    try:
        start = datetime.fromisoformat(since) if since else None
    except ValueError:
        start = None
    if not start:
        return ""
    mins = max(1, int((now - start).total_seconds() // 60))
    return f"{mins} min" if mins < 120 else f"{mins // 60} h {mins % 60} min"


def evaluate(previous: dict, ok: bool, error: str | None, now: datetime) -> tuple[dict, str | None]:
    """Nuevo estado + alerta a enviar ('down' | 'up' | None). Pura, para probarla sin red."""
    st = dict(previous)
    st["checked_at"] = now.isoformat(timespec="seconds")
    if ok:
        alert = "up" if st.get("alerted") else None
        if alert:
            st["down_for"] = _duration(st.get("since"), now)
        st.update({"state": "on", "fails": 0, "error": None, "alerted": False})
        if previous.get("state") != "on":
            st["since"] = st["checked_at"]
        return st, alert
    fails = int(st.get("fails") or 0) + 1
    if previous.get("state") != "off" or not st.get("since"):
        st["since"] = st["checked_at"]
    st.update({"state": "off", "fails": fails, "error": (error or "")[:300]})
    if fails >= FAILS_TO_ALERT and not st.get("alerted"):
        st["alerted"] = True
        return st, "down"
    return st, None


def _texts(kind: str, st: dict) -> tuple[str, str]:
    if kind == "down":
        return ("EvoAPI no responde",
                f"El gateway de WhatsApp automático no responde desde {st.get('since', '')[11:16]} "
                f"({st.get('error') or 'sin respuesta'}). Los avisos por WhatsApp automático fallarán; "
                "el correo sigue funcionando. Revisa Configuración → WhatsApp automático.")
    return ("EvoAPI volvió a responder",
            f"El gateway de WhatsApp automático responde otra vez (estuvo caído {st.get('down_for') or 'unos minutos'}). "
            "Los avisos que fallaron en ese rato hay que reenviarlos desde la orden.")


def _check() -> tuple[bool, str | None]:
    try:
        evoapi.health()
        return True, None
    except evoapi.EvoApiError as e:
        if e.status:  # responde pero rechaza (clave, error interno): no es una caída
            return True, None
        return False, e.message
    except Exception as e:  # noqa: BLE001
        return False, str(e)[:200]


async def check_once(db: Session) -> tuple[str, str, str] | None:
    """Revisa y deja el estado (y la notificación) en la sesión SIN commit: el bloqueo
    consultivo es de la conexión y un commit la devolvería al pool antes de soltarlo.
    Devuelve (alerta, título, mensaje) para enviar el correo después del commit."""
    if not await asyncio.to_thread(evoapi.configured):
        return None
    ok, error = await asyncio.to_thread(_check)
    now = tz.get_now()
    st, alert = evaluate(_read(db), ok, error, now)
    _write(db, st)
    if alert:
        from app.api.internal.common.models import Notification, NotificationPriority, RecipientType
        title, message = _texts(alert, st)
        db.add(Notification(title=title, message=message, type="whatsapp_gateway", recipient_type=RecipientType.admin,
                            priority=NotificationPriority.high if alert == "down" else NotificationPriority.normal,
                            action_url=ACTION_URL, data={"state": st["state"], "since": st.get("since")}))
        logger.warning("EvoAPI %s: %s", alert, message)
        return alert, title, message
    return None


async def _email(title: str, message: str) -> None:
    try:
        from app.services.email import notification_recipients, send_action_email
        await send_action_email(notification_recipients(), title, title, [message], None, None,
                                "Aviso automático: se revisa cada 5 minutos y se avisa una vez por caída.",
                                kicker="WhatsApp automático")
    except Exception:  # noqa: BLE001
        logger.exception("EvoAPI: no se pudo enviar el correo de alerta")


async def health_watch_loop() -> None:
    from app.core.tenant_context import apply_bypass_rls
    from app.database import SessionLocal

    await asyncio.sleep(FIRST_DELAY_SECONDS)
    while True:
        db = SessionLocal()
        result = None
        try:
            apply_bypass_rls(db)
            if db.execute(text("SELECT pg_try_advisory_lock(:id)"), {"id": LOCK_ID}).scalar():
                try:
                    result = await check_once(db)
                finally:
                    db.execute(text("SELECT pg_advisory_unlock(:id)"), {"id": LOCK_ID})
                    db.commit()
            if result:
                await _email(result[1], result[2])
        except Exception:  # noqa: BLE001
            db.rollback()
            logger.exception("Error vigilando EvoAPI")
        finally:
            db.close()
        await asyncio.sleep(INTERVAL_SECONDS)
