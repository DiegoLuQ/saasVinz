"""Centro de costos de Vinzer: gastos, pagos congelados en CLP, vencimientos, boleta privada y resumen."""
import uuid
from datetime import date, datetime, timedelta

import pytest

from app import models
from app.api.internal.common.ai_credits.models import AiCreditPurchase
from app.api.internal.creator.expenses.models import Expense, ExpensePayment
from app.api.internal.creator.subscriptions.models import BillingTransaction
from app.api.internal.memorials.models import MemorialPayment
from app.services import expenses as svc
from app.utils import tz

URL = "/api/internal/creator/expenses"
PDF = b"%PDF-1.4\n%prueba"


@pytest.fixture(autouse=True)
def _files_and_rows(tmp_path, monkeypatch, db):
    monkeypatch.setattr(svc, "_LOCAL_ROOT", str(tmp_path))
    yield
    db.rollback()
    db.query(ExpensePayment).delete()
    db.query(Expense).delete()
    db.commit()


def _today(monkeypatch, d: date):
    monkeypatch.setattr(svc, "today", lambda: d)


def _body(**kw):
    return {"name": "OpenRouter", "category": "ia", "frequency": "monthly", "currency": "USD", "amount": 10,
            "start_date": "2026-12-15", "next_payment_on": "2027-01-15", "notes": "IA para imágenes", **kw}


def _create(client, h, **kw):
    r = client.post(URL, headers=h, json=_body(**kw))
    assert r.status_code == 200, r.text
    return r.json()


def _pay(client, h, eid, files=None, **data):
    return client.post(f"{URL}/{eid}/payments", headers=h, data=data, files=files)


def _next(client, h, eid):
    return next(e for e in client.get(URL, headers=h).json() if e["id"] == eid)["next_payment_on"]


def test_solo_superadmin(client, auth):
    for path in ("", "/meta", "/summary", "/payments/1/file"):
        assert client.get(URL + path, headers=auth("a")).status_code in (401, 403), path
    assert client.get(URL, headers=auth("creator")).status_code == 200


def test_pagar_congela_el_monto_y_avanza_el_vencimiento(client, auth, monkeypatch):
    h = auth("creator")
    _today(monkeypatch, date(2027, 1, 16))
    eid = _create(client, h)["id"]
    assert client.get("/api/internal/creator/menu-badges", headers=h).json()["expenses_due"] == 1

    # En dólares hay que indicar el tipo de cambio
    assert _pay(client, h, eid, paid_on="2027-01-15", amount="10", due_on="2027-01-15").status_code == 400
    r = _pay(client, h, eid, paid_on="2027-01-15", amount="10.5", exchange_rate="960", due_on="2027-01-15")
    assert r.status_code == 200, r.text
    pid = r.json()["id"]
    assert r.json()["amount_clp"] == 10080
    assert _next(client, h, eid) == "2027-02-15"
    assert client.get("/api/internal/creator/menu-badges", headers=h).json()["expenses_due"] == 0
    # Doble clic: el mismo vencimiento no se paga dos veces
    assert _pay(client, h, eid, paid_on="2027-01-15", amount="10", exchange_rate="960", due_on="2027-01-15").status_code == 409

    # Subir el precio no cambia lo ya pagado, y no se puede volver a un vencimiento pagado
    assert client.put(f"{URL}/{eid}", headers=h, json=_body(amount=20, next_payment_on="2027-02-15")).status_code == 200
    assert client.get(f"{URL}/{eid}/payments", headers=h).json()[0]["amount_clp"] == 10080
    assert client.put(f"{URL}/{eid}", headers=h, json=_body(next_payment_on="2027-01-15")).status_code == 400

    # Con pagos no se elimina; borrar el pago devuelve el vencimiento
    assert client.delete(f"{URL}/{eid}", headers=h).status_code == 409
    assert client.delete(f"{URL}/payments/{pid}", headers=h).status_code == 200
    assert _next(client, h, eid) == "2027-01-15"
    assert client.delete(f"{URL}/{eid}", headers=h).status_code == 200


