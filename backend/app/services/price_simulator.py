"""Simulador de precios del crematorio (Indicadores → Simulador de precios, PRO y ULTRA).

`baseline` = el mes promedio real (mes anterior, 3, 6 o 12 meses completos, o el mes en curso):
cantidad por plan (y por tamaño cuando el precio depende del peso), precio, costo y especies.
`simulate` compara ese mes con el mismo mes a otros precios, cantidades y planes nuevos.
No toca planes, precios ni órdenes: todo vive en `srv_price_simulations`.

Reglas:
- Cantidades = planes al mes (promedio, puede tener decimales). Un mes del periodo anterior a la
  primera orden del crematorio no divide el promedio.
- Precio de hoy = el vigente del catálogo; si no se puede saber (plan inactivo, tabla de precios
  vencida, sin tamaño en modo tabla) = el promedio cobrado en el periodo.
- Plan nuevo con «sale de» un plan: sus unidades se restan de ese plan (no son demanda nueva).
- `compare`: contra qué se compara: `today` (precio vigente) o `charged` (promedio cobrado).
- `target`: tabla de precios con que se simula (`general` o el id de una promoción). Las ventas se
  pasan a SUS rangos: con kg exactos, directo; con un rango que abarca varios nuevos, en partes
  iguales o según `splits`. `plan_map` = qué plan pasa a cuál. `group` = grupo de planes con que
  se simula: cada plan vendido pasa al del mismo nombre en ese grupo. Ver `_retarget`.
- `parts` = familias que pasan de una línea a otro plan, al precio de ese plan en el mismo peso (lo
  resuelve la pantalla con la tabla simulada; `moves` es lo que escribió el usuario).
- `sold_table` = lo vendido (planes y rangos de entonces, cantidad y cobrado con recargo) y
  `pairs` = cada plan y peso vendido con el plan y rango que le toca en la tabla nueva.
- Ganancia solo cuando TODOS los planes con cantidad tienen costo; si falta alguno se informa cuál.
"""
from __future__ import annotations

import math
from datetime import datetime
from typing import Literal, Optional

import pytz
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app import models
from app.services import plan_sales, price_lists
from app.services.public_form_config import (
    get_weight_tiers, plan_fits_weight, plan_price_for_tier, tier_for_weight, tier_range_text, uses_price_table,
)
from app.utils.time import get_tenant_timezone_str

FEATURE = "dashboard:simulador"
WINDOWS = (0, 1, 3, 6, 12)  # 0 = mes en curso
MAX_SCENARIOS = 30
EPS = 1e-6


class _In(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)


class LineIn(_In):
    """Un plan (o un plan en un tamaño). `base_*` = hoy; `qty/price/cost` = simulado."""
    key: str = Field(min_length=1, max_length=120)
    plan_key: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=160)
    size: Optional[str] = Field(default=None, max_length=160)
    base_qty: float = Field(ge=0, le=100_000)
    base_price: float = Field(ge=0, le=1e9)
    base_cost: float = Field(default=0, ge=0, le=1e9)
    qty: float = Field(ge=0, le=100_000)
    price: float = Field(ge=0, le=1e9)
    cost: float = Field(default=0, ge=0, le=1e9)
    species: dict[str, float] = Field(default_factory=dict, max_length=60)


class NewPlanIn(_In):
    name: str = Field(min_length=1, max_length=100)
    price: float = Field(ge=0, le=1e9)
    cost: float = Field(default=0, ge=0, le=1e9)
    qty: float = Field(ge=0, le=100_000)
    source: Optional[str] = Field(default=None, max_length=40)  # plan_key del que salen; None = demanda nueva


class MoveIn(_In):
    """«10 de Recuerdo pasan a Colectivo», como lo escribió el usuario."""
    source: str = Field(min_length=1, max_length=40)
    to: str = Field(min_length=1, max_length=40)
    qty: float = Field(gt=0, le=100_000)


class PartIn(_In):
    """Lo que sale de una línea y entra a otro plan, conservando su peso y especie."""
    line: str = Field(min_length=1, max_length=120)
    plan_key: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=160)
    qty: float = Field(ge=0, le=100_000)
    price: float = Field(ge=0, le=1e9)
    cost: float = Field(default=0, ge=0, le=1e9)


