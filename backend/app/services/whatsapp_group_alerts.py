"""Alertas PUSH al grupo de WhatsApp del equipo del crematorio (solo ULTRA).

Vinzer empuja eventos a EvoAPI (`POST /v1/broadcast/publish`); EvoAPI arma una tarjeta PNG
con los datos y la publica, con el texto, en el grupo operativo del crematorio
(`group_code`), desde su chip propio.

Catálogo de eventos (`EVENTS`): cada uno con su nombre, cuándo se dispara, llave de
idempotencia y un JSON de ejemplo (el contrato que ve el SuperAdmin en Configuración →
WhatsApp automático → «Alertas PUSH a grupos»). `status` active = Vinzer ya lo envía,
soon = documentado, aún sin disparo.

Reglas para que un evento salga:
- Plan con `operaciones:whatsapp_grupo` (sin definir = solo ULTRA) + cuenta EvoAPI activa
  en modo `dedicated_ultra` (el chip es miembro del grupo; el número compartido no).
- Encendido en toda la plataforma (`evoapi_connection.push_events`, por defecto sí).
- El crematorio tiene la alerta activada y un grupo destino para ese evento, elegido de
  la lista de EvoAPI (`GET /v1/accounts/{code}/groups`): `evoapi_config.group_alerts` =
  {enabled, routes {evento: group_code}, last {evento: …}}.
- «Modo de envío: Prueba» = no salen automáticas (el botón «Probar» sí), salvo que el
  SuperAdmin encienda «Enviar alertas a grupos también en modo Prueba» (`push_settings`).
- Hilo aparte (nunca bloquea), 3 reintentos solo ante red / 429 / 5xx con la misma
  `Idempotency-Key`. El último resultado por evento queda en `group_alerts.last` y los
  últimos `HISTORY_MAX` envíos en `group_alerts.history` (con la entrega real que informan
  los webhooks message.* con `metadata.kind = staff_alert`, emparejados por `alert_key`).

Conexión con el grupo (`route_health`): se calcula con la lista de grupos de EvoAPI (¿el
chip sigue en el grupo? ¿puede escribir?) + el estado del chip + `group_alerts.broken`
(un envío rechazado con `not_group_member` / `group_not_found`… marca la ruta rota y avisa
al SuperAdmin una vez; se limpia al publicar bien o al cambiar el grupo).

Eventos PULL (`mode: pull`, hoy solo `open_orders_digest`): Vinzer no publica; EvoAPI lleva el
reloj (horarios por tarea, America/Santiago), consulta
`GET /api/public/evoapi/accounts/{account_code}/open-orders` (firmado con el webhook_secret,
ver `open_orders_response`) y publica `summary_text` en modo texto. Con `enabled: false` o
`total: 0` no publica. El resultado llega por webhook message.sent / message.failed con
`metadata.kind = open_orders_digest` y `alert_key = dedupe_key`, y queda en el historial.
"""
from __future__ import annotations

import logging
import threading
import time
from types import SimpleNamespace

from sqlalchemy import func
from sqlalchemy.orm import Session

from app import models
from app.services import evoapi
from app.utils import tz

logger = logging.getLogger(__name__)

FEATURE_KEY = "operaciones:whatsapp_grupo"
PATH = "/v1/broadcast/publish"
SEND_MODE = "both"  # tarjeta PNG + texto
TIMEOUT = 15.0  # EvoAPI renderiza y envía en la misma llamada
RETRY_DELAYS = (2, 5, 15)
MAX_GROUP_CODE = 80
HISTORY_MAX = 20
# Errores de EvoAPI que significan «ese grupo ya no sirve para esta cuenta»
GROUP_ERRORS = ("not_group_member", "group_not_found", "group_not_in_account", "not_group_admin", "group_not_assigned")
CHIP_DOWN = {"disconnected", "close", "closed", "logged_out", "qr_pending", "banned"}
_DELIVERY_RANK = {"accepted": 0, "sent": 1, "delivered": 2, "read": 3}
SAMPLE_TENANT = "Crematorio Garritas"  # subtítulo del JSON de ejemplo (el real = nombre del crematorio)

FORM_SUBMISSION = "form_submission"
OPEN_ORDERS = "open_orders_digest"
OPEN_ORDERS_KIND = "open_orders_digest"  # metadata.kind de sus webhooks
OPEN_ORDERS_PATH = "/api/public/evoapi/accounts/{account_code}/open-orders"
OPEN_ORDERS_MAX = 30  # órdenes listadas; el resto = «+N más»