def test_frecuencias_y_fin_de_mes(client, auth, monkeypatch):
    h = auth("creator")
    _today(monkeypatch, date(2027, 6, 1))
    eid = _create(client, h, currency="CLP", amount=1000, start_date="2027-01-01", next_payment_on="2027-01-31")["id"]
    for due, following in (("2027-01-31", "2027-02-28"), ("2027-02-28", "2027-03-31")):
        assert _pay(client, h, eid, paid_on=due, amount="1000", due_on=due).status_code == 200
        assert _next(client, h, eid) == following
    first = client.get(f"{URL}/{eid}/payments", headers=h).json()[-1]
    assert client.delete(f"{URL}/payments/{first['id']}", headers=h).status_code == 409  # hay uno posterior

    for freq, expected in (("semiannual", "2027-07-31"), ("annual", "2028-01-31"), ("one_time", None)):
        e = _create(client, h, frequency=freq, currency="CLP", amount=1000, start_date="2027-01-01", next_payment_on="2027-01-31")
        assert _pay(client, h, e["id"], paid_on="2027-01-31", amount="1000", due_on="2027-01-31").status_code == 200
        assert _next(client, h, e["id"]) == expected


def test_validaciones(client, auth, monkeypatch):
    h = auth("creator")
    _today(monkeypatch, date(2027, 1, 16))
    for bad in ({"amount": 0}, {"category": "x"}, {"frequency": "x"}, {"currency": "EUR"}, {"name": "  "}):
        assert client.post(URL, headers=h, json=_body(**bad)).status_code == 422, bad
    assert client.post(URL, headers=h, json=_body(next_payment_on=None)).status_code == 400
    assert client.post(URL, headers=h, json=_body(next_payment_on="2026-12-01")).status_code == 400
    eid = _create(client, h)["id"]
    assert _pay(client, h, eid, paid_on="2027-01-17", amount="10", exchange_rate="950").status_code == 400  # futura
    assert client.get(f"{URL}/summary?month=2027-13", headers=h).status_code == 400


def test_boleta_privada(client, auth, monkeypatch, tmp_path):
    h = auth("creator")
    _today(monkeypatch, date(2027, 1, 16))
    eid = _create(client, h, currency="CLP", amount=5000)["id"]
    bad = _pay(client, h, eid, paid_on="2027-01-10", amount="5000", files={"file": ("x.pdf", b"<html>", "application/pdf")})
    assert bad.status_code == 400
    assert _pay(client, h, eid, paid_on="2027-01-10", amount="5000",
                files={"file": ("x.html", b"<html>", "text/html")}).status_code == 400

    # Pago anterior (sin due_on): no mueve el vencimiento
    r = _pay(client, h, eid, paid_on="2026-12-15", amount="5000", files={"file": ("Factura Nº 1.pdf", PDF, "application/pdf")})
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["has_file"] and "file_key" not in p and _next(client, h, eid) == "2027-01-15"
    f = client.get(f"{URL}/payments/{p['id']}/file", headers=h)
    assert f.status_code == 200 and f.content == PDF and f.headers["content-type"] == "application/pdf"
    assert client.get(f"{URL}/payments/{p['id']}/file", headers=auth("a")).status_code in (401, 403)

    # Reemplazar y quitar borran el archivo anterior
    client.put(f"{URL}/payments/{p['id']}", headers=h, data={"paid_on": "2026-12-15", "amount": "6000"},
               files={"file": ("otra.pdf", PDF + b"2", "application/pdf")})
    assert len(list((tmp_path / "expenses").iterdir())) == 1
    r = client.put(f"{URL}/payments/{p['id']}", headers=h, data={"paid_on": "2026-12-15", "amount": "6000", "remove_file": "true"})
    assert r.json()["amount_clp"] == 6000 and not r.json()["has_file"]
    assert not list((tmp_path / "expenses").iterdir())


