"""Planes vendidos: cada línea de plan de una orden con su mascota, tamaño y precio cobrado.

Base común del informe del SuperAdmin (KPIs del catálogo → «Planes vendidos por mes») y del
simulador de precios del crematorio (services/price_simulator.py).

- Órdenes CREADAS en el periodo (la demanda), sin canceladas, borradores ni cotizaciones. Los
  Indicadores cuentan solo las entregadas: las cifras pueden diferir.
- Precio = el de la línea del plan en la orden (lo cobrado por el plan), sin adicionales,
  recargo por peso, traslado ni descuentos.
- Tamaño: el tramo de los kg de la orden; si no hay kg, el rango corregido en la orden
  (crm_pets.size); si no, el que eligió la familia en el formulario. Se reconoce por sus kilos,
  no por el id: los ids se reutilizan al editar los rangos. `range` = esos kilos (min, max).
- `surcharge` = recargo por peso de la orden (va en su primera línea; no está en `price`).
"""
from __future__ import annotations

import re
from datetime import datetime

import pytz
from sqlalchemy import and_, func
from sqlalchemy.orm import Session

from app import models
from app.services.agreements import _pct
from app.services.public_form_config import get_weight_tiers, tier_for_weight, tier_range_text
from app.services.tenant_monthly_orders import CANCELLED, _species_label

NOT_A_SALE = CANCELLED + ("borrador", "cotizacion", "cotización")
NO_SIZE = "Sin tamaño"
MAX_MONTHS = 12


def tier_text(t) -> str:
    rng = tier_range_text(t.min_weight, t.max_weight)
    return f"{t.label} ({rng})" if t.label else rng


_NUM = r"(\d+(?:[.,]\d+)?)"


def parse_range(text: str) -> tuple[float, float | None] | None:
    """Rango en kg de un texto guardado: «Pequeño (5 – 15 kg)», «Desde 45 kg», «45+ kg» o «6,5 kg»
    (peso exacto = (6.5, 6.5)). None si no dice kilos."""
    f = lambda s: float(s.replace(",", "."))  # noqa: E731
    t = (text or "").lower()
    if m := re.search(rf"{_NUM}\s*[–-]\s*{_NUM}\s*kg", t):
        return f(m[1]), f(m[2])
    if m := re.search(rf"desde\s+{_NUM}\s*kg", t) or re.search(rf"{_NUM}\s*\+\s*kg", t):
        return f(m[1]), None
    if m := re.search(rf"{_NUM}\s*kg", t):
        return f(m[1]), f(m[1])
    return None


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
                  F.weight_price, C.oc_number, C.status, L.precio_costo, F.discount, F.agreement_terms,
                  models.Plan.cost.label("live_cost"),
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
                rng = (float(snap["min_weight"] or 0), snap.get("max_weight")) if "min_weight" in snap else None
                family[pid] = (snap.get("id"), text_, rng)

    tiers_cache: dict = {}

    def size_of(r) -> tuple:  # (id del tramo, texto, kilos)
        key = (r.tenant_id, r.price_list_id)
        if key not in tiers_cache:
            tiers_cache[key] = get_weight_tiers(db, r.tenant_id, r.price_list_id)
        tiers = tiers_cache[key]
        if r.weight:
            t = tier_for_weight(tiers, r.weight)
            return (t.id if t else None, tier_text(t) if t else NO_SIZE, (float(r.weight), float(r.weight)))
        saved = (r.size or "").strip()
        fam_id, fam_text, fam_range = family.get(r.pet_id, (None, "", None))
        saved_range = parse_range(saved)
        rng = saved_range or fam_range or parse_range(fam_text)
        if rng is None:
            t = next((t for t in tiers if fam_id is not None and str(t.id) == str(fam_id)), None)
        elif rng[0] == rng[1]:
            t = tier_for_weight(tiers, rng[0])
        else:
            t = next((t for t in tiers if ((t.min_weight or 0), t.max_weight) == rng), None)
        if t:
            return t.id, tier_text(t), rng or (float(t.min_weight or 0), t.max_weight)
        return None, ((saved if saved_range else fam_text or saved) or NO_SIZE)[:80], rng

    lines, orders, without = [], set(), set()
    for r in rows:
        first = r.id not in orders
        orders.add(r.id)
        if r.line_id is None:
            without.add(r.id)
            continue
        tier_id, size, kg_range = size_of(r)
        # Convenio (% en planes) y luego el % manual, como el total de la orden
        gross = int(r.cantidad or 1) * float(r.precio_venta or 0)
        terms = r.agreement_terms if isinstance(r.agreement_terms, dict) else {}
        net = gross * (1 - _pct(terms.get("plans_pct")) / 100) * (1 - _pct(r.discount) / 100)
        lines.append({
            "oc_number": r.oc_number or r.id, "status": r.status, "discount": gross - net,
            # Costo guardado en la orden; si no se guardó, el actual del plan (None = sin costo)
            "cost": float(r.precio_costo or r.live_cost or 0) or None,
            "order_id": r.id, "tenant_id": r.tenant_id, "created_at": r.created_at, "plan_id": r.plan_id,
            "plan": plan_label(r.live_name or r.plan_name, r.live_group if r.live_name else r.plan_group),
            "species": _species_label(r.species), "tier_id": tier_id, "size": size,
            "price_list_id": r.price_list_id, "qty": int(r.cantidad or 1), "price": float(r.precio_venta or 0),
            "range": kg_range, "surcharge": float(r.weight_price or 0) if first else 0.0,
        })
    return {"lines": lines, "orders": len(orders), "without_plan": len(without)}


