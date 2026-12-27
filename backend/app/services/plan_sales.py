"""Planes vendidos: cada línea de plan de una orden con su mascota, tamaño y precio cobrado.

Base común del informe del SuperAdmin (KPIs del catálogo → «Planes vendidos por mes») y del
simulador de precios del crematorio (services/price_simulator.py).

- Órdenes CREADAS en el periodo (la demanda), sin canceladas, borradores ni cotizaciones. Los
  Indicadores cuentan solo las entregadas: las cifras pueden diferir.
- Precio = el de la línea del plan en la orden (lo cobrado por el plan), sin adicionales,
  recargo por peso, traslado ni descuentos.
- Tamaño: el tramo de los kg de la orden; si no hay kg, el rango corregido en la orden
  (crm_pets.size); si no, el que eligió la familia en el formulario.
"""
from __future__ import annotations

from datetime import datetime

import pytz
from sqlalchemy import and_, func
from sqlalchemy.orm import Session

from app import models
from app.services.public_form_config import get_weight_tiers, tier_for_weight, tier_range_text
from app.services.tenant_monthly_orders import CANCELLED, _species_label

NOT_A_SALE = CANCELLED + ("borrador", "cotizacion", "cotización")
NO_SIZE = "Sin tamaño"
MAX_MONTHS = 12


def tier_text(t) -> str:
    rng = tier_range_text(t.min_weight, t.max_weight)
    return f"{t.label} ({rng})" if t.label else rng


def shift_month(year: int, month: int, delta: int) -> tuple[int, int]:
    y, m = divmod(year * 12 + month - 1 + delta, 12)
    return y, m + 1


def month_start(zone, year: int, month: int) -> datetime:
    """Medianoche local del día 1 (con el horario de verano de esa fecha)."""
    return zone.localize(datetime(year, month, 1))


def plan_label(name: str | None, group: str | None) -> str:
    return f"{name or 'Plan eliminado'}{f' · {group}' if group else ''}"


def sale_lines(db: Session, start: datetime, end: datetime, tenant_id: int | None = None) -> dict:
    """{lines, orders, without_plan}. Sin `tenant_id` = todos menos los crematorios demo."""
    C, P, L, F = models.CremationOC, models.Pet, models.PlanOC, models.CremationFinancial
    q = (db.query(C.id, C.tenant_id, C.created_at, C.weight, C.pet_id, P.species, P.size, F.price_list_id,
                  L.id.label("line_id"), L.plan_id, L.plan_name, L.plan_group, L.cantidad, L.precio_venta,
                  models.Plan.name.label("live_name"), models.Plan.group_name.label("live_group"))
         .outerjoin(P, P.id == C.pet_id)
         .outerjoin(F, F.cremation_id == C.id)
         .outerjoin(L, L.cremation_id == C.id)
         .outerjoin(models.Plan, and_(models.Plan.id == L.plan_id, models.Plan.tenant_id == C.tenant_id))
         .filter(C.created_at >= start, C.created_at < end,
                 func.lower(func.coalesce(C.status, "")).notin_(NOT_A_SALE)))
    if tenant_id:
        q = q.filter(C.tenant_id == tenant_id)
    else:
        demo = db.query(models.Tenant.id).filter(models.Tenant.environment == "demo").scalar_subquery()
        q = q.filter(C.tenant_id.notin_(demo))
    rows = q.order_by(C.id, L.id).all()

    pet_ids = list({r.pet_id for r in rows if r.pet_id and not r.weight})
    family: dict[int, tuple] = {}
    if pet_ids:
        S = models.FormSubmission
        for pid, data in (db.query(S.pet_id, S.pet_data)
                          .filter(S.pet_id.in_(pet_ids), func.coalesce(S.status, "") != "deleted")
                          .order_by(S.id.asc()).all()):
            data = data if isinstance(data, dict) else {}
            snap = data.get("weightTier") if isinstance(data.get("weightTier"), dict) else {}
            text_ = str(data.get("size") or snap.get("label") or "").strip()
            if text_ or snap.get("id"):
                family[pid] = (snap.get("id"), text_)

    tiers_cache: dict = {}

    def size_of(r) -> tuple[int | None, str]:
        key = (r.tenant_id, r.price_list_id)
        if key not in tiers_cache:
            tiers_cache[key] = get_weight_tiers(db, r.tenant_id, r.price_list_id)
        tiers = tiers_cache[key]
        if r.weight:
            t = tier_for_weight(tiers, r.weight)
            return (t.id, tier_text(t)) if t else (None, NO_SIZE)
        saved = (r.size or "").strip()
        fam_id, fam_text = family.get(r.pet_id, (None, ""))
        for t in tiers:
            if saved and saved == tier_text(t):
                return t.id, tier_text(t)
        for t in tiers:
            if fam_id is not None and str(t.id) == str(fam_id):
                return t.id, tier_text(t)
        return None, (fam_text or saved or NO_SIZE)[:80]

    lines, orders, without = [], set(), set()
    for r in rows:
        orders.add(r.id)
        if r.line_id is None:
            without.add(r.id)
            continue
        tier_id, size = size_of(r)
        lines.append({
            "order_id": r.id, "tenant_id": r.tenant_id, "created_at": r.created_at, "plan_id": r.plan_id,
            "plan": plan_label(r.live_name or r.plan_name, r.live_group if r.live_name else r.plan_group),
            "species": _species_label(r.species), "tier_id": tier_id, "size": size,
            "price_list_id": r.price_list_id, "qty": int(r.cantidad or 1), "price": float(r.precio_venta or 0),
        })
    return {"lines": lines, "orders": len(orders), "without_plan": len(without)}


def monthly_report(db: Session, year: int, month: int, months: int = 1, tenant_id: int | None = None) -> dict:
    """Informe del SuperAdmin: `months` meses terminando en `year`-`month` (hora de Chile).
    Filas por mes + crematorio + plan + especie + tamaño; la página las agrupa como se elija."""
    zone = pytz.timezone("America/Santiago")
    months = max(1, min(months, MAX_MONTHS))
    start = month_start(zone, *shift_month(year, month, -(months - 1)))
    end = month_start(zone, *shift_month(year, month, 1))
    data = sale_lines(db, start, end, tenant_id)
    names = dict(db.query(models.Tenant.id, models.Tenant.name)
                 .filter(models.Tenant.id.in_({ln["tenant_id"] for ln in data["lines"]})).all()) if data["lines"] else {}
    grouped: dict[tuple, dict] = {}
    for ln in data["lines"]:
        m = ln["created_at"].astimezone(zone).strftime("%Y-%m")
        key = (m, ln["tenant_id"], ln["plan_id"], ln["plan"], ln["species"], ln["size"])
        row = grouped.setdefault(key, {
            "month": m, "tenant_id": ln["tenant_id"], "tenant": names.get(ln["tenant_id"]) or f"#{ln['tenant_id']}",
            "plan_id": ln["plan_id"], "plan": ln["plan"], "species": ln["species"], "size": ln["size"],
            "units": 0, "sales": 0.0,
        })
        row["units"] += ln["qty"]
        row["sales"] += ln["qty"] * ln["price"]
    rows = sorted(grouped.values(), key=lambda r: (r["month"], -r["units"], r["plan"]))
    return {"rows": rows, "orders": data["orders"], "without_plan": data["without_plan"],
            "units": sum(r["units"] for r in rows), "sales": sum(r["sales"] for r in rows)}