def test_resumen_del_mes(client, auth, db, world, monkeypatch):
    h = auth("creator")
    _today(monkeypatch, date(2031, 3, 10))
    rate = svc.current_rate(db)
    ia = _create(client, h, start_date="2031-01-01", next_payment_on="2031-02-15")                      # atrasado
    dominio = _create(client, h, name="Dominio", category="dominios", frequency="annual", currency="CLP", amount=12000,
                      start_date="2031-01-01", next_payment_on="2031-03-05")
    baja = _create(client, h, name="Baja", currency="CLP", amount=9999, start_date="2031-01-01",
                   next_payment_on="2031-03-20", is_active=False)
    assert _pay(client, h, dominio["id"], paid_on="2031-03-05", amount="12000", due_on="2031-03-05").status_code == 200

    tx = [BillingTransaction(tenant_id=world["tenant_a"], amount=50000, payment_status=st,
                             payment_date=datetime(2031, 3, day, 23, 30, tzinfo=tz.CHILE_TZ))
          for st, day in (("completed", 31), ("pending", 10))]
    demo = db.get(models.Tenant, world["tenant_b"])
    demo.environment = "demo"
    tx.append(BillingTransaction(tenant_id=demo.id, amount=70000, payment_status="completed",
                                 payment_date=datetime(2031, 3, 10, tzinfo=tz.CHILE_TZ)))
    # Dinero real de Vinzer aunque su crematorio esté marcado demo; las devoluciones se descuentan
    at = datetime(2031, 3, 12, tzinfo=tz.CHILE_TZ)
    tx += [AiCreditPurchase(tenant_id=demo.id, quantity=5, status="approved", total_clp=3000, refunded_amount=500,
                            unit_price_usd=1, total_usd=5, method="mercadopago", reviewed_at=at),
           MemorialPayment(id=uuid.uuid4(), kind="new", plan_key="recuerdo", status="approved", method="mercadopago", live_mode=True, amount=28990,
                           currency="CLP", pet_name="Luna", plan_name="Recuerdo", paid_at=at),
           MemorialPayment(id=uuid.uuid4(), kind="new", plan_key="recuerdo", status="approved", method="mercadopago", live_mode=False, amount=999,
                           currency="CLP", pet_name="Prueba", plan_name="Recuerdo", paid_at=at)]
    db.add_all(tx)
    db.commit()
    try:
        s = client.get(f"{URL}/summary", headers=h).json()
        assert s["month"] == "2031-03" and s["is_current"]
        assert s["paid"] == 12000                       # el anual cuenta completo en su mes
        assert s["monthly_average"] == 10 * rate + 1000  # y repartido en el promedio
        assert [(p["expense_id"], p["due_on"], p["state"], p["payable"]) for p in s["pending_items"]] == [
            (ia["id"], "2031-02-15", "overdue", True), (ia["id"], "2031-03-15", "soon", False)]
        assert s["pending"] == 20 * rate and s["overdue"] == 10 * rate
        assert baja["id"] not in [p["expense_id"] for p in s["pending_items"]]
        # sin pendientes, demo ni pagos de prueba; el 31 a las 23:30 es marzo
        assert s["income"] == {"subscriptions": 50000, "ai_credits": 2500, "memorials": 28990, "total": 81490}
        assert s["result"] == 69490
        assert len(s["series"]) == 12 and s["series"][-1] == {"month": "2031-03", "paid": 12000, "income": 81490}

        future = client.get(f"{URL}/summary?month=2031-04", headers=h).json()
        assert [p["due_on"] for p in future["pending_items"]] == ["2031-04-15"] and future["previous_paid"] == 12000
        assert client.get(f"{URL}/summary?month=2031-02", headers=h).json()["pending_items"] == []
    finally:
        demo.environment = "production"
        for t in tx:
            db.delete(t)
        db.commit()


def test_sumar_meses():
    assert svc.add_months(date(2028, 1, 31), 1) == date(2028, 2, 29)
    assert svc.add_months(date(2027, 12, 15), 1) == date(2028, 1, 15)
    assert svc.add_months(date(2027, 1, 1), -1) == date(2026, 12, 1)
    assert svc.due_state(date(2027, 1, 1), date(2027, 1, 1)) == "soon"
    assert svc.due_state(date(2027, 1, 1) + timedelta(days=6), date(2027, 1, 1)) == "scheduled"
