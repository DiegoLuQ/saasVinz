"""Plan gratis que regala el SuperAdmin: por años o para siempre (fundador, socio o cortesía).

`sys_tenants.billing_exempt` = {label, until (ISO | null = para siempre), note, by, at, prev_end}. Mientras está
vigente el crematorio conserva los topes y créditos de su plan, no se bloquea, no se le cobra y no suma MRR.
Con fecha, `billing_end_date` es esa fecha: los avisos, la gracia y la renovación siguen el camino normal al terminar.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from dateutil.relativedelta import relativedelta
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app import models
from app.utils import tz

LABELS = {"fundador": "Fundador", "socio": "Socio", "cortesia": "Cortesía"}
MAX_YEARS = 10


def is_active(data: dict | None) -> bool:
    if not data:
        return False
    until = data.get("until")
    return not until or datetime.fromisoformat(until) > tz.get_now()


def is_exempt(tenant) -> bool:
    return is_active(getattr(tenant, "billing_exempt", None))


def public(tenant) -> dict | None:
    """Lo que ve el crematorio (sin la nota interna)."""
    data = tenant.billing_exempt
    return {"label": LABELS.get(data["label"], "Cortesía"), "until": data.get("until")} if is_active(data) else None


def short(tenant) -> str | None:
    data = public(tenant)
    if not data:
        return None
    until = data["until"]
    return f"{data['label']} · gratis " + (f"hasta {datetime.fromisoformat(until):%d/%m/%Y}" if until else "para siempre")


def info(tenant) -> dict:
    data = tenant.billing_exempt
    return {"active": is_active(data), "labels": [{"key": k, "name": v} for k, v in LABELS.items()], "max_years": MAX_YEARS,
            "exempt": {**data, "label_name": LABELS.get(data["label"], "Cortesía")} if data else None,
            "plan_id": tenant.subscription_plan_id, "plan": tenant.subscription_plan.name if tenant.subscription_plan else None,
            "billing_end_date": tenant.billing_end_date}


def grant(db: Session, tenant: models.Tenant, *, label: str, years: int | None, plan_id: int | None, amount: int,
          note: str | None, by: models.User) -> None:
    """`years` None = para siempre. `amount` = lo que pagó por esto, si pagó algo (queda en su historial). Hace commit."""
    from app.services import plan_payments
    from app.services.plan_modules import activate

    plan = db.get(models.SubscriptionPlan, plan_id) if plan_id else tenant.subscription_plan
    if plan is None or not plan.price:
        raise HTTPException(400, "Elige un plan de pago: el plan gratuito ya no se cobra.")
    if label not in LABELS:
        raise HTTPException(400, "Elige fundador, socio o cortesía.")
    if years is not None and not 1 <= years <= MAX_YEARS:
        raise HTTPException(400, f"Elige entre 1 y {MAX_YEARS} años, o para siempre.")
    plan_payments.cancel_mandates(db, tenant.id)  # primero: si Mercado Pago no responde no queda «gratis» y cobrando
    now = tz.get_now()
    until = now + relativedelta(years=years) if years else None
    old = tenant.billing_exempt or {}
    prev = old.get("prev_end") if old else (tenant.billing_end_date.isoformat() if tenant.billing_end_date else None)
    changed = tenant.subscription_plan_id != plan.id
    activate(db, tenant, plan, tenant.billing_cycle or "monthly", until, None)
    if changed:
        tenant.contracted_price = None  # al terminar renueva al precio vigente del nuevo plan
        if tenant.billing_info:
            tenant.billing_info.monthly_price = plan.price
    tenant.billing_exempt = {"label": label, "until": until.isoformat() if until else None, "note": (note or "").strip() or None,
                             "by": by.name, "at": now.isoformat(), "prev_end": prev}
    tenant.scheduled_plan = tenant.billing_notice = None
    tenant.polar_cancel_at_period_end = False
    if amount > 0:
        tx = models.BillingTransaction(
            tenant_id=tenant.id, amount=amount, payment_method="transfer", payment_status="completed", payment_date=now,
            target_plan_id=plan.id, created_by=by.id,
            notes=f"{LABELS[label]}: plan {plan.name} " + (f"gratis por {years} año{'s' if years > 1 else ''}" if years else "gratis para siempre"))
        db.add(tx)
        tenant.last_payment_date, tenant.last_payment_method = now.astimezone(timezone.utc).replace(tzinfo=None), "transfer"
    db.commit()


def to_free_plan(db: Session, tenant: models.Tenant) -> None:
    """Pasó al plan gratuito: no vence, no tiene precio pactado ni cobro automático. No hace commit."""
    from app.services import plan_payments

    plan_payments.cancel_mandates(db, tenant.id)
    tenant.billing_end_date = tenant.contracted_price = None
    tenant.billing_exempt = tenant.scheduled_plan = tenant.billing_notice = None
    tenant.billing_cycle = "monthly"
    db.query(models.TenantSubscription).filter(models.TenantSubscription.tenant_id == tenant.id,
                                               models.TenantSubscription.status == "active").update({"status": "canceled"})


def revoke(db: Session, tenant: models.Tenant) -> None:
    """Vuelve a pagar: conserva el plan y vence en la fecha que tenía antes; si ya pasó, hoy (con sus días de gracia)."""
    data = tenant.billing_exempt
    if not data:
        raise HTTPException(409, "Este crematorio no tiene un plan gratis.")
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    prev = datetime.fromisoformat(data["prev_end"]) if data.get("prev_end") else now
    tenant.billing_end_date = max(prev, now + timedelta(minutes=1))
    tenant.billing_exempt = tenant.billing_notice = None
    S = models.TenantSubscription
    sub = db.query(S).filter(S.tenant_id == tenant.id, S.status == "active").order_by(S.end_date.desc()).first()
    if sub:
        sub.end_date = sub.next_billing_date = tenant.billing_end_date.replace(tzinfo=timezone.utc)
    db.commit()