EVENTS: list[dict] = [
    {
        "key": FORM_SUBMISSION,
        "name": "Formulario web recibido",
        "description": "Una familia envió el formulario de solicitud. El equipo de turno la contacta al instante.",
        "trigger": "Al guardar el formulario público (/public/{crematorio}/form).",
        "title": "🐾 NUEVO INGRESO • FORMULARIO WEB",
        "idempotency": "vinzer_lead_{id_del_registro}",
        "status": "active",
        "sample": {"Cliente": "Carolina Soto", "Mascota": "Bobby (Perro)", "Fecha": "29/11/2026 14:30",
                   "Plan": "Cremación Individual", "Peso": "4,1 – 7 kg", "Ciudad": "Providencia",
                   "Seguimiento": "https://track.vinzer.cl/garritas/track/Bobby/ABC1234567",
                   "WhatsApp": "https://wa.me/56912345678"},
    },
    {
        "key": OPEN_ORDERS,
        "name": "Resumen de órdenes abiertas",
        "description": "Cada pocas horas, la lista de órdenes en curso (orden, mascota, plan y etapa) para el equipo.",
        "trigger": "EvoAPI consulta a Vinzer en los horarios que programa (ej. 09:00, 12:00, 15:00, 18:00) y publica el texto.",
        "title": "📋 ÓRDENES ABIERTAS",
        "idempotency": "vinzer_open_orders_{account_code}_{AAAA-MM-DDTHH}",
        "status": "active",
        "mode": "pull",
        "sample": {"orders": [
            {"order_number": "OC 1018", "pet_name": "Bobby", "plan": "Cremación Individual",
             "stage": "Proceso de cremación", "since": "2026-12-11"},
            {"order_number": "OC 1021", "pet_name": "Luna", "plan": "Plan Eterno",
             "stage": "Retiro y recepción de la mascota", "since": "2026-12-13"},
        ]},
    },
    {
        "key": "product_request",
        "name": "Solicitud de productos",
        "description": "Una familia pidió ánforas o recuerdos desde el catálogo de productos.",
        "trigger": "Al crear la solicitud en el catálogo público (PC-0001…).",
        "title": "🛍️ NUEVA SOLICITUD DE PRODUCTOS",
        "idempotency": "vinzer_prodreq_{id_de_la_solicitud}",
        "status": "soon",
        "sample": {"Solicitud": "PC-0012", "Cliente": "Carolina Soto", "Mascota": "Bobby",
                   "Productos": "Ánfora de madera ×1, Relicario ×2", "Total": "$89.900",
                   "WhatsApp": "https://wa.me/56912345678"},
    },
    {
        "key": "moon_activated",
        "name": "Familia activó los avisos (Moon)",
        "description": "La familia escribió su código a Moon: ya recibe los avisos por WhatsApp.",
        "trigger": "Al validar el código VZ-XXXXXXX que la familia envía por WhatsApp.",
        "title": "🌙 FAMILIA CONECTADA CON MOON",
        "idempotency": "vinzer_moon_{id_del_registro}",
        "status": "soon",
        "sample": {"Cliente": "Carolina Soto", "Mascota": "Bobby", "Registro": "ABC1234567",
                   "WhatsApp": "https://wa.me/56912345678"},
    },
    {
        "key": "order_delivered",
        "name": "Orden entregada",
        "description": "Se concluyó el servicio y la orden quedó entregada.",
        "trigger": "Al finalizar la orden (última etapa del Flujo Operativo).",
        "title": "✅ SERVICIO ENTREGADO",
        "idempotency": "vinzer_delivered_{id_de_la_orden}",
        "status": "soon",
        "sample": {"Orden": "OC 1018", "Cliente": "Carolina Soto", "Mascota": "Bobby",
                   "Plan": "Cremación Individual", "Entregada": "02/12/2026 17:10"},
    },
    {
        "key": "plan_limit",
        "name": "Límite del plan cerca",
        "description": "El crematorio usó el 80 % o el 100 % de las órdenes del mes.",
        "trigger": "Al crear una orden que cruza el 80 % o el 100 % del mes.",
        "title": "⚠️ LÍMITE DE ÓRDENES DEL PLAN",
        "idempotency": "vinzer_limit_{crematorio}_{AAAA-MM}_{80|100}",
        "status": "soon",
        "sample": {"Plan": "ULTRA", "Uso": "160 de 200 órdenes (80 %)", "Mes": "Noviembre 2026"},
    },
]
EVENT_KEYS = [e["key"] for e in EVENTS]
_BY_KEY = {e["key"]: e for e in EVENTS}


def event(key: str) -> dict | None:
    return _BY_KEY.get(key)


# --- Encendido global (toda la plataforma) --------------------------------------

def global_events() -> dict[str, bool]:
    saved = evoapi.connection().get("push_events") or {}
    return {k: bool(saved.get(k, True)) for k in EVENT_KEYS}


def save_global(db: Session, key: str, enabled: bool, user_id: int | None) -> dict[str, bool]:
    if key not in _BY_KEY:
        raise ValueError("Evento desconocido")
    cfg = db.query(models.SaaSConfig).first()
    if not cfg:
        raise ValueError("Falta la configuración global")
    current = dict(cfg.evoapi_connection or {}) if isinstance(cfg.evoapi_connection, dict) else {}
    events = dict(current.get("push_events") or {})
    events[key] = bool(enabled)
    current["push_events"] = events
    cfg.evoapi_connection = current
    db.commit()
    evoapi.reset_connection_cache()
    logger.info("Alertas PUSH: evento %s %s por usuario %s", key, "encendido" if enabled else "apagado", user_id)
    return global_events()


def send_in_test_mode() -> bool:
    """Toggle del SuperAdmin: en «Modo de envío: Prueba» las alertas a grupos igual salen
    (el grupo es interno del crematorio; el modo Prueba existe para no escribir a familias)."""
    return bool((evoapi.connection().get("push_settings") or {}).get("send_in_test_mode"))


def save_settings(db: Session, *, send_in_test_mode: bool, user_id: int | None) -> None:
    cfg = db.query(models.SaaSConfig).first()
    if not cfg:
        raise ValueError("Falta la configuración global")
    current = dict(cfg.evoapi_connection or {}) if isinstance(cfg.evoapi_connection, dict) else {}
    current["push_settings"] = {**(current.get("push_settings") or {}), "send_in_test_mode": bool(send_in_test_mode)}
    cfg.evoapi_connection = current
    db.commit()
    evoapi.reset_connection_cache()
    logger.info("Alertas PUSH: enviar en modo Prueba = %s (usuario %s)", send_in_test_mode, user_id)


