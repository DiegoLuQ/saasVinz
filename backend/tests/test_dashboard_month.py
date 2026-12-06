"""Dashboard: tarjetas del mes (órdenes, clientes, entregadas) con el mes anterior completo."""
from datetime import timedelta
import uuid

from app import models
from app.utils import tz


def _stats(client, h):
    return client.get("/api/internal/dashboard/summary", headers=h).json()["stats"]


def test_mes_actual_y_mes_anterior(client, auth, db, world):
    h = auth("b")
    before = _stats(client, h)
    tag = uuid.uuid4().hex[:6]
    cust = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    pid = client.post("/api/internal/pets", headers=h, json={"name": f"Kira {tag}", "species": "Canino", "customer_id": cust["id"]}).json()["id"]
    this_month = client.post("/api/internal/cremations", headers=h, json={"pet_id": pid, "status": "pendiente"}).json()["id"]
    cancelled = client.post("/api/internal/cremations", headers=h, json={"pet_id": pid, "status": "pendiente"}).json()["id"]
    last_month = client.post("/api/internal/cremations", headers=h, json={"pet_id": pid, "status": "pendiente"}).json()["id"]
    assert client.patch(f"/api/internal/cremations/{cancelled}", headers=h, json={"status": "cancelado"}).status_code == 200

    now = tz.get_now()
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    db.get(models.Cremation, last_month).created_at = month_start - timedelta(days=3)  # día 27-28 del mes anterior
    db.commit()

    after = _stats(client, h)
    assert after["orders_this_month"] == before["orders_this_month"] + 1  # la cancelada no cuenta
    assert after["orders_previous_month_total"] == before["orders_previous_month_total"] + 1
    assert after["new_customers_this_month"] == before["new_customers_this_month"] + 1
    assert {"cremations_previous_month_total", "previous_month_revenue_total", "new_customers_previous_month_total"} <= after.keys()
    assert after["orders_previous_month"] <= after["orders_previous_month_total"]


def test_totales_reales_de_las_listas(client, auth):
    """En Proceso viene limitada a 8: el total real va aparte para el contador."""
    d = client.get("/api/internal/dashboard/summary", headers=auth("b")).json()
    assert d["recent_cremations_total"] >= len(d["recent_cremations"])
    assert d["overdue_cremations_total"] >= len(d["overdue_cremations"])
    assert d["overdue_cremations_total"] == d["pipeline_counts"]["atrasadas"]