class SourceIn(_In):
    """De dónde salen el mes base y los precios a probar."""
    months: int = 3
    compare: Literal["today", "charged"] = "today"
    target: Optional[str] = Field(default=None, pattern=r"^(general|\d{1,9})$")  # None = precios de hoy
    plan_map: dict[str, int] = Field(default_factory=dict, max_length=300)       # {plan vendido: plan con que se simula}
    group: Optional[str] = Field(default=None, max_length=120)                   # None = todos; "" = sin grupo
    splits: dict[str, dict[str, float]] = Field(default_factory=dict, max_length=60)  # {rango vendido: {tramo: %}}


class TierSnap(_In):
    id: int
    label: Optional[str] = Field(default=None, max_length=120)
    range: str = Field(max_length=80)
    min: float
    max: Optional[float] = None
    surcharge: float = 0


class CellSnap(_In):
    price: float = Field(ge=0, le=1e9)
    kind: Literal["cell", "base", "none"]


class RowSnap(_In):
    plan_id: Optional[int] = None  # None = plan nuevo de la simulación
    name: str = Field(max_length=160)
    group: Optional[str] = Field(default=None, max_length=120)
    cells: list[CellSnap] = Field(max_length=60)


class TableSnap(_In):
    """Tabla de precios tal como estaba ese día."""
    value: str = Field(max_length=12)
    name: str = Field(max_length=200)
    at: str = Field(max_length=40)
    surcharge: bool = False
    tiers: list[TierSnap] = Field(max_length=60)
    rows: list[RowSnap] = Field(max_length=320)


class SoldCell(_In):
    units: float = Field(ge=0, le=1e6)
    price: float = Field(ge=0, le=1e9)


class SoldRow(_In):
    name: str = Field(max_length=300)
    active: bool = True
    cells: list[Optional[SoldCell]] = Field(max_length=200)


class SoldSnap(_In):
    """Lo vendido en el periodo: planes × rangos de entonces (celda None = sin ventas)."""
    ranges: list[str] = Field(max_length=200)
    rows: list[SoldRow] = Field(max_length=320)


class PairSnap(_In):
    """Un plan y peso vendido, y la línea simulada (`line`) que lo reemplaza."""
    name: str = Field(max_length=300)
    size: str = Field(max_length=160)
    units: float = Field(ge=0, le=1e6)
    price: float = Field(ge=0, le=1e9)  # cobrado, con recargo por peso
    line: str = Field(max_length=120)
    note: Optional[Literal["no_size", "base_price", "not_offered"]] = None


class TablesSnap(_In):
    current: TableSnap
    next: TableSnap
    sold: Optional[SoldSnap] = None
    pairs: Optional[list[PairSnap]] = Field(default=None, max_length=3000)
    view: Literal["sold", "table"] = "table"  # contra qué se compara en pantalla y PDF
    late: bool = False  # se agregaron después de guardar la simulación


class SimulationIn(SourceIn):
    tables: Optional[TablesSnap] = None  # se guardan con la simulación (pantalla y PDF)
    notes: list[str] = Field(default_factory=list, max_length=80)
    target_name: Optional[str] = Field(default=None, max_length=120)
    period: Optional[str] = Field(default=None, max_length=80)
    lines: list[LineIn] = Field(max_length=600)
    new_plans: list[NewPlanIn] = Field(default_factory=list, max_length=10)
    demand_pct: float = Field(default=0, ge=-90, le=100)
    moves: list[MoveIn] = Field(default_factory=list, max_length=10)
    parts: list[PartIn] = Field(default_factory=list, max_length=1000)
    volumes: list[float] = Field(default_factory=list, max_length=8)


# --- Mes base ---------------------------------------------------------------