def catalog() -> dict:
    """Lo que ve el SuperAdmin en Configuración: eventos, encendido global y el contrato."""
    on = global_events()
    out = []
    for e in EVENTS:
        if e.get("mode") == "pull":
            sample = SimpleNamespace(name=SAMPLE_TENANT, evoapi_account_code="acc_bc76d8962a2fa63c")
            example = _digest_body(sample, e["sample"]["orders"], len(e["sample"]["orders"]), enabled=True,
                                   group="grp_garritas_equipo", now=tz.get_now())
            out.append({k: e[k] for k in ("key", "name", "description", "trigger", "idempotency", "status")}
                       | {"enabled": on[e["key"]], "example": example, "mode": "pull",
                          "endpoint": f"GET {OPEN_ORDERS_PATH}"})
            continue
        example = {
            "account_code": "acc_bc76d8962a2fa63c",
            "group_code": "grp_garritas_ingresos",
            "send_mode": SEND_MODE,
            "json_payload": {"title": e["title"], "subtitle": SAMPLE_TENANT, **e["sample"]},
            "metadata": {"kind": "staff_alert", "event": e["key"], "tenant_ref": "tenant_12"},
        }
        out.append({k: e[k] for k in ("key", "name", "description", "trigger", "idempotency", "status")}
                   | {"enabled": on[e["key"]], "example": example, "mode": "push"})
    return {"endpoint": PATH, "method": "POST", "send_mode": SEND_MODE, "events": out,
            "send_in_test_mode": send_in_test_mode(), "delivery_mode": evoapi.delivery()["mode"],
            "headers": ["Content-Type: application/json", "x-api-key: <API_KEY>",
                        "Authorization: Bearer <API_KEY>", "Idempotency-Key: <llave del evento>"]}


# --- Configuración por crematorio ----------------------------------------------

def _legacy_routes(ga: dict) -> dict[str, str | None]:
    """Formato anterior: un solo `group_code` + qué eventos lo usaban (solo el formulario por defecto)."""
    code = (ga.get("group_code") or "").strip() or None
    events = ga.get("events") if isinstance(ga.get("events"), dict) else {}
    return {k: code if events.get(k, k == FORM_SUBMISSION) else None for k in EVENT_KEYS}


def config(tenant) -> dict:
    cfg = tenant.evoapi_config if tenant is not None and isinstance(tenant.evoapi_config, dict) else {}
    ga = cfg.get("group_alerts") if isinstance(cfg.get("group_alerts"), dict) else {}
    saved = ga.get("routes") if isinstance(ga.get("routes"), dict) else _legacy_routes(ga)
    routes = {k: ((saved.get(k) or "").strip() or None) for k in EVENT_KEYS}
    last = ga.get("last") if isinstance(ga.get("last"), dict) else None
    if last and "at" in last:  # formato anterior: un solo «último envío»
        last = {last.get("event") or FORM_SUBMISSION: last}
    history = [h for h in (ga.get("history") or []) if isinstance(h, dict)][:HISTORY_MAX]
    # Solo vale la marca si sigue siendo el mismo grupo (cambiar el grupo la limpia)
    broken = {k: v for k, v in (ga.get("broken") or {}).items()
              if k in _BY_KEY and isinstance(v, dict) and v.get("group") == routes.get(k)}
    return {
        "enabled": bool(ga.get("enabled")),
        # Grupo destino de cada evento (group_code de EvoAPI); None = ese evento no se envía
        "routes": routes,
        "last": last or {},
        # Últimos envíos, el más reciente primero
        "history": history,
        # Ruta rota por un rechazo de EvoAPI: {evento: {group, error, at}}
        "broken": broken,
    }


def clean_group_code(raw: str | None) -> str | None:
    code = (raw or "").strip()
    if not code:
        return None
    if len(code) > MAX_GROUP_CODE or any(c.isspace() for c in code):
        raise ValueError("El código del grupo no puede tener espacios ni más de 80 caracteres")
    return code


class GroupNotAllowed(ValueError):
    """El grupo elegido es de otro crematorio (o EvoAPI no respondió para comprobarlo)."""


def available_groups(tenant) -> list[dict]:
    """Grupos que puede usar ESTE crematorio, cada uno con `scope`:
    own = de su cuenta (GET /v1/accounts/{code}/groups o asignado a su account_code),
    global = compartido sin dueño (para los grupos del dueño del SaaS),
    other = asignado a OTRO crematorio (nunca se ofrece ni se acepta; el router lo quita).
    Lanza EvoApiError si no responde la lista de la cuenta; si falla la lista global
    (EvoAPI sin ese endpoint) se sigue solo con los de la cuenta."""
    code = tenant.evoapi_account_code
    out: dict[str, dict] = {g["group_code"]: {**g, "scope": "own"} for g in evoapi.list_groups(code)}
    try:
        everyone = evoapi.list_all_groups()
    except evoapi.EvoApiError as e:
        logger.info("Sin lista global de grupos de EvoAPI: %s", e.message)
        everyone = []
    for g in everyone:
        owner = (g.get("assigned") or {}).get("account_code")
        scope = "global" if not g.get("assigned") else "own" if owner == code else "other"
        if g["group_code"] in out:
            out[g["group_code"]]["assigned"] = g.get("assigned") or out[g["group_code"]].get("assigned")
            if scope == "other":  # EvoAPI dice que es de otro: manda la asignación
                out[g["group_code"]]["scope"] = "other"
        else:
            out[g["group_code"]] = {**g, "scope": scope}
    return list(out.values())


def usable(groups: list[dict]) -> list[dict]:
    """Lo que se muestra en el panel: sin los grupos de otros crematorios, propios primero."""
    return sorted((g for g in groups if g.get("scope") != "other"), key=lambda g: (g.get("scope") != "own", g["name"].lower()))


