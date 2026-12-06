"""Familias y WhatsApp con Moon: quién aceptó los avisos, quién no y cómo llegó.

Mide sobre los registros web a los que se les ofreció Moon (`web_form_submissions.wa_code`,
ver services/whatsapp_activation.py). Sin tablas nuevas: lo que pasa con cada registro vive
en `wa_state`:
- `activated_at` / `phone`: escribió su código a Moon (lo marca el webhook).
- `clicks` {screen|qr|email: n}, `first_click_at`, `first_click_source`: tocó «Activar los
  avisos» en la pantalla final (screen), escaneó el QR del computador (qr) o abrió el botón
  del correo (email). El QR y el correo pasan por /api/public/moon/r/... (cuenta y redirige
  a WhatsApp); solo cuando ese host es público (en local un celular no llega a lvh.me).
- `declined_at`: tocó «No, gracias». Si después activa, manda la activación.
- La baja (BAJA) es del cliente: `crm_customers.whatsapp_opt_out_at`.
Los avisos recibidos/leídos salen de `ops_family_notices` (canal whatsapp_api) de las órdenes
de esa mascota.

Estados de una familia (uno solo, en este orden): opted_out > activated > declined > clicked
(tocó pero no envió) > pending (código vigente) > expired.

Crematorio: Operaciones → «WhatsApp familias» (característica de plan
`operaciones:whatsapp_familias`). SuperAdmin: KPIs del catálogo → «WhatsApp con Moon» y el
detalle por crematorio.
"""
from __future__ import annotations

import logging
from collections import defaultdict
from datetime import datetime, timedelta
from statistics import median
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session, load_only

from app import models
from app.utils import tz

logger = logging.getLogger(__name__)

FEATURE = "operaciones:whatsapp_familias"
SOURCES = ("screen", "qr", "email")
SOURCE_LABEL = {"screen": "Pantalla final", "qr": "Código QR", "email": "Correo", "none": "Sin clic registrado"}
STATES = ("activated", "opted_out", "declined", "clicked", "pending", "expired")
DEFAULT_DAYS = 30
MAX_DAYS = 366
DELIVERED = {"delivered", "read"}


# --- Plan ---------------------------------------------------------------------------

def tenant_allows(tenant) -> bool:
    from app.services.plan_features import tenant_has
    return bool(tenant) and tenant_has(tenant, FEATURE)


# --- Registro de clics y «No, gracias» ----------------------------------------------

def _parse(value):
    from app.services.whatsapp_activation import evoapi_dt
    return evoapi_dt(value) if value else None


def find_submission(db: Session, tenant, code: str):
    code = (code or "").strip().upper()
    if not code.startswith("VZ-") or len(code) - 3 not in (7, 5):  # 5 = códigos antiguos
        return None
    return db.query(models.FormSubmission).filter(
        models.FormSubmission.tenant_id == tenant.id,
        models.FormSubmission.wa_code == code,
        models.FormSubmission.status != "deleted",
    ).first()


def register_click(db: Session, sub, source: str) -> bool:
    """Suma un clic en «Activar los avisos». No hace nada si ya activó."""
    if source not in SOURCES:
        return False
    state = dict(sub.wa_state or {})
    if state.get("activated_at"):
        return False
    clicks = dict(state.get("clicks") or {})
    clicks[source] = int(clicks.get(source) or 0) + 1
    state["clicks"] = clicks
    if not state.get("first_click_at"):
        state["first_click_at"] = tz.get_now().isoformat()
        state["first_click_source"] = source
    sub.wa_state = state
    db.commit()
    return True


def register_decline(db: Session, sub) -> bool:
    """«No, gracias». Se guarda la primera vez; si ya activó no cambia nada."""
    state = dict(sub.wa_state or {})
    if state.get("activated_at") or state.get("declined_at"):
        return False
    state["declined_at"] = tz.get_now().isoformat()
    sub.wa_state = state
    db.commit()
    return True


def declined(sub) -> bool:
    st = sub.wa_state if isinstance(getattr(sub, "wa_state", None), dict) else {}
    return bool(st.get("declined_at")) and not st.get("activated_at")