def baseline(db: Session, tenant: models.Tenant, months: int = 3, src: Optional[SourceIn] = None) -> dict:
    src = src or SourceIn(months=months)
    months = src.months
    if months not in WINDOWS:
        raise HTTPException(status_code=400, detail="Periodo no válido")
    zone = pytz.timezone(get_tenant_timezone_str(db, tenant.id))
    now = datetime.now(zone)
    this = (now.year, now.month)
    if months == 0:
        first, last = this, this
    else:
        first, last = plan_sales.shift_month(*this, -months), plan_sales.shift_month(*this, -1)
        oldest = (db.query(func.min(models.CremationOC.created_at))
                  .filter(models.CremationOC.tenant_id == tenant.id,
                          func.lower(func.coalesce(models.CremationOC.status, "")).notin_(plan_sales.NOT_A_SALE))
                  .scalar())
        if oldest is not None:
            o = oldest.astimezone(zone)
            first = min(max(first, (o.year, o.month)), last)
    used = (last[0] - first[0]) * 12 + last[1] - first[1] + 1
    data = plan_sales.sale_lines(db, plan_sales.month_start(zone, *first),
                                 plan_sales.month_start(zone, *plan_sales.shift_month(*last, 1)), tenant.id)

    plans = {p.id: p for p in db.query(models.Plan).filter(models.Plan.tenant_id == tenant.id).all()}
    lists = {pl.id: pl for pl in db.query(models.PriceList).filter(models.PriceList.tenant_id == tenant.id).all()}
    table = uses_price_table(tenant)

    active = sorted((p for p in plans.values() if p.is_active), key=lambda p: (p.group_name or "", p.sort_order or 0, p.name))
    head = {
        "months": months, "months_used": used, "period": plan_sales_month_names(first, last), "by_size": table,
        "orders": data["orders"], "without_plan": data["without_plan"],
        "units": sum(ln["qty"] for ln in data["lines"]),
        "targets": [{"value": "general", "name": "General", "status": "activa"}]
        + [{"value": str(pl.id), "name": pl.name, "status": price_lists.status_of(pl)}
           for pl in sorted(lists.values(), key=lambda x: x.name.lower())],
        "plans": [{"id": p.id, "name": p.name, "group": p.group_name} for p in active],
        "sold_table": _sold_table(data["lines"], plans, used),
    }
    if src.target:
        return {**head, **_retarget(db, tenant, src, data["lines"], plans, lists, used)}

    groups: dict[tuple, dict] = {}
    for ln in data["lines"]:
        by_size = table or ln["price_list_id"] is not None
        key = (ln["plan_id"], ln["price_list_id"], ln["tier_id"], ln["size"]) if by_size else (ln["plan_id"], None, None, None)
        g = groups.setdefault(key, {"name": ln["plan"], "units": 0, "sales": 0.0, "species": {}})
        g["units"] += ln["qty"]
        g["sales"] += ln["qty"] * ln["price"]
        g["species"][ln["species"]] = g["species"].get(ln["species"], 0) + ln["qty"]
    sold = {k[0] for k in groups}
    for p in plans.values():  # planes activos sin ventas: también se pueden simular
        if p.is_active and p.id not in sold:
            groups[(p.id, None, None, None)] = {"name": plan_sales.plan_label(p.name, p.group_name),
                                                "units": 0, "sales": 0.0, "species": {}}

    out = []
    for (plan_id, list_id, tier_id, size), g in groups.items():
        plan = plans.get(plan_id)
        charged = g["sales"] / g["units"] if g["units"] else None
        current = _current_price(plan, lists.get(list_id), list_id, tier_id, table)
        if current is None or (current <= 0 and charged):
            current = charged if charged is not None else float(getattr(plan, "price", 0) or 0)
        promo = lists[list_id].name if list_id in lists else None
        out.append({
            "key": f"{plan_id or 0}:{list_id or 0}:{tier_id or 0}:{size or ''}"[:120],
            "plan_key": f"p{plan_id or 0}",
            "name": g["name"][:160],
            "size": f"{size}{f' · {promo}' if promo else ''}"[:160] if size else None,
            "active": bool(plan and plan.is_active),
            "base_qty": round(g["units"] / used, 4),
            "base_price": round(charged, 2) if src.compare == "charged" and charged is not None else round(current),
            "price": round(current), "cost": round(float(plan.cost or 0)) if plan else 0,
            "charged_avg": round(charged) if charged is not None else None,
            "base_cost": round(float(plan.cost or 0)) if plan else 0,
            "species": g["species"],
        })
    return {**head, "lines": _sorted(out)}


