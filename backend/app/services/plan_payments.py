"""Pago en línea de los planes de los crematorios (Mercado Pago).

- Anual, renovación y subida de plan: un pago único (Checkout Pro), `external_reference` = `plan-<id>`.
- Mensual: cobro automático (`/preapproval`), `plansub-<id>`. La tarjeta se escribe y se guarda en Mercado Pago.

`quote()` es el único lugar que decide qué se puede hacer y cuánto cuesta; `_settle*` los únicos que cambian el plan, y
solo con un pago leído de la API. Caminos: webhook, página de regreso y revisión cada 15 min
(`memorial_payments.recovery_loop`). Cada cobro aprobado crea su `BillingTransaction` (historial, recibo, compras).

Subir de plan: se paga la diferencia por los días que quedan y cambia al tiro. Bajar: parte al terminar lo pagado
(`sys_tenants.scheduled_plan`). Vencido: GRACE_PERIOD_DAYS de gracia y después se bloquean los módulos, sin borrar nada.
Lo que no calza queda en `review` y avisa al SuperAdmin. Una devolución no cambia el plan sola: también avisa.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone

from dateutil.relativedelta import relativedelta
from fastapi import HTTPException
from sqlalchemy import and_, or_, text
from sqlalchemy.orm import Session

from app import models
from app.core.config import settings
from app.core.tenant_context import apply_bypass_rls
from app.services import billing_exempt, memorial_payments, mercadopago
from app.services.memorial_payments import (CHECK_EVERY_SECONDS, CHECKOUT_HOURS, PENDING_DAYS, PENDING_STATUSES,
                                            REFUNDED_STATUSES, WAITING_DETAILS)
from app.services.plan_modules import activate, naive_utc, noon
from app.services.plan_pricing import CYCLE_MONTHS, cycle_price
from app.utils import tz
from app.utils.subscription import GRACE_PERIOD_DAYS

logger = logging.getLogger(__name__)

Payment = models.PlanPayment
Mandate = models.PlanSubscription
METHOD = "mercadopago"
REF_PREFIX = "plan-"
SUB_PREFIX = "plansub-"
LOCK_ID = 815016
CYCLES = ("monthly", "annual")
OPEN = ("created", "processing")
LIVE = ("authorized", "paused")  # cobro automático que existe: paused = Mercado Pago dejó de intentar
RENEW_DAYS = 60  # desde cuándo se puede pagar por adelantado el período siguiente
MANDATE_CHECK_HOURS = 6
NOTICE_HOURS = range(9, 20)
MONTH_DAYS = 365.25 / 12
CYCLE_NAMES = {"monthly": "mensual", "annual": "anual", "bimonthly": "bimestral", "semiannual": "semestral"}
FAILED_MESSAGE = "No pudimos abrir el pago en este momento. Intenta de nuevo o paga por transferencia."


def _clp(amount: float | None) -> str:
    return f"${round(amount or 0):,} CLP".replace(",", ".")


def _date(dt: datetime) -> str:
    return tz.to_santiago(dt).strftime("%d/%m/%Y")


def end_of(tenant) -> datetime | None:
    end = tenant.billing_end_date
    if end and not end.tzinfo:
        # Medianoche = fecha escrita a mano en el admin: vale ese día, no la tarde anterior en Chile
        end = end.replace(hour=15) if end.time() == datetime.min.time() else end
        end = end.replace(tzinfo=timezone.utc)
    return end


def _add(dt: datetime, cycle: str) -> datetime:
    return dt + relativedelta(months=CYCLE_MONTHS.get(cycle, 1))


def _basis(tenant) -> str:
    """Con qué situación se calculó un monto: si cambia antes de pagarse, el pago se revisa a mano."""
    end = end_of(tenant)
    return f"{tenant.subscription_plan_id}:{tenant.billing_cycle or 'monthly'}:{end:%Y%m%d}" if end else f"{tenant.subscription_plan_id}:-"


def _later(start: datetime | None) -> bool:
    return bool(start) and start > tz.get_now() + timedelta(days=1)


def live_mandate(db: Session, tenant_id: int) -> Mandate | None:
    return (db.query(Mandate).filter(Mandate.tenant_id == tenant_id, Mandate.status.in_(LIVE))
            .order_by(Mandate.created_at.desc()).first())


# ----------------------------- qué se puede hacer y cuánto cuesta -----------------------------

def quote(db: Session, tenant: models.Tenant, plan: models.SubscriptionPlan, cycle: str) -> dict:
    """{action: pay | subscribe | schedule | blocked, kind, amount, contract_amount, starts_at, ends_at, message}."""
    now, end, cur = tz.get_now(), end_of(tenant), tenant.subscription_plan
    cur_cycle = tenant.billing_cycle or "monthly"
    paid = bool(cur and cur.price)
    active = paid and end is not None and end > now
    same_plan = bool(cur) and plan.id == cur.id
    same = paid and same_plan and cycle == cur_cycle
    full = round(tenant.contracted_price) if same and tenant.contracted_price else round(cycle_price(plan, cycle))
    mandate = live_mandate(db, tenant.id)
    scheduled = tenant.scheduled_plan or {}

    def out(action: str, message: str, **extra) -> dict:
        return {"action": action, "message": message, "kind": None, "amount": 0, "contract_amount": full,
                "starts_at": None, "ends_at": None, "plan_id": plan.id, "cycle": cycle,
                "due_now": 0 if action == "subscribe" and _later(extra.get("starts_at")) else extra.get("amount", 0), **extra}

    if cycle not in CYCLES or not plan.price or (not plan.is_active and not same_plan):
        return out("blocked", "Este plan no se puede contratar.")
    if billing_exempt.is_exempt(tenant):
        if not tenant.billing_exempt.get("until"):
            return out("blocked", "Tu plan es gratis para siempre: no tienes nada que pagar.")
        if not same_plan or end is None or end > now + timedelta(days=RENEW_DAYS):
            return out("blocked", f"Tu plan es gratis hasta el {_date(datetime.fromisoformat(tenant.billing_exempt['until']))}. Si necesitas cambiarlo, escríbenos.")
    if scheduled.get("paid"):
        return out("blocked", "Ya pagaste tu próximo período. Podrás hacer otro cambio cuando comience.")

    if not active:
        # Dentro de la gracia el período sigue desde el vencimiento; después, desde hoy
        keeps = same_plan and end is not None and end >= now - timedelta(days=GRACE_PERIOD_DAYS)
        start = end if keeps else now
        extra = {"kind": "contract", "amount": full, "starts_at": now, "ends_at": _add(start, cycle)}
        if (cycle == "monthly" and keeps and mandate and mandate.status == "authorized" and not mandate.failed_notice
                and end > now - timedelta(days=3)):
            return out("blocked", "El cobro automático de este mes está en proceso. Te avisaremos por correo cuando se confirme.")
        if cycle == "monthly":
            return out("subscribe", f"Hoy se cobra {_clp(full)} y luego lo mismo cada mes, de forma automática. Puedes cancelarlo cuando quieras.", **extra)
        return out("pay", f"Pagas {_clp(full)} una vez, por 12 meses. No hacemos cobros automáticos.", **extra)

    higher = (plan.price or 0) > (cur.price or 0)
    left = (end - now).total_seconds() / 86400 / (MONTH_DAYS * CYCLE_MONTHS.get(cur_cycle, 1))  # períodos que quedan
    worth = float(tenant.contracted_price or cycle_price(cur, cur_cycle))

    if cycle == "monthly":
        if higher:
            if cur_cycle != "monthly":
                return out("blocked", f"Tienes pagado hasta el {_date(end)}. Para subir ahora elige el plan en anual: pagas solo la diferencia.")
            return _difference(out, (full - worth) * left, end, f"Pagas solo la diferencia por los días que quedan, hasta el {_date(end)}. El cambio es inmediato. Después son {_clp(full)} al mes.", now)
        if same_plan and mandate and mandate.status == "authorized":
            return out("blocked", "Ya tienes activado el pago automático de este plan.")
        if not same_plan and mandate and mandate.status == "authorized":
            return out("schedule", f"Sigues con {cur.name} hasta el {_date(end)}. Desde ese día tendrás {plan.name} y el cobro automático será de {_clp(full)} al mes.",
                       starts_at=end)
        return out("subscribe", f"Hoy no se cobra nada: ya tienes pagado hasta el {_date(end)}. Ese día parte el cobro automático de {_clp(full)} al mes"
                   + ("." if same_plan else f", con el plan {plan.name}."),
                   kind="renewal", amount=full, starts_at=end, ends_at=_add(end, "monthly"))

    near = end <= now + timedelta(days=RENEW_DAYS)
    if same or not (higher or same_plan):
        if near:
            return out("pay", f"Pagas {_clp(full)} por 12 meses más, desde el {_date(end)}" + ("." if same_plan else f", con el plan {plan.name}."),
                       kind="renewal", amount=full, starts_at=end, ends_at=_add(end, "annual"))
        if same:
            return out("blocked", f"Tu plan está pagado hasta el {_date(end)}. Podrás renovarlo desde el {_date(end - timedelta(days=RENEW_DAYS))}.")
        return out("schedule", f"Sigues con {cur.name} hasta el {_date(end)}. Ese día pasas a {plan.name} y pagas {_clp(full)} por el año.", starts_at=end)
    if cur_cycle == "annual":
        return _difference(out, (full - worth) * left, end, f"Pagas solo la diferencia por los días que quedan, hasta el {_date(end)}. El cambio es inmediato. Al renovar son {_clp(full)} al año.", now)
    return _difference(out, full - worth * left, _add(now, "annual"),
                       f"Son {_clp(full)} por 12 meses desde hoy, menos lo que ya tienes pagado hasta el {_date(end)}.", now)


def _difference(out, amount: float, ends_at: datetime, message: str, now: datetime) -> dict:
    if round(amount) < 1:
        return out("blocked", "Lo que ya tienes pagado cubre este cambio. Escríbenos y lo hacemos sin costo.")
    return out("pay", message, kind="upgrade", amount=round(amount), starts_at=now, ends_at=ends_at)


def _plan(db: Session, plan_id: int) -> models.SubscriptionPlan:
    plan = db.get(models.SubscriptionPlan, plan_id)
    if plan is None:
        raise HTTPException(404, "No encontramos este plan.")
    return plan


def state(db: Session, tenant: models.Tenant) -> dict:
    """Situación de pago para la pantalla de Facturación."""
    m = live_mandate(db, tenant.id)
    sched = tenant.scheduled_plan
    target = db.get(models.SubscriptionPlan, sched["plan_id"]) if sched else None
    return {
        "online_payment": mercadopago.enabled(),
        "exempt": billing_exempt.public(tenant),
        "grace_days": GRACE_PERIOD_DAYS,
        "mandate": {"status": m.status, "amount": m.amount, "plan": m.plan.name} if m else None,
        "scheduled": {"plan": target.name, "cycle": sched["cycle"], "at": sched["at"], "paid": bool(sched.get("paid")),
                      "amount": sched.get("amount")} if target else None,
    }


# ----------------------------- abrir el pago -----------------------------

def _back(param: str, ref) -> str:
    from app.api.internal.auth.router import _tenant_app_url
    return f"{_tenant_app_url()}/dashboard/configuracion?seccion=plan&{param}={ref}"


def _preference(p: Payment, plan_name: str, expires: datetime) -> dict:
    back = _back("plan_pago", p.id)
    body = {
        "items": [{"id": "plan-vinzer", "title": f"Vinzer · Plan {plan_name} {CYCLE_NAMES[p.cycle]}", "quantity": 1,
                   "unit_price": p.amount, "currency_id": "CLP"}],
        "external_reference": f"{REF_PREFIX}{p.id}",
        "back_urls": {"success": back, "pending": back, "failure": back},
        "expires": True,
        "expiration_date_to": expires.isoformat(timespec="milliseconds"),
        "statement_descriptor": "VINZER",
    }
    if back.startswith("https://"):
        body["auto_return"] = "approved"
    base = memorial_payments._base_url()
    if base.startswith("https://"):
        body["notification_url"] = f"{base}/api/public/webhooks/mercadopago?source_news=webhooks"
    return body


def _sync_open(db: Session, tenant_id: int) -> tuple[list[tuple], bool]:
    """Pregunta por lo ya abierto (pudo pagar y cerrar la ventana). (tareas, ¿apareció un pago aprobado?)."""
    since = tz.get_now() - timedelta(days=2)
    rows = [p for p in db.query(Payment).filter(Payment.tenant_id == tenant_id, Payment.status.in_(OPEN), Payment.kind != "auto",
                                                Payment.created_at > since).order_by(Payment.created_at.desc()).limit(3) if needs_check(p)]
    mandates = [m for m in db.query(Mandate).filter(Mandate.tenant_id == tenant_id, Mandate.status == "pending",
                                                    Mandate.created_at > since).order_by(Mandate.created_at.desc()).limit(3) if needs_check(m)]
    tasks: list[tuple] = []
    for row in [*rows, *mandates]:
        try:
            tasks += refresh(row)
        except Exception as e:  # noqa: BLE001 - sin respuesta: siguen el aviso y la revisión periódica
            logger.warning("Mercado Pago: no se pudo revisar el cobro de plan %s: %s", row.id, e)
    done = False
    for row in [*rows, *mandates]:
        db.refresh(row)
        done = done or row.status in ("approved", "authorized")
    return tasks, done


def _in_process(db: Session, tenant_id: int) -> bool:
    rows = db.query(Payment.status_detail).filter(Payment.tenant_id == tenant_id, Payment.status == "processing",
                                                  Payment.created_at > tz.get_now() - timedelta(days=PENDING_DAYS))
    return any((d or "") not in WAITING_DETAILS for (d,) in rows)


def start(db: Session, tenant: models.Tenant, *, plan_id: int, cycle: str, expected: int, payer_email: str | None,
          user: models.User) -> tuple[dict, list[tuple]]:
    """({url, ref, type}, correos por enviar). `url` None = un pago anterior ya estaba aprobado: no se abre otro."""
    if not mercadopago.enabled():
        raise HTTPException(409, "El pago en línea no está disponible por ahora.")
    tenant_id, plan = tenant.id, _plan(db, plan_id)
    tasks, done = _sync_open(db, tenant_id)
    if done:
        return {"url": None, "ref": None, "type": None}, tasks
    db.refresh(tenant)
    if _in_process(db, tenant_id):
        raise HTTPException(409, "Ya hay un pago en proceso. Espera la respuesta de Mercado Pago: así no pagas dos veces.")
    q = quote(db, tenant, plan, cycle)
    if q["action"] not in ("pay", "subscribe"):
        raise HTTPException(409, q["message"])
    if q["amount"] != expected:
        raise HTTPException(409, f"El precio cambió mientras veías la página: ahora es {_clp(q['amount'])}. Revísalo para continuar.")
    opener = _open_mandate if q["action"] == "subscribe" else _open_checkout
    return opener(db, tenant, plan, q, user, payer_email), tasks


def _open_checkout(db: Session, tenant, plan, q: dict, user, _email) -> dict:
    now, basis = tz.get_now(), _basis(tenant)
    row = db.query(Payment).filter(
        Payment.tenant_id == tenant.id, Payment.status == "created", Payment.plan_id == plan.id, Payment.cycle == q["cycle"],
        Payment.amount == q["amount"], Payment.basis == basis, Payment.checkout_url.isnot(None),
        Payment.created_at > now - timedelta(hours=CHECKOUT_HOURS * 0.95)).order_by(Payment.created_at.desc()).first()
    if row is None:  # si no, doble clic o volver atrás: el mismo cobro
        row = Payment(id=uuid.uuid4(), tenant_id=tenant.id, kind=q["kind"], plan_id=plan.id, cycle=q["cycle"], amount=q["amount"],
                      contract_amount=q["contract_amount"], basis=basis, status="created", created_by=user.id, created_at=now)
        try:
            url = mercadopago.checkout_url(mercadopago.create_preference(
                _preference(row, plan.name, now + timedelta(hours=CHECKOUT_HOURS)), str(row.id)))
            if not url or not url.startswith("https://"):
                raise mercadopago.MercadoPagoError("sin enlace de pago")
        except mercadopago.MercadoPagoError as e:
            logger.error("Mercado Pago: no se pudo crear el cobro de plan del tenant %s: %s", tenant.id, e)
            raise HTTPException(502, FAILED_MESSAGE)
        row.checkout_url = url
        db.add(row)
        db.commit()
    return {"url": row.checkout_url, "ref": str(row.id), "type": "payment"}


def _open_mandate(db: Session, tenant, plan, q: dict, user, payer_email: str | None) -> dict:
    now = tz.get_now()
    # Con menos de un día por delante se cobra al tiro: el período igual sigue desde el vencimiento
    start_at = q["starts_at"] if _later(q["starts_at"]) else None
    m = Mandate(id=uuid.uuid4(), tenant_id=tenant.id, plan_id=plan.id, amount=q["amount"], mp_amount=q["amount"],
                status="pending", start_at=start_at, created_by=user.id, created_at=now)
    recurring = {"frequency": 1, "frequency_type": "months", "transaction_amount": q["amount"], "currency_id": "CLP"}
    if start_at:
        recurring["start_date"] = start_at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    try:
        data = mercadopago.create_preapproval({
            "reason": f"Vinzer · Plan {plan.name} mensual", "external_reference": f"{SUB_PREFIX}{m.id}",
            "payer_email": payer_email or user.email, "auto_recurring": recurring,
            "back_url": _back("plan_auto", m.id), "status": "pending"}, str(m.id))
        m.mp_id, m.checkout_url = data.get("id"), data.get("init_point")
        if not m.mp_id or not str(m.checkout_url or "").startswith("https://"):
            raise mercadopago.MercadoPagoError("sin enlace de suscripción")
    except mercadopago.MercadoPagoError as e:
        logger.error("Mercado Pago: no se pudo crear el cobro automático del tenant %s: %s", tenant.id, e)
        raise HTTPException(502, FAILED_MESSAGE)
    db.add(m)
    db.commit()
    return {"url": m.checkout_url, "ref": str(m.id), "type": "subscription"}


# ----------------------------- cobro automático: cambiar y cancelar -----------------------------

def _push(m: Mandate) -> None:
    """Deja en Mercado Pago el monto y el nombre que corresponden. Si falla, lo reintenta la revisión periódica."""
    mercadopago.update_preapproval(m.mp_id, {"reason": f"Vinzer · Plan {m.plan.name} mensual",
                                             "auto_recurring": {"transaction_amount": m.amount, "currency_id": "CLP"}})
    m.mp_amount = m.amount


def _try_push(db: Session, m: Mandate | None) -> None:
    if m is None or m.status != "authorized" or m.amount == m.mp_amount:
        return
    try:
        _push(m)
        db.commit()
    except mercadopago.MercadoPagoError as e:
        db.rollback()
        logger.warning("Mercado Pago: no se pudo cambiar el monto del cobro automático %s: %s", m.id, e)


def _cancel_one(m: Mandate) -> None:
    try:
        mercadopago.update_preapproval(m.mp_id, {"status": "cancelled"})
    except mercadopago.MercadoPagoError as e:
        if e.status not in (400, 404) or (mercadopago.get_preapproval(m.mp_id) or {}).get("status") not in (None, "cancelled"):
            raise
    m.status, m.cancelled_at = "cancelled", tz.get_now()


def cancel_mandates(db: Session, tenant_id: int, keep: uuid.UUID | None = None) -> int:
    """Cancela en Mercado Pago todo cobro automático del crematorio (menos `keep`). 502 si no responde. No hace commit."""
    rows = [m for m in db.query(Mandate).filter(Mandate.tenant_id == tenant_id, Mandate.status.in_((*LIVE, "pending")),
                                                Mandate.mp_id.isnot(None)) if m.id != keep]
    for m in rows:
        try:
            _cancel_one(m)
        except mercadopago.MercadoPagoError as e:
            logger.error("Mercado Pago: no se pudo cancelar el cobro automático %s: %s", m.id, e)
            raise HTTPException(502, "Mercado Pago no respondió y el cobro automático sigue activo. Intenta de nuevo en unos minutos.")
    return len(rows)


def cancel(db: Session, tenant: models.Tenant) -> None:
    """El crematorio deja de renovar: conserva su plan hasta el vencimiento."""
    cancel_mandates(db, tenant.id)
    tenant.polar_cancel_at_period_end = True
    if tenant.scheduled_plan and not tenant.scheduled_plan.get("paid"):
        tenant.scheduled_plan = None
    db.commit()


def schedule(db: Session, tenant: models.Tenant, plan_id: int, cycle: str) -> None:
    """Bajar de plan: parte al terminar lo pagado."""
    plan = _plan(db, plan_id)
    q = quote(db, tenant, plan, cycle)
    if q["action"] != "schedule":
        raise HTTPException(409, q["message"])
    m = live_mandate(db, tenant.id) if cycle == "monthly" else None
    tenant.scheduled_plan = {"plan_id": plan.id, "cycle": cycle, "at": q["starts_at"].isoformat(), "amount": q["contract_amount"],
                             "paid": False}
    if m:
        m.plan_id, m.plan, m.amount = plan.id, plan, q["contract_amount"]
    db.commit()
    _try_push(db, m)


def unschedule(db: Session, tenant: models.Tenant) -> None:
    if not tenant.scheduled_plan:
        return
    if tenant.scheduled_plan.get("paid"):
        raise HTTPException(409, "Ese período ya está pagado. Escríbenos si necesitas cambiarlo.")
    tenant.scheduled_plan = None
    m = live_mandate(db, tenant.id)
    cur = tenant.subscription_plan
    if m and cur and m.plan_id != cur.id:
        if (tenant.billing_cycle or "monthly") == "monthly":
            m.plan_id, m.plan, m.amount = cur.id, cur, round(tenant.contracted_price or cycle_price(cur, "monthly"))
        else:  # venía de un anual: sin el cambio, el cobro automático no corresponde
            cancel_mandates(db, tenant.id)
            m = None
    db.commit()
    _try_push(db, m)


# ----------------------------- avisos -----------------------------

def _owner_email(db: Session, tenant) -> str | None:
    user = (db.query(models.User).filter(models.User.tenant_id == tenant.id, models.User.role == models.UserRole.admin,
                                         models.User.is_active.is_(True)).order_by(models.User.id).first())
    return user.email if user else tenant.email


def _notify_admin(db: Session, tenant, title: str, message: str, rows: list, *, urgent: bool) -> tuple:
    db.add(models.Notification(
        title=title, message=message, type="plan_payment", recipient_type=models.RecipientType.admin,
        priority=models.NotificationPriority.high if urgent else models.NotificationPriority.normal,
        action_url=f"/dashboard/tenants/{tenant.slug}", data={"tenant_id": tenant.id},
    ))
    return (_send, None, title, [message], rows, None)


def _notify_tenant(db: Session, tenant, title: str, paragraphs: list[str], rows: list, button: str) -> tuple | None:
    from app.api.internal.auth.router import _tenant_app_url

    db.add(models.Notification(tenant_id=tenant.id, title=title, message=paragraphs[0], type="billing",
                               action_url="/dashboard/configuracion?seccion=plan", data={}))
    to = _owner_email(db, tenant)
    return (_send, to, title, paragraphs, rows, (button, f"{_tenant_app_url()}/dashboard/configuracion?seccion=plan")) if to else None


async def _send(to: str | None, title: str, paragraphs: list[str], rows: list, button: tuple[str, str] | None) -> None:
    from app.services.email import notification_recipients, send_action_email
    try:
        await send_action_email(to=to or notification_recipients(), subject=title, title=title, paragraphs=paragraphs, rows=rows,
                                kicker="Tu plan" if to else "Planes", button_label=button[0] if button else None,
                                button_url=button[1] if button else None)
    except Exception:  # noqa: BLE001
        logger.exception("No se pudo enviar el aviso de pago de plan")


def _rows(tenant, p: Payment, plan) -> list[tuple[str, str]]:
    return [("Crematorio", tenant.name), ("Plan", f"{plan.name} {CYCLE_NAMES.get(p.cycle, '')}".strip()), ("Monto", _clp(p.amount)),
            ("Nº de pago Mercado Pago", p.mp_payment_id or "—")]


# ----------------------------- aplicar lo que dice Mercado Pago -----------------------------

def _ref_id(payment: dict, prefix: str) -> uuid.UUID | None:
    ref = str(payment.get("external_reference") or "")
    try:
        return uuid.UUID(ref[len(prefix):]) if ref.startswith(prefix) else None
    except ValueError:
        return None


def handles(ref: str) -> bool:
    return ref.startswith((REF_PREFIX, SUB_PREFIX))


def apply(db: Session, payment: dict) -> list[tuple]:
    """Aplica un pago leído de la API. Idempotente. Hace commit."""
    sub_id = _ref_id(payment, SUB_PREFIX)
    return _apply_charge(db, payment, sub_id) if sub_id else _apply_single(db, payment)


def _lock_tenant(db: Session, tenant_id: int) -> models.Tenant:
    return db.query(models.Tenant).filter(models.Tenant.id == tenant_id).with_for_update().populate_existing().one()


def _not_real(payment: dict) -> str | None:
    return "Es un pago de prueba, no dinero real." if settings.IS_PRODUCTION and not payment.get("live_mode") else None


def _wrong_amount(payment: dict, allowed: set[int]) -> str | None:
    if payment.get("currency_id") == "CLP" and float(payment.get("transaction_amount") or 0) in allowed:
        return None
    return f"El monto pagado ({payment.get('transaction_amount')} {payment.get('currency_id')}) no es el que se cobró."


def _review(db: Session, tenant, p: Payment, plan, reason: str) -> tuple:
    p.status, p.status_detail = "review", reason[:300]
    return _notify_admin(db, tenant, f"Revisar pago: plan de {tenant.name}",
                         f"Llegó un pago que no se aplicó solo. {reason} Devuélvelo en Mercado Pago, o ajusta el plan y su "
                         "vencimiento en la Facturación del crematorio.", _rows(tenant, p, plan), urgent=True)


def _apply_single(db: Session, payment: dict) -> list[tuple]:
    pid, status, key = str(payment.get("id") or ""), str(payment.get("status") or ""), _ref_id(payment, REF_PREFIX)
    if not key or not pid:
        return []
    p = db.query(Payment).filter(Payment.id == key).with_for_update().populate_existing().first()
    if p is None:
        db.rollback()
        return []
    tenant, plan = _lock_tenant(db, p.tenant_id), db.get(models.SubscriptionPlan, p.plan_id)
    tasks: list[tuple | None] = []
    receipt = None
    p.checked_at = tz.get_now()
    if p.mp_payment_id:
        if pid == p.mp_payment_id:
            tasks += _refund(db, tenant, p, plan, payment)
        elif status == "approved" and pid not in (p.duplicates or []):
            p.duplicates = [*(p.duplicates or []), pid]
            tasks.append(_notify_admin(db, tenant, f"Pago repetido: plan de {tenant.name}",
                                       f"Pagaron dos veces el mismo cobro. Devuelve el pago {pid} en Mercado Pago.", _rows(tenant, p, plan), urgent=True))
    elif status == "approved":
        p.mp_payment_id, p.live_mode, p.paid_at = pid, bool(payment.get("live_mode")), tz.get_now()
        reason = _wrong_amount(payment, {p.amount}) or _not_real(payment)
        if not reason and p.basis != _basis(tenant):
            reason = "El plan o el vencimiento del crematorio cambió después de abrir el pago."
        if reason:
            tasks.append(_review(db, tenant, p, plan, reason))
        else:
            receipt = _settle(db, tenant, p, plan)
            tasks += _paid_notices(db, tenant, p, plan)
    elif p.status in OPEN:
        p.status = "processing" if status in PENDING_STATUSES else "created"  # rechazado: el mismo enlace sirve
        p.status_detail = "rejected" if status == "rejected" else str(payment.get("status_detail") or "")[:300] or None
    db.commit()
    if receipt:
        _after_paid(db, tenant.id, p, receipt)
    return [t for t in tasks if t]


def _settle(db: Session, tenant, p: Payment, plan) -> models.BillingTransaction:
    now, end = tz.get_now(), end_of(tenant)
    same = tenant.subscription_plan_id == plan.id and (tenant.billing_cycle or "monthly") == p.cycle
    if p.kind == "renewal" and not same and end and end > now:  # plan menor: parte cuando termina lo pagado
        new_end = noon(_add(end, p.cycle))
        tenant.scheduled_plan = {"plan_id": plan.id, "cycle": p.cycle, "at": end.isoformat(), "amount": p.contract_amount, "paid": True}
        tenant.billing_end_date = naive_utc(new_end)
    else:
        if p.kind == "upgrade" and (tenant.billing_cycle or "monthly") == p.cycle:
            new_end = end
        elif tenant.subscription_plan_id == plan.id and p.kind != "upgrade" and end and end >= now - timedelta(days=GRACE_PERIOD_DAYS):
            new_end = _add(end, p.cycle)
        else:
            new_end = _add(now, p.cycle)
        activate(db, tenant, plan, p.cycle, new_end, p.contract_amount)
        tenant.scheduled_plan = None
    return _record(db, tenant, p, plan, noon(new_end))


def _record(db: Session, tenant, p: Payment, plan, new_end: datetime) -> models.BillingTransaction:
    now = tz.get_now()
    S = models.TenantSubscription
    sub = db.query(S).filter(S.tenant_id == tenant.id).order_by(S.end_date.desc()).first()
    tx = models.BillingTransaction(
        tenant_id=tenant.id, subscription_id=sub.id if sub else None, amount=p.amount, payment_method=METHOD,
        payment_status="completed", payment_date=now, payment_reference=p.mp_payment_id, target_plan_id=plan.id,
        target_billing_cycle=p.cycle, created_by=p.created_by, created_at=now,
        notes={"upgrade": "Cambio de plan (diferencia)", "renewal": "Renovación", "auto": "Cobro automático mensual"}.get(p.kind, "Contratación")
              + " en línea con Mercado Pago")
    db.add(tx)
    db.flush()
    p.status, p.status_detail, p.period_end, p.transaction_id, p.paid_at = "approved", None, new_end, tx.id, now
    tenant.last_payment_date, tenant.last_payment_method = naive_utc(now), METHOD
    tenant.polar_cancel_at_period_end, tenant.billing_notice = False, None
    return tx


def _paid_notices(db: Session, tenant, p: Payment, plan) -> list[tuple | None]:
    sched = tenant.scheduled_plan or {}
    text_ = (f"Tu plan {plan.name} parte el {_date(datetime.fromisoformat(sched['at']))} y queda pagado hasta el {_date(p.period_end)}."
             if sched.get("paid") else f"Tu plan {plan.name} está activo hasta el {_date(p.period_end)}.")
    if p.kind == "auto":
        text_ += " El próximo mes se cobra solo; puedes cancelarlo cuando quieras en Configuración → Plan y pagos."
    return [_notify_tenant(db, tenant, "Recibimos tu pago", [text_], _rows(tenant, p, plan), "Ver mi plan"),
            _notify_admin(db, tenant, f"Pago recibido: plan {plan.name} de {tenant.name}",
                          f"{_clp(p.amount)} por Mercado Pago. Quedó activo hasta el {_date(p.period_end)}.", _rows(tenant, p, plan), urgent=False)]


def _after_paid(db: Session, tenant_id: int, p: Payment, tx: models.BillingTransaction) -> None:
    """Después del commit: recibo y cobro automático al día (llama a Mercado Pago, sin tener filas tomadas)."""
    from app.api.internal.creator.subscriptions.service import ReceiptService

    tx_id, kind, cycle, plan_id, price = tx.id, p.kind, p.cycle, p.plan_id, p.contract_amount
    ReceiptService.create_receipt_from_transaction(db, tx_id)
    if kind == "auto":
        return
    m = live_mandate(db, tenant_id)
    if m and cycle == "annual":
        try:
            cancel_mandates(db, tenant_id)
            db.commit()
        except HTTPException:
            db.rollback()  # lo reintenta la revisión periódica (_stale_mandate)
    elif m:
        m.plan_id, m.plan, m.amount = plan_id, db.get(models.SubscriptionPlan, plan_id), price
        db.commit()
        _try_push(db, m)


def _refund(db: Session, tenant, p: Payment, plan, payment: dict) -> list[tuple]:
    full = str(payment.get("status")) in REFUNDED_STATUSES
    refunded = int(round(float(payment.get("transaction_amount_refunded") or 0))) or (p.amount if full else 0)
    if refunded <= p.refunded_amount and not (full and p.status != "refunded"):
        return []
    p.refunded_amount = max(refunded, p.refunded_amount)
    if full:
        p.status = "refunded"
        tx = db.get(models.BillingTransaction, p.transaction_id) if p.transaction_id else None
        if tx:
            tx.payment_status = "refunded"
    return [_notify_admin(db, tenant, f"Pago devuelto: plan de {tenant.name}",
                          f"Mercado Pago informa {_clp(refunded)} devueltos de {_clp(p.amount)}. El plan no se tocó: si corresponde, "
                          "ajústalo en la Facturación del crematorio.", _rows(tenant, p, plan), urgent=True)]


# --- cargos del cobro automático ---

def _apply_charge(db: Session, payment: dict, sub_id: uuid.UUID) -> list[tuple]:
    pid, status = str(payment.get("id") or ""), str(payment.get("status") or "")
    m = db.query(Mandate).filter(Mandate.id == sub_id).with_for_update().populate_existing().first()
    if m is None or not pid:
        db.rollback()
        return []
    tenant = _lock_tenant(db, m.tenant_id)
    p = db.query(Payment).filter(Payment.mp_payment_id == pid).first()
    tasks: list[tuple | None] = []
    receipt = None
    if p:
        tasks += _refund(db, tenant, p, db.get(models.SubscriptionPlan, p.plan_id), payment)
    elif status == "approved":
        now, end, sched = tz.get_now(), end_of(tenant), tenant.scheduled_plan or {}
        switch = m.charges == 0 or (sched.get("plan_id") == m.plan_id and not sched.get("paid"))
        # Si el SuperAdmin cambió el plan a mano, el cargo extiende el que tiene y se avisa
        plan = m.plan if switch or tenant.subscription_plan is None else tenant.subscription_plan
        p = Payment(id=uuid.uuid4(), tenant_id=tenant.id, kind="auto", plan_id=plan.id, cycle="monthly",
                    amount=int(round(float(payment.get("transaction_amount") or 0))), contract_amount=m.amount, mp_payment_id=pid,
                    subscription_id=m.id, live_mode=bool(payment.get("live_mode")), created_by=m.created_by, created_at=now, paid_at=now)
        db.add(p)
        reason = _wrong_amount(payment, {m.amount, m.mp_amount}) or _not_real(payment)
        if not reason and billing_exempt.is_exempt(tenant) and not tenant.billing_exempt.get("until"):
            reason = "Su plan es gratis para siempre: no correspondía cobrarle."
        if reason:
            tasks.append(_review(db, tenant, p, plan, reason))
        else:
            continues = end is not None and end >= now - timedelta(days=GRACE_PERIOD_DAYS) and (
                tenant.subscription_plan_id == plan.id or sched.get("plan_id") == plan.id)
            new_end = _add(end if continues else now, "monthly")
            odd = plan.id != m.plan_id
            activate(db, tenant, plan, "monthly", new_end, None if odd else m.amount)
            if switch:
                tenant.scheduled_plan = None
            receipt = _record(db, tenant, p, plan, noon(new_end))
            m.charges += 1
            m.failed_notice = None
            tasks += _paid_notices(db, tenant, p, plan)
            if odd:
                tasks.append(_notify_admin(db, tenant, f"Revisa el cobro automático de {tenant.name}",
                                           f"Se cobraron {_clp(p.amount)} por {m.plan.name}, pero su plan es {plan.name}. Pídele que vuelva "
                                           "a activar el pago automático con su plan actual.", _rows(tenant, p, plan), urgent=True))
    elif status == "rejected":
        tasks.append(_charge_failed(db, tenant, m))
    db.commit()
    if receipt:
        _after_paid(db, tenant.id, p, receipt)
    return [t for t in tasks if t]


def _charge_failed(db: Session, tenant, m: Mandate) -> tuple | None:
    """Un solo aviso por vencimiento, aunque Mercado Pago lo intente varias veces."""
    end = end_of(tenant)
    key = f"{end:%Y-%m-%d}" if end else "-"
    if m.status not in LIVE or m.failed_notice == key:
        return None
    m.failed_notice = key
    limit = _date(max(end or tz.get_now(), tz.get_now() - timedelta(days=GRACE_PERIOD_DAYS)) + timedelta(days=GRACE_PERIOD_DAYS))
    return _notify_tenant(db, tenant, "No pudimos cobrar tu plan",
                          [f"Mercado Pago no pudo cobrar {_clp(m.amount)} de tu plan {m.plan.name}. Suele ser falta de cupo o una tarjeta vencida.",
                           f"Mercado Pago puede volver a intentarlo. También puedes activar el pago con otra tarjeta. Tienes hasta el {limit} antes de "
                           "que se pausen las funciones del plan. Tus datos no se borran."],
                          [("Plan", m.plan.name), ("Monto", _clp(m.amount))], "Regularizar mi pago")


def apply_mandate(db: Session, data: dict) -> list[tuple]:
    """Estado de un cobro automático leído de la API. Hace commit."""
    m = db.query(Mandate).filter(Mandate.mp_id == str(data.get("id") or "")).with_for_update().populate_existing().first()
    if m is None:
        db.rollback()
        return []
    tenant, new, old = _lock_tenant(db, m.tenant_id), str(data.get("status") or ""), m.status
    tasks: list[tuple | None] = []
    m.checked_at = tz.get_now()
    first = old == "pending" and new == "authorized"
    if old != "cancelled" and new in (*LIVE, "cancelled"):
        m.status = new
        if new == "cancelled":
            m.cancelled_at = tz.get_now()
        if old in LIVE and new == "paused" and old != new:
            tasks.append(_charge_failed(db, tenant, m))
        if old in LIVE and new == "cancelled":  # lo canceló en Mercado Pago, o Mercado Pago por falta de pago
            tenant.polar_cancel_at_period_end = True
            end = end_of(tenant)
            tasks.append(_notify_tenant(db, tenant, "Se canceló tu pago automático",
                                        [(f"Tu plan sigue activo hasta el {_date(end)}. " if end and end > tz.get_now() else "")
                                         + "Para no perderlo, vuelve a activar el pago o paga el año."], [("Plan", m.plan.name)], "Ver mi plan"))
    if first:
        tenant.polar_cancel_at_period_end = False
        end = end_of(tenant)
        if m.start_at and end and m.plan_id != tenant.subscription_plan_id:
            tenant.scheduled_plan = {"plan_id": m.plan_id, "cycle": "monthly", "at": end.isoformat(), "amount": m.amount, "paid": False}
        if m.start_at:
            tasks.append(_notify_tenant(db, tenant, "Activaste el pago automático",
                                        [f"Hoy no se cobró nada. El primer cobro de {_clp(m.amount)} será el {_date(m.start_at)}. "
                                         "Puedes cancelarlo cuando quieras en Configuración → Plan y pagos."],
                                        [("Plan", m.plan.name), ("Monto", f"{_clp(m.amount)} al mes")], "Ver mi plan"))
    tenant_id, keep = m.tenant_id, m.id
    db.commit()
    if first:  # una sola tarjeta activa por crematorio
        try:
            cancel_mandates(db, tenant_id, keep=keep)
            db.commit()
        except HTTPException:
            db.rollback()  # lo reintenta la revisión periódica
    return [t for t in tasks if t]


# ----------------------------- leer de Mercado Pago -----------------------------

def _run(handler, *args) -> list[tuple]:
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        return handler(db, *args)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def _charge(charge: dict) -> list[tuple]:
    """Un cargo (`authorized_payment`): su estado no dice si se pagó; lo dice el pago."""
    pid = (charge.get("payment") or {}).get("id")
    payment = mercadopago.get_payment(str(pid)) if pid else None
    if not payment:
        return []

    def handler(db: Session) -> list[tuple]:
        m = db.query(Mandate.id).filter(Mandate.mp_id == str(charge.get("preapproval_id") or "")).first()
        return _apply_charge(db, payment, m.id) if m else []
    return _run(handler)


def refresh(row: Payment | Mandate) -> list[tuple]:
    if isinstance(row, Payment):
        return memorial_payments._apply_in_session(mercadopago.search_payments(f"{REF_PREFIX}{row.id}"), apply)
    mp_id = row.mp_id
    data = mercadopago.get_preapproval(mp_id)
    if not data:
        return []
    tasks = _run(apply_mandate, data)
    if data.get("status") != "pending":
        for charge in mercadopago.authorized_payments(mp_id):
            tasks += _charge(charge)
    return tasks


def process_notice(topic: str, data_id: str) -> list[tuple]:
    """Webhooks de suscripciones."""
    if topic == "subscription_preapproval":
        data = mercadopago.get_preapproval(data_id)
        return _run(apply_mandate, data) if data else []
    charge = mercadopago.get_authorized_payment(data_id)
    return _charge(charge) if charge else []


def needs_check(row: Payment | Mandate) -> bool:
    if not mercadopago.enabled():
        return False
    if isinstance(row, Payment):
        if row.kind == "auto" or row.status not in OPEN:
            return False
    elif not row.mp_id or not (row.status == "pending" or (row.status == "authorized" and not row.start_at and row.charges == 0)):
        return False
    return row.checked_at is None or (tz.get_now() - row.checked_at).total_seconds() >= CHECK_EVERY_SECONDS


def status_of(row: Payment | Mandate) -> dict:
    """Para la página de regreso."""
    if isinstance(row, Payment):
        rejected = row.status == "created" and row.status_detail == "rejected"
        return {"ref": str(row.id), "status": "rejected" if rejected else row.status, "plan": row.plan.name, "amount": row.amount,
                "period_end": row.period_end, "starts_at": None, "checkout_url": row.checkout_url if row.status == "created" else None}
    status = {"pending": "created", "paused": "rejected", "cancelled": "cancelled"}.get(
        row.status, "approved" if row.charges or row.start_at else "processing")
    return {"ref": str(row.id), "status": status, "plan": row.plan.name, "amount": row.amount, "period_end": None,
            "starts_at": row.start_at if not row.charges else None, "checkout_url": row.checkout_url if row.status == "pending" else None}


# ----------------------------- revisión periódica -----------------------------

def check_open() -> list[tuple]:
    """Cada 15 min: pagos y cobros automáticos cuyo aviso no llegó, y montos que quedaron por corregir."""
    def handler(db: Session) -> list[tuple]:
        if not db.execute(text("SELECT pg_try_advisory_xact_lock(:id)"), {"id": LOCK_ID}).scalar():
            return []
        now, tasks = tz.get_now(), []
        payments = db.query(Payment).filter(Payment.kind != "auto", or_(
            and_(Payment.status == "created", Payment.created_at > now - timedelta(days=2)),
            and_(Payment.status == "processing", Payment.created_at > now - timedelta(days=PENDING_DAYS)),
        )).order_by(Payment.created_at.desc()).limit(100).all()
        mandates = db.query(Mandate).filter(Mandate.mp_id.isnot(None), or_(
            and_(Mandate.status == "pending", Mandate.created_at > now - timedelta(days=3)),
            and_(Mandate.status.in_(LIVE), or_(Mandate.checked_at.is_(None), Mandate.mp_amount != Mandate.amount,
                                               Mandate.checked_at < now - timedelta(hours=MANDATE_CHECK_HOURS))),
        )).limit(100).all()
        for row in [*payments, *mandates]:
            try:
                tasks += refresh(row)
            except Exception as e:  # noqa: BLE001 - uno que falla no detiene a los demás
                logger.warning("Mercado Pago: no se pudo revisar el cobro de plan %s: %s", row.id, e)
        return tasks
    tasks = _run(handler)
    _run(_fix_mandates)
    return tasks


def _fix_mandates(db: Session) -> list[tuple]:
    """Reintenta lo que Mercado Pago no respondió: montos nuevos, tarjetas de más y cobros mensuales con el año ya pagado."""
    newest: set[int] = set()
    for m in db.query(Mandate).filter(Mandate.status.in_(LIVE)).order_by(Mandate.created_at.desc()).all():
        tenant = db.get(models.Tenant, m.tenant_id)
        paid_year = db.query(Payment.id).filter(Payment.tenant_id == m.tenant_id, Payment.status == "approved", Payment.cycle == "annual",
                                                Payment.paid_at > m.created_at).first()
        forever = billing_exempt.is_exempt(tenant) and not tenant.billing_exempt.get("until")
        if m.tenant_id in newest or paid_year or forever:
            try:
                _cancel_one(m)
                db.commit()
            except mercadopago.MercadoPagoError as e:
                db.rollback()
                logger.warning("Mercado Pago: sigue activo un cobro automático que no corresponde (%s): %s", m.id, e)
            continue
        newest.add(m.tenant_id)
        _try_push(db, m)
    return []


def housekeeping() -> list[tuple]:
    """Con o sin pago en línea: cambios de plan programados que ya parten y avisos de vencimiento."""
    return [*_run(_start_scheduled), *_run(_expiry_notices)]


def _start_scheduled(db: Session) -> list[tuple]:
    now, tasks = tz.get_now(), []
    for (tid,) in db.query(models.Tenant.id).filter(models.Tenant.scheduled_plan.isnot(None)).all():
        tenant = _lock_tenant(db, tid)
        s = tenant.scheduled_plan
        plan = db.get(models.SubscriptionPlan, s["plan_id"]) if s else None
        m = live_mandate(db, tid)
        waits = bool(s) and (datetime.fromisoformat(s["at"]) > now or (m is not None and m.plan_id == s["plan_id"] and not s.get("paid")))
        if plan is None or waits:  # con cobro automático el cambio lo hace el cargo al aprobarse
            db.rollback()
            continue
        activate(db, tenant, plan, s["cycle"], end_of(tenant), s.get("amount"))
        tenant.scheduled_plan = None
        tasks.append(_notify_tenant(db, tenant, f"Ahora tienes el plan {plan.name}",
                                    [f"Comenzó el cambio de plan que elegiste. Tu período termina el {_date(end_of(tenant))}."
                                     if s.get("paid") else f"Comenzó el cambio de plan que elegiste. Para mantenerlo, paga {_clp(s.get('amount'))} "
                                     f"dentro de los próximos {GRACE_PERIOD_DAYS} días."], [("Plan", plan.name)], "Ver mi plan"))
        db.commit()
    return [t for t in tasks if t]


def _stage(days: int, yearly: bool) -> str | None:
    """Aviso que corresponde según los días que faltan (negativo = vencido)."""
    if days < -GRACE_PERIOD_DAYS - 2:
        return None  # vencidos hace tiempo: no se les escribe
    if days < -GRACE_PERIOD_DAYS:
        return "locked"
    if days <= -4:
        return "late"
    if days <= 0:
        return "today" if days == 0 else None
    return "week" if days <= 7 else "month" if yearly and days <= 30 else None


def _expiry_notices(db: Session) -> list[tuple]:
    """Por correo y campana a quien paga a mano; con cobro automático no hace falta. Solo en producción: una
    copia local de la base tiene los correos reales de los crematorios."""
    now = tz.get_now()
    if not settings.IS_PRODUCTION or now.hour not in NOTICE_HOURS:
        return []
    T, tasks = models.Tenant, []
    rows = db.query(T.id).filter(
        T.environment == "production", T.status == models.TenantStatus.active, T.billing_end_date.isnot(None),
        T.billing_end_date < naive_utc(now + timedelta(days=31)), T.billing_end_date > naive_utc(now - timedelta(days=GRACE_PERIOD_DAYS + 3))).all()
    for (tid,) in rows:
        tenant = _lock_tenant(db, tid)
        end, plan, m = end_of(tenant), tenant.subscription_plan, live_mandate(db, tid)
        exempt = billing_exempt.is_exempt(tenant)
        days = (tz.to_santiago(end).date() - now.date()).days if end else 99
        stage = _stage(days, exempt or tenant.billing_cycle != "monthly")
        key = f"{end:%Y-%m-%d}:{stage}" if end else None
        skip = (plan is None or not plan.price or stage is None or tenant.billing_notice == key
                or (exempt and not tenant.billing_exempt.get("until")) or (m is not None and m.status == "authorized"))
        if skip:
            db.rollback()
            continue
        what = "Tu período gratis" if exempt else f"Tu plan {plan.name}"
        limit = _date(end + timedelta(days=GRACE_PERIOD_DAYS))
        title, body = {
            "month": (f"{what} termina el {_date(end)}", "Puedes renovarlo desde ya: el nuevo período parte cuando termine el actual."),
            "week": (f"{what} termina el {_date(end)}", "Renuévalo para seguir sin interrupciones."),
            "today": (f"{what} termina hoy", f"Tienes {GRACE_PERIOD_DAYS} días más, hasta el {limit}, para pagar sin perder el acceso."),
            "late": (f"{what} venció el {_date(end)}", f"El {limit} se pausan las funciones del plan. Tus datos no se borran."),
            "locked": ("Pausamos las funciones de tu plan", "Tus datos siguen guardados. Al pagar, todo vuelve a funcionar de inmediato."),
        }[stage]
        tenant.billing_notice = key
        tasks.append(_notify_tenant(db, tenant, title, [body], [("Plan", plan.name), ("Vencimiento", _date(end))], "Renovar mi plan"))
        db.commit()
    return [t for t in tasks if t]