def public_base() -> str | None:
    """Host público de los enlaces contados (el del seguimiento). None = local (lvh.me,
    localhost): un celular no llega ahí, así que el QR y el correo van directo a WhatsApp."""
    from app.services.family_notices import _tracking_base
    base = _tracking_base()
    host = (urlparse(base).hostname or "").lower()
    if not host or host in ("localhost", "127.0.0.1") or host.endswith(".localhost") or host.endswith("lvh.me"):
        return None
    return base


def click_url(tenant, code: str, source: str) -> str | None:
    base = public_base()
    return f"{base}/api/public/moon/r/{tenant.slug}/{code}?src={source}" if base else None


# --- Período ------------------------------------------------------------------------

def period(tenant, start: datetime | None, end: datetime | None) -> tuple[datetime, datetime]:
    """[start, end) en la zona del crematorio; por defecto los últimos 30 días."""
    zone = ZoneInfo(getattr(tenant, "timezone", None) or "America/Santiago") if tenant else tz.get_now().tzinfo
    now = tz.get_now().astimezone(zone)
    if end is None:
        end = now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
    if start is None:
        start = end - timedelta(days=DEFAULT_DAYS)
    if end - start > timedelta(days=MAX_DAYS):
        start = end - timedelta(days=MAX_DAYS)
    return start, end


# --- Recolección --------------------------------------------------------------------

def _submissions(db: Session, tenant_ids: list[int] | None, start: datetime, end: datetime):
    q = db.query(models.FormSubmission).options(load_only(
        models.FormSubmission.id, models.FormSubmission.tenant_id, models.FormSubmission.code,
        models.FormSubmission.owner_data, models.FormSubmission.pet_data, models.FormSubmission.pet_id,
        models.FormSubmission.customer_id, models.FormSubmission.wa_code, models.FormSubmission.wa_state,
        models.FormSubmission.created_at, models.FormSubmission.status,
    )).filter(
        models.FormSubmission.wa_code.isnot(None),
        models.FormSubmission.status != "deleted",
        models.FormSubmission.created_at >= start,
        models.FormSubmission.created_at < end,
    )
    if tenant_ids is not None:
        q = q.filter(models.FormSubmission.tenant_id.in_(tenant_ids or [0]))
    return q.order_by(models.FormSubmission.created_at.desc()).all()


# Aislamiento: además de RLS (el crematorio solo ve lo suyo), cada consulta filtra por
# tenant_id y cruza por (tenant_id, id). El SuperAdmin lee con bypass de RLS: sin estos
# filtros, un id mal cruzado mezclaría datos de dos crematorios.

def _orders_by_pet(db: Session, tenant_ids: set[int], pet_ids: set[int]) -> dict[tuple[int, int], models.CremationOC]:
    """La orden más reciente de cada mascota, por (tenant_id, pet_id)."""
    if not pet_ids or not tenant_ids:
        return {}
    rows = db.query(models.CremationOC).options(load_only(
        models.CremationOC.id, models.CremationOC.tenant_id, models.CremationOC.pet_id,
        models.CremationOC.oc_number, models.CremationOC.status, models.CremationOC.created_at,
    )).filter(models.CremationOC.tenant_id.in_(tenant_ids), models.CremationOC.pet_id.in_(pet_ids)
              ).order_by(models.CremationOC.id).all()
    return {(o.tenant_id, o.pet_id): o for o in rows}


def _notices_by_order(db: Session, tenant_ids: set[int], order_ids: set[int]) -> dict[int, dict]:
    out: dict[int, dict] = defaultdict(lambda: {"sent": 0, "delivered": 0, "read": 0, "failed": 0})
    if not order_ids or not tenant_ids:
        return out
    rows = db.query(models.FamilyNotice.cremation_id, models.FamilyNotice.delivery_status).filter(
        models.FamilyNotice.tenant_id.in_(tenant_ids),
        models.FamilyNotice.cremation_id.in_(order_ids),
        models.FamilyNotice.channel == "whatsapp_api",
    ).all()
    for oid, status in rows:
        n = out[oid]
        if status == "failed":
            n["failed"] += 1
            continue
        if status in ("superseded",):
            continue
        n["sent"] += 1
        if status in DELIVERED:
            n["delivered"] += 1
        if status == "read":
            n["read"] += 1
    return out