def _charged(ln: dict) -> float:
    """Lo cobrado por cada plan de la línea, con su recargo por peso."""
    return ln["price"] + ln["surcharge"] / (ln["qty"] or 1)


def _range_key(size: str) -> tuple:
    """Rango vendido por sus kilos (el mismo rango con otro nombre es el mismo); ordena de menor a mayor."""
    rng = plan_sales.parse_range(size)
    if rng is None:
        return (1 if size != plan_sales.NO_SIZE else 2, 0.0, 0.0, size)
    return (0, rng[0], math.inf if rng[1] is None else rng[1], "")


def _sold_table(sales: list[dict], plans: dict, used: int) -> dict:
    labels: dict[tuple, str] = {}
    rows: dict = {}
    for ln in sales:
        k = _range_key(ln["size"])
        labels.setdefault(k, ln["size"])
        plan = plans.get(ln["plan_id"])
        row = rows.setdefault(ln["plan_id"] or 0, {"name": ln["plan"], "active": bool(plan and plan.is_active), "cells": {}})
        c = row["cells"].setdefault(k, [0, 0.0])
        c[0] += ln["qty"]
        c[1] += ln["qty"] * _charged(ln)
    cols = sorted(labels)
    ordered = sorted(rows.values(), key=lambda r: (-sum(c[0] for c in r["cells"].values()), r["name"]))
    return {"ranges": [labels[k] for k in cols], "rows": [
        {"name": r["name"], "active": r["active"], "cells": [
            {"units": round(r["cells"][k][0] / used, 4), "price": round(r["cells"][k][1] / r["cells"][k][0])}
            if k in r["cells"] else None for k in cols]} for r in ordered]}


def _sorted(out: list[dict]) -> list[dict]:
    totals: dict[str, float] = {}
    for r in out:
        totals[r["plan_key"]] = totals.get(r["plan_key"], 0) + r["base_qty"]
    return sorted(out, key=lambda r: (-totals[r["plan_key"]], r["name"], r["plan_key"], -r["base_qty"]))


GAP = 0.11  # «0 – 4» y «4,1 – 7» son contiguos: un solape menor que esto no cuenta


def tiers_for_range(tiers: list, rng: Optional[tuple]) -> list:
    """Tramos nuevos que cubre un rango vendido (min, max) en kg; peso exacto = uno solo."""
    if rng is None or not tiers:
        return []
    lo, hi = rng[0], math.inf if rng[1] is None else rng[1]
    if lo == hi:
        t = tier_for_weight(tiers, lo)
        return [t] if t else []
    found, start = [], tiers[0].min_weight or 0
    for t in tiers:
        end = math.inf if t.max_weight is None else t.max_weight
        low, high = max(lo, start), min(hi, end)
        found.append((math.inf if high == math.inf else high - low, t))
        start = end
    over = [t for size, t in found if size > GAP]
    if over:
        return over
    size, best = max(found, key=lambda x: x[0])
    return [best] if size > 0 else []


