"""WhatsApp automático (EvoAPI) — SOLO SuperAdmin. Prefijo /api/internal/creator/whatsapp.

- Canal compartido de la plataforma (Configuración → WhatsApp): estado del gateway,
  conmutación al respaldo y lista de crematorios con su cuenta.
- Cuenta de cada crematorio (ficha del crematorio → WhatsApp): crear / actualizar la
  cuenta (PRO = shared_pro, ULTRA = dedicated_ultra), suspender, QR del chip ULTRA,
  estado y desvinculación.

El crematorio nunca toca nada de esto: en su panel solo ve el estado (solo lectura).
Las claves de EvoAPI nunca salen del backend.
"""
import logging
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import JSON
from sqlalchemy.orm import Session, defer

from app import models
from app.auth import get_current_creator
from app.core.config import settings
from app.database import get_db
from app.services import evoapi, evoapi_contact, evoapi_workflow, whatsapp_activation, whatsapp_group_alerts
from app.services.plan_features import plan_code
from app.utils import secrets_box, tz

logger = logging.getLogger(__name__)
router = APIRouter()

SHARED_INSTANCES = ("vinzer_pro_shared", "vinzer_pro_backup")


def _tenant(db: Session, identifier: str) -> models.Tenant:
    q = db.query(models.Tenant)
    t = q.filter(models.Tenant.id == int(identifier)).first() if identifier.isdigit() else \
        q.filter(models.Tenant.slug == identifier).first()
    if not t:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")
    return t


def _evo_error(e: evoapi.EvoApiError):
    status = e.status if 400 <= e.status < 500 and e.status != 401 else 502
    raise HTTPException(status_code=status, detail={"error_code": e.code, "message": e.message})


def _light_tenants(db: Session):
    """Crematorios sin sus columnas JSON grandes (formulario, traslados, avisos…): solo se
    leen si algo las pide. evoapi_config sí se carga."""
    heavy = [defer(getattr(models.Tenant, c.key)) for c in models.Tenant.__table__.columns
             if isinstance(c.type, JSON) and c.key != "evoapi_config" and hasattr(models.Tenant, c.key)]
    return db.query(models.Tenant).options(*heavy)


def _tenant_out(t: models.Tenant) -> dict:
    cfg = evoapi.tenant_config(t)
    plan = t.effective_plan
    return {
        "id": t.id, "name": t.name, "slug": t.slug,
        "plan": plan_code(plan), "plan_name": plan.name if plan else None,
        "plan_allows": evoapi.plan_allows(t),
        "suggested_mode": evoapi.default_mode_for(t),
        "external_ref": evoapi.external_ref(t),
        "active_mode": evoapi.active_mode(t),
        **cfg,
        # Teléfono de atención = el del perfil del crematorio (lo edita él en Configuración → General)
        "tenant_phone": evoapi_contact.contact_phone(t),
        "tenant_phone_synced": not evoapi_contact.needs_sync(t),
        # Nombre del angelito que firma los mensajes (solo en Vinzer; va como variable)
        "assistant_name": whatsapp_activation.assistant_name(t),
        "workflow": evoapi_workflow.state(t),  # último envío del Flujo Operativo a EvoAPI
        # Alerta al grupo del equipo al llegar un formulario (solo ULTRA, chip propio)
        "group_alerts": whatsapp_group_alerts.status(t),
    }


def _save(t: models.Tenant, account: dict, **extra) -> None:
    cfg = dict(t.evoapi_config or {})
    if account.get("account_code"):
        t.evoapi_account_code = account["account_code"]
    for key in ("channel_mode", "status", "fallback_to_shared", "channel_name", "tenant_phone"):
        if key in account and account[key] is not None:
            cfg["mode" if key == "channel_mode" else key] = account[key]
    cfg.update({k: v for k, v in extra.items() if v is not None})
    cfg["synced_at"] = tz.get_now().isoformat()
    t.evoapi_config = cfg


# --- Canal compartido / resumen --------------------------------------------------