def _period(year: int, month: int, months: int):
    zone = pytz.timezone("America/Santiago")
    months = max(1, min(months, MAX_MONTHS))
    return zone, month_start(zone, *shift_month(year, month, -(months - 1))), month_start(zone, *shift_month(year, month, 1))


def _local(zone, d: datetime) -> datetime:
    return (d if d.tzinfo else pytz.utc.localize(d)).astimezone(zone)


def _tenant_names(db: Session, lines: list) -> dict:
    ids = {ln["tenant_id"] for ln in lines}
    return dict(db.query(models.Tenant.id, models.Tenant.name).filter(models.Tenant.id.in_(ids)).all()) if ids else {}


def detail_report(db: Session, year: int, month: int, months: int = 1, tenant_id: int | None = None) -> list[dict]:
    """Detalle para el CSV: una fila por plan vendido, de la más nueva a la más antigua. Sin datos de la familia."""
    zone, start, end = _period(year, month, months)
    lines = sale_lines(db, start, end, tenant_id)["lines"]
    names = _tenant_names(db, lines)
    return [{
        "date": _local(zone, ln["created_at"]).strftime("%d-%m-%Y"), "order": ln["oc_number"],
        "tenant": names.get(ln["tenant_id"]) or f"#{ln['tenant_id']}", "plan": ln["plan"],
        "species": ln["species"], "size": ln["size"], "status": ln["status"], "qty": ln["qty"],
        "price": round(ln["price"]), "discount": round(ln["discount"]),
        "total": round(ln["qty"] * ln["price"]) - round(ln["discount"]),
        "cost": round(ln["cost"]) if ln["cost"] is not None else None,
    } for ln in sorted(lines, key=lambda x: (x["created_at"], x["order_id"]), reverse=True)]


def monthly_report(db: Session, year: int, month: int, months: int = 1, tenant_id: int | None = None) -> dict:
    """Informe del SuperAdmin: `months` meses terminando en `year`-`month` (hora de Chile).
    Filas por mes + crematorio + plan + especie + tamaño; la página las agrupa como se elija."""
    zone, start, end = _period(year, month, months)
    data = sale_lines(db, start, end, tenant_id)
    names = _tenant_names(db, data["lines"])
    grouped: dict[tuple, dict] = {}
    for ln in data["lines"]:
        m = _local(zone, ln["created_at"]).strftime("%Y-%m")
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
