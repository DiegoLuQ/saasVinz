"""Eventos de EvoAPI → Vinzer (webhook + recuperación con GET /v1/events).

- Deduplicación por `event_id` en sys_evoapi_events (el mismo evento puede llegar por
  webhook, por reintento y por la recuperación: se procesa una sola vez).
- message.*: actualiza el aviso (ops_family_notices) por `provider_message_id`, o por
  `metadata.notice_id` si aún no se guardó el id. Los estados nunca retroceden
  (un «sent» atrasado no pisa un «read»).
- contact.opted_out / opted_in: marca / quita la baja de WhatsApp en todos los
  clientes de ese crematorio con ese celular.
- channel.status: sin account_code = canal compartido de la plataforma
  (sys_saas_config.evoapi_state); con account_code = chip ULTRA del crematorio.
  Una desconexión avisa al SuperAdmin.
- message.inbound / contact.subscribed: activación del angelito con el código del formulario
  (services/whatsapp_activation.py); el resto de mensajes solo queda registrado.

Todo corre sin RLS (apply_bypass_rls): el crematorio se resuelve por account_code.
"""
from __future__ import annotations

import asyncio
import logging
import re
from datetime import datetime, timedelta

from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app import models
from app.services import evoapi
from app.utils import tz

logger = logging.getLogger(__name__)

RECOVERY_LOCK_ID = 815005  # backups 815001, saldo IA 815002, memoriales 815003, reseñas 815004
RECOVERY_INTERVAL_SECONDS = 600
RECOVERY_FIRST_DELAY_SECONDS = 90
RECOVERY_MAX_PAGES = 10
EVENTS_RETENTION_DAYS = 90  # igual que EvoAPI
PURGE_BATCH = 5000

# Orden de los estados de entrega: nunca se retrocede
_RANK = {"queued": 0, "deferred": 0, "sent": 1, "delivered": 2, "read": 3}
DELIVERY_STATUSES = ("queued", "deferred", "sent", "delivered", "read", "failed", "superseded")
DISCONNECTED = {"disconnected", "close", "closed", "logged_out", "qr_pending", "switched_to_backup"}


def _parse_dt(value) -> datetime | None:
    if not value or not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _tenant_for(db: Session, account_code: str | None, data: dict) -> models.Tenant | None:
    if account_code:
        t = db.query(models.Tenant).filter(models.Tenant.evoapi_account_code == account_code).first()
        if t:
            return t
    ref = (data or {}).get("external_ref")
    if isinstance(ref, str) and ref.startswith("tenant_") and ref[7:].isdigit():
        return db.query(models.Tenant).filter(models.Tenant.id == int(ref[7:])).first()
    return None


SHARED_CHANNELS = {"vinzer_pro_shared", "vinzer_pro_backup"}


def _compact(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]", "", (value or "").lower())


def _tenant_by_channel(db: Session, channel: str | None) -> models.Tenant | None:
    """channel.status del chip ULTRA llega a veces sin account_code (solo `channel`, p. ej.
    `vinzer_ultra_vinzerpet`). Se busca la cuenta dedicada por el nombre del canal: el que
    EvoAPI ya usó (`evo_channel`), el que Vinzer guardó (`channel_name`) o el slug del
    crematorio dentro del nombre. Solo si hay UNA coincidencia (nunca el canal compartido)."""
    if not channel or channel in SHARED_CHANNELS:
        return None
    target = _compact(channel)
    hits = []
    for t in db.query(models.Tenant).filter(models.Tenant.evoapi_account_code.isnot(None)).all():
        cfg = t.evoapi_config if isinstance(t.evoapi_config, dict) else {}
        if cfg.get("mode") != evoapi.MODE_DEDICATED:
            continue
        names = {_compact(cfg.get("evo_channel")), _compact(cfg.get("channel_name"))} - {""}
        slug = _compact(t.slug)
        if target in names or (slug and target in (f"vinzerultra{slug}", f"ultra{slug}", f"{slug}ultra")):
            hits.append(t)
    return hits[0] if len(hits) == 1 else None


