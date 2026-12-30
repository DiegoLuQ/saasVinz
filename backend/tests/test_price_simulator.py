"""Simulador de precios del crematorio e informe «Planes vendidos por mes» del SuperAdmin."""
import uuid
from datetime import datetime

import pytest
import pytz

from app import models
from app.services import plan_sales
from app.services.price_simulator import tiers_for_range
from tests.test_plan_weight_prices import _modo, tabla  # noqa: F401  (fixture)

BASE = "/api/internal/price-simulator"
CL = pytz.timezone("America/Santiago")


def _line(key="a", **kw):
    return {"key": key, "plan_key": f"p{key}", "name": f"Plan {key}", "base_qty": 10, "base_price": 100_000, "base_cost": 40_000,
            "qty": 10, "price": 100_000, "cost": 40_000, "species": {"Perro": 3, "Gato": 1}, **kw}


def _run(client, h, **body):
    r = client.post(f"{BASE}/simulate", headers=h, json={"lines": [_line()], **body})
    assert r.status_code == 200, r.text
    return r.json()


def _prev_month(n=1):
    now = datetime.now(CL)
    return plan_sales.shift_month(now.year, now.month, -n)


def _order(client, db, h, plan_id, price, species, when, status="pendiente", weight=None):
    c = client.post("/api/internal/customers", headers=h, json={"name": "Fam Sim", "phone": "912345678"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": "Toby", "species": species, "customer_id": c["id"]}).json()
    r = client.post("/api/internal/cremations", headers=h, json={
        "pet_id": p["id"], "status": status, "weight": weight,
        "planes": [{"plan_id": plan_id, "cantidad": 1, "precio_venta": price, "precio_costo": 0}]})
    assert r.status_code in (200, 201), r.text
    db.get(models.CremationOC, r.json()["id"]).created_at = when
    db.commit()
    return r.json()["id"]


@pytest.fixture
def ventas(client, db, tabla):  # noqa: F811
    """3 órdenes del plan el mes anterior (2 perros, 1 gato) + 1 cancelada."""
    _modo(db, tabla["tid"], "surcharge")
    y, m = _prev_month()
    when = CL.localize(datetime(y, m, 15, 12))
    h, tag = tabla["h"], uuid.uuid4().hex[:6]
    dog, cat = f"Perro{tag}".title(), f"Gato{tag}".title()
    ids = [_order(client, db, h, tabla["plan_id"], price, sp, when, st)
           for price, sp, st in ((80000, dog, "pendiente"), (80000, dog, "entregado"), (95000, cat, "pendiente"),
                                 (80000, dog, "cancelado"))]
    yield {**tabla, "dog": dog, "cat": cat, "month": f"{y}-{m:02d}", "when": when, "ids": ids}
    for i in ids:
        client.delete(f"/api/internal/cremations/{i}", headers=h)


def test_sin_cambios_no_hay_diferencia(client, auth):
    r = _run(client, auth("a"))
    assert r["totals"]["base"] == r["totals"]["sim"]
    assert r["totals"]["sim"]["sales"] == 1_000_000 and r["totals"]["sim"]["margin"] == 600_000
    assert r["breakeven"]["loss_pct"] == 0


def test_subir_precio_participacion_y_equilibrio(client, auth):
    r = _run(client, auth("a"), lines=[_line(price=120_000), _line("b", base_price=50_000, price=50_000)])
    assert r["totals"]["base"]["sales"] == 1_500_000 and r["totals"]["sim"]["sales"] == 1_700_000
    a = next(p for p in r["plans"] if p["key"] == "pa")
    assert a["base"]["pct_sales"] == 66.7 and a["sim"]["pct_sales"] == 70.6 and a["sim"]["pct_units"] == 50
    # ganancia hoy 700.000; simulada 900.000 en 20 planes = 45.000 c/u → bastan 15,6
    assert r["breakeven"] == {"metric": "margin", "units": 15.6, "simulated_units": 20, "loss_pct": 22.2}
    # Perder 10 % de las órdenes no cambia el punto de equilibrio
    d = _run(client, auth("a"), lines=[_line(price=120_000), _line("b", base_price=50_000, price=50_000)], demand_pct=-10)
    assert d["totals"]["sim"]["units"] == 18 and d["totals"]["sim"]["sales"] == 1_530_000
    assert d["breakeven"] == r["breakeven"]


def test_plan_nuevo_sale_de_otro(client, auth):
    h = auth("a")
    r = _run(client, h, new_plans=[{"name": "Premium", "price": 200_000, "cost": 50_000, "qty": 4, "source": "pa"}])
    assert r["totals"]["sim"]["units"] == 10 and r["totals"]["sim"]["sales"] == 6 * 100_000 + 4 * 200_000
    new = next(p for p in r["plans"] if p["is_new"])
    assert new["sim"]["pct_units"] == 40 and new["base"]["units"] == 0
    assert next(s for s in r["species"] if s["label"] == "Perro")["sim"]["units"] == 7.5
    # Sin origen = demanda nueva
    assert _run(client, h, new_plans=[{"name": "X", "price": 1, "cost": 1, "qty": 4}])["totals"]["sim"]["units"] == 14
    # No puede tomar más de lo que hay, ni de un plan que no está
    for bad in ({"qty": 11, "source": "pa"}, {"qty": 1, "source": "pz"}):
        assert client.post(f"{BASE}/simulate", headers=h, json={
            "lines": [_line()], "new_plans": [{"name": "X", "price": 1, **bad}]}).status_code == 400


def test_familias_que_cambian_de_plan(client, auth):
    h = auth("a")
    lines = [_line(size="5 – 15 kg"), _line("b", base_price=50_000, price=50_000, base_qty=2, qty=2, size="0 – 5 kg", species={"Gato": 1})]
    part = {"line": "a", "plan_key": "pb", "name": "Plan b", "qty": 4, "price": 60_000, "cost": 20_000}
    move = {"source": "pa", "to": "pb", "qty": 4}
    r = _run(client, h, lines=lines, moves=[move], parts=[part])
    plans = {p["key"]: p["sim"] for p in r["plans"]}
    assert (plans["pa"]["units"], plans["pb"]["units"]) == (6, 6)
    assert plans["pb"]["sales"] == 2 * 50_000 + 4 * 60_000 and r["totals"]["sim"]["units"] == r["totals"]["base"]["units"] == 12
    assert r["totals"]["sim"]["margin"] == 6 * 60_000 + 2 * 10_000 + 4 * 40_000
    # Conservan su peso y su especie
    assert {s["label"]: s["sim"]["units"] for s in r["sizes"]} == {"5 – 15 kg": 10, "0 – 5 kg": 2}
    assert {s["label"]: s["sim"]["units"] for s in r["species"]} == {"Perro": 7.5, "Gato": 4.5}
    # Un plan nuevo solo puede tomar de las que quedan; no salen más de las que hay
    for bad in ({"parts": [{**part, "qty": 11}]}, {"parts": [{**part, "line": "z"}]},
                {"parts": [part], "new_plans": [{"name": "X", "price": 1, "qty": 7, "source": "pa"}]}):
        assert client.post(f"{BASE}/simulate", headers=h, json={"lines": lines, **bad}).status_code == 400
    s = client.post(f"{BASE}/scenarios", headers=h, json={"name": "Cambios", "config": {"lines": lines, "moves": [move], "parts": [part], "volumes": [55]}})
    assert s.status_code == 200 and s.json()["config"]["moves"] == [move] and s.json()["config"]["volumes"] == [55]
    client.delete(f"{BASE}/scenarios/{s.json()['id']}", headers=h)


def test_sin_costo_no_inventa_ganancia(client, auth):
    r = _run(client, auth("a"), lines=[_line(), _line("b", base_cost=0, cost=0)])
    assert r["totals"]["sim"]["margin"] is None and r["missing_cost"] == ["Plan b"]
    assert r["breakeven"]["metric"] == "sales"
    # Un plan sin cantidad no exige costo
    assert _run(client, auth("a"), lines=[_line(), _line("b", base_qty=0, qty=0, cost=0, base_cost=0)])["missing_cost"] == []


def test_mes_base_real(client, db, ventas):
    h = ventas["h"]
    r = client.get(f"{BASE}/baseline", headers=h, params={"months": 1})
    assert r.status_code == 200, r.text
    row = next(x for x in r.json()["lines"] if x["plan_key"] == f"p{ventas['plan_id']}")
    assert row["base_qty"] == 3 and row["charged_avg"] == 85000 and row["size"] is None
    assert row["base_price"] == round(db.get(models.Plan, ventas["plan_id"]).price)  # el vigente
    assert row["species"] == {ventas["dog"]: 2, ventas["cat"]: 1}
    assert client.get(f"{BASE}/baseline", headers=h, params={"months": 5}).status_code == 400


def test_mes_base_por_tamano_en_modo_tabla(client, db, ventas):
    h, t = ventas["h"], ventas["tiers"]
    _modo(db, ventas["tid"], "table")
    db.get(models.Plan, ventas["plan_id"]).weight_prices = {str(t[0]): 70000}
    db.commit()
    ventas["ids"].append(_order(client, db, h, ventas["plan_id"], 66000, "Perro", ventas["when"], weight=3))
    lines = [x for x in client.get(f"{BASE}/baseline", headers=h, params={"months": 1}).json()["lines"]
             if x["plan_key"] == f"p{ventas['plan_id']}"]
    sized = next(x for x in lines if x["charged_avg"] == 66000)
    assert sized["base_price"] == 70000 and sized["base_qty"] == 1 and "kg" in sized["size"]
    # Sin tamaño conocido: el promedio cobrado
    assert next(x for x in lines if x is not sized)["base_price"] == 85000


def test_rango_vendido_a_rangos_nuevos():
    T = lambda i, lo, hi: models.WeightPricing(id=i, min_weight=lo, max_weight=hi)  # noqa: E731
    new = [T(1, 0, 0.9), T(2, 1, 5), T(3, 5.1, 10), T(4, 10.1, 15), T(5, 15.1, None)]
    ids = lambda lo, hi: [t.id for t in tiers_for_range(new, (lo, hi))]  # noqa: E731
    assert ids(5, 15) == [3, 4] and ids(1, 5) == [2] and ids(0, 1) == [1] and ids(45, None) == [5]
    assert ids(10, None) == [4, 5] and ids(0.5, 0.5) == [1] and ids(5, 5) == [2] and ids(0.95, 0.95) == [2]
    assert tiers_for_range(new, None) == [] and tiers_for_range(new[:2], (20, 30)) == []
    assert plan_sales.parse_range("Pequeño (4,1 – 7 kg)") == (4.1, 7) and plan_sales.parse_range("Desde 45 kg") == (45, None)
    assert plan_sales.parse_range("Gigante (45+ kg)") == (45, None) and plan_sales.parse_range("6,5 kg") == (6.5, 6.5)
    assert plan_sales.parse_range("Grande") is None


@pytest.fixture
def nueva(client, db, ventas):
    """Tabla nueva: 0–2, 2,1–10 y desde 10,1 kg, con precio en los dos primeros rangos."""
    h, pid = ventas["h"], ventas["plan_id"]
    r = client.post("/api/internal/price-lists", headers=h, json={
        "name": f"Nueva {uuid.uuid4().hex[:5]}",
        "tiers": [{"label": "A", "min_weight": 0, "max_weight": 2}, {"label": "B", "min_weight": 2.1, "max_weight": 10},
                  {"label": "C", "min_weight": 10.1, "max_weight": None}],
        "plan_prices": {str(pid): [50000, 90000, None]}})
    assert r.status_code == 200, r.text
    yield {**ventas, "list": r.json(), "nt": [t["id"] for t in r.json()["tiers"]]}
    db.rollback()
    assert client.delete(f"/api/internal/price-lists/{r.json()['id']}", headers=h).status_code == 204


def _target(client, x, **kw):
    r = client.post(f"{BASE}/baseline", headers=x["h"], json={"months": 1, "compare": "charged", "target": str(x["list"]["id"]), **kw})
    assert r.status_code == 200, r.text
    data = r.json()
    return data, {ln["size"]: ln for ln in data["lines"] if ln["plan_key"] == f"p{x['plan_id']}"}


def test_simular_con_otra_tabla(client, db, nueva):
    h, pid = nueva["h"], nueva["plan_id"]
    # Con kg (exacto), con rango de la General 0 – 4 kg (se reparte) y las 3 sin tamaño de `ventas`
    nueva["ids"].append(_order(client, db, h, pid, 66000, "Perro", nueva["when"], weight=3))
    oid = _order(client, db, h, pid, 70000, "Gato", nueva["when"])
    nueva["ids"].append(oid)
    db.get(models.CremationOC, oid).pet.size = "Chico (0 – 4 kg)"
    db.get(models.CremationOC, oid).financial.weight_price = 6000  # recargo: parte de lo cobrado
    db.commit()

    data, rows = _target(client, nueva)
    a, b, none = rows["A (0 – 2 kg)"], rows["B (2,1 – 10 kg)"], rows[plan_sales.NO_SIZE]
    assert (a["base_qty"], a["price"], a["base_price"]) == (0.5, 50000, 76000)
    assert (b["base_qty"], b["price"]) == (1.5, 90000) and b["base_price"] == round((66000 + 38000) / 1.5, 2)
    assert none["base_qty"] == 3 and none["price"] == none["base_price"] == 85000 and none["note"] == "no_size"
    sp = next(s for s in data["splits"] if s["key"] == "0-4")
    assert [(t["tier_id"], t["pct"]) for t in sp["to"]] == [(nueva["nt"][0], 50), (nueva["nt"][1], 50)]
    assert sum(ln["base_qty"] for ln in data["lines"]) == data["units"]  # no se pierde ninguna venta

    # Reparto corregido a mano
    _, rows = _target(client, nueva, splits={"0-4": {str(nueva["nt"][0]): 0, str(nueva["nt"][1]): 100}})
    assert "A (0 – 2 kg)" not in rows and rows["B (2,1 – 10 kg)"]["base_qty"] == 2

    # Plan que no se ofrece bajo 2 kg: ese rango no recibe ventas repartidas
    db.get(models.Plan, pid).min_weight = 2
    db.commit()
    try:
        _, rows = _target(client, nueva)
        assert "A (0 – 2 kg)" not in rows and rows["B (2,1 – 10 kg)"]["base_qty"] == 2
    finally:
        db.get(models.Plan, pid).min_weight = None
        db.commit()


def test_pasar_ventas_a_otro_plan(client, db, nueva):
    h, pid = nueva["h"], nueva["plan_id"]
    r = client.post(f"/api/internal/plans/{pid}/copy", headers=h)
    assert r.status_code in (200, 201), r.text
    new = r.json()["id"]
    try:
        data, rows = _target(client, nueva, plan_map={str(pid): new})
        assert not rows  # el plan antiguo no queda ni como fila en cero
        moved = [ln for ln in data["lines"] if ln["plan_key"] == f"p{new}"]
        assert sum(ln["base_qty"] for ln in moved) == 3
        assert next(s for s in data["sold"] if s["id"] == pid)["to"] == new
    finally:
        client.delete(f"/api/internal/plans/{new}", headers=h)


def test_lo_vendido_contra_un_grupo_de_planes(client, db, nueva):
    h, pid = nueva["h"], nueva["plan_id"]
    oid = _order(client, db, h, pid, 70000, "Gato", nueva["when"])
    nueva["ids"].append(oid)
    db.get(models.CremationOC, oid).pet.size = "Chico (0 – 4 kg)"
    db.get(models.CremationOC, oid).financial.weight_price = 6000
    new = client.post(f"/api/internal/plans/{pid}/copy", headers=h).json()["id"]
    plan, group = db.get(models.Plan, new), f"V2 {uuid.uuid4().hex[:5]}"
    plan.name, plan.group_name, plan.is_active = db.get(models.Plan, pid).name, group, True
    db.commit()
    try:
        data, rows = _target(client, nueva, group=group)
        # Mismo nombre en el grupo elegido: pasa solo, y el grupo deja fuera a los demás planes
        assert not rows and {ln["plan_key"] for ln in data["lines"] if not ln["base_qty"]} == set()
        assert next(s for s in data["sold"] if s["id"] == pid)["to"] == new
        # Lo vendido: rangos de entonces, con el recargo; sin tamaño al final
        t = data["sold_table"]
        row = next(r for r in t["rows"] if r["name"] == next(s["name"] for s in data["sold"] if s["id"] == pid))
        i = next(n for n, r in enumerate(t["ranges"]) if plan_sales.parse_range(r) == (0, 4))
        assert row["cells"][i] == {"units": 1, "price": 76000}
        assert t["ranges"][-1] == plan_sales.NO_SIZE and row["cells"][-1] == {"units": 3, "price": 85000}
        # Antes y ahora: una fila por cada rango nuevo, y apunta a una línea que existe
        pairs = [p for p in data["pairs"] if p["name"] == row["name"]]
        assert [(p["units"], p["price"], p["note"]) for p in pairs] == [(0.5, 76000, None), (0.5, 76000, None), (3, 85000, "no_size")]
        assert {p["line"] for p in data["pairs"]} <= {ln["key"] for ln in data["lines"]}
        # Se guarda con la simulación
        table = client.get(f"{BASE}/price-table", headers=h, params={"value": "general"}).json()
        s = client.post(f"{BASE}/scenarios", headers=h, json={"name": "Vendido", "config": {
            "lines": [_line()], "group": group, "tables": {"current": table, "next": table, "sold": t, "pairs": data["pairs"], "view": "sold"}}})
        assert s.status_code == 200, s.text
        cfg = s.json()["config"]
        assert cfg["group"] == group and cfg["tables"]["view"] == "sold" and cfg["tables"]["sold"] == t and cfg["tables"]["pairs"] == data["pairs"]
        client.delete(f"{BASE}/scenarios/{s.json()['id']}", headers=h)
    finally:
        client.delete(f"/api/internal/plans/{new}", headers=h)


def test_tabla_ajena_o_inexistente(client, auth, nueva):
    body = {"months": 1, "target": str(nueva["list"]["id"])}
    assert client.post(f"{BASE}/baseline", headers=auth("b"), json=body).status_code in (403, 404)
    assert client.post(f"{BASE}/baseline", headers=nueva["h"], json={**body, "target": "999999"}).status_code == 404
    assert client.post(f"{BASE}/baseline", headers=nueva["h"], json={**body, "target": "x"}).status_code == 422


def test_tabla_de_precios(client, db, nueva):
    h, pid = nueva["h"], nueva["plan_id"]
    url = f"{BASE}/price-table"
    plan = db.get(models.Plan, pid)
    base = round(plan.price)

    def row(value=None):
        r = client.get(url, headers=h, params={"value": value} if value else {})
        assert r.status_code == 200, r.text
        return r.json(), next(x for x in r.json()["rows"] if x["plan_id"] == pid)["cells"]
    t, cells = row(str(nueva["list"]["id"]))
    assert [c["range"] for c in t["tiers"]] == ["0 – 2 kg", "2,1 – 10 kg", "Desde 10,1 kg"]
    assert cells == [{"price": 50000, "kind": "cell"}, {"price": 90000, "kind": "cell"}, {"price": base, "kind": "base"}]
    # General con recargo por peso: precio del plan + recargo
    t, cells = row("general")
    assert t["surcharge"] and [c["price"] for c in cells] == [round(base + x["surcharge"]) for x in t["tiers"]]
    plan.max_weight = 2
    db.commit()
    try:
        assert [c["kind"] for c in row(str(nueva["list"]["id"]))[1]] == ["cell", "none", "none"]
    finally:
        plan.max_weight = None
        db.commit()

    # Sin elegir: la del catálogo de planes oficial
    tenant = db.get(models.Tenant, nueva["tid"])
    before = tenant.official_links
    link = client.post("/api/internal/catalog/links", headers=h, json={"catalog_type": "plans", "name": "sim-oficial", "price_list_id": nueva["list"]["id"]})
    assert link.status_code == 201, link.text
    try:
        tenant.official_links = {"plans_token_id": link.json()["id"]}
        db.commit()
        current, _ = row()
        assert current["value"] == str(nueva["list"]["id"])
    finally:
        tenant.official_links = before
        db.commit()
        client.delete(f"/api/internal/catalog/links/{link.json()['id']}", headers=h)
    assert client.get(url, headers=h, params={"value": "999999"}).status_code == 404

    # Se guardan con la simulación
    cfg = {"lines": [_line()], "tables": {"current": current, "next": current}, "notes": ["Nota"]}
    s = client.post(f"{BASE}/scenarios", headers=h, json={"name": "Con tablas", "config": cfg})
    assert s.status_code == 200, s.text
    saved = client.get(f"{BASE}/scenarios/{s.json()['id']}", headers=h).json()["config"]
    assert saved["tables"]["current"]["rows"] == current["rows"] and saved["notes"] == ["Nota"]
    client.delete(f"{BASE}/scenarios/{s.json()['id']}", headers=h)


def test_resultado_por_rango(client, auth):
    r = _run(client, auth("a"), lines=[_line(size="0 – 5 kg", price=120_000), _line("b", size="0 – 5 kg"), _line("c", size="5 – 9 kg")])
    assert [(s["label"], s["base"]["units"], s["sim"]["sales"]) for s in r["sizes"]] == [("0 – 5 kg", 20, 2_200_000), ("5 – 9 kg", 10, 1_000_000)]
    assert _run(client, auth("a"))["sizes"] == []


def test_informe_mensual_superadmin(client, auth, ventas):
    url = "/api/internal/creator/catalog-funnel/plan-sales"
    p = {"month": ventas["month"], "tenant_id": ventas["tid"]}
    r = client.get(url, headers=auth("creator"), params=p)
    assert r.status_code == 200, r.text
    rows = {x["species"]: x for x in r.json()["rows"] if x["plan_id"] == ventas["plan_id"]}
    assert rows[ventas["dog"]]["units"] == 2 and rows[ventas["dog"]]["sales"] == 160000
    assert rows[ventas["cat"]]["month"] == ventas["month"]
    allt = client.get(url, headers=auth("creator"), params={"month": ventas["month"], "months": 3}).json()
    assert any(x["species"] == ventas["dog"] and x["tenant"] for x in allt["rows"])
    assert client.get(url, headers=auth("a"), params=p).status_code == 403
    assert client.get(url, headers=auth("creator"), params={"month": "2026-13"}).status_code == 422


def test_detalle_de_planes_vendidos(client, auth, db, ventas):
    """CSV: una fila por plan vendido, con el descuento de la orden y su costo."""
    from app import models
    url = "/api/internal/creator/catalog-funnel/plan-sales"
    p = {"month": ventas["month"], "tenant_id": ventas["tid"]}
    get = lambda: [r for r in client.get(f"{url}/detail", headers=auth("creator"), params=p).json() if r["species"] == ventas["dog"]]
    rows = get()
    assert sum(r["qty"] for r in rows) == 2 and sum(r["total"] for r in rows) == 160000
    assert all(r["discount"] == 0 and r["tenant"] and len(r["date"]) == 10 for r in rows)
    order = db.query(models.CremationOC).filter_by(tenant_id=ventas["tid"], oc_number=rows[0]["order"]).one()
    order.financial.agreement_terms, order.financial.discount = {"plans_pct": 10}, 50
    order.planes[0].precio_costo = 30000
    db.commit()
    row = next(r for r in get() if r["order"] == rows[0]["order"])
    gross = row["qty"] * row["price"]
    assert (row["discount"], row["total"], row["cost"]) == (round(gross * 0.55), gross - round(gross * 0.55), 30000)
    assert client.get(f"{url}/detail", headers=auth("a"), params=p).status_code == 403


def test_escenarios_guardados_y_aislados(client, auth):
    h = auth("a")
    body = {"name": "  Alza   enero ", "config": {"lines": [_line(price=110_000)], "period": "nov"}}
    r = client.post(f"{BASE}/scenarios", headers=h, json=body)
    assert r.status_code == 200, r.text
    sid = r.json()["id"]
    assert r.json()["name"] == "Alza enero" and r.json()["result"]["totals"]["sim"]["sales"] == 1_100_000
    assert any(s["id"] == sid for s in client.get(f"{BASE}/scenarios", headers=h).json()["items"])
    body["config"]["lines"][0]["price"] = 130_000
    assert client.put(f"{BASE}/scenarios/{sid}", headers=h, json=body).json()["result"]["totals"]["sim"]["sales"] == 1_300_000
    other = auth("b")
    assert client.get(f"{BASE}/scenarios/{sid}", headers=other).status_code == 404
    assert client.delete(f"{BASE}/scenarios/{sid}", headers=other).status_code == 404
    assert client.post(f"{BASE}/scenarios", headers=h, json={**body, "name": "  "}).status_code == 422
    assert client.delete(f"{BASE}/scenarios/{sid}", headers=h).status_code == 200
    assert client.get(f"{BASE}/scenarios/{sid}", headers=h).status_code == 404


def test_solo_pro_y_ultra(client, auth):
    assert client.get(f"{BASE}/baseline", headers=auth("free")).status_code == 403
