"""Órdenes por mes de un crematorio frente al límite de su plan (Admin → Crematorios → Uso y Cuotas).

Cuenta como el bloqueo del plan (`LimitChecker`, recurso `orders`, tipo mensual): todas las
órdenes CREADAS en el mes calendario en hora de Chile, incluidas las canceladas (el bloqueo
también las cuenta). Además separa entregadas y canceladas.

El límite de cada mes es el del plan que el crematorio tenía al cerrar ese mes (o hoy, para el
mes en curso), sacado de `sys_tenant_events` (kind plan_change, guarda nombres de plan); antes
de que existiera ese historial se usa el plan actual. Plan sin tope (`max_orders` vacío o ≤ 0)
= ilimitado.
"""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app import models
from app.utils import tz

FINAL = ("entregado", "delivered", "completado", "completed")
CANCELLED = ("cancelado", "canceled", "cancelled", "rejected", "rechazado", "rechazado_por_cliente")
MONTH_NAMES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
               "septiembre", "octubre", "noviembre", "diciembre"]
MAX_MONTHS = 36


def month_start(dt: datetime) -> datetime:
    return dt.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def _shift(dt: datetime, months: int) -> datetime:
    y, m = divmod(dt.month - 1 + months, 12)
    return dt.replace(year=dt.year + y, month=m + 1)


def _limit(plan) -> int | None:
    v = getattr(plan, "max_orders", None) if plan is not None else None
    return int(v) if v and v > 0 else None


def monthly_orders(db: Session, tenant, months: int = 12) -> dict:
    months = max(1, min(int(months or 12), MAX_MONTHS))
    now = tz.get_now()
    current = month_start(now)
    first = _shift(current, -(months - 1))
    if tenant.created_at is not None:  # no listar meses antes de que existiera
        first = max(first, month_start(tz.to_santiago(tenant.created_at)))

    month_col = func.to_char(func.timezone("America/Santiago", models.Cremation.created_at), "YYYY-MM")
    status = func.lower(func.coalesce(models.Cremation.status, ""))
    rows = (db.query(month_col.label("m"), func.count(models.Cremation.id),
                     func.sum(case((status.in_(FINAL), 1), else_=0)),
                     func.sum(case((status.in_(CANCELLED), 1), else_=0)))
            .filter(models.Cremation.tenant_id == tenant.id, models.Cremation.created_at >= first)
            .group_by(month_col).all())
    counts = {m: (int(n or 0), int(d or 0), int(c or 0)) for m, n, d, c in rows}

    plans = {p.name: p for p in db.query(models.SubscriptionPlan).all()}
    changes = (db.query(models.TenantEvent)
               .filter(models.TenantEvent.tenant_id == tenant.id, models.TenantEvent.kind == "plan_change")
               .order_by(models.TenantEvent.created_at.asc(), models.TenantEvent.id.asc()).all())
    current_plan = tenant.subscription_plan

    def plan_at(moment: datetime):
        """Plan vigente justo antes de `moment` según el historial (None = plan actual)."""
        before = [e for e in changes if e.created_at is not None and e.created_at < moment]
        if before:
            return plans.get(before[-1].to_value) or current_plan, before[-1].to_value
        after = next((e for e in changes if e.created_at is not None and e.created_at >= moment), None)
        if after is not None and after.from_value:
            return plans.get(after.from_value) or current_plan, after.from_value
        return current_plan, current_plan.name if current_plan else (tenant.plan or "FREE")

    out = []
    m = current
    while m >= first:
        key = f"{m.year:04d}-{m.month:02d}"
        is_current = m == current
        plan, plan_name = plan_at(now if is_current else _shift(m, 1))
        n, delivered, cancelled = counts.get(key, (0, 0, 0))
        limit = _limit(plan)
        out.append({
            "month": key,
            "label": f"{MONTH_NAMES[m.month - 1].capitalize()} {m.year}",
            "current": is_current,
            "orders": n,
            "delivered": delivered,
            "cancelled": cancelled,
            "open": max(n - delivered - cancelled, 0),
            "plan": plan_name,
            "limit": limit,
            "pct": round(n * 100 / limit, 1) if limit else None,
            "over": bool(limit and n > limit),
        })
        m = _shift(m, -1)

    total = sum(r["orders"] for r in out)
    return {
        "months": out,  # el más reciente primero
        "this_month": out[0] if out else None,
        "total": total,
        "average": round(total / len(out), 1) if out else 0,
        "best": max(out, key=lambda r: r["orders"])["month"] if total else None,
        "history_since": changes[0].created_at.isoformat() if changes and changes[0].created_at else None,
    }


def _species_label(raw: str | None) -> str:
    """Misma regla que los Indicadores del crematorio (services/kpis.py): initcap + trim."""
    v = " ".join((raw or "").split())
    return v.title() if v else "Sin especie"


def monthly_with_species(db: Session, tenant, months: int = 12) -> dict:
    """`monthly_orders` + especies de las órdenes NO canceladas de cada mes (KPIs del catálogo →
    detalle del crematorio). `species` = totales del periodo, de mayor a menor."""
    data = monthly_orders(db, tenant, months)
    if not data["months"]:
        return {**data, "species": [], "by_month": {}}
    oldest = data["months"][-1]["month"]
    first = tz.get_now().replace(year=int(oldest[:4]), month=int(oldest[5:]), day=1,
                                 hour=0, minute=0, second=0, microsecond=0)
    month_col = func.to_char(func.timezone("America/Santiago", models.Cremation.created_at), "YYYY-MM")
    status = func.lower(func.coalesce(models.Cremation.status, ""))
    rows = (db.query(month_col, models.Pet.species, func.count(models.Cremation.id))
            .outerjoin(models.Pet, models.Pet.id == models.Cremation.pet_id)
            .filter(models.Cremation.tenant_id == tenant.id, models.Cremation.created_at >= first,
                    status.notin_(CANCELLED))
            .group_by(month_col, models.Pet.species).all())
    by_month: dict[str, dict[str, int]] = {}
    totals: dict[str, int] = {}
    for m, species, n in rows:
        label = _species_label(species)
        by_month.setdefault(m, {})
        by_month[m][label] = by_month[m].get(label, 0) + int(n or 0)
        totals[label] = totals.get(label, 0) + int(n or 0)
    species_list = [{"label": k, "count": v} for k, v in sorted(totals.items(), key=lambda kv: (-kv[1], kv[0]))]
    return {**data, "species": species_list, "by_month": by_month}