def save_config(tenant, *, enabled: bool, routes: dict | None, available: dict[str, str] | None) -> dict:
    """`routes` {evento: group_code|None} (omitidos = se mantienen). `available` = {código: scope}
    de `available_groups`; None = no se pudo consultar → solo se aceptan los ya guardados.
    Un código escrito a mano que EvoAPI no lista se acepta («Probar» dirá si existe); uno
    asignado a otro crematorio, nunca."""
    cfg = dict(tenant.evoapi_config or {})
    prev = config(tenant)
    chosen = dict(prev["routes"])
    for k, v in (routes or {}).items():
        if k not in _BY_KEY:
            continue
        code = clean_group_code(v)
        if code and code != prev["routes"].get(k):
            if available is None:
                raise GroupNotAllowed("No se pudo consultar los grupos en EvoAPI: inténtalo de nuevo para cambiar el grupo")
            if available.get(code) == "other":
                raise GroupNotAllowed(f"El grupo {code} está asignado a otro crematorio en EvoAPI")
        chosen[k] = code
    cfg["group_alerts"] = {"enabled": bool(enabled), "routes": chosen, "last": prev["last"],
                           "history": prev["history"], "broken": prev["broken"]}
    tenant.evoapi_config = cfg
    return config(tenant)


def plan_allows(tenant) -> bool:
    from app.services.plan_features import tenant_has
    return tenant_has(tenant, FEATURE_KEY)


def account_block(tenant) -> str | None:
    """Razones de la cuenta (no de un evento): EvoAPI, plan y cuenta EvoAPI activa.
    Desde 2026-12-10 publica el bot administrador del grupo en EvoAPI (grupos que EvoAPI crea
    y asigna a cada crematorio), así que sirve con número compartido (PRO) o chip propio (ULTRA)."""
    if not evoapi.configured():
        return "not_configured"
    if not plan_allows(tenant):
        return "not_in_plan"
    if not evoapi.active_mode(tenant):
        return "needs_account"
    return None


def blocked_reason(tenant, event_key: str = FORM_SUBMISSION, *, manual: bool = False) -> str | None:
    """Por qué no se puede enviar ese evento (None = se puede). `manual` = botón «Probar»."""
    account = account_block(tenant)
    if account:
        return account
    c = config(tenant)
    if not c["routes"].get(event_key):
        return "no_group"
    if manual:
        return None
    ev = event(event_key)
    if not ev or ev["status"] != "active":
        return "event_soon"
    if not global_events().get(event_key):
        return "event_off"
    if not c["enabled"]:
        return "disabled"
    if evoapi.delivery()["mode"] != "live" and not send_in_test_mode():
        return "test_mode"
    return None


def status(tenant) -> dict:
    c = config(tenant)
    on = global_events()
    catalog = [{"key": e["key"], "name": e["name"], "status": e["status"], "global_enabled": on[e["key"]],
                "group_code": c["routes"][e["key"]], "blocked": blocked_reason(tenant, e["key"]),
                "can_test": e.get("mode") != "pull" and blocked_reason(tenant, e["key"], manual=True) is None,
                "mode": e.get("mode", "push"),
                "broken": c["broken"].get(e["key"])} for e in EVENTS]
    return {**c, "plan_allows": plan_allows(tenant), "blocked": account_block(tenant), "catalog": catalog}


# --- Conexión con los grupos ------------------------------------------------------

def chip_down(tenant) -> bool:
    status = (evoapi.tenant_config(tenant)["channel"].get("status") or "").lower()
    return status in CHIP_DOWN


def route_health(tenant, groups: list[dict] | None) -> dict[str, dict]:
    """Conexión de cada evento con su grupo. `groups` = lista de EvoAPI (None = no respondió).
    state: none (sin grupo) | ok | warn (puede fallar) | bad (no saldrá) | unknown (sin verificar)."""
    c = config(tenant)
    account = account_block(tenant)
    by_code = {g["group_code"]: g for g in (groups or []) if g.get("scope") != "other"}
    foreign = {g["group_code"] for g in (groups or []) if g.get("scope") == "other"}
    out = {}
    dedicated = evoapi.tenant_config(tenant)["mode"] == evoapi.MODE_DEDICATED
    for k in EVENT_KEYS:
        code = c["routes"][k]
        broken = c["broken"].get(k)
        g = by_code.get(code) if code else None
        # Grupo administrado por EvoAPI: publica su bot admin, el chip del crematorio no importa
        managed = bool(g and g.get("is_managed_broadcast"))
        if not code:
            h = {"state": "none", "reason": "no_group"}
        elif account:
            h = {"state": "bad", "reason": account}
        elif g is not None and not managed and dedicated and chip_down(tenant):
            h = {"state": "bad", "reason": "chip_disconnected"}
        elif groups is None:
            h = {"state": "bad", "reason": "send_rejected"} if broken else {"state": "unknown", "reason": "evoapi_unreachable"}
        elif code in foreign:
            h = {"state": "bad", "reason": "group_not_assigned"}
        elif code not in by_code:
            # Escrito a mano o el grupo dejó de estar en EvoAPI: «Probar» confirma si existe
            h = {"state": "warn", "reason": "group_missing"}
        elif not managed and g.get("announce_only") and g.get("is_admin") is False:
            h = {"state": "warn", "reason": "not_admin_announce"}
        elif broken:
            h = {"state": "warn", "reason": "send_rejected"}
        else:
            h = {"state": "ok", "reason": None}
        if broken:
            h["error"] = broken.get("error")
        if g is not None:
            h["group_name"] = g.get("name")
            h["managed"] = managed
            h["scope"] = g.get("scope")
        out[k] = h
    return out


# --- Contenido: formulario web -------------------------------------------------

def _plan_text(services) -> str:
    items = [s for s in (services or []) if isinstance(s, dict) and s.get("name")]
    plans = [str(s["name"]) for s in items if s.get("type") == "plan"]
    names = plans or [str(s["name"]) for s in items if s.get("type") == "service"] or [str(s["name"]) for s in items]
    return ", ".join(names)[:120] or "Sin plan elegido"