def _opted_out(db: Session, tenant_ids: set[int], customer_ids: set[int]) -> dict[tuple[int, int], datetime]:
    if not customer_ids or not tenant_ids:
        return {}
    rows = db.query(models.Customer.tenant_id, models.Customer.id, models.Customer.whatsapp_opt_out_at).filter(
        models.Customer.tenant_id.in_(tenant_ids), models.Customer.id.in_(customer_ids),
        models.Customer.whatsapp_opt_out_at.isnot(None)).all()
    return {(tid, cid): at for tid, cid, at in rows}


def _pet_customers(db: Session, tenant_ids: set[int], pet_ids: set[int]) -> dict[tuple[int, int], int]:
    if not pet_ids or not tenant_ids:
        return {}
    rows = db.query(models.Pet.tenant_id, models.Pet.id, models.Pet.customer_id).filter(
        models.Pet.tenant_id.in_(tenant_ids), models.Pet.id.in_(pet_ids))
    return {(tid, pid): cid for tid, pid, cid in rows}


def _aware(value):
    """Las filas antiguas traen la fecha sin zona (guardada en UTC)."""
    if isinstance(value, datetime) and value.tzinfo is None:
        from datetime import timezone
        return value.replace(tzinfo=timezone.utc)
    return value


def _iso(value) -> str | None:
    if not value:
        return None
    if isinstance(value, str):
        return value
    return value.isoformat()


def _rows(db: Session, subs) -> list[dict]:
    tenant_ids = {s.tenant_id for s in subs}
    pet_ids = {s.pet_id for s in subs if s.pet_id}
    orders = _orders_by_pet(db, tenant_ids, pet_ids)
    notices = _notices_by_order(db, tenant_ids, {o.id for o in orders.values()})
    pet_customer = _pet_customers(db, tenant_ids, pet_ids)
    customer_ids = {s.customer_id for s in subs if s.customer_id} | set(pet_customer.values())
    opt_outs = _opted_out(db, tenant_ids, {c for c in customer_ids if c})
    now = tz.get_now()
    out = []
    for s in subs:
        st = s.wa_state if isinstance(s.wa_state, dict) else {}
        owner = s.owner_data if isinstance(s.owner_data, dict) else {}
        pet = s.pet_data if isinstance(s.pet_data, dict) else {}
        order = orders.get((s.tenant_id, s.pet_id)) if s.pet_id else None
        customer_id = s.customer_id or (pet_customer.get((s.tenant_id, s.pet_id)) if s.pet_id else None)
        opt_out_at = opt_outs.get((s.tenant_id, customer_id)) if customer_id else None
        created = _aware(s.created_at)
        activated = _aware(_parse(st.get("activated_at")))
        expires = _aware(_parse(st.get("expires_at")))
        clicks = {k: int(v or 0) for k, v in (st.get("clicks") or {}).items() if k in SOURCES}
        if activated and opt_out_at:
            state = "opted_out"
        elif activated:
            state = "activated"
        elif st.get("declined_at"):
            state = "declined"
        elif clicks:
            state = "clicked"
        elif expires and expires < now:
            state = "expired"
        else:
            state = "pending"
        source = st.get("first_click_source") if st.get("first_click_source") in SOURCES else None
        minutes = None
        if activated and created:
            minutes = max(0, round((activated - created).total_seconds() / 60))
        n = notices.get(order.id) if order else None
        out.append({
            "submission_id": s.id,
            "registro_code": s.code,
            "tenant_id": s.tenant_id,
            "pet_name": (pet.get("name") or "").strip()[:60] or None,
            "owner_name": (owner.get("fullName") or "").strip()[:80] or None,
            "phone": st.get("phone") or owner.get("phone") or None,
            "created_at": _iso(created),
            "state": state,
            "activated_at": _iso(st.get("activated_at")),
            "declined_at": _iso(st.get("declined_at")),
            "opted_out_at": _iso(opt_out_at),
            "first_click_at": _iso(st.get("first_click_at")),
            "source": source if source else ("none" if activated else None),
            "clicks": clicks,
            "minutes_to_activate": minutes,
            "expires_at": _iso(st.get("expires_at")),
            "welcome_error": (st.get("welcome_error") or None) if activated and not st.get("welcome_message_id") else None,
            "order": ({"id": order.id, "number": order.oc_number, "status": order.status} if order else None),
            "notices": dict(n) if n else {"sent": 0, "delivered": 0, "read": 0, "failed": 0},
        })
    return out


