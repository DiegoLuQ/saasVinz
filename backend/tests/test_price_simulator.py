"""Simulador de precios del crematorio e informe «Planes vendidos por mes» del SuperAdmin."""
import uuid
from datetime import datetime

import pytest
import pytz

from app import models
from app.services import plan_sales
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