def _retarget(db: Session, tenant, src: SourceIn, sales: list[dict], plans: dict, lists: dict, used: int) -> dict:
    """Las mismas ventas con los rangos y precios de otra tabla. Una línea por plan de destino y
    tramo nuevo: hoy = lo que esas ventas valían (con su recargo por peso), simulado = la tabla."""
    price_list = None
    if src.target != "general":
        price_list = lists.get(int(src.target))
        if price_list is None:
            raise HTTPException(status_code=404, detail="Esa tabla de precios ya no existe")
    table = uses_price_table(tenant)
    tiers = get_weight_tiers(db, tenant.id, price_list.id if price_list else None)
    norm = lambda s: " ".join((s or "").lower().split())  # noqa: E731

    def in_group(p) -> bool:
        return src.group is None or (p.group_name or "") == src.group

    def destination(pid):
        chosen = plans.get(src.plan_map.get(str(pid)))
        if chosen is not None:
            return chosen
        plan = plans.get(pid)
        if plan is not None and not (plan.is_active and in_group(plan)):  # retirado o de otro grupo: el del mismo nombre
            same = [p for p in plans.values() if p.is_active and in_group(p) and norm(p.name) == norm(plan.name)]
            if len(same) == 1:
                return same[0]
        return plan

    def fits(plan, t) -> bool:
        return plan_fits_weight(plan.max_weight, t.min_weight or 0, None, plan.min_weight, t.max_weight)

    groups: dict[tuple, dict] = {}
    sold: dict[int, dict] = {}
    splits: dict[str, dict] = {}
    pairs: dict[tuple, dict] = {}
    precision = {"exact": 0.0, "split": 0.0, "unknown": 0.0}
    for ln in sales:
        qty, origin = ln["qty"], plans.get(ln["plan_id"])
        dest = destination(ln["plan_id"])
        s = sold.setdefault(ln["plan_id"] or 0, {"id": ln["plan_id"] or 0, "name": ln["plan"], "units": 0,
                                                 "to": dest.id if dest else None, "active": bool(origin and origin.is_active)})
        s["units"] += qty
        value = ln["price"]
        if src.compare == "today":
            current = _current_price(origin, lists.get(ln["price_list_id"]), ln["price_list_id"], ln["tier_id"], table)
            value = current if current else value
        value += ln["surcharge"] / (qty or 1)

        options = tiers_for_range(tiers, ln["range"])
        if len(options) > 1:
            lo, hi = ln["range"]
            code = f"{lo:g}-{'' if hi is None else f'{hi:g}'}"
            typed = src.splits.get(code) or {}
            pct = {t.id: max(0.0, typed.get(str(t.id), 0.0)) for t in options}
            if sum(pct.values()) <= 0:
                pct = {t.id: 100 / len(options) for t in options}
            scale = 100 / sum(pct.values())
            row = splits.setdefault(code, {"key": code, "from": ln["size"], "units": 0.0, "to": [
                {"tier_id": t.id, "label": plan_sales.tier_text(t), "pct": round(pct[t.id] * scale, 1)} for t in options]})
            row["units"] += qty / used
            allowed = [t for t in options if dest is None or fits(dest, t)] or options
            total = sum(pct[t.id] for t in allowed)
            parts = [(t, pct[t.id] / total if total else 1 / len(allowed)) for t in allowed]
        else:
            parts = [(options[0] if options else None, 1.0)]
        precision["split" if len(options) > 1 else "exact" if options else "unknown"] += qty

        for t, share in parts:
            if share <= 0:
                continue
            key = (dest.id if dest else 0, t.id if t else 0)
            g = groups.setdefault(key, {"plan": dest, "tier": t, "name": ln["plan"], "units": 0.0, "sales": 0.0,
                                        "cost": 0.0, "no_cost": False, "species": {}})
            n = qty * share
            rk = _range_key(ln["size"])
            pair = pairs.setdefault((ln["plan_id"] or 0, rk, key), {
                "name": ln["plan"], "size": ln["size"], "units": 0.0, "sales": 0.0, "line": f"{src.target}:{key[0]}:{key[1]}"})
            pair["units"] += n
            pair["sales"] += n * _charged(ln)
            cost = float(origin.cost or 0) if origin else 0.0
            g["units"] += n
            g["sales"] += n * value
            g["cost"] += n * cost
            g["no_cost"] = g["no_cost"] or cost <= 0
            g["species"][ln["species"]] = g["species"].get(ln["species"], 0) + n

    used_plans = {k[0] for k in groups} | {i for i, s in sold.items() if s["to"] != i}
    for p in plans.values():  # activos sin ventas: también se pueden simular
        if p.is_active and in_group(p) and p.id not in used_plans:
            groups[(p.id, 0)] = {"plan": p, "tier": None, "name": p.name, "units": 0.0, "sales": 0.0, "cost": 0.0,
                                 "no_cost": False, "species": {}}

    out = []
    for (pid, tid), g in groups.items():
        plan, t, units = g["plan"], g["tier"], g["units"]
        average = g["sales"] / units if units else None
        note = None
        if plan is None or (t is None and average is not None):
            price = average or 0.0  # sin tamaño o plan eliminado: no se puede saber, queda igual
            note = "no_size" if plan is not None else None
        elif price_list is not None or table:
            price = price_lists.plan_price(price_list, plan, t.id if t else None, True)
            if t is not None and str(t.id) not in price_lists.plan_weight_prices(price_list, plan):
                note = "base_price"
        else:
            price = float(plan.price or 0) + (float(t.price or 0) if t else 0.0)
        if plan is not None and t is not None and not fits(plan, t):
            note = "not_offered"
        plan_cost = round(float(plan.cost or 0)) if plan else 0
        out.append({
            "key": f"{src.target}:{pid}:{tid}", "plan_key": f"p{pid}",
            "name": (plan_sales.plan_label(plan.name, plan.group_name) if plan else g["name"])[:160],
            "size": (plan_sales.tier_text(t) if t else plan_sales.NO_SIZE if units else None),
            "active": bool(plan and plan.is_active), "note": note,
            "base_qty": round(units / used, 6),
            "base_price": round(average, 2) if average is not None else round(price),
            "charged_avg": None,
            "base_cost": 0 if g["no_cost"] else round(g["cost"] / units, 2) if units else plan_cost,
            "price": round(price), "cost": plan_cost, "species": g["species"],
        })
    notes = {r["key"]: r["note"] for r in out}
    ordered = sorted(pairs.items(), key=lambda x: (-sold[x[0][0]]["units"], x[1]["name"], x[0][1], x[0][2]))
    return {
        "lines": _sorted(out),
        "pairs": [{"name": p["name"], "size": p["size"], "units": round(p["units"] / used, 4),
                   "price": round(p["sales"] / p["units"]), "line": p["line"], "note": notes[p["line"]]} for _, p in ordered],
        "sold": sorted(sold.values(), key=lambda s: -s["units"]),
        "splits": [{**s, "units": round(s["units"], 2)} for s in sorted(splits.values(), key=lambda s: -s["units"])],
        "precision": {k: round(v, 2) for k, v in precision.items()},
    }