def _weight_text(pet: dict) -> str:
    for key in ("weightKg", "weight"):
        v = pet.get(key)
        try:
            kg = float(str(v).replace(",", "."))
        except (TypeError, ValueError):
            continue
        if kg > 0:
            return f"{kg:g} kg".replace(".", ",")
    tier = pet.get("weightTier") if isinstance(pet.get("weightTier"), dict) else {}
    return str(tier.get("label") or pet.get("size") or "Sin informar")[:60]


def _date_text(tenant, dt) -> str:
    if not dt:
        dt = tz.get_now()
    try:
        from zoneinfo import ZoneInfo
        local = tz.to_santiago(dt).astimezone(ZoneInfo(tenant.timezone or "America/Santiago"))
    except Exception:  # noqa: BLE001 - zona inválida: hora de Chile
        local = tz.to_santiago(dt)
    return local.strftime("%d/%m/%Y %H:%M")


def _envelope(tenant, event_key: str, data: dict, **meta) -> dict:
    # account_code: EvoAPI debe validar que el grupo pertenezca a esa cuenta
    group = config(tenant)["routes"].get(event_key)
    payload = {"account_code": tenant.evoapi_account_code, "group_code": group, "send_mode": SEND_MODE,
               "json_payload": {"title": _BY_KEY[event_key]["title"], "subtitle": (tenant.name or "")[:80], **data},
               "metadata": {"kind": "staff_alert", "event": event_key, "tenant_ref": evoapi.external_ref(tenant), **meta}}
    if group and group.endswith("@g.us"):  # lista de grupos sin group_code: el grupo se identifica por su JID
        payload["group_jid"] = group
    return payload


def build_payload(tenant, submission) -> dict:
    """Evento `form_submission` a partir del registro web."""
    from app.services.whatsapp_activation import _tracking_url

    owner = submission.owner_data if isinstance(submission.owner_data, dict) else {}
    pet = submission.pet_data if isinstance(submission.pet_data, dict) else {}
    species = str(pet.get("type") or pet.get("species") or "").strip()
    pet_name = str(pet.get("name") or "Sin nombre").strip()
    data = {
        "Cliente": str(owner.get("fullName") or "Sin nombre")[:80],
        "Mascota": f"{pet_name} ({species})"[:80] if species else pet_name[:80],
        "Fecha": _date_text(tenant, getattr(submission, "created_at", None)),
        "Plan": _plan_text(submission.selected_services),
        "Peso": _weight_text(pet),
        "Ciudad": str(owner.get("commune") or owner.get("city") or "Sin informar")[:60],
        "Seguimiento": _tracking_url(tenant, submission),
    }
    phone = evoapi.normalize_phone(owner.get("phone"))
    if phone:  # para que el equipo contacte a la familia con un toque
        data["WhatsApp"] = f"https://wa.me/{phone}"
    # Formato de tarjeta de EvoAPI (kpis destacados + filas); los campos sueltos se mantienen
    data["kpis"] = [{"label": "Plan", "value": data["Plan"], "color": "emerald"},
                    {"label": "Mascota", "value": data["Mascota"], "color": "blue"}]
    data["rows"] = [{"label": k, "value": data[k]} for k in ("Cliente", "Fecha", "Peso", "Ciudad", "WhatsApp", "Seguimiento")
                    if data.get(k)]
    return _envelope(tenant, FORM_SUBMISSION, data, submission_id=submission.id)


def sample_payload(tenant, event_key: str = FORM_SUBMISSION) -> dict:
    """Payload del botón «Probar» con datos de ejemplo (nunca datos reales)."""
    ev = event(event_key) or _BY_KEY[FORM_SUBMISSION]
    if ev["key"] == FORM_SUBMISSION:
        sub = SimpleNamespace(
            id=0, code="PRUEBA0000", created_at=tz.get_now(),
            owner_data={"fullName": "Familia de prueba", "commune": "Santiago"},
            pet_data={"name": "Mascota de prueba", "type": "Perro", "size": "Mediano"},
            selected_services=[{"type": "plan", "name": "Plan de prueba"}],
        )
        payload = build_payload(tenant, sub)
    else:
        payload = _envelope(tenant, ev["key"], dict(ev["sample"]))
    payload["json_payload"]["title"] = f"🧪 PRUEBA • {ev['name'].upper()}"
    payload["metadata"].update({"test": True, "submission_id": None})
    return payload


def _latest_submission(db: Session, tenant_id: int):
    return (db.query(models.FormSubmission)
            .filter(models.FormSubmission.tenant_id == tenant_id,
                    func.coalesce(models.FormSubmission.status, "pending") != "deleted")
            .order_by(models.FormSubmission.created_at.desc(), models.FormSubmission.id.desc())
            .first())


def preview(db: Session, tenant, event_key: str) -> dict:
    """Lo que Vinzer enviaría a EvoAPI para ese evento, sin llamar a EvoAPI. Formulario web =
    el último registro real del crematorio; sin registros o eventos aún no conectados = ejemplo."""
    ev = event(event_key)
    if not ev:
        raise ValueError("Evento desconocido")
    if ev.get("mode") == "pull":
        body = open_orders_response(db, tenant)
        path = OPEN_ORDERS_PATH.format(account_code=tenant.evoapi_account_code or "{account_code}")
        return {"event": event_key, "name": ev["name"], "status": ev["status"], "source": "latest", "ref": None,
                "method": "GET", "endpoint": path, "idempotency_key": body["dedupe_key"], "mode": "pull",
                "headers": ["X-Evo-Timestamp: <epoch>",
                            "X-Evo-Signature: sha256=HMAC_SHA256(webhook_secret, \"{timestamp}.GET.{path}\")"],
                "payload": body, "blocked": blocked_reason(tenant, event_key), "can_test": False}
    sub = _latest_submission(db, tenant.id) if event_key == FORM_SUBMISSION else None
    if sub:
        payload, source, key = build_payload(tenant, sub), "latest", f"vinzer_lead_{sub.id}"
        ref = {"id": sub.id, "code": getattr(sub, "code", None),
               "at": sub.created_at.isoformat() if sub.created_at else None}
    else:
        payload, source, ref, key = _envelope(tenant, event_key, dict(ev["sample"])), "sample", None, ev["idempotency"]
    payload["metadata"]["alert_key"] = key
    return {"event": event_key, "name": ev["name"], "status": ev["status"], "source": source, "ref": ref,
            "method": "POST", "endpoint": PATH, "idempotency_key": key,
            "headers": ["Content-Type: application/json", "x-api-key: ••••", "Authorization: Bearer ••••",
                        f"Idempotency-Key: {key}"],
            "payload": payload, "blocked": blocked_reason(tenant, event_key),
            "can_test": blocked_reason(tenant, event_key, manual=True) is None}


