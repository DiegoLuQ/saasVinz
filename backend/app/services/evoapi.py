"""Cliente de EvoAPI Gateway (WhatsApp automático, contrato V2.9.1).

Modelo:
- PRO  → cuenta `shared_pro`: sale por el número compartido de Vinzer, siempre con la
  plantilla `step_update` y pie de baja.
- ULTRA → cuenta `dedicated_ultra`: chip propio administrado por Vinzer, texto libre +
  `variables` (si el chip se cae, EvoAPI arma la plantilla por el compartido).
- El resto de los planes no tiene cuenta y sigue con el enlace wa.me manual.

Todo lo configura el SuperAdmin (admin.vinzer.cl). La conexión (URL + API Key + Admin Key +
secreto del webhook) se carga en Admin → Configuración → WhatsApp automático y se guarda
cifrada en `sys_saas_config.evoapi_connection`; nunca llega al navegador. Las variables
`EVOAPI_*` de `.env` solo se usan si nunca se guardó una conexión (tests / instalaciones viejas).

Modo de envío (Admin → WhatsApp automático → «Modo de envío», `evoapi_connection.delivery`
= {mode: live|test, numbers: [...]}): «Producción» envía a todas las familias; «Prueba» solo a
los números de la lista (vacía = a nadie, falla cerrado). Si nunca se guardó, rige lo de antes:
producción = a todos, otro ambiente = `EVOAPI_TEST_ALLOWED_TO`. Es independiente de la
whitelist que también tiene EvoAPI.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import time
from typing import Any

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

FEATURE_KEY = "operaciones:whatsapp_api"
TEMPLATE = "step_update"
TEMPLATE_FINISH = "finish"
# Juego de plantillas de Moon (V2.10: todos los juegos tienen las mismas 6 claves)
TEMPLATE_SET = "angelito_v1"
MODE_SHARED = "shared_pro"
MODE_DEDICATED = "dedicated_ultra"
MODES = (MODE_SHARED, MODE_DEDICATED)
STATUSES = ("active", "suspended")
SIGNATURE_TOLERANCE = 300  # ± segundos
TIMEOUT = 10.0


class EvoApiError(Exception):
    """Error de EvoAPI. `status` 0 = no respondió (red / timeout / sin configurar)."""

    def __init__(self, status: int, code: str, message: str, payload: dict | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.payload = payload or {}

    def as_dict(self) -> dict:
        return {"status": self.status, "error_code": self.code, "message": self.message}


# --- Configuración --------------------------------------------------------------

CONN_FIELDS = ("base_url", "api_key", "admin_key", "webhook_secret", "webhook_secret_fallback")
SECRET_FIELDS = ("api_key", "admin_key", "webhook_secret", "webhook_secret_fallback")
_CONN_TTL = 30.0
_conn_cache: tuple[float, dict] | None = None


def _env_connection() -> dict:
    return {"base_url": settings.EVOAPI_BASE_URL.strip(), "api_key": settings.EVOAPI_API_KEY.strip(),
            "admin_key": settings.EVOAPI_ADMIN_KEY.strip(), "webhook_secret": settings.EVOAPI_WEBHOOK_SECRET.strip(),
            "webhook_secret_fallback": settings.EVOAPI_WEBHOOK_SECRET_FALLBACK.strip(), "source": "env"}


def _load_connection() -> dict:
    """Conexión guardada en la base (descifrada). Sin conexión guardada → `.env`."""
    from app.database import SessionLocal
    from app.core.tenant_context import apply_bypass_rls
    from app.utils import secrets_box
    from app import models
    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        cfg = db.query(models.SaaSConfig).first()
        raw = (cfg.evoapi_connection if cfg else None) or None
    except Exception as e:  # la base no responde: no romper el envío por esto
        logger.warning("No se pudo leer la conexión EvoAPI: %s", e)
        raw = None
    finally:
        db.close()
    delivery = clean_delivery(raw.get("delivery")) if isinstance(raw, dict) else None
    # Eventos PUSH encendidos en toda la plataforma (whatsapp_group_alerts); None = por defecto
    push_events = raw.get("push_events") if isinstance(raw, dict) and isinstance(raw.get("push_events"), dict) else None
    # Ajustes de las alertas PUSH (p. ej. enviarlas también en «Modo de envío: Prueba»)
    push_settings = raw.get("push_settings") if isinstance(raw, dict) and isinstance(raw.get("push_settings"), dict) else None
    # Interruptor «Conexión con EvoAPI» (admin): false = Vinzer no llama a EvoAPI (todo vuelve a wa.me)
    enabled = not (isinstance(raw, dict) and raw.get("enabled") is False)
    if not isinstance(raw, dict) or not raw.get("base_url"):
        return {**_env_connection(), "delivery": delivery, "push_events": push_events, "push_settings": push_settings,
                "enabled": enabled}
    out = {"base_url": str(raw.get("base_url") or "").strip(), "source": "db", "delivery": delivery,
           "push_events": push_events, "push_settings": push_settings, "enabled": enabled}
    for f in SECRET_FIELDS:
        out[f] = (secrets_box.decrypt(raw.get(f)) or "").strip() if raw.get(f) else ""
    return out


def connection() -> dict:
    """Conexión vigente. La guardada se cachea 30 s (se limpia al guardar desde el admin)."""
    global _conn_cache
    now = time.monotonic()
    if not (_conn_cache and now - _conn_cache[0] < _CONN_TTL):
        _conn_cache = (now, _load_connection())
    conn = _conn_cache[1]
    if conn.get("source") == "env":
        return {**_env_connection(), "delivery": conn.get("delivery"), "push_events": conn.get("push_events"),
                "push_settings": conn.get("push_settings"), "enabled": conn.get("enabled", True)}
    return conn


def reset_connection_cache() -> None:
    global _conn_cache
    _conn_cache = None
    _ACTIVE_CACHE.clear()
    reset_gateway_cache()


def enabled() -> bool:
    """Interruptor del admin: false = conexión desactivada a propósito (no se llama a EvoAPI)."""
    return connection().get("enabled", True) is not False


def configured() -> bool:
    """URL + API Key guardadas Y la conexión activada. Desactivada = todo como sin EvoAPI
    (avisos por wa.me, sin Moon, sin alertas a grupos, sin vigilancia). Los webhooks que
    lleguen se siguen procesando (estados, bajas), pero Vinzer no responde ni envía."""
    c = connection()
    return bool(c["base_url"] and c["api_key"]) and enabled()


def admin_configured() -> bool:
    return configured() and bool(connection()["admin_key"])


MAX_TEST_NUMBERS = 20


def clean_delivery(raw: Any) -> dict | None:
    """Modo de envío guardado desde el admin; None = nunca se guardó (rige `.env`)."""
    if not isinstance(raw, dict) or raw.get("mode") not in ("live", "test"):
        return None
    numbers: list[str] = []
    for x in raw.get("numbers") or []:
        p = normalize_phone(str(x))
        if p and p not in numbers:
            numbers.append(p)
    return {"mode": raw["mode"], "numbers": numbers[:MAX_TEST_NUMBERS],
            "updated_at": raw.get("updated_at"), "updated_by": raw.get("updated_by")}


def delivery() -> dict:
    """Modo de envío vigente: {mode, numbers, source: admin|env}."""
    saved = connection().get("delivery")
    if saved:
        return {**saved, "source": "admin"}
    if settings.IS_PRODUCTION:
        return {"mode": "live", "numbers": [], "source": "env"}
    return {"mode": "test", "numbers": sorted(_env_test_allowed()), "source": "env"}


def _env_test_allowed() -> set[str]:
    return {p for p in (normalize_phone(x) for x in settings.EVOAPI_TEST_ALLOWED_TO.split(",")) if p}


def _test_allowed() -> set[str]:
    return set(delivery()["numbers"])


def recipient_allowed(phone: str | None) -> bool:
    """«Producción» = a todos; «Prueba» = solo a la lista (vacía = a nadie)."""
    if not phone:
        return False
    d = delivery()
    if d["mode"] == "live":
        return True
    return normalize_phone(phone) in set(d["numbers"])


def normalize_phone(raw: str | None) -> str | None:
    """Celular chileno en formato EvoAPI `569XXXXXXXX` (11 dígitos) o None."""
    digits = "".join(ch for ch in (raw or "") if ch.isdigit())
    if len(digits) == 9 and digits.startswith("9"):
        digits = "56" + digits
    if len(digits) == 8:  # sin el 9 inicial (formulario: +56 9 XXXXXXXX)
        digits = "569" + digits
    return digits if len(digits) == 11 and digits.startswith("569") else None


# --- Cuenta del crematorio -----------------------------------------------------

def external_ref(tenant) -> str:
    """Identificador inmutable del crematorio en EvoAPI (no cambia con nombre ni slug)."""
    return f"tenant_{tenant.id}"


def tenant_config(tenant) -> dict:
    cfg = tenant.evoapi_config if tenant is not None and isinstance(tenant.evoapi_config, dict) else {}
    mode = cfg.get("mode") if cfg.get("mode") in MODES else None
    channel = cfg.get("channel") if isinstance(cfg.get("channel"), dict) else {}
    return {
        "account_code": getattr(tenant, "evoapi_account_code", None),
        "mode": mode,
        "status": cfg.get("status") if cfg.get("status") in STATUSES else "active",
        "fallback_to_shared": bool(cfg.get("fallback_to_shared", mode == MODE_DEDICATED)),
        "channel_name": cfg.get("channel_name"),
        "tenant_phone": cfg.get("tenant_phone"),
        "channel": {
            "status": channel.get("status"),
            "phone": channel.get("phone"),
            "checked_at": channel.get("checked_at"),
        },
        "synced_at": cfg.get("synced_at"),
        # Ofrecer Moon (QR / «Activar los avisos») en el formulario y correos de ESTE crematorio.
        # Lo apaga el SuperAdmin (p. ej. mientras configura); no toca la cuenta ni los grupos.
        "offer_moon": cfg.get("offer_moon") is not False,
    }


def plan_allows(tenant) -> bool:
    from app.services.plan_features import tenant_has
    return tenant_has(tenant, FEATURE_KEY)


def active_mode(tenant) -> str | None:
    """Modo con el que este crematorio envía por EvoAPI ahora, o None = wa.me manual.
    Necesita: EvoAPI configurado, plan con la característica, cuenta creada y activa."""
    if tenant is None or not configured() or not plan_allows(tenant):
        return None
    # Crematorio suspendido / inactivo en Vinzer: no envía aunque su cuenta EvoAPI siga activa
    status = getattr(getattr(tenant, "status", None), "value", getattr(tenant, "status", None))
    if status not in (None, "active"):
        return None
    cfg = tenant_config(tenant)
    if not cfg["account_code"] or not cfg["mode"] or cfg["status"] != "active":
        return None
    return cfg["mode"]


def default_mode_for(tenant) -> str:
    """Modo sugerido al crear la cuenta: ULTRA = chip propio, el resto = compartido."""
    from app.services.plan_features import plan_code
    return MODE_DEDICATED if plan_code(tenant.effective_plan if tenant else None) == "ULTRA" else MODE_SHARED


# --- HTTP ------------------------------------------------------------------------

_http: httpx.Client | None = None


def _client() -> httpx.Client:
    """Un cliente por proceso: reutiliza la conexión TCP/TLS (pocas conexiones abiertas)."""
    global _http
    if _http is None:
        _http = httpx.Client(timeout=TIMEOUT, limits=httpx.Limits(max_connections=10, max_keepalive_connections=4))
    return _http

def _headers(admin: bool, extra: dict | None = None) -> dict:
    h = {"Content-Type": "application/json", "Accept": "application/json"}
    if admin:
        h["X-Evo-Admin-Key"] = connection()["admin_key"]
    else:
        h["Authorization"] = f"Bearer {connection()['api_key']}"
    if extra:
        h.update({k: v for k, v in extra.items() if v is not None})
    return h


def _request(method: str, path: str, *, admin: bool = False, json: Any = None, params: dict | None = None,
             headers: dict | None = None, timeout: float = TIMEOUT) -> tuple[int, dict]:
    if not configured() or (admin and not admin_configured()):
        raise EvoApiError(0, "not_configured", "La integración con WhatsApp (EvoAPI) no está configurada")
    url = connection()["base_url"].rstrip("/") + path
    try:
        resp = _client().request(method, url, json=json, params=params, headers=_headers(admin, headers), timeout=timeout)
    except httpx.HTTPError as e:
        logger.warning("EvoAPI %s %s no respondió: %s", method, path, e)
        raise EvoApiError(0, "network_error", "El servicio de WhatsApp no respondió. Intenta nuevamente.") from e
    try:
        body = resp.json() if resp.content else {}
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {"data": body}
    if resp.status_code >= 400:
        detail = body.get("detail")
        code = body.get("error_code") or (detail.get("error_code") if isinstance(detail, dict) else None) or f"http_{resp.status_code}"
        message = body.get("message") or (detail if isinstance(detail, str) else None) \
            or (detail.get("message") if isinstance(detail, dict) else None) or "Error del servicio de WhatsApp"
        raise EvoApiError(resp.status_code, code, message, body)
    return resp.status_code, body


def health() -> dict:
    return _request("GET", "/v1/health")[1]


# ¿El gateway responde? Lo consultan las pantallas de aviso (modal «Avanzar de etapa»):
# timeout corto y caché breve para no demorar cada apertura ni golpear a EvoAPI.
GATEWAY_CHECK_TIMEOUT = 3.0
_GATEWAY_TTL_UP = 30.0
_GATEWAY_TTL_DOWN = 10.0
_gateway_cache: tuple[float, bool] | None = None


def gateway_up() -> bool:
    """False solo si EvoAPI no responde (red / caído). Una respuesta 4xx/5xx cuenta como
    «responde» (igual que la vigilancia de evoapi_health): el envío mostrará el error real."""
    global _gateway_cache
    now = time.monotonic()
    if _gateway_cache and now - _gateway_cache[0] < (_GATEWAY_TTL_UP if _gateway_cache[1] else _GATEWAY_TTL_DOWN):
        return _gateway_cache[1]
    try:
        _request("GET", "/v1/health", timeout=GATEWAY_CHECK_TIMEOUT)
        up = True
    except EvoApiError as e:
        up = bool(e.status)
    _gateway_cache = (now, up)
    return up


def reset_gateway_cache() -> None:
    global _gateway_cache
    _gateway_cache = None


# --- Cuentas (SuperAdmin) -------------------------------------------------------

def account_body(tenant, *, mode: str, fallback_to_shared: bool, channel_name: str | None,
                 tenant_phone: str | None, status: str = "active", bot_name: str | None = None) -> dict:
    """Cuerpo de POST /v1/accounts (también lo muestra «Ver lo que enviamos» del admin)."""
    body = {
        "external_ref": external_ref(tenant),
        "tenant_name": tenant.name,
        "channel_mode": mode,
        "template_set": TEMPLATE_SET,  # plantillas de Moon (V2.10)
        "tenant_phone": tenant_phone,
        "fallback_to_shared": bool(fallback_to_shared) if mode == MODE_DEDICATED else False,
        "status": status,
        "bot_name": ((bot_name or "").strip()[:30] or "Moon") if mode == MODE_DEDICATED else "Moon",
    }
    if mode == MODE_DEDICATED and channel_name:
        body["channel_name"] = channel_name
    return body


def upsert_account(tenant, *, mode: str, fallback_to_shared: bool, channel_name: str | None,
                   tenant_phone: str | None, status: str = "active", bot_name: str | None = None) -> dict:
    """POST /v1/accounts es idempotente por external_ref (201 nueva / 200 existente actualizada).
    bot_name: nombre del angelito; en shared_pro siempre «Moon» (EvoAPI también lo fuerza)."""
    body = account_body(tenant, mode=mode, fallback_to_shared=fallback_to_shared, channel_name=channel_name,
                        tenant_phone=tenant_phone, status=status, bot_name=bot_name)
    _, data = _request("POST", "/v1/accounts", admin=True, json=body)
    return data.get("account") or data


def patch_account(account_code: str, **fields) -> dict:
    body = {k: v for k, v in fields.items() if v is not None}
    _, data = _request("PATCH", f"/v1/accounts/{account_code}", admin=True, json=body)
    return data.get("account") or data


def sync_workflow(account_code: str, payload: dict) -> dict:
    """PUT /v1/accounts/{account_code}/workflow: reemplaza las etapas + regla STOPNOT (API key)."""
    _, data = _request("PUT", f"/v1/accounts/{account_code}/workflow", json=payload)
    return data


def get_account(account_code: str) -> dict:
    # La lectura de la cuenta se autentica con la API key (Bearer), no con la admin key
    _, data = _request("GET", f"/v1/accounts/{account_code}")
    return data.get("account") or data


# El canal (QR / estado / desvincular) se autentica con la API key (Bearer), no con la admin key.
def list_groups(account_code: str) -> list[dict]:
    """GET /v1/accounts/{code}/groups → grupos de WhatsApp de la cuenta (chip ULTRA), para las
    alertas PUSH a grupos: [{group_code, name, jid, invite_url, announce_only, participants, is_admin}].

    EvoAPI documentó dos formatos: con `group_code` (+ invite_url, announce_only) o solo con
    `jid` (+ subject, participants, is_admin). Se aceptan ambos; sin `group_code` el
    identificador del grupo es su JID (…@g.us)."""
    _, data = _request("GET", f"/v1/accounts/{account_code}/groups",
                       headers={"x-api-key": connection()["api_key"]}, timeout=8.0)
    return [r for r in (_group_row(g) for g in data.get("groups") or []) if r]


def _group_row(g) -> dict | None:
    if not isinstance(g, dict):
        return None
    code = str(g.get("group_code") or g.get("jid") or "").strip()
    if not code:
        return None
    participants = g.get("participants")
    assigned = g.get("assigned") if isinstance(g.get("assigned"), dict) else None
    return {
        "group_code": code,
        "name": str(g.get("name") or g.get("subject") or code)[:120],
        "jid": g.get("jid"),
        "invite_url": g.get("invite_url"),
        "announce_only": bool(g.get("announce_only")),
        "participants": participants if isinstance(participants, int) else None,
        "is_admin": g.get("is_admin") if isinstance(g.get("is_admin"), bool) else None,
        # Grupo creado y administrado por EvoAPI (publica su bot admin, sirve también en PRO)
        "is_managed_broadcast": bool(g.get("is_managed_broadcast")),
        # Crematorio dueño del grupo (None = grupo compartido «Global»)
        "assigned": {k: assigned.get(k) for k in ("account_code", "external_ref", "tenant_name")} if assigned else None,
    }


def list_all_groups() -> list[dict]:
    """GET /v1/broadcast/groups → TODOS los grupos administrados de EvoAPI, cada uno con
    `assigned` {account_code, external_ref, tenant_name} o None (compartido «Global»)."""
    _, data = _request("GET", "/v1/broadcast/groups", headers={"x-api-key": connection()["api_key"]}, timeout=8.0)
    return [r for r in (_group_row(g) for g in data.get("groups") or []) if r]


PARTICIPANT_ROLES = ("superadmin", "admin")


def group_participants(group_code: str) -> dict:
    """GET /v1/broadcast/groups/{group_code}/participants → miembros del grupo en vivo:
    {group_code, subject, count, participants: [{phone, role superadmin|admin|member, name, tenant}]}.
    `tenant` lo cruza EvoAPI con el `tenant_phone` (teléfono oficial) de cada cuenta:
    {account_code, external_ref, tenant_name} o None."""
    from urllib.parse import quote
    _, data = _request("GET", f"/v1/broadcast/groups/{quote(group_code, safe='')}/participants",
                       headers={"x-api-key": connection()["api_key"]}, timeout=8.0)
    people = []
    for p in data.get("participants") or []:
        if not isinstance(p, dict):
            continue
        phone = normalize_phone(p.get("phone")) or "".join(ch for ch in str(p.get("id") or "").split("@")[0] if ch.isdigit()) or None
        tenant = p.get("tenant") if isinstance(p.get("tenant"), dict) else None
        people.append({
            "phone": phone,
            "role": p.get("admin") if p.get("admin") in PARTICIPANT_ROLES else "member",
            "name": str(p.get("name") or "")[:80],
            "tenant": {k: tenant.get(k) for k in ("account_code", "external_ref", "tenant_name")} if tenant else None,
        })
    return {"group_code": data.get("group_code") or group_code, "subject": str(data.get("subject") or "")[:120],
            "count": data.get("count") if isinstance(data.get("count"), int) else len(people), "participants": people}


def channel_connect(account_code: str) -> dict:
    return _request("POST", f"/v1/accounts/{account_code}/channel/connect", timeout=30.0)[1]


def channel_status(account_code: str) -> dict:
    return _request("GET", f"/v1/accounts/{account_code}/channel")[1]


def channel_disconnect(account_code: str) -> dict:
    return _request("POST", f"/v1/accounts/{account_code}/channel/disconnect")[1]


def shared_switch(target_instance: str) -> dict:
    return _request("POST", "/v1/admin/shared-channel/switch", admin=True,
                    json={"target_instance": target_instance})[1]


# --- Mensajes -------------------------------------------------------------------

def preview(*, variables: dict, account_code: str | None, event_at: str | None, timezone: str | None,
            include_opt_out_footer: bool = True, template: str = TEMPLATE) -> dict:
    body = {"template": template, "template_set": TEMPLATE_SET, "variables": variables, "account_code": account_code,
            "event_at": event_at, "timezone": timezone or "America/Santiago",
            "include_opt_out_footer": include_opt_out_footer}
    return _request("POST", "/v1/templates/preview", json=body, timeout=6.0)[1]


def send_message(payload: dict, idempotency_key: str, sandbox: bool = False) -> tuple[int, dict]:
    """POST /v1/messages → (202, {message_id, status queued|deferred, scheduled_for, …}).
    Errores síncronos (409 baja, 422, 423 suspendida, 429) como EvoApiError."""
    to = payload.get("to")
    if not recipient_allowed(to):
        raise EvoApiError(0, "recipient_not_allowed_in_test",
                          "Ambiente de pruebas: ese número no está autorizado para recibir WhatsApp")
    extra = {"Idempotency-Key": idempotency_key}
    if sandbox and not settings.IS_PRODUCTION:
        extra["X-Sandbox-Mode"] = "true"
    return _request("POST", "/v1/messages", json=payload, headers=extra)


def opt_in(phone: str, account_code: str, inbound_message_id: str | None = None) -> dict:
    """Reactiva a la familia SOLO para esa cuenta (V2.10: account_code obligatorio)."""
    return _request("POST", f"/v1/contacts/{normalize_phone(phone)}/opt-in",
                    json={"account_code": account_code, "reason": "family_activation",
                          "inbound_message_id": inbound_message_id})[1]


def get_message(message_id: str) -> dict:
    _, data = _request("GET", f"/v1/messages/{message_id}")
    return data.get("message") or data


def list_events(cursor: str | None = None, limit: int = 100, since: str | None = None) -> dict:
    """Eventos del más nuevo al más antiguo; `since` = desde cuándo, `cursor` = página siguiente."""
    params: dict = {"limit": limit}
    if cursor:
        params["cursor"] = cursor
    if since:
        params["since"] = since
    return _request("GET", "/v1/events", params=params)[1]


# --- Firma de los webhooks ---------------------------------------------------------

def _secrets() -> list[str]:
    c = connection()
    return [s for s in (c["webhook_secret"], c["webhook_secret_fallback"]) if s]


def webhook_secret_configured() -> bool:
    return bool(_secrets())


def verify_signature(timestamp: str | None, raw_body: bytes, signatures: list[str | None],
                     now: float | None = None) -> str | None:
    """None = válida; si no, el motivo. Firma = HMAC_SHA256(secret, f"{epoch}.{raw_body}")
    con tolerancia ±300 s. Acepta el secreto actual o el anterior (rotación) y la cabecera
    X-Evo-Signature o X-Evo-Signature-Fallback."""
    if not timestamp or not any(signatures):
        return "missing_headers"
    try:
        ts = int(str(timestamp).strip())
    except ValueError:
        return "invalid_timestamp"
    if abs(int(now if now is not None else time.time()) - ts) > SIGNATURE_TOLERANCE:
        return "timestamp_out_of_tolerance"
    signed = f"{str(timestamp).strip()}.".encode("utf-8") + raw_body
    for secret in _secrets():
        expected = "sha256=" + hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
        for sig in signatures:
            if sig and hmac.compare_digest(sig.strip().lower(), expected):
                return None
    return "invalid_signature"


# --- Canal activo (botón «Conoce a tu angelito» del formulario) -------------------

_ACTIVE_CACHE: dict[str, tuple[float, dict]] = {}
ACTIVE_TTL = 300  # 5 min: el número compartido cambia solo si se conmuta al respaldo


def active_channel(account_code: str) -> dict | None:
    """Número al que la familia escribe (GET /v1/channels/active). None si no responde."""
    import time
    hit = _ACTIVE_CACHE.get(account_code)
    if hit and time.monotonic() - hit[0] < ACTIVE_TTL:
        return hit[1]
    try:
        _, data = _request("GET", "/v1/channels/active", params={"account_code": account_code}, timeout=5.0)
    except EvoApiError as e:
        logger.warning("Canal activo de %s no disponible: %s", account_code, e.message)
        return hit[1] if hit else None  # mejor el último conocido que nada
    phone = normalize_phone(data.get("phone"))
    if not phone:
        return None
    out = {"phone": phone, "channel": data.get("channel_mode") or data.get("channel"), "status": data.get("status") or data.get("state"),
           "channel_name": data.get("channel_name")}
    _ACTIVE_CACHE[account_code] = (time.monotonic(), out)
    return out


_MOON_CACHE: dict[str, tuple[float, dict | None]] = {}


def moon_channel(tenant) -> dict | None:
    """Número de Moon (el que envía y al que escribe la familia) para ese crematorio.

    Regla: el chip es SIEMPRE del SaaS (compartido o ULTRA creado por Vinzer/EvoAPI) y nunca
    es el teléfono oficial del crematorio (`tenant_phone` / `sys_tenants.phone`). Si
    `/v1/channels/active` devuelve el teléfono del crematorio (pasó con vinzer-pet), se toma
    el número real del canal desde `/v1/health`; sin uno válido = None (no se ofrece un
    número equivocado a la familia)."""
    import time
    code = getattr(tenant, "evoapi_account_code", None)
    if not code:
        return None
    ch = active_channel(code)
    if not ch:
        return None
    cfg = tenant_config(tenant)
    own = {p for p in (normalize_phone(cfg.get("tenant_phone")), normalize_phone(getattr(tenant, "phone", None))) if p}
    if ch["phone"] not in own:
        return ch
    hit = _MOON_CACHE.get(code)
    if hit and time.monotonic() - hit[0] < ACTIVE_TTL:
        return hit[1]
    raw = tenant.evoapi_config if isinstance(tenant.evoapi_config, dict) else {}
    names = {n for n in (ch.get("channel_name"), raw.get("channel_name"), raw.get("evo_channel")) if n}
    fixed = None
    try:
        for c in health().get("channels") or []:
            phone = normalize_phone(c.get("phone"))
            if c.get("name") in names and phone and phone not in own:
                fixed = {**ch, "phone": phone, "corrected": True}
                break
    except EvoApiError as e:
        logger.warning("No se pudo verificar el número de Moon de %s: %s", code, e.message)
    logger.warning("EvoAPI devolvió el teléfono del crematorio como número de Moon (%s): %s", code,
                   f"se usa {fixed['phone']} de /v1/health" if fixed else "sin número válido, no se ofrece")
    _MOON_CACHE[code] = (time.monotonic(), fixed)
    return fixed


def active_numbers() -> list[dict]:
    """WhatsApp conectados en EvoAPI (canales de /v1/health en estado abierto) para el panel."""
    try:
        data = health()
    except EvoApiError:
        return []
    out = []
    for c in data.get("channels") or []:
        phone = normalize_phone(c.get("phone"))
        if phone and (c.get("state") in ("open", "connected") or c.get("status") == "connected"):
            out.append({"phone": phone, "channel_name": c.get("name"),
                        "active_shared": c.get("name") == data.get("active_shared_channel")})
    return out


def test_connection(conn: dict) -> dict:
    """Prueba una conexión SIN guardarla: API Key (GET /v1/accounts) y Admin Key (GET /v1/system/clients)."""
    base = (conn.get("base_url") or "").strip().rstrip("/")
    out: dict = {"base_url": base, "api_key": None, "admin_key": None}

    def probe(path: str, headers: dict) -> dict:
        try:
            r = httpx.get(base + path, headers={"Accept": "application/json", **headers}, timeout=8.0)
        except httpx.HTTPError as e:
            return {"ok": False, "status": 0, "message": f"No respondió ({e.__class__.__name__})"}
        if r.status_code < 300:
            return {"ok": True, "status": r.status_code, "message": "Correcta"}
        try:
            detail = r.json()
            detail = detail.get("message") or detail.get("detail") or ""
        except ValueError:
            detail = ""
        msg = "Clave rechazada" if r.status_code in (401, 403) else f"Error {r.status_code}"
        return {"ok": False, "status": r.status_code, "message": f"{msg}{': ' + str(detail)[:160] if detail else ''}"}

    if not base:
        return {**out, "error": "Falta la URL del gateway"}
    if conn.get("api_key"):
        out["api_key"] = probe("/v1/accounts?limit=1", {"Authorization": f"Bearer {conn['api_key']}"})
    if conn.get("admin_key"):
        out["admin_key"] = probe("/v1/system/clients", {"X-Evo-Admin-Key": conn["admin_key"]})
    try:
        r = httpx.get(base + "/v1/health", timeout=8.0,
                      headers={"Authorization": f"Bearer {conn.get('api_key') or ''}"})
        out["health"] = r.json() if r.status_code < 300 else None
    except (httpx.HTTPError, ValueError):
        out["health"] = None
    return out