def price_table(db: Session, tenant, value: Optional[str] = None) -> dict:
    """Tabla de precios completa: planes activos × rangos. Sin `value` = la del catálogo de planes
    oficial; sin catálogo oficial, la del formulario; si no, la General.
    Celda: `cell` precio propio, `base` precio base del plan, `none` no se ofrece en ese peso."""
    from app.services import official_links
    if value is None:
        token = official_links._valid_token(db, tenant.id, official_links._config(tenant)["plans_token_id"], "plans")
        pl = (price_lists.effective_for_token(db, token) if token
              else price_lists.effective_for_form(db, tenant, official_links.official_form_preset(tenant)))
    elif value == "general":
        pl = None
    else:
        pl = db.query(models.PriceList).filter(models.PriceList.id == int(value), models.PriceList.tenant_id == tenant.id).first()
        if pl is None:
            raise HTTPException(status_code=404, detail="Esa tabla de precios ya no existe")
    by_plan = pl is not None or uses_price_table(tenant)
    tiers = get_weight_tiers(db, tenant.id, pl.id if pl else None)
    # Sin rangos: una sola columna con el precio del plan
    cols = [{"id": t.id, "label": t.label, "range": tier_range_text(t.min_weight, t.max_weight), "min": t.min_weight or 0,
             "max": t.max_weight, "surcharge": 0 if by_plan else float(t.price or 0)} for t in tiers] \
        or [{"id": 0, "label": None, "range": "Todos los pesos", "min": 0, "max": None, "surcharge": 0}]
    plans = (db.query(models.Plan).filter(models.Plan.tenant_id == tenant.id, models.Plan.is_active.is_(True)).limit(300).all())
    rows = []
    for p in sorted(plans, key=lambda p: (p.group_name or "", p.sort_order or 0, p.name)):
        own = price_lists.plan_weight_prices(pl, p) if by_plan else {}
        rows.append({"plan_id": p.id, "name": p.name[:160], "group": p.group_name, "cells": [
            {"price": round(float(own.get(str(c["id"]), p.price or 0)) + c["surcharge"]),
             "kind": "none" if not plan_fits_weight(p.max_weight, c["min"], None, p.min_weight, c["max"])
             else "base" if by_plan and str(c["id"]) not in own else "cell"} for c in cols]})
    return {"value": str(pl.id) if pl else "general", "name": pl.name if pl else "General",
            "at": datetime.now(pytz.utc).isoformat(), "surcharge": not by_plan, "tiers": cols, "rows": rows}