# --- Envío ---------------------------------------------------------------------

def publish_url() -> str | None:
    """Dirección exacta a la que se publican las alertas (para mostrarla en el panel)."""
    base = (evoapi.connection().get("base_url") or "").rstrip("/")
    return f"{base}{PATH}" if base else None


def publish(payload: dict, idempotency_key: str) -> dict:
    headers = {"Idempotency-Key": idempotency_key, "x-api-key": evoapi.connection()["api_key"]}
    return evoapi._request("POST", PATH, json=payload, headers=headers, timeout=TIMEOUT)[1]


def _retryable(e: evoapi.EvoApiError) -> bool:
    return e.status == 0 or e.status == 429 or e.status >= 500


def send_with_retry(payload: dict, idempotency_key: str, *, sleep=time.sleep) -> dict:
    """{ok, message_id, group_jid, error, attempts}."""
    attempts = 0
    while True:
        attempts += 1
        try:
            r = publish(payload, idempotency_key)
            d = r.get("dispatch") if isinstance(r.get("dispatch"), dict) else {}
            if r.get("success") is False:
                return {"ok": False, "error": str(r.get("error_code") or r.get("message") or "rejected")[:200],
                        "attempts": attempts}
            return {"ok": True, "message_id": d.get("provider_message_id"), "group_jid": d.get("group_jid"),
                    "status": d.get("status"), "attempts": attempts, "http_status": 200}
        except evoapi.EvoApiError as e:
            if not _retryable(e) or attempts > len(RETRY_DELAYS):
                return {"ok": False, "error": f"{e.code}: {e.message}"[:200], "attempts": attempts,
                        "http_status": e.status}
            sleep(RETRY_DELAYS[attempts - 1])


def _group_error(error: str | None) -> bool:
    return bool(error) and any(code in error for code in GROUP_ERRORS)


def _alert_admin(db: Session, tenant, event_key: str, group: str, error: str) -> None:
    from app.api.internal.common.models import Notification, NotificationPriority, RecipientType
    db.add(Notification(
        title=f"Grupo de WhatsApp sin conexión: {tenant.name}",
        message=f"EvoAPI rechazó la alerta «{_BY_KEY[event_key]['name']}» al grupo {group} ({error}). "
                "¿Sacaron al chip del grupo? Revisa el grupo en la ficha del crematorio.",
        type="whatsapp_group", recipient_type=RecipientType.admin, priority=NotificationPriority.high,
        action_url=f"/dashboard/tenants/{tenant.slug}/whatsapp",
        data={"tenant_id": tenant.id, "event": event_key, "group": group}))


def _mark_broken(db: Session, tenant, cur: dict, ga: dict, event_key: str, group: str, error: str, at: str) -> None:
    broken = dict(cur["broken"])
    if event_key not in broken:  # un aviso por ruta rota
        _alert_admin(db, tenant, event_key, group, error)
    broken[event_key] = {"group": group, "error": error, "at": at}
    ga["broken"] = broken


def _store_last(db: Session, tenant_id: int, event_key: str, result: dict, *, ref: int | None, test: bool,
                alert_key: str | None = None) -> None:
    t = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).with_for_update().first()
    if not t:
        return
    cfg = dict(t.evoapi_config or {})
    ga = dict(cfg.get("group_alerts") or {})
    cur = config(t)
    group = cur["routes"].get(event_key)
    entry = {"at": tz.get_now().isoformat(), "event": event_key, "test": test, "ref": ref,
             "ok": result["ok"], "error": result.get("error"), "message_id": result.get("message_id"),
             "group_jid": result.get("group_jid"), "attempts": result.get("attempts"),
             "group": group, "alert_key": alert_key,
             # accepted = EvoAPI lo recibió; los webhooks lo pasan a sent / delivered / read / failed
             "delivery": "accepted" if result["ok"] else "failed"}
    last = dict(cur["last"])
    last[event_key] = entry
    ga["last"] = last
    ga["history"] = [entry, *cur["history"]][:HISTORY_MAX]
    ga["broken"] = cur["broken"]
    if result["ok"]:
        ga["broken"] = {k: v for k, v in cur["broken"].items() if k != event_key}
    elif group and _group_error(result.get("error")):
        _mark_broken(db, t, cur, ga, event_key, group, result["error"], entry["at"])
    cfg["group_alerts"] = ga
    t.evoapi_config = cfg
    db.commit()