# --- message.* ---------------------------------------------------------------------

def _find_notice(db: Session, tenant_id: int | None, data: dict):
    mid = data.get("message_id")
    q = db.query(models.FamilyNotice)
    if mid:
        n = q.filter(models.FamilyNotice.provider_message_id == mid).first()
        if n:
            return n
    meta = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
    nid = meta.get("notice_id")
    if isinstance(nid, int) and tenant_id:
        n = q.filter(models.FamilyNotice.id == nid, models.FamilyNotice.tenant_id == tenant_id).first()
        if n and (not n.provider_message_id or not mid or n.provider_message_id == mid):
            return n
    return None


def _apply_message(db: Session, tenant_id: int | None, event_type: str, data: dict) -> str:
    n = _find_notice(db, tenant_id, data)
    if not n:
        return "notice_not_found"
    new = event_type.split(".", 1)[1]
    cur = n.delivery_status or "queued"
    if data.get("message_id") and not n.provider_message_id:
        n.provider_message_id = data["message_id"]
    if data.get("channel_used"):
        n.channel_used = str(data["channel_used"])[:40]
    if data.get("fallback_applied") is not None:
        n.fallback_applied = bool(data["fallback_applied"])

    if new in _RANK:
        if cur in ("failed", "superseded") or _RANK.get(cur, 0) >= _RANK[new]:
            pass  # estado igual o más avanzado: no retroceder
        else:
            n.delivery_status = new
            n.status = "sent"
        if new in ("delivered", "read"):
            n.delivered_at = n.delivered_at or _parse_dt(data.get("delivered_at") or data.get("read_at"))
        if new == "read":
            n.read_at = n.read_at or _parse_dt(data.get("read_at"))
    elif new == "failed":
        if cur not in ("delivered", "read"):
            n.delivery_status = "failed"
            n.status = "failed"
            code = data.get("error_code") or "failed"
            n.error = f"{code}: {data.get('error') or ''}".strip(": ")[:300]
    elif new == "superseded":
        if cur in ("queued", "deferred"):
            n.delivery_status = "superseded"
            n.error = "Reemplazado por una etapa más reciente"
    return "ok"


# --- contact.* ---------------------------------------------------------------------

def _customers_with_phone(db: Session, tenant_id: int, phone: str):
    last8 = phone[-8:]
    rows = db.query(models.Customer).filter(
        models.Customer.tenant_id == tenant_id,
        func.regexp_replace(func.coalesce(models.Customer.phone, ""), r"\D", "", "g").like(f"%{last8}"),
    ).all()
    return [c for c in rows if evoapi.normalize_phone(c.phone) == phone]


def _apply_contact(db: Session, tenant_id: int | None, event_type: str, data: dict, occurred: datetime | None) -> str:
    phone = evoapi.normalize_phone(data.get("phone") or data.get("from"))
    if not tenant_id or not phone:
        return "no_tenant_or_phone"
    customers = _customers_with_phone(db, tenant_id, phone)
    for c in customers:
        if event_type == "contact.opted_out":
            c.whatsapp_opt_out_at = c.whatsapp_opt_out_at or occurred or tz.get_now()
            c.whatsapp_opt_out_scope = "ambiguous" if data.get("scope") == "ambiguous" else "order"
        else:
            c.whatsapp_opt_out_at = None
            c.whatsapp_opt_out_scope = None
    return f"customers:{len(customers)}"


# --- channel.status ------------------------------------------------------------------

def _admin_alert(db: Session, title: str, message: str, data: dict, action_url: str) -> None:
    from app.api.internal.common.models import Notification, NotificationPriority, RecipientType
    db.add(Notification(title=title, message=message, type="whatsapp_channel", recipient_type=RecipientType.admin,
                        priority=NotificationPriority.high, action_url=action_url, data=data))