def _current_price(plan, price_list, list_id, tier_id, table: bool) -> Optional[float]:
    if plan is None or not plan.is_active:
        return None
    if list_id is not None:
        if tier_id is None or not price_lists.is_effective(price_list):
            return None
        return price_lists.plan_price(price_list, plan, tier_id, True)
    if table and tier_id is None:
        return None
    return plan_price_for_tier(plan, tier_id, table)


def plan_sales_month_names(first: tuple[int, int], last: tuple[int, int]) -> str:
    from app.services.tenant_monthly_orders import MONTH_NAMES
    a, b = (f"{MONTH_NAMES[m - 1]} {y}" for y, m in (first, last))
    return a if first == last else f"{a} – {b}"


# --- Simulación ---------------------------------------------------------------

def _pct(part: float, total: float) -> float:
    return round(100 * part / total, 1) if total else 0.0


def simulate(data: SimulationIn) -> dict:
    keys = [ln.key for ln in data.lines]
    if len(set(keys)) != len(keys):
        raise HTTPException(status_code=400, detail="Hay planes repetidos en la simulación")

    names = {ln.plan_key: ln.name for ln in data.lines}
    by_key = {ln.key: ln for ln in data.lines}
    out: dict[str, float] = {}  # unidades que dejan cada línea por un cambio de plan
    for part in data.parts:
        if part.line not in by_key:
            raise HTTPException(status_code=400, detail=f"El plan del que salen las familias hacia «{part.name}» ya no está en la simulación")
        out[part.line] = out.get(part.line, 0) + part.qty
    for k, qty in out.items():
        if qty > by_key[k].qty + 0.05:
            raise HTTPException(status_code=400, detail=(
                f"Salen {qty:g} familias de «{by_key[k].name}», pero solo hay {round(by_key[k].qty, 1):g} al mes"))
    own = {ln.key: max(0.0, ln.qty - out.get(ln.key, 0)) for ln in data.lines}
    available: dict[str, float] = {}
    for ln in data.lines:
        available[ln.plan_key] = available.get(ln.plan_key, 0) + own[ln.key]
    moved: dict[str, float] = {}
    for n in data.new_plans:
        if n.source is None:
            continue
        if n.source not in names:
            raise HTTPException(status_code=400, detail=f"El plan del que sale «{n.name}» ya no está en la simulación")
        moved[n.source] = moved.get(n.source, 0) + n.qty
    for k, qty in moved.items():
        if qty > available[k] + 0.05:  # la pantalla muestra 1 decimal
            raise HTTPException(status_code=400, detail=(
                f"Los planes nuevos toman {qty:g} de «{names[k]}», pero solo hay {round(available[k], 1):g} al mes"))

    # Líneas ya descontadas: (plan_key, nombre, unidades/precio/costo hoy y simulado, especies, tamaño)
    lines = []
    for ln in data.lines:
        left = max(0.0, 1 - moved.get(ln.plan_key, 0) / available[ln.plan_key]) if available[ln.plan_key] > 0 else 1.0
        lines.append((ln.plan_key, ln.name, False, ln.base_qty, ln.base_price, ln.base_cost,
                      own[ln.key] * left, ln.price, ln.cost, _mix([ln]), ln.size))
    for part in data.parts:
        ln = by_key[part.line]
        lines.append((part.plan_key, names.get(part.plan_key, part.name), False, 0.0, 0.0, 0.0,
                      part.qty, part.price, part.cost, _mix([ln]), ln.size))
    overall = _mix(data.lines)
    for i, n in enumerate(data.new_plans):
        mix = _mix([ln for ln in data.lines if ln.plan_key == n.source]) if n.source else {}
        lines.append((f"n{i}", n.name.strip() or "Plan nuevo", True, 0.0, 0.0, 0.0, n.qty, n.price, n.cost, mix or overall, "Planes nuevos"))

    before = sum(ln[6] for ln in lines)  # unidades simuladas antes del ajuste de demanda
    factor = 1 + data.demand_pct / 100
    empty = lambda: {"units": 0.0, "sales": 0.0, "cost": 0.0}  # noqa: E731
    total = {"base": empty(), "sim": empty()}
    plans: dict[str, dict] = {}
    species: dict[str, dict] = {}
    sizes: dict[str, dict] = {}
    missing = {"base": set(), "sim": set()}
    for key, name, is_new, bq, bp, bc, sq, sp, sc, mix, size in lines:
        row = plans.setdefault(key, {"key": key, "name": name, "is_new": is_new, "base": empty(), "sim": empty()})
        for side, qty, price, cost in (("base", bq, bp, bc), ("sim", sq * factor, sp, sc)):
            by_size = sizes.setdefault(size or "Sin rango", {"label": size or "Sin rango", "base": empty(), "sim": empty()})
            for bucket in (row[side], total[side], by_size[side]):
                bucket["units"] += qty
                bucket["sales"] += qty * price
                bucket["cost"] += qty * cost
            if qty > EPS and cost <= 0:
                missing[side].add(name)
            for label, share in (mix or overall or {"Sin especie": 1.0}).items():
                s = species.setdefault(label, {"label": label, "base": empty(), "sim": empty()})[side]
                s["units"] += qty * share
                s["sales"] += qty * price * share

    has_margin = not (missing["base"] or missing["sim"])
    return {
        "totals": {side: _side(total[side], total[side], has_margin) for side in ("base", "sim")},
        "plans": sorted(({**p, "base": _side(p["base"], total["base"], has_margin),
                          "sim": _side(p["sim"], total["sim"], has_margin)} for p in plans.values()
                         if p["base"]["units"] > EPS or p["sim"]["units"] > EPS),
                        key=lambda p: (-p["sim"]["sales"], -p["base"]["sales"], p["name"])),
        "species": _table(species, total),
        "sizes": _table(sizes, total) if any(ln.size for ln in data.lines) else [],
        "missing_cost": sorted(missing["base"] | missing["sim"]),
        "breakeven": _breakeven(total, before, has_margin),
        "demand_pct": data.demand_pct,
    }


