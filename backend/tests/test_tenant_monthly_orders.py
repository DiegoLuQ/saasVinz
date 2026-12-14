"""Uso y Cuotas (Admin → Crematorios): órdenes por mes frente al límite del plan de ese mes.
Antes la cuota comparaba el total histórico con el límite MENSUAL (99/80 al empezar otro mes)."""
import uuid
from datetime import timedelta

from app import models
from app.services.tenant_monthly_orders import _shift, month_start
from app.utils import tz
from app.utils.limit_checker import LimitChecker

URL = "/api/internal/creator/tenants/crematorio-a/orders-by-month"


def _order(client, h, tag, status="pendiente"):
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"Kira {tag}", "species": "Canino", "customer_id": c["id"]}).json()
    r = client.post("/api/internal/cremations", headers=h, json={"pet_id": p["id"], "status": status})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def test_ordenes_por_mes(client, auth, db, world):
    assert client.get(URL, headers=auth("a")).status_code in (401, 403)
    h = auth("creator")
    before = client.get(URL, headers=h).json()
    now_row = before["this_month"]
    assert now_row["current"] and before["months"][0] == now_row

    tag = uuid.uuid4().hex[:6]
    ids = [_order(client, auth("a"), tag), _order(client, auth("a"), tag + "e", status="entregado"),
           _order(client, auth("a"), tag + "c", status="cancelado")]
    # Una orden del mes pasado no cuenta en el mes en curso
    old = _order(client, auth("a"), tag + "old")
    last_month = _shift(month_start(tz.get_now()), -1) + timedelta(days=3)
    db.query(models.Cremation).filter(models.Cremation.id == old).update({"created_at": last_month})
    t = db.query(models.Tenant).get(world["tenant_a"])
    created = t.created_at
    t.created_at = last_month - timedelta(days=40)  # que se listen meses anteriores
    db.commit()
    try:
        r = client.get(URL, headers=h).json()
        cur = r["this_month"]
        assert cur["orders"] == now_row["orders"] + 3  # canceladas también cuentan (igual que el bloqueo)
        assert cur["delivered"] == now_row["delivered"] + 1 and cur["cancelled"] == now_row["cancelled"] + 1
        assert cur["orders"] == LimitChecker.get_usage(db, world["tenant_a"], "orders")
        prev = r["months"][1]
        assert prev["month"] == f"{last_month.year:04d}-{last_month.month:02d}" and prev["orders"] >= 1
        assert cur["plan"] and (cur["limit"] is None or cur["pct"] == round(cur["orders"] * 100 / cur["limit"], 1))
        assert r["total"] == sum(m["orders"] for m in r["months"])
    finally:
        t = db.query(models.Tenant).get(world["tenant_a"])
        t.created_at = created
        db.commit()
        for i in [*ids, old]:
            client.delete(f"/api/internal/cremations/{i}?scope=order", headers=auth("a"))


def test_ordenes_por_mes_y_especie(client, auth, db, world):
    url = f"/api/internal/creator/catalog-funnel/tenant/{world['tenant_a']}/monthly"
    assert client.get(url, headers=auth("a")).status_code in (401, 403)
    h = auth("creator")
    before = client.get(url, headers=h).json()
    cur = before["months"][0]["month"]
    tag = uuid.uuid4().hex[:6]
    ha = auth("a")
    ids = []
    for name, species, status in ((f"Gato {tag}", "  felino ", "pendiente"), (f"Toby {tag}", "Felino", "entregado"),
                                  (f"Nube {tag}", "Felino", "cancelado")):
        c = client.post("/api/internal/customers", headers=ha, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
        p = client.post("/api/internal/pets", headers=ha, json={"name": name, "species": species, "customer_id": c["id"]}).json()
        ids.append(client.post("/api/internal/cremations", headers=ha, json={"pet_id": p["id"], "status": status}).json()["id"])
    try:
        r = client.get(url, headers=h).json()
        assert r["months"][0]["month"] == cur
        prev = before["by_month"].get(cur, {}).get("Felino", 0)
        assert r["by_month"][cur]["Felino"] == prev + 2  # la cancelada no cuenta; «  felino » = «Felino»
        assert any(s["label"] == "Felino" for s in r["species"])
        assert sum(s["count"] for s in r["species"]) == sum(sum(v.values()) for v in r["by_month"].values())
    finally:
        for i in ids:
            client.delete(f"/api/internal/cremations/{i}?scope=order", headers=ha)