def _funnel(rows: list[dict]) -> dict:
    offered = len(rows)
    by_state = {k: 0 for k in STATES}
    for r in rows:
        by_state[r["state"]] += 1
    activated = by_state["activated"] + by_state["opted_out"]
    clicked = sum(1 for r in rows if r["clicks"] or r["activated_at"])
    received = sum(1 for r in rows if r["notices"]["delivered"] > 0)
    read = sum(1 for r in rows if r["notices"]["read"] > 0)
    minutes = [r["minutes_to_activate"] for r in rows if r["minutes_to_activate"] is not None]
    sources = {k: 0 for k in (*SOURCES, "none")}
    for r in rows:
        if r["activated_at"] and r["source"]:
            sources[r["source"]] += 1

    def pct(a, b):
        return round(a * 100 / b, 1) if b else None

    return {
        "offered": offered,
        "clicked": clicked,
        "activated": activated,
        "received": received,
        "read": read,
        "opted_out": by_state["opted_out"],
        "declined": by_state["declined"],
        "clicked_not_sent": by_state["clicked"],
        "pending": by_state["pending"],
        "expired": by_state["expired"],
        "activation_pct": pct(activated, offered),
        "decline_pct": pct(by_state["declined"], offered),
        "read_pct": pct(read, received),
        "opt_out_pct": pct(by_state["opted_out"], activated),
        "median_minutes_to_activate": round(median(minutes)) if minutes else None,
        "activation_sources": sources,
    }


def _not_offered(db: Session, tenant_ids: list[int] | None, start: datetime, end: datetime) -> dict[int, int]:
    """Órdenes del período cuya mascota nunca recibió la oferta de Moon (creadas a mano en el
    panel, o registros de antes de tener WhatsApp automático). Por crematorio."""
    from sqlalchemy import and_, exists, func
    offered = exists().where(and_(
        models.FormSubmission.tenant_id == models.CremationOC.tenant_id,
        models.FormSubmission.pet_id == models.CremationOC.pet_id,
        models.FormSubmission.wa_code.isnot(None),
    ))
    q = db.query(models.CremationOC.tenant_id, func.count(models.CremationOC.id)).filter(
        models.CremationOC.created_at >= start, models.CremationOC.created_at < end,
        models.CremationOC.status != "cancelled", ~offered,
    )
    if tenant_ids is not None:
        q = q.filter(models.CremationOC.tenant_id.in_(tenant_ids or [0]))
    return {tid: int(n) for tid, n in q.group_by(models.CremationOC.tenant_id)}


def _series(rows: list[dict], start: datetime, end: datetime, zone) -> list[dict]:
    """Por día (≤ 62 días) o por semana: ofrecidos y activados según la fecha del registro."""
    days = max(1, (end - start).days)
    weekly = days > 62
    buckets: dict[str, dict] = {}
    cur = start.astimezone(zone).date()
    last = (end - timedelta(seconds=1)).astimezone(zone).date()
    if weekly:
        cur = cur - timedelta(days=cur.weekday())
    while cur <= last:
        buckets[cur.isoformat()] = {"date": cur.isoformat(), "offered": 0, "activated": 0, "declined": 0}
        cur += timedelta(days=7 if weekly else 1)
    for r in rows:
        d = datetime.fromisoformat(r["created_at"]).astimezone(zone).date()
        if weekly:
            d = d - timedelta(days=d.weekday())
        b = buckets.get(d.isoformat())
        if not b:
            continue
        b["offered"] += 1
        if r["activated_at"]:
            b["activated"] += 1
        if r["state"] == "declined":
            b["declined"] += 1
    return [{**b, "label_week": weekly} for b in buckets.values()]


# --- Crematorio ---------------------------------------------------------------------