def _table(rows: dict[str, dict], total: dict) -> list[dict]:
    return sorted(({"label": s["label"], "base": _side(s["base"], total["base"], False),
                    "sim": _side(s["sim"], total["sim"], False)} for s in rows.values()
                   if s["base"]["units"] > EPS or s["sim"]["units"] > EPS),
                  key=lambda s: (-s["sim"]["sales"], s["label"]))


def _mix(lines) -> dict[str, float]:
    """Reparto por especie (suma 1), ponderado por lo vendido."""
    acc: dict[str, float] = {}
    for ln in lines:
        for label, n in ln.species.items():
            if n > 0:
                acc[label[:60]] = acc.get(label[:60], 0) + n
    s = sum(acc.values())
    return {k: v / s for k, v in acc.items()} if s else {}


def _side(b: dict, total: dict, has_margin: bool) -> dict:
    margin = b["sales"] - b["cost"]
    return {
        "units": round(b["units"], 2), "sales": round(b["sales"]),
        "avg_price": round(b["sales"] / b["units"]) if b["units"] > EPS else 0,
        "pct_units": _pct(b["units"], total["units"]), "pct_sales": _pct(b["sales"], total["sales"]),
        "margin": round(margin) if has_margin else None,
        "margin_pct": _pct(margin, b["sales"]) if has_margin else None,
    }


def _breakeven(total: dict, units: float, has_margin: bool) -> Optional[dict]:
    """Planes al mes que hay que vender con la mezcla simulada para igualar lo de hoy
    (en ganancia si hay costos; si no, en ventas)."""
    base, sim = total["base"], total["sim"]
    if sim["units"] <= EPS:
        return None
    minus = 1 if has_margin else 0
    target = base["sales"] - minus * base["cost"]
    per_unit = (sim["sales"] - minus * sim["cost"]) / sim["units"]
    if target <= 0 or per_unit <= 0:
        return None
    needed = target / per_unit
    return {"metric": "margin" if has_margin else "sales", "units": math.ceil(needed * 10 - EPS) / 10,
            "simulated_units": round(units, 2), "loss_pct": round(100 * (1 - needed / units), 1)}
