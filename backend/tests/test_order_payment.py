"""Marca de cobro de la orden y aviso de orden detenida."""
from datetime import datetime, timedelta, timezone

from app import models
from tests.test_order_discounts import _order, catalog  # noqa: F401

URL = "/api/internal/cremations"


def _row(client, h, oid):
    return next((r for r in client.get(f"{URL}/board?closed=1", headers=h).json() if r["id"] == oid), None)


def test_cobrar_y_diferencia(client, auth, catalog):  # noqa: F811
    h = auth("a")
    oid = _order(client, h, catalog)
    version = lambda: client.get(f"{URL}/version", headers=h).json()
    v0 = version()
    assert _row(client, h, oid)["financial"]["payment_status"] == "pending"

    pay = lambda body, who=h: client.patch(f"{URL}/{oid}/payment", headers=who, json=body)
    assert pay({"paid": True, "method": "bitcoin"}).status_code == 422
    assert pay({"paid": True}, auth("b")).status_code == 404
    r = pay({"paid": True, "method": "transferencia"}).json()
    assert r["payment_status"] == "paid" and r["paid_amount"] == 120000 and r["paid_at"]
    v1 = version()
    assert v1["version"] != v0["version"] and v1["counts"]["unpaid"] == v0["counts"]["unpaid"] - 1
    assert client.get(f"{URL}/{oid}/expediente", headers=h).json()["financial"]["payment"]["payment_method"] == "transferencia"

    # Baja el total: sigue pagada. Sube: vuelve a contar como por cobrar
    client.patch(f"{URL}/{oid}/discounts", headers=h, json={"discount": 10})
    assert version()["counts"]["unpaid"] == v1["counts"]["unpaid"]
    pay({"paid": True, "method": "efectivo"})
    client.patch(f"{URL}/{oid}/discounts", headers=h, json={"discount": 0})
    assert version()["counts"]["unpaid"] == v1["counts"]["unpaid"] + 1

    r = pay({"paid": False}).json()
    assert r == {"payment_status": "pending", "payment_method": None, "paid_at": None, "paid_amount": None}
    client.patch(f"{URL}/{oid}", headers=h, json={"status": "cancelado"})
    assert pay({"paid": True}).status_code == 400
    assert version()["counts"]["unpaid"] == v0["counts"]["unpaid"] - 1


def test_por_cobrar_antigua_sigue_en_el_tablero(client, auth, db, catalog):  # noqa: F811
    """Una entregada sin pagar se carga aunque sea antigua; un servicio pasado queda sin marca."""
    h = auth("a")
    past = _order(client, h, catalog, status="entregado")  # más nueva: ocupa el cupo de closed=1
    old = _order(client, h, catalog)
    db.query(models.CremationOC).filter_by(id=old).update(
        {"status": "entregado", "created_at": datetime.now(timezone.utc) - timedelta(days=900)})
    db.commit()
    assert _row(client, h, old)
    client.patch(f"{URL}/{old}/payment", headers=h, json={"paid": True})
    assert _row(client, h, old) is None
    fin = db.query(models.CremationFinancial).filter_by(cremation_id=past).one()
    assert fin.payment_status is None


def test_desde_cuando_esta_en_la_fase(client, auth, db, catalog):  # noqa: F811
    h = auth("a")
    oid = _order(client, h, catalog)
    assert _row(client, h, oid)["step_since"] is None
    tid = db.query(models.CremationOC.tenant_id).filter_by(id=oid).scalar()
    step = models.WorkflowStep(tenant_id=tid, name=f"F {catalog['tag']}", order_index=0, is_active=False)
    db.add(step)
    db.flush()
    tech = db.query(models.CremationTechnical).filter_by(cremation_id=oid).one()
    start = datetime(2026, 12, 1, 12, tzinfo=timezone.utc)
    tech.step_id, tech.start_at = step.id, start
    db.commit()
    since = lambda: datetime.fromisoformat(_row(client, h, oid)["step_since"].replace("Z", "+00:00"))
    assert since() == start
    tech.timeline = {"1": {"completed_at": "2026-12-02T09:00:00-03:00"}, "2": {"completed_at": "roto"}, "3": {}}
    db.commit()
    assert since() == datetime(2026, 12, 2, 12, tzinfo=timezone.utc)