def apply_webhook(db: Session, tenant, event_type: str, data: dict) -> str:
    """message.sent / delivered / read / failed de una alerta (`metadata.kind = staff_alert`):
    actualiza su entrada del historial (por `alert_key` o `message_id`); nunca retrocede.
    No hace commit (lo hace el webhook)."""
    if tenant is None:
        return "staff_alert_unknown_account"
    new = event_type.split(".", 1)[1]
    if new not in _DELIVERY_RANK and new != "failed":
        return "staff_alert_ignored"
    meta = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
    key, mid = meta.get("alert_key"), data.get("message_id")
    cfg = dict(tenant.evoapi_config or {})
    ga = dict(cfg.get("group_alerts") or {})
    cur = config(tenant)
    history = [dict(h) for h in cur["history"]]
    hit = next((h for h in history if (key and h.get("alert_key") == key) or (mid and h.get("message_id") == mid)), None)
    if not hit and meta.get("kind") == OPEN_ORDERS_KIND and key:
        # Resumen PULL: Vinzer no lo envió, así que la entrada nace con el webhook de EvoAPI
        hit = {"at": tz.get_now().isoformat(), "event": OPEN_ORDERS, "test": False, "ref": None, "ok": True,
               "error": None, "message_id": mid, "group_jid": data.get("group_jid"), "attempts": None,
               "group": cur["routes"].get(OPEN_ORDERS), "alert_key": key, "delivery": "accepted"}
        history = [hit, *history][:HISTORY_MAX]
    if not hit:
        return "staff_alert_not_found"
    now = hit.get("delivery") or "accepted"
    if new == "failed":
        if now not in ("delivered", "read"):
            code = str(data.get("error_code") or "failed")
            hit.update(delivery="failed", ok=False, error=f"{code}: {data.get('error') or ''}".strip(": ")[:200])
            ev, group = hit.get("event"), hit.get("group")
            if ev in _BY_KEY and group and group == cur["routes"].get(ev) and _group_error(hit["error"]):
                _mark_broken(db, tenant, cur, ga, ev, group, hit["error"], tz.get_now().isoformat())
    elif now != "failed" and _DELIVERY_RANK[new] > _DELIVERY_RANK.get(now, 0):
        hit["delivery"] = new
    if mid and not hit.get("message_id"):
        hit["message_id"] = mid
    ga["history"] = history
    ev = hit.get("event")
    if ev in cur["last"] and cur["last"][ev].get("at") == hit.get("at"):
        ga["last"] = {**cur["last"], ev: hit}
    cfg["group_alerts"] = ga
    tenant.evoapi_config = cfg
    return "staff_alert"


def send_test(db: Session, tenant, event_key: str = FORM_SUBMISSION) -> dict:
    """Botón «Probar»: tarjeta de ejemplo del evento (también en modo Prueba y con eventos «pronto»)."""
    if event_key not in _BY_KEY:
        return {"ok": False, "error": "unknown_event", "attempts": 0}
    if _BY_KEY[event_key].get("mode") == "pull":  # lo publica EvoAPI en sus horarios
        return {"ok": False, "error": "pull_event", "attempts": 0}
    reason = blocked_reason(tenant, event_key, manual=True)
    if reason:
        return {"ok": False, "error": reason, "attempts": 0}
    key = f"vinzer_test_{event_key}_{tenant.id}_{int(time.time())}"  # cada prueba es un evento nuevo
    payload = sample_payload(tenant, event_key)
    payload["metadata"]["alert_key"] = key  # para emparejar los webhooks de entrega
    result = send_with_retry(payload, key, sleep=lambda _s: None)
    _store_last(db, tenant.id, event_key, result, ref=None, test=True, alert_key=key)
    return result


def _run(tenant_id: int, submission_id: int) -> None:
    from app.core.tenant_context import apply_bypass_rls
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        t = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
        sub = db.query(models.FormSubmission).filter(models.FormSubmission.id == submission_id).first()
        if not t or not sub or blocked_reason(t, FORM_SUBMISSION):
            return
        key = f"vinzer_lead_{submission_id}"
        payload = build_payload(t, sub)
        payload["metadata"]["alert_key"] = key  # para emparejar los webhooks de entrega
        db.rollback()  # no dejar la transacción abierta durante los reintentos
        result = send_with_retry(payload, key)
        if not result["ok"]:
            logger.warning("Alerta al grupo no enviada (registro %s): %s", submission_id, result.get("error"))
        apply_bypass_rls(db)
        _store_last(db, tenant_id, FORM_SUBMISSION, result, ref=submission_id, test=False, alert_key=key)
    except Exception:  # noqa: BLE001 - nunca afecta al formulario
        db.rollback()
        logger.exception("Error en la alerta al grupo de WhatsApp (registro %s)", submission_id)
    finally:
        db.close()


def notify_submission(tenant, submission_id: int) -> bool:
    """Tras guardar un formulario web: dispara la alerta sin bloquear. True = se programó."""
    if tenant is None or blocked_reason(tenant, FORM_SUBMISSION):
        return False
    threading.Thread(target=_run, args=(tenant.id, submission_id), daemon=True).start()
    return True