def _apply_channel(db: Session, tenant: models.Tenant | None, account_code: str | None, data: dict,
                   occurred: datetime | None) -> str:
    status = str(data.get("status") or "").lower()
    snapshot = {"status": status, "channel": data.get("channel"), "phone": data.get("active_phone") or data.get("phone"),
                "previous_channel": data.get("previous_channel"), "reason": data.get("reason"),
                "checked_at": (occurred or tz.get_now()).isoformat()}
    if not account_code and not tenant:
        channel = data.get("channel")
        if channel and channel not in SHARED_CHANNELS:
            # Un chip que no es del número compartido y no se pudo asociar a un crematorio: nunca
            # pisa el estado del compartido (pasó con vinzer_ultra_vinzerpet, «DESCONECTADO» falso)
            logger.warning("channel.status de un canal desconocido sin account_code: %s (%s)", channel, status)
            return "unknown_channel"
        cfg = db.query(models.SaaSConfig).first()
        if cfg:
            state = dict(cfg.evoapi_state or {})
            state["shared_channel"] = snapshot
            cfg.evoapi_state = state
        if status in DISCONNECTED:
            _admin_alert(db, "Canal WhatsApp compartido: " + (status.replace("_", " ")),
                         f"El canal compartido de Vinzer cambió a «{status}» ({data.get('reason') or 'sin motivo'}).",
                         {"channel": data.get("channel"), "status": status}, "/dashboard/configuracion?tab=whatsapp")
        return "shared"
    if not tenant:
        return "unknown_account"
    cfg = dict(tenant.evoapi_config or {})
    # El canal compartido también informa con el account_code de cada cuenta PRO: solo guardamos
    # el estado del chip en cuentas dedicadas.
    if cfg.get("mode") == evoapi.MODE_DEDICATED:
        cfg["channel"] = {"status": status, "phone": snapshot["phone"] or (cfg.get("channel") or {}).get("phone"),
                          "checked_at": snapshot["checked_at"]}
        if data.get("channel"):  # nombre real del canal en EvoAPI (puede diferir de channel_name)
            cfg["evo_channel"] = str(data["channel"])[:80]
        tenant.evoapi_config = cfg
        if status in DISCONNECTED:
            _admin_alert(db, f"Chip WhatsApp desconectado: {tenant.name}",
                         f"El chip ULTRA de {tenant.name} cambió a «{status}». "
                         + ("Los avisos salen por el número compartido (respaldo)." if cfg.get("fallback_to_shared")
                            else "Sin respaldo: los avisos no saldrán hasta reconectarlo."),
                         {"tenant_id": tenant.id, "status": status}, f"/dashboard/tenants/{tenant.slug}/whatsapp")
    return "tenant"


# --- Entrada común ---------------------------------------------------------------------