def tenant_report(db: Session, tenant, start: datetime | None, end: datetime | None,
                  state: str | None = None, q: str | None = None, page: int = 1, page_size: int = 25,
                  with_rows: bool = True) -> dict:
    from app.services import evoapi
    start, end = period(tenant, start, end)
    zone = ZoneInfo(tenant.timezone or "America/Santiago")
    rows = _rows(db, _submissions(db, [tenant.id], start, end))
    funnel = _funnel(rows)
    out = {
        "period": {"from": start.date().isoformat(), "to": (end - timedelta(days=1)).date().isoformat()},
        "whatsapp_active": bool(evoapi.active_mode(tenant)),
        "funnel": funnel,
        "not_offered_orders": _not_offered(db, [tenant.id], start, end).get(tenant.id, 0),
        "series": _series(rows, start, end, zone),
        "counts": {k: sum(1 for r in rows if r["state"] == k) for k in STATES},
    }
    if not with_rows:
        return out
    filtered = rows
    if state in STATES:
        filtered = [r for r in filtered if r["state"] == state]
    if q:
        needle = q.strip().lower()
        filtered = [r for r in filtered if needle in " ".join(
            str(x or "") for x in (r["pet_name"], r["owner_name"], r["phone"], r["registro_code"],
                                    (r["order"] or {}).get("number"))).lower()]
    page = max(1, page)
    page_size = max(5, min(page_size, 100))
    out["rows"] = filtered[(page - 1) * page_size: page * page_size]
    out["total_rows"] = len(filtered)
    out["page"] = page
    out["page_size"] = page_size
    return out


# --- SuperAdmin ---------------------------------------------------------------------

def admin_summary(db: Session, start: datetime | None, end: datetime | None) -> dict:
    """Todos los crematorios: embudo global y por crematorio (sin la lista de familias)."""
    from app.services import evoapi
    start, end = period(None, start, end)
    tenants = db.query(models.Tenant).options(load_only(
        models.Tenant.id, models.Tenant.name, models.Tenant.slug, models.Tenant.status,
        models.Tenant.evoapi_account_code, models.Tenant.evoapi_config, models.Tenant.subscription_plan_id,
        models.Tenant.timezone,
    )).all()
    rows = _rows(db, _submissions(db, None, start, end))
    by_tenant: dict[int, list[dict]] = defaultdict(list)
    for r in rows:
        by_tenant[r["tenant_id"]].append(r)
    not_offered = _not_offered(db, None, start, end)
    out_tenants, without = [], []
    for t in tenants:
        active = False
        try:
            active = bool(evoapi.active_mode(t))
        except Exception:  # noqa: BLE001 - un crematorio raro no rompe el informe
            active = False
        trs = by_tenant.get(t.id, [])
        if not trs and not active:
            if evoapi.plan_allows(t):
                without.append({"tenant_id": t.id, "name": t.name, "slug": t.slug,
                                "reason": "no_account" if not t.evoapi_account_code else "inactive"})
            continue
        f = _funnel(trs)
        out_tenants.append({
            "tenant_id": t.id, "name": t.name, "slug": t.slug, "whatsapp_active": active,
            "has_feature": tenant_allows(t), "not_offered_orders": not_offered.get(t.id, 0), **f,
        })
    out_tenants.sort(key=lambda x: (-(x["offered"] or 0), x["name"] or ""))
    return {
        "period": {"from": start.date().isoformat(), "to": (end - timedelta(days=1)).date().isoformat()},
        "totals": {**_funnel(rows), "tenants": len(out_tenants),
                   "not_offered_orders": sum(not_offered.get(t["tenant_id"], 0) for t in out_tenants)},
        "tenants": out_tenants,
        "without_whatsapp": without,
    }


def admin_tenant(db: Session, tenant_id: int, start: datetime | None, end: datetime | None) -> dict | None:
    """Detalle de un crematorio para el SuperAdmin: embudo, serie, origen y últimas 10 de cada lado."""
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        return None
    rep = tenant_report(db, tenant, start, end, page_size=100, with_rows=False)
    start, end = period(tenant, start, end)
    rows = _rows(db, _submissions(db, [tenant.id], start, end))
    rep["recent_activated"] = [r for r in rows if r["activated_at"]][:10]
    rep["recent_not_activated"] = [r for r in rows if not r["activated_at"]][:10]
    cfg = {}
    try:
        from app.services import evoapi
        cfg = evoapi.tenant_config(tenant)
    except Exception:  # noqa: BLE001
        cfg = {}
    rep["channel"] = {"mode": cfg.get("mode"), "status": cfg.get("status"),
                      "chip": (cfg.get("channel") or {}).get("status") if isinstance(cfg.get("channel"), dict) else None}
    rep["tenant"] = {"id": tenant.id, "name": tenant.name, "slug": tenant.slug}
    return rep