def group_members(tenant, group_code: str) -> dict:
    """Miembros de un grupo del chip de ESTE crematorio, marcando el chip que publica las
    alertas (`is_chip`), su teléfono oficial (`is_official`, el que cruza EvoAPI) y si EvoAPI
    lo reconoce como este crematorio (`is_this_tenant`). Solo grupos que EvoAPI lista para su
    cuenta o que ya tiene guardados (nunca los de otro crematorio): si no, ValueError."""
    from app.services import evoapi_contact
    code = tenant.evoapi_account_code
    cfg = tenant.evoapi_config if isinstance(tenant.evoapi_config, dict) else {}
    saved = set(config(tenant)["routes"].values()) - {None}
    group = None
    try:
        group = next((g for g in available_groups(tenant) if g["group_code"] == group_code), None)
    except evoapi.EvoApiError:
        pass
    if group is not None and group.get("scope") == "other":
        raise ValueError("Ese grupo está asignado a otro crematorio")
    if group is None and group_code not in saved:
        raise ValueError("Ese grupo no está asignado a este crematorio")
    data = evoapi.group_participants(group_code)
    chip = None
    if evoapi.tenant_config(tenant)["mode"] == evoapi.MODE_DEDICATED:
        try:
            r = evoapi.channel_status(code)
            chip = evoapi.normalize_phone(r.get("phone_number") or r.get("phone"))
        except evoapi.EvoApiError:
            pass
        chip = chip or evoapi.normalize_phone((cfg.get("channel") or {}).get("phone"))
    official = evoapi_contact.contact_phone(tenant)
    ref = f"tenant_{tenant.id}"
    people = []
    for p in data["participants"]:
        people.append({**p,
                       "is_chip": bool(chip and p["phone"] == chip),
                       "is_official": bool(official and p["phone"] == official),
                       "is_this_tenant": bool(p["tenant"] and p["tenant"].get("external_ref") == ref)})
    managed = bool(group and group.get("is_managed_broadcast"))
    # El chip y el teléfono oficial primero, luego administradores
    people.sort(key=lambda p: (not p["is_chip"], not p["is_official"], p["role"] == "member"))
    me = lambda flag: next((p for p in people if p[flag]), None)  # noqa: E731
    chip_p, off_p = me("is_chip"), me("is_official")
    announce = bool(group and group.get("announce_only"))
    return {
        "group_code": group_code, "subject": data["subject"] or (group or {}).get("name") or group_code,
        "count": data["count"], "announce_only": announce, "participants": people, "managed": managed,
        "chip": {"phone": chip, "in_group": bool(chip_p), "role": chip_p["role"] if chip_p else None},
        "official": {"phone": official, "in_group": bool(off_p), "role": off_p["role"] if off_p else None},
        # Grupo administrado por EvoAPI: publica su bot admin. Si no, el chip debe estar en el
        # grupo (y ser admin cuando es «Solo anuncios»)
        "can_publish": managed or (bool(chip_p) and (not announce or chip_p["role"] != "member")),
    }


# --- Resumen de órdenes abiertas (PULL de EvoAPI) ----------------------------------

def _order_plan(crem) -> str:
    from app.api.internal.operations.operations.board import display_plan_or_cremation_type
    return (display_plan_or_cremation_type(crem) or "Sin plan").strip()[:60]


def open_orders(db: Session, tenant) -> tuple[list[dict], int]:
    """Órdenes abiertas (ni entregadas ni canceladas), las más antiguas primero.
    Devuelve (hasta OPEN_ORDERS_MAX órdenes, total real). Sin datos de la familia."""
    from sqlalchemy import or_
    from sqlalchemy.orm import joinedload, selectinload
    from app.api.internal.operations.operations.board import CANCELED_STATUSES, FINAL_STATUSES

    closed = FINAL_STATUSES + CANCELED_STATUSES
    base = (db.query(models.Cremation)
            .filter(models.Cremation.tenant_id == tenant.id,
                    or_(models.Cremation.status.is_(None), func.lower(models.Cremation.status).notin_(closed))))
    total = base.count()
    rows = (base.options(joinedload(models.Cremation.pet), joinedload(models.Cremation.technical),
                         selectinload(models.Cremation.planes))
            .order_by(models.Cremation.created_at.asc(), models.Cremation.id.asc())
            .limit(OPEN_ORDERS_MAX).all())
    out = []
    for c in rows:
        step = c.technical.step if c.technical is not None else None
        created = tz.to_santiago(c.created_at) if c.created_at else None
        out.append({
            "order_number": f"OC {c.oc_number}" if c.oc_number is not None else f"#{c.id}",
            "pet_name": ((c.pet.name if c.pet else None) or "Sin nombre").strip()[:60],
            "plan": _order_plan(c),
            "stage": (step.name if step is not None else "Por iniciar")[:60],
            "since": created.date().isoformat() if created else None,
        })
    return out, total


def _summary_text(orders: list[dict], total: int, now) -> str:
    lines = [f"📋 Órdenes abiertas ({total}) · {now.strftime('%H:%M')}"]
    for o in orders:
        lines.append(f"• {o['order_number']} · {o['pet_name']} · {o['plan']} · {o['stage']}")
    if total > len(orders):
        lines.append(f"+{total - len(orders)} más")
    return "\n".join(lines)


def _digest_body(tenant, orders: list[dict], total: int, *, enabled: bool, group: str | None, now) -> dict:
    code = tenant.evoapi_account_code or ""
    return {
        "account_code": code,
        "tenant_name": (tenant.name or "")[:80],
        "enabled": enabled,
        "group_code": group,
        "generated_at": now.isoformat(timespec="seconds"),
        "timezone": "America/Santiago",
        "total": total,
        "orders": orders,
        "summary_text": _summary_text(orders, total, now) if total else "",
        # Un resumen por cuenta y hora: los reintentos de EvoAPI no duplican
        "dedupe_key": f"vinzer_open_orders_{code}_{now.strftime('%Y-%m-%dT%H')}",
    }


def open_orders_response(db: Session, tenant) -> dict:
    """Respuesta del GET de EvoAPI. `enabled` = la alerta saldría hoy (plan, cuenta, interruptor
    global y del crematorio, grupo elegido, modo de envío); si no, va sin órdenes."""
    now = tz.get_now()  # ya en America/Santiago
    group = config(tenant)["routes"].get(OPEN_ORDERS)
    enabled = blocked_reason(tenant, OPEN_ORDERS) is None
    orders, total = open_orders(db, tenant) if enabled else ([], 0)
    return _digest_body(tenant, orders, total, enabled=enabled, group=group, now=now)


def tenant_by_account(db: Session, account_code: str):
    if not account_code or len(account_code) > 64:
        return None
    return db.query(models.Tenant).filter(models.Tenant.evoapi_account_code == account_code).first()
