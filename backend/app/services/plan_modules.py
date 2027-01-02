"""Cambiar el plan de un crematorio: el único lugar que mueve plan, nombre antiguo, módulos por rol y suscripción."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app import models
from app.services.plan_features import PLAN_EXEMPT_MODULES
from app.services.plan_pricing import lock_contracted_price
from app.utils import tz


def naive_utc(dt: datetime | None) -> datetime | None:
    """`billing_end_date` se guarda sin zona, en UTC."""
    return dt.astimezone(timezone.utc).replace(tzinfo=None) if dt and dt.tzinfo else dt


def noon(dt: datetime | None) -> datetime | None:
    """Los vencimientos se guardan al mediodía de Chile: así el día es el mismo en UTC y en Chile."""
    return tz.to_santiago(dt).replace(hour=12, minute=0, second=0, microsecond=0) if dt else None


def sync_plan_modules(db: Session, tenant: models.Tenant) -> None:
    """Deja activos, por rol, los módulos del plan contratado y quita los permisos por usuario de los que ya no tiene."""
    plan = tenant.subscription_plan
    allowed = set((plan.allowed_modules if plan else None) or []) | PLAN_EXEMPT_MODULES
    by_role: dict[str, set] = {"admin": set()}
    for bp in db.query(models.RoleModuleBlueprint).all():
        by_role.setdefault(getattr(bp.role, "value", bp.role), set()).add(bp.module_key)
    configs = db.query(models.TenantModuleConfig).filter(models.TenantModuleConfig.tenant_id == tenant.id).all()
    found = {(getattr(c.role, "value", c.role), c.module_key): c for c in configs}
    for role, modules in by_role.items():
        for key in allowed if role == "admin" else allowed & modules:
            if (role, key) in found:
                found[(role, key)].is_active = True
            else:
                db.add(models.TenantModuleConfig(tenant_id=tenant.id, role=role, module_key=key, is_active=True))
    for c in configs:
        if c.module_key not in allowed:
            c.is_active = False
    for up in (db.query(models.UserModulePermission).join(models.User)
               .filter(models.User.tenant_id == tenant.id).all()):
        if up.module_key not in allowed:
            db.delete(up)
    db.flush()


def activate(db: Session, tenant: models.Tenant, plan: models.SubscriptionPlan, cycle: str, end: datetime | None,
             price: float | None) -> models.TenantSubscription | None:
    """Plan, ciclo, vencimiento (`None` = no vence) y precio congelado desde ahora. No hace commit."""
    end = noon(end)
    changed = tenant.subscription_plan_id != plan.id
    tenant.subscription_plan_id, tenant.subscription_plan, tenant.plan = plan.id, plan, plan.name
    tenant.billing_cycle, tenant.billing_end_date = cycle, naive_utc(end)
    lock_contracted_price(tenant, price, cycle)
    db.flush()
    if changed:
        sync_plan_modules(db, tenant)
    if end is None:
        return None
    S = models.TenantSubscription
    sub = db.query(S).filter(S.tenant_id == tenant.id).order_by(S.end_date.desc()).first()
    if sub is None:
        sub = S(tenant_id=tenant.id, start_date=tz.get_now())
        db.add(sub)
    elif changed or sub.status != "active":
        sub.start_date = tz.get_now()
    sub.subscription_plan_id, sub.billing_cycle, sub.status = plan.id, cycle, "active"
    sub.end_date = sub.next_billing_date = end
    sub.monthly_price, sub.final_price = plan.price or 0, price or 0
    sub.discount_percent = sub.discount_percent or 0
    db.flush()
    return sub