def handle_event(db: Session, envelope: dict, source: str = "webhook") -> tuple[bool, str]:
    """Procesa un evento. Devuelve (nuevo, resultado). No hace commit (lo hace quien llama).
    Un evento ya procesado devuelve (False, 'duplicate')."""
    event_id = str(envelope.get("event_id") or "").strip()[:80]
    event_type = str(envelope.get("event_type") or envelope.get("event") or "").strip()[:40]
    if not event_id or not event_type:
        return False, "invalid_envelope"
    data = envelope.get("data") if isinstance(envelope.get("data"), dict) else {}
    account_code = envelope.get("account_code") or data.get("account_code")
    occurred = _parse_dt(envelope.get("occurred_at"))
    tenant = _tenant_for(db, account_code, data)
    if tenant is None and not account_code and event_type == "channel.status":
        tenant = _tenant_by_channel(db, data.get("channel"))
        if tenant is not None:
            account_code = tenant.evoapi_account_code  # es el chip de ese crematorio, no el compartido

    inserted = db.execute(text("""
        INSERT INTO sys_evoapi_events (event_id, event_type, account_code, tenant_id, payload, source, occurred_at, received_at)
        VALUES (:id, :type, :acc, :tid, CAST(:payload AS JSON), :source, :occ, now())
        ON CONFLICT (event_id) DO NOTHING RETURNING event_id
    """), {"id": event_id, "type": event_type, "acc": account_code, "tid": tenant.id if tenant else None,
           "payload": _json(envelope), "source": source, "occ": occurred}).scalar()
    if not inserted:
        return False, "duplicate"

    tid = tenant.id if tenant else None
    meta = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
    if event_type.startswith("message.") and event_type != "message.inbound" and meta.get("kind") in ("staff_alert", "open_orders_digest"):
        # Alerta o resumen de órdenes al grupo del equipo (no es un aviso a la familia)
        from app.services import whatsapp_group_alerts
        result = whatsapp_group_alerts.apply_webhook(db, tenant, event_type, data)
    elif event_type.startswith("message.") and event_type != "message.inbound":
        result = _apply_message(db, tid, event_type, data)
    elif event_type in ("contact.opted_out", "contact.opted_in"):
        result = _apply_contact(db, tid, event_type, data, occurred)
    elif event_type == "channel.status":
        result = _apply_channel(db, tenant, account_code, data, occurred)
    elif event_type in ("message.inbound", "contact.subscribed"):
        # La familia escribió al angelito (código VZ-XXXXXXX del formulario). EvoAPI puede
        # avisarlo como contact.subscribed (con subscription_code) sin reenviar el mensaje.
        from app.services import whatsapp_activation
        handler = (whatsapp_activation.handle_subscribed if event_type == "contact.subscribed"
                   else whatsapp_activation.handle_inbound)
        try:
            with db.begin_nested():
                result = handler(db, data, account_code, occurred)
        except Exception as e:  # nunca romper el webhook por la activación
            logger.exception("Activación WhatsApp falló (%s)", event_id)
            result = f"inbound_error: {e}"[:300]
    else:
        result = "stored"  # eventos futuros: solo registro
    if not tenant and account_code and "unknown_account" not in result:
        result = f"{result}|unknown_account"
    db.execute(text("UPDATE sys_evoapi_events SET processed_at = now(), error = :e WHERE event_id = :id"),
               {"e": None if result in ("ok", "stored", "shared", "tenant", "staff_alert") or result.startswith(("customers:", "inbound:")) else result[:300],
                "id": event_id})
    return True, result


def _json(value) -> str:
    import json
    return json.dumps(value, ensure_ascii=False, default=str)


# --- Recuperación (GET /v1/events) ------------------------------------------------------

RECOVERY_OVERLAP = timedelta(minutes=10)
RECOVERY_FIRST_WINDOW = timedelta(days=2)


def recover_once(db: Session) -> int:
    """Lee de EvoAPI los eventos desde la última marca (con 10 min de margen) y procesa los
    que falten. GET /v1/events entrega del más nuevo al más antiguo: se recorren todas las
    páginas de la ventana con el cursor y la marca nueva = el evento más reciente visto.
    Los repetidos los descarta handle_event (event_id)."""
    cfg = db.query(models.SaaSConfig).first()
    if not cfg:
        return 0
    state = dict(cfg.evoapi_state or {})
    mark = _parse_dt(state.get("events_since"))
    since = (mark - RECOVERY_OVERLAP) if mark else (tz.get_now() - RECOVERY_FIRST_WINDOW)
    since_txt = since.isoformat(timespec="seconds")
    cursor, newest, processed = None, mark, 0
    for _ in range(RECOVERY_MAX_PAGES):
        page = evoapi.list_events(cursor=cursor, limit=100, since=since_txt)
        for item in page.get("events") or []:
            envelope = item.get("payload") if isinstance(item.get("payload"), dict) else item
            seen = _parse_dt(item.get("created_at") or envelope.get("occurred_at"))
            if seen and (newest is None or seen > newest):
                newest = seen
            try:
                with db.begin_nested():
                    new, _ = handle_event(db, envelope, source="recovery")
                processed += 1 if new else 0
            except Exception:  # noqa: BLE001 - un evento malo no detiene la recuperación
                logger.exception("No se pudo procesar el evento recuperado %s", envelope.get("event_id"))
        db.commit()
        cursor = page.get("next_cursor")
        if not page.get("has_more") or not cursor:
            break
    state.pop("events_cursor", None)
    purged = _parse_dt(state.get("purged_at"))
    if not purged or tz.get_now() - purged > timedelta(days=1):
        n = purge_old_events(db)
        state["purged_at"] = tz.get_now().isoformat()
        if n:
            logger.info("EvoAPI: %s eventos de más de %s días borrados", n, EVENTS_RETENTION_DAYS)
    if newest:
        state["events_since"] = newest.isoformat()
    state["recovered_at"] = tz.get_now().isoformat()
    cfg.evoapi_state = state
    db.commit()
    return processed