@router.get("/overview")
def overview(db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    health, health_error = None, None
    if evoapi.configured():
        try:
            health = evoapi.health()
        except evoapi.EvoApiError as e:
            health_error = e.message
    cfg = db.query(models.SaaSConfig).first()
    state = (cfg.evoapi_state if cfg else None) or {}
    tenants = _light_tenants(db).order_by(models.Tenant.name).all()
    rows = [_tenant_out(t) for t in tenants if t.evoapi_account_code or evoapi.plan_allows(t)]
    return {
        "configured": evoapi.configured(),
        "enabled": evoapi.enabled(),
        "admin_configured": evoapi.admin_configured(),
        "webhook_secret_configured": evoapi.webhook_secret_configured(),
        "environment": "production" if settings.IS_PRODUCTION else "test",
        "test_allowed_to": [] if evoapi.delivery()["mode"] == "live" else sorted(evoapi._test_allowed()),
        "delivery": evoapi.delivery(),
        "base_url": evoapi.connection()["base_url"] or None,
        "connection_source": evoapi.connection()["source"],
        "webhook_url": "/api/public/webhooks/evoapi",
        "health": health,
        "health_error": health_error,
        "shared_channel": state.get("shared_channel"),
        "recovered_at": state.get("recovered_at"),
        "shared_instances": list(SHARED_INSTANCES),
        "tenants": rows,
    }


@router.get("/status")
def status(creator: models.User = Depends(get_current_creator)):
    """«¿EvoAPI está ON?»: GET /v1/health con lo guardado, midiendo cuánto tarda. Sin claves."""
    import time
    now = tz.get_now().isoformat(timespec="seconds")
    if not evoapi.enabled():
        return {"state": "disabled", "checked_at": now}
    if not evoapi.configured():
        return {"state": "not_configured", "checked_at": now}
    t0 = time.monotonic()
    try:
        h = evoapi.health() or {}
    except evoapi.EvoApiError as e:
        # status 0 = no respondió (caído / red); otro = responde pero rechaza (clave, error interno)
        return {"state": "off" if not e.status else "error", "checked_at": now, "ms": int((time.monotonic() - t0) * 1000),
                "error": e.message, "http_status": e.status or None}
    channels = h.get("channels") if isinstance(h.get("channels"), list) else []
    return {"state": "on", "checked_at": now, "ms": int((time.monotonic() - t0) * 1000),
            "status": h.get("status"), "active_shared_channel": h.get("active_shared_channel"),
            "channels": [{"name": c.get("name"), "state": c.get("state")} for c in channels if isinstance(c, dict)]}


# --- Conexión con EvoAPI (URL + claves) ----------------------------------------------

class ConnectionRequest(BaseModel):
    """Claves vacías / ausentes = se mantiene la guardada. `clear_fallback` borra el secreto anterior."""
    base_url: str = Field(..., min_length=8, max_length=300)
    api_key: Optional[str] = Field(default=None, max_length=300)
    admin_key: Optional[str] = Field(default=None, max_length=300)
    webhook_secret: Optional[str] = Field(default=None, max_length=300)
    webhook_secret_fallback: Optional[str] = Field(default=None, max_length=300)
    clear_fallback: bool = False


def _saved_connection(db: Session) -> dict:
    cfg = db.query(models.SaaSConfig).first()
    raw = (cfg.evoapi_connection if cfg else None) or {}
    return raw if isinstance(raw, dict) else {}


def _connection_out(db: Session) -> dict:
    raw = _saved_connection(db)
    conn = evoapi.connection()
    hints = {}
    for f in evoapi.SECRET_FIELDS:
        value = conn.get(f) or ""
        hints[f] = {"set": bool(value), "hint": secrets_box.hint(value) if value else None}
    return {
        "source": conn["source"],  # db = guardada aquí · env = .env antiguo (aún no se guardó)
        "base_url": conn["base_url"] or None,
        "keys": hints,
        "updated_at": raw.get("updated_at"),
        "webhook_path": "/api/public/webhooks/evoapi",
        "enabled": evoapi.enabled(),
        "enabled_at": raw.get("enabled_at"),
    }


class EnabledRequest(BaseModel):
    enabled: bool


@router.put("/connection/enabled")
def set_connection_enabled(data: EnabledRequest, db: Session = Depends(get_db),
                           creator: models.User = Depends(get_current_creator)):
    """Activa / desactiva la conexión con EvoAPI sin borrar las claves. Desactivada: Vinzer deja
    de llamar a EvoAPI (avisos por wa.me, sin QR de Moon, sin alertas a grupos ni vigilancia)."""
    cfg = db.query(models.SaaSConfig).first()
    if not cfg:
        raise HTTPException(status_code=500, detail="Falta la configuración global")
    current = dict(cfg.evoapi_connection or {}) if isinstance(cfg.evoapi_connection, dict) else {}
    current.update({"enabled": bool(data.enabled), "enabled_at": tz.get_now().isoformat(), "enabled_by": creator.id})
    cfg.evoapi_connection = current
    db.commit()
    evoapi.reset_connection_cache()
    logger.warning("Conexión con EvoAPI %s por el usuario %s", "ACTIVADA" if data.enabled else "DESACTIVADA", creator.id)
    return _connection_out(db)


def _clean_base_url(url: str) -> str:
    url = url.strip().rstrip("/")
    if not re.match(r"^https?://[^\s/]+(:\d+)?(/.*)?$", url):
        raise HTTPException(status_code=400, detail="La URL debe empezar con http:// o https://")
    if settings.IS_PRODUCTION and not url.startswith("https://"):
        raise HTTPException(status_code=400, detail="En producción la URL debe ser https://")
    return url


@router.get("/connection")
def get_connection(db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    return _connection_out(db)


@router.put("/connection")
def save_connection(data: ConnectionRequest, db: Session = Depends(get_db),
                    creator: models.User = Depends(get_current_creator)):
    cfg = db.query(models.SaaSConfig).first()
    if not cfg:
        raise HTTPException(status_code=500, detail="Falta la configuración global")
    current = dict(cfg.evoapi_connection or {}) if isinstance(cfg.evoapi_connection, dict) else {}
    new = {"base_url": _clean_base_url(data.base_url)}
    for f in evoapi.SECRET_FIELDS:
        value = (getattr(data, f) or "").strip()
        if value:
            new[f] = secrets_box.encrypt(value)
        elif current.get(f) and not (f == "webhook_secret_fallback" and data.clear_fallback):
            new[f] = current[f]
    if not new.get("api_key"):
        raise HTTPException(status_code=400, detail="Falta la API Key")
    for kept in ("delivery", "push_events", "push_settings", "enabled", "enabled_at", "enabled_by"):  # se guardan aparte
        if kept in current:
            new[kept] = current[kept]
    new.update({"updated_at": tz.get_now().isoformat(), "updated_by": creator.id})
    cfg.evoapi_connection = new
    db.commit()
    evoapi.reset_connection_cache()
    return _connection_out(db)


# --- Modo de envío: Producción (a todos) / Prueba (solo a la lista) ----------------

class DeliveryRequest(BaseModel):
    mode: Literal["live", "test"]
    numbers: list[str] = Field(default_factory=list, max_length=evoapi.MAX_TEST_NUMBERS)


def _delivery_out() -> dict:
    return {**evoapi.delivery(), "environment": "production" if settings.IS_PRODUCTION else "test",
            "max_numbers": evoapi.MAX_TEST_NUMBERS}


@router.get("/delivery")
def get_delivery(creator: models.User = Depends(get_current_creator)):
    return _delivery_out()


@router.put("/delivery")
def save_delivery(data: DeliveryRequest, db: Session = Depends(get_db),
                  creator: models.User = Depends(get_current_creator)):
    numbers: list[str] = []
    for raw in data.numbers:
        if not (raw or "").strip():
            continue
        p = evoapi.normalize_phone(raw)
        if not p:
            raise HTTPException(status_code=400, detail=f"Número no válido: {raw} (celular chileno, ej. +56 9 1234 5678)")
        if p not in numbers:
            numbers.append(p)
    cfg = db.query(models.SaaSConfig).first()
    if not cfg:
        raise HTTPException(status_code=500, detail="Falta la configuración global")
    current = dict(cfg.evoapi_connection or {}) if isinstance(cfg.evoapi_connection, dict) else {}
    current["delivery"] = {"mode": data.mode, "numbers": numbers,
                           "updated_at": tz.get_now().isoformat(), "updated_by": creator.id}
    cfg.evoapi_connection = current
    db.commit()
    evoapi.reset_connection_cache()
    logger.info("WhatsApp automático: modo de envío %s (%d números de prueba) por usuario %s",
                data.mode, len(numbers), creator.id)
    return _delivery_out()


class ConnectionTest(BaseModel):
    base_url: Optional[str] = Field(default=None, max_length=300)
    api_key: Optional[str] = Field(default=None, max_length=300)
    admin_key: Optional[str] = Field(default=None, max_length=300)


@router.post("/connection/test")
def test_connection(data: ConnectionTest, creator: models.User = Depends(get_current_creator)):
    """Prueba lo escrito en el formulario (sin guardar); los campos vacíos usan lo guardado."""
    saved = evoapi.connection()
    conn = {
        "base_url": _clean_base_url(data.base_url) if (data.base_url or "").strip() else saved["base_url"],
        "api_key": (data.api_key or "").strip() or saved["api_key"],
        "admin_key": (data.admin_key or "").strip() or saved["admin_key"],
    }
    return evoapi.test_connection(conn)


@router.post("/resync-accounts")
def resync_accounts(db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    """Vuelve a crear en EvoAPI la cuenta de cada crematorio configurado (p. ej. tras reiniciar
    EvoAPI). Idempotente por external_ref; guarda el nuevo account_code."""
    if not evoapi.admin_configured():
        raise HTTPException(status_code=400, detail="Falta la Admin Key en la conexión")
    done, failed = [], []
    for t in _light_tenants(db).filter(models.Tenant.evoapi_config.isnot(None)).all():
        cfg = evoapi.tenant_config(t)
        if not cfg.get("mode"):
            continue
        try:
            account = evoapi.upsert_account(
                t, mode=cfg["mode"], fallback_to_shared=bool(cfg.get("fallback_to_shared")),
                channel_name=cfg.get("channel_name"), tenant_phone=evoapi_contact.contact_phone(t),
                status=cfg.get("status") or "active", bot_name=whatsapp_activation.assistant_name(t))
            _save(t, account, mode=cfg["mode"], fallback_to_shared=bool(cfg.get("fallback_to_shared")),
                  channel_name=cfg.get("channel_name"),
                  status=account.get("status") or cfg.get("status") or "active",
                  assistant_name=(t.evoapi_config or {}).get("assistant_name"))
            t.evoapi_config = {**t.evoapi_config, "tenant_phone": evoapi_contact.contact_phone(t)}
            evoapi_workflow.sync(db, t)  # la cuenta nueva no tiene etapas
            done.append({"slug": t.slug, "account_code": t.evoapi_account_code})
        except evoapi.EvoApiError as e:
            failed.append({"slug": t.slug, "error": e.message})
    db.commit()
    evoapi.reset_connection_cache()
    return {"synced": done, "failed": failed}


class SwitchRequest(BaseModel):
    target_instance: str = Field(..., min_length=3, max_length=60)


@router.post("/shared-channel/switch")
def switch_shared(data: SwitchRequest, db: Session = Depends(get_db),
                  creator: models.User = Depends(get_current_creator)):
    try:
        r = evoapi.shared_switch(data.target_instance.strip())
    except evoapi.EvoApiError as e:
        _evo_error(e)
    cfg = db.query(models.SaaSConfig).first()
    if cfg:
        state = dict(cfg.evoapi_state or {})
        state["shared_channel"] = {"status": "switched", "channel": data.target_instance.strip(),
                                   "reason": "manual_superadmin_failover", "checked_at": tz.get_now().isoformat()}
        cfg.evoapi_state = state
        db.commit()
    return r


# --- Cuenta de un crematorio --------------------------------------------------------

@router.get("/tenants/{identifier}")
def tenant_detail(identifier: str, light: bool = False, db: Session = Depends(get_db),
                  creator: models.User = Depends(get_current_creator)):
    """`light=true` = solo lo guardado en Vinzer (sin llamar a EvoAPI), para el aviso de la ficha."""
    t = _tenant(db, identifier)
    if light:
        return {"configured": evoapi.admin_configured(), **_tenant_out(t)}
    return {
        "configured": evoapi.admin_configured(),
        **_tenant_out(t),
        # Número que envía y al que escribe la familia (el que entrega EvoAPI para esta cuenta)
        "sender": evoapi.moon_channel(t) if t.evoapi_account_code else None,
        # WhatsApp conectados en EvoAPI (para elegir el teléfono de atención)
        "active_numbers": evoapi.active_numbers() if evoapi.configured() else [],
        "moon_activity": _moon_activity(db, t),
    }


def _moon_activity(db: Session, t: models.Tenant) -> dict:
    """Guía «Moon (familias)»: última vez que se ofreció Moon y que una familia lo activó."""
    from sqlalchemy import text as sql
    row = db.execute(sql("""
        SELECT max(created_at) AS offered,
               max(CAST(wa_state AS jsonb)->>'activated_at') AS activated,
               count(*) FILTER (WHERE CAST(wa_state AS jsonb)->>'activated_at' IS NOT NULL) AS activations
        FROM web_form_submissions WHERE tenant_id = :tid AND wa_code IS NOT NULL
    """), {"tid": t.id}).mappings().first() or {}
    offered = row.get("offered")
    return {"last_offered_at": offered.isoformat() if offered else None,
            "last_activated_at": row.get("activated"), "activations": int(row.get("activations") or 0)}


class AccountRequest(BaseModel):
    mode: str = Field(..., pattern="^(shared_pro|dedicated_ultra)$")
    fallback_to_shared: bool = True
    channel_name: Optional[str] = Field(default=None, max_length=60, pattern="^[a-z0-9_]*$")
    tenant_phone: Optional[str] = Field(default=None, max_length=30)
    assistant_name: Optional[str] = Field(default=None, max_length=30)


def _channel_name(t: models.Tenant, wanted: Optional[str]) -> str:
    import re
    base = wanted or "ultra_" + re.sub(r"[^a-z0-9]+", "_", (t.slug or str(t.id)).lower()).strip("_")
    return base[:60]


@router.post("/tenants/{identifier}/account")
def save_account(identifier: str, data: AccountRequest, db: Session = Depends(get_db),
                 creator: models.User = Depends(get_current_creator)):
    """Crea la cuenta en EvoAPI o la actualiza (idempotente por external_ref)."""
    t = _tenant(db, identifier)
    phone = evoapi_contact.contact_phone(t)  # el del perfil del crematorio (no se elige aquí)
    dedicated = data.mode == evoapi.MODE_DEDICATED
    channel = _channel_name(t, data.channel_name) if dedicated else None
    fallback = bool(data.fallback_to_shared) if dedicated else False  # el respaldo solo aplica al chip propio
    status = evoapi.tenant_config(t)["status"] if t.evoapi_account_code else "active"
    # Nombre del angelito: solo editable en ULTRA; en PRO es «Moon» (no se pisa el guardado
    # de ULTRA, por si vuelve a tener chip propio)
    bot = ((data.assistant_name or "").strip()[:30] or None) if dedicated else None
    try:
        account = evoapi.upsert_account(t, mode=data.mode, fallback_to_shared=fallback,
                                        channel_name=channel, tenant_phone=phone, status=status,
                                        bot_name=bot or whatsapp_activation.DEFAULT_ASSISTANT)
    except evoapi.EvoApiError as e:
        _evo_error(e)
    _save(t, account, mode=data.mode, fallback_to_shared=fallback,
          channel_name=channel, tenant_phone=phone, status=account.get("status") or status,
          assistant_name=(bot or "") if dedicated else None)  # ULTRA vacío = vuelve a «Moon»
    t.evoapi_config = {**t.evoapi_config, "tenant_phone": phone}  # «Sin teléfono» también se guarda
    evoapi_workflow.sync(db, t)  # etapas del Flujo Operativo (un fallo queda registrado, no corta)
    db.commit()
    return _tenant_out(t)


class AccountPatch(BaseModel):
    status: Optional[str] = Field(default=None, pattern="^(active|suspended)$")
    fallback_to_shared: Optional[bool] = None
    tenant_phone: Optional[str] = Field(default=None, max_length=30)
    sync_name: bool = False


@router.patch("/tenants/{identifier}/account")
def patch_account(identifier: str, data: AccountPatch, db: Session = Depends(get_db),
                  creator: models.User = Depends(get_current_creator)):
    """Suspender / reactivar, respaldo, teléfono de atención o volver a enviar el nombre."""
    t = _tenant(db, identifier)
    if not t.evoapi_account_code:
        raise HTTPException(status_code=409, detail="El crematorio aún no tiene cuenta de WhatsApp")
    phone = evoapi_contact.contact_phone(t)  # siempre se reenvía el del perfil del crematorio
    try:
        account = evoapi.patch_account(t.evoapi_account_code, status=data.status,
                                       fallback_to_shared=data.fallback_to_shared, tenant_phone=phone,
                                       tenant_name=t.name if data.sync_name else None)
    except evoapi.EvoApiError as e:
        _evo_error(e)
    _save(t, account if isinstance(account, dict) else {}, status=data.status,
          fallback_to_shared=data.fallback_to_shared)
    t.evoapi_config = {**t.evoapi_config, "tenant_phone": phone}
    if data.status == "active":
        evoapi_workflow.sync(db, t)
    db.commit()
    return _tenant_out(t)


class MoonOfferRequest(BaseModel):
    enabled: bool


@router.put("/tenants/{identifier}/moon-offer")
def set_moon_offer(identifier: str, data: MoonOfferRequest, db: Session = Depends(get_db),
                   creator: models.User = Depends(get_current_creator)):
    """Interruptor por crematorio: ofrecer Moon (QR / botón «Activar los avisos») a las familias
    en el formulario y los correos. Apagado = no se ofrece; la cuenta, los avisos a quienes ya
    activaron y las alertas al grupo siguen igual."""
    t = _tenant(db, identifier)
    cfg = dict(t.evoapi_config or {})
    cfg["offer_moon"] = bool(data.enabled)
    t.evoapi_config = cfg
    db.commit()
    db.refresh(t)
    return _tenant_out(t)


@router.get("/tenants/{identifier}/sent-data")
def sent_data(identifier: str, db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    """«Ver lo que enviamos a EvoAPI»: los cuerpos tal como se envían hoy (cuenta, flujo,
    teléfono de atención) + los últimos avisos. Sin llamar a EvoAPI y sin claves."""
    t = _tenant(db, identifier)
    cfg = evoapi.tenant_config(t)
    mode = cfg.get("mode") or evoapi.default_mode_for(t)
    code = t.evoapi_account_code
    account = evoapi.account_body(
        t, mode=mode, fallback_to_shared=bool(cfg.get("fallback_to_shared")),
        channel_name=cfg.get("channel_name"), tenant_phone=evoapi_contact.contact_phone(t),
        status=cfg.get("status") or "active", bot_name=whatsapp_activation.assistant_name(t))
    notices = (db.query(models.FamilyNotice)
               .filter(models.FamilyNotice.tenant_id == t.id, models.FamilyNotice.channel == "whatsapp_api")
               .order_by(models.FamilyNotice.id.desc()).limit(10).all())
    return {
        "account_code": code,
        "requests": [
            {"title": "Cuenta del crematorio", "method": "POST", "path": "/v1/accounts",
             "when": "Al crear o guardar la cuenta y en «Volver a sincronizar cuentas»",
             "synced_at": cfg.get("synced_at"), "body": account},
            {"title": "Teléfono de atención", "method": "PATCH", "path": f"/v1/accounts/{code or '{account_code}'}",
             "when": "Cuando el crematorio cambia su teléfono en Configuración → General",
             "pending": evoapi_contact.needs_sync(t), "body": {"tenant_phone": evoapi_contact.contact_phone(t)}},
            {"title": "Flujo operativo", "method": "PUT", "path": f"/v1/accounts/{code or '{account_code}'}/workflow",
             "when": "Al guardar fases en Flujo Operativo (y «Sincronizar flujo»)",
             "synced_at": evoapi_workflow.state(t).get("synced_at"), "error": evoapi_workflow.state(t).get("error"),
             "body": evoapi_workflow.build_payload(db, t)},
        ],
        # Avisos a familias: lo que se guardó de cada envío (POST /v1/messages)
        "messages": [{
            "id": n.id, "kind": n.kind, "cremation_id": n.cremation_id, "to": n.sent_to,
            "created_at": n.created_at, "delivery_status": n.delivery_status, "error": n.error,
            "provider_message_id": n.provider_message_id, "channel_used": n.channel_used,
            "text": n.message_text,
        } for n in notices],
    }


@router.post("/tenants/{identifier}/workflow/sync")
def sync_workflow(identifier: str, db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    """Botón «Sincronizar flujo»: reenvía las etapas del Flujo Operativo a EvoAPI."""
    t = _tenant(db, identifier)
    if not t.evoapi_account_code:
        raise HTTPException(status_code=409, detail="El crematorio aún no tiene cuenta de WhatsApp")
    st = evoapi_workflow.sync(db, t)
    db.commit()
    if st["error"]:
        raise HTTPException(status_code=502, detail=f"EvoAPI no aceptó el flujo: {st['error']}")
    return _tenant_out(t)


# --- Alertas PUSH a grupos (catálogo global + configuración por crematorio) --------

@router.get("/push-events")
def push_events(creator: models.User = Depends(get_current_creator)):
    """Catálogo de eventos que Vinzer empuja a EvoAPI, con su encendido global y su JSON de ejemplo."""
    return whatsapp_group_alerts.catalog()


class PushEventToggle(BaseModel):
    enabled: bool


class PushSettingsRequest(BaseModel):
    # true = en «Modo de envío: Prueba» las alertas a grupos igual salen (son internas del equipo)
    send_in_test_mode: bool


@router.put("/push-settings")
def save_push_settings(data: PushSettingsRequest, db: Session = Depends(get_db),
                       creator: models.User = Depends(get_current_creator)):
    try:
        whatsapp_group_alerts.save_settings(db, send_in_test_mode=data.send_in_test_mode, user_id=creator.id)
    except ValueError as e:
        raise HTTPException(status_code=500, detail=str(e))
    return whatsapp_group_alerts.catalog()


@router.put("/push-events/{key}")
def toggle_push_event(key: str, data: PushEventToggle, db: Session = Depends(get_db),
                      creator: models.User = Depends(get_current_creator)):
    """Enciende / apaga un evento en toda la plataforma (los crematorios conservan su elección)."""
    try:
        whatsapp_group_alerts.save_global(db, key, data.enabled, creator.id)
    except ValueError as e:
        raise HTTPException(status_code=404 if "desconocido" in str(e) else 500, detail=str(e))
    return whatsapp_group_alerts.catalog()


@router.get("/tenants/{identifier}/groups")
def tenant_groups(identifier: str, db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    """Grupos de WhatsApp asignados al crematorio en EvoAPI (GET /v1/accounts/{code}/groups) +
    la conexión de cada evento con su grupo (`health`)."""
    t = _tenant(db, identifier)
    _require_account(t)
    try:
        groups = whatsapp_group_alerts.available_groups(t)
    except evoapi.EvoApiError as e:
        _evo_error(e)
    return {"groups": whatsapp_group_alerts.usable(groups), "health": whatsapp_group_alerts.route_health(t, groups),
            "publish_url": whatsapp_group_alerts.publish_url(), "checked_at": tz.get_now().isoformat()}


@router.get("/tenants/{identifier}/groups/members")
def tenant_group_members(identifier: str, group: str, db: Session = Depends(get_db),
                         creator: models.User = Depends(get_current_creator)):
    """Miembros en vivo de un grupo del chip (GET /v1/broadcast/groups/{code}/participants), con
    el chip que publica y el teléfono oficial del crematorio marcados."""
    t = _tenant(db, identifier)
    _require_account(t)
    try:
        return whatsapp_group_alerts.group_members(t, group)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except evoapi.EvoApiError as e:
        _evo_error(e)


@router.get("/tenants/{identifier}/group-alerts/health")
def group_alerts_health(identifier: str, db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    """Conexión de cada evento sin depender de que EvoAPI responda (si no responde: «sin verificar»)."""
    t = _tenant(db, identifier)
    groups = None
    if t.evoapi_account_code:
        try:
            groups = whatsapp_group_alerts.available_groups(t)
        except evoapi.EvoApiError as e:
            logger.warning("No se pudo listar los grupos de %s: %s", t.slug, e.message)
    return {"health": whatsapp_group_alerts.route_health(t, groups), "evoapi_ok": groups is not None,
            "publish_url": whatsapp_group_alerts.publish_url(), "checked_at": tz.get_now().isoformat()}


@router.get("/tenants/{identifier}/group-alerts/preview")
def group_alerts_preview(identifier: str, event: str = whatsapp_group_alerts.FORM_SUBMISSION,
                         db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    """Vista previa: el JSON exacto que Vinzer enviaría a EvoAPI (sin llamar a EvoAPI ni mostrar claves)."""
    t = _tenant(db, identifier)
    try:
        return whatsapp_group_alerts.preview(db, t, event)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


class GroupAlertsRequest(BaseModel):
    enabled: bool = False
    # Grupo destino por evento (group_code de EvoAPI, null = no enviar); omitido = se mantiene
    routes: Optional[dict[str, Optional[str]]] = None


@router.put("/tenants/{identifier}/group-alerts")
def save_group_alerts(identifier: str, data: GroupAlertsRequest, db: Session = Depends(get_db),
                      creator: models.User = Depends(get_current_creator)):
    """Activa las alertas y elige el grupo de cada evento: de la cuenta de ESTE crematorio, un
    grupo compartido «Global» o un código escrito a mano; nunca uno asignado a otro crematorio."""
    t = _tenant(db, identifier)
    available = None
    if data.routes and any(v for v in data.routes.values()) and t.evoapi_account_code:
        try:
            available = {g["group_code"]: g["scope"] for g in whatsapp_group_alerts.available_groups(t)}
        except evoapi.EvoApiError as e:
            logger.warning("No se pudo listar los grupos de %s: %s", t.slug, e.message)
    try:
        whatsapp_group_alerts.save_config(t, enabled=data.enabled, routes=data.routes, available=available)
    except whatsapp_group_alerts.GroupNotAllowed as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    db.commit()
    return _tenant_out(t)


GROUP_BLOCK_TEXT = {
    "not_configured": "EvoAPI no está configurado",
    "not_in_plan": "El plan no incluye la alerta al grupo de WhatsApp",
    "needs_account": "Necesita la cuenta de WhatsApp automático activa",
    "no_group": "Primero elige el grupo de este evento",
    "unknown_event": "Evento desconocido",
}


@router.post("/tenants/{identifier}/group-alerts/test")
def test_group_alerts(identifier: str, event: str = whatsapp_group_alerts.FORM_SUBMISSION,
                      db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    """«Probar»: publica la tarjeta de ejemplo de un evento (funciona también en modo Prueba)."""
    t = _tenant(db, identifier)
    r = whatsapp_group_alerts.send_test(db, t, event)
    if not r["ok"]:
        if r.get("attempts") == 0:
            raise HTTPException(status_code=409, detail=GROUP_BLOCK_TEXT.get(r["error"], r["error"]))
        code = f" (HTTP {r['http_status']})" if r.get("http_status") else ""
        raise HTTPException(status_code=502, detail=f"EvoAPI no publicó la alerta{code}: {r['error']}")
    db.refresh(t)
    return {**_tenant_out(t), "test_result": {"http_status": r.get("http_status", 200),
                                              "publish_url": whatsapp_group_alerts.publish_url()}}


def _require_account(t: models.Tenant) -> str:
    """Grupos: cualquier cuenta EvoAPI (compartida o chip propio); los publica el bot admin."""
    if not t.evoapi_account_code:
        raise HTTPException(status_code=409, detail="Primero crea la cuenta de WhatsApp automático")
    return t.evoapi_account_code


def _require_dedicated(t: models.Tenant) -> str:
    cfg = evoapi.tenant_config(t)
    if not t.evoapi_account_code or cfg["mode"] != evoapi.MODE_DEDICATED:
        raise HTTPException(status_code=409, detail="Primero crea la cuenta con chip propio (ULTRA)")
    return t.evoapi_account_code


def _store_channel(t: models.Tenant, r: dict) -> dict:
    status = r.get("status") or r.get("state")
    channel = {"status": status, "phone": r.get("phone_number") or r.get("phone"),
               "checked_at": tz.get_now().isoformat()}
    cfg = dict(t.evoapi_config or {})
    prev = cfg.get("channel") or {}
    channel["phone"] = channel["phone"] or prev.get("phone")
    cfg["channel"] = channel
    t.evoapi_config = cfg
    return channel


@router.post("/tenants/{identifier}/channel/connect")
def channel_connect(identifier: str, db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    """Genera el QR (dura ~60 s) para vincular el chip ULTRA en la videollamada."""
    t = _tenant(db, identifier)
    code = _require_dedicated(t)
    try:
        r = evoapi.channel_connect(code)
    except evoapi.EvoApiError as e:
        _evo_error(e)
    qr = r.get("qr_base64") or r.get("qrcode")
    return {"qr_base64": qr, "expires_in": r.get("expires_in") or 60, "status": r.get("status") or r.get("state")}


@router.get("/tenants/{identifier}/channel")
def channel_status(identifier: str, db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    t = _tenant(db, identifier)
    code = _require_dedicated(t)
    try:
        r = evoapi.channel_status(code)
    except evoapi.EvoApiError as e:
        _evo_error(e)
    channel = _store_channel(t, r)
    db.commit()
    return {**channel, "state": r.get("state")}


@router.post("/tenants/{identifier}/channel/disconnect")
def channel_disconnect(identifier: str, db: Session = Depends(get_db), creator: models.User = Depends(get_current_creator)):
    t = _tenant(db, identifier)
    code = _require_dedicated(t)
    try:
        evoapi.channel_disconnect(code)
    except evoapi.EvoApiError as e:
        _evo_error(e)
    channel = _store_channel(t, {"status": "disconnected"})
    db.commit()
    return channel