def purge_old_events(db: Session) -> int:
    """Borra el registro de eventos de más de 90 días (por lotes, para no bloquear la tabla)."""
    total = 0
    while True:
        n = db.execute(text("""
            DELETE FROM sys_evoapi_events WHERE event_id IN (
                SELECT event_id FROM sys_evoapi_events
                WHERE received_at < now() - make_interval(days => :d) LIMIT :n)
        """), {"d": EVENTS_RETENTION_DAYS, "n": PURGE_BATCH}).rowcount or 0
        db.commit()
        total += n
        if n < PURGE_BATCH:
            return total


async def recovery_loop() -> None:
    """Tarea de fondo: cada 10 min recupera eventos que no llegaron por webhook."""
    from app.core.tenant_context import apply_bypass_rls
    from app.database import SessionLocal

    await asyncio.sleep(RECOVERY_FIRST_DELAY_SECONDS)
    while True:
        if await asyncio.to_thread(evoapi.configured):  # lee la base: fuera del event loop
            db = SessionLocal()
            try:
                apply_bypass_rls(db)
                if db.execute(text("SELECT pg_try_advisory_lock(:id)"), {"id": RECOVERY_LOCK_ID}).scalar():
                    try:
                        n = await asyncio.to_thread(_recover_in_thread)
                        if n:
                            logger.info("EvoAPI: %s eventos recuperados", n)
                    finally:
                        db.execute(text("SELECT pg_advisory_unlock(:id)"), {"id": RECOVERY_LOCK_ID})
                        db.commit()
            except Exception:  # noqa: BLE001
                logger.exception("Error en la recuperación de eventos de EvoAPI")
            finally:
                db.close()
        await asyncio.sleep(RECOVERY_INTERVAL_SECONDS)


def _recover_in_thread() -> int:
    """La recuperación usa httpx síncrono: corre en un hilo con su propia sesión."""
    from app.core.tenant_context import apply_bypass_rls
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        try:  # flujos de etapas que cambiaron o fallaron (evoapi_workflow)
            from app.services import evoapi_workflow
            evoapi_workflow.sync_pending(db)
        except Exception:  # noqa: BLE001
            db.rollback()
            logger.exception("EvoAPI: error al reenviar flujos operativos")
        apply_bypass_rls(db)
        try:  # teléfono de atención del crematorio que cambió (evoapi_contact)
            from app.services import evoapi_contact
            evoapi_contact.sync_pending(db)
        except Exception:  # noqa: BLE001
            db.rollback()
            logger.exception("EvoAPI: error al reenviar teléfonos de atención")
        apply_bypass_rls(db)
        return recover_once(db)
    except evoapi.EvoApiError as e:
        logger.warning("EvoAPI no respondió a la recuperación de eventos: %s", e.message)
        db.rollback()
        return 0
    finally:
        db.close()
