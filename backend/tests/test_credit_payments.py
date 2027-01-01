"""Compra de créditos en línea (Mercado Pago simulado: las pruebas nunca llaman afuera)."""
import pytest

from app import models
from app.api.internal.common.models import Notification
from app.services import ai_credits, credit_payments, expenses, mercadopago
from app.utils import tz
from tests.test_memorial_payments import _hook, _subjects, fake  # noqa: F401

BASE = "/api/internal/ai-credits"
ADMIN = "/api/internal/creator/ai-credits/purchases"
P = models.AiCreditPurchase


@pytest.fixture(autouse=True)
def _clean(db, world):
    db.query(P).filter(P.tenant_id == world["tenant_a"]).delete()
    db.commit()


def _store(client, auth, who="a"):
    r = client.get(f"{BASE}/store", headers=auth(who))
    assert r.status_code == 200, r.text
    return r.json()


def _buy(client, auth, qty=10, amount=None, who="a"):
    amount = _store(client, auth, who)["prices"]["unit_clp"] * qty if amount is None else amount
    return client.post(f"{BASE}/checkout", json={"quantity": qty, "amount": amount}, headers=auth(who)), amount


def _row(db, ref):
    db.expire_all()
    return db.query(P).filter(P.payment_ref == ref).one()


def _extra(client, auth):
    return _store(client, auth)["credits"]["extra_remaining"]


def _notes(db, p):
    return [n.title for n in db.query(Notification).filter(Notification.type == "ai_credit_payment").order_by(Notification.id)
            if (n.data or {}).get("purchase_id") == p.id]


def test_sin_clave_no_hay_pago_en_linea(client, auth, world):
    assert _store(client, auth)["online_payment"] is False
    assert _buy(client, auth)[0].status_code == 409


def test_cantidades_precio_y_permiso(client, auth, world, fake):
    s = _store(client, auth)
    assert s["packs"] == [10, 25, 50, 100] and (s["min_purchase"], s["max_purchase"], s["refund_days"]) == (5, 100, 10)
    for qty in (0, 4, 101, -5):
        assert _buy(client, auth, qty)[0].status_code == 400
    r, _ = _buy(client, auth, 10, amount=1)
    assert r.status_code == 409 and "precio cambió" in r.json()["detail"]
    assert not fake.preferences


def test_pago_suma_una_sola_vez(client, auth, world, db, fake, sent_emails):
    before = _extra(client, auth)
    r, amount = _buy(client, auth, 25)
    assert r.status_code == 200, r.text
    ref = r.json()["ref"]
    assert _buy(client, auth, 25)[0].json()["ref"] == ref and len(fake.preferences) == 1  # doble clic
    pref = fake.preferences[0]
    assert pref["items"][0]["unit_price"] == amount and pref["external_reference"] == f"credits-{ref}"
    assert "@" not in str(pref) and f"pago={ref}" in pref["back_urls"]["success"]
    # Abierto sin pagar: no es una solicitud ni un pendiente
    assert not [p for p in _store(client, auth)["purchases"] if p["status"] == "created"]
    assert client.get(ADMIN, headers=auth("creator")).json()["total"] == 0

    sent_emails.clear()
    pid = fake.pay(f"credits-{ref}", amount)
    assert _hook(client, pid, secret="otra").status_code == 401
    assert _extra(client, auth) == before
    for _ in range(3):
        assert _hook(client, pid).status_code == 200
    assert _extra(client, auth) == before + 25
    p = _row(db, ref)
    assert p.status == "approved" and p.mp_payment_id == pid
    assert len(_notes(db, p)) == 1
    assert sum("Se sumaron 25 créditos" in s for s in _subjects(sent_emails)) == 1
    assert client.get(f"{BASE}/payments/{ref}", headers=auth("a")).json()["status"] == "approved"
    assert client.get(f"{BASE}/payments/{ref}", headers=auth("b")).status_code == 404  # otro crematorio
    info = client.get(f"{ADMIN}?status=approved", headers=auth("creator")).json()["items"][0]
    assert info["refundable"] is True and info["method"] == "mercadopago"


def test_monto_distinto_queda_en_revision_y_se_aprueba_a_mano(client, auth, world, db, fake, sent_emails):
    before = _extra(client, auth)
    r, amount = _buy(client, auth)
    ref = r.json()["ref"]
    _hook(client, fake.pay(f"credits-{ref}", amount - 1))
    p = _row(db, ref)
    assert p.status == "review" and _extra(client, auth) == before
    lst = client.get(f"{ADMIN}?status=pending", headers=auth("creator")).json()
    assert lst["pending"] == 1 and lst["items"][0]["id"] == p.id
    assert client.post(f"{ADMIN}/{p.id}/approve", json={}, headers=auth("creator")).status_code == 200
    assert client.post(f"{ADMIN}/{p.id}/approve", json={}, headers=auth("creator")).status_code == 409
    assert _extra(client, auth) == before + 10


def test_rechazado_en_revision_y_pago_encontrado_al_volver(client, auth, world, db, fake, sent_emails):
    before = _extra(client, auth)
    r, amount = _buy(client, auth)
    ref = r.json()["ref"]
    url = f"{BASE}/payments/{ref}"
    _hook(client, fake.pay(f"credits-{ref}", amount, "rejected"))
    st = client.get(url, headers=auth("a")).json()
    assert st["status"] == "rejected" and st["checkout_url"]
    pid = fake.pay(f"credits-{ref}", amount, "in_process", status_detail="pending_review_manual")
    _hook(client, pid)
    assert _row(db, ref).status == "processing"
    assert _buy(client, auth, 50)[0].status_code == 409  # no paga dos veces
    # Aprobado sin que llegue el aviso: se descubre al intentar comprar y no se abre otro cobro
    fake.payments[pid]["status"] = "approved"
    _row(db, ref).checked_at = None
    db.commit()
    n = len(fake.preferences)
    out = _buy(client, auth, 50)[0].json()
    assert out["credited"] == 10 and out["url"] is None and len(fake.preferences) == n
    assert _extra(client, auth) == before + 10


def test_pago_repetido_y_devoluciones(client, auth, world, db, fake, sent_emails):
    before = _extra(client, auth)
    r, amount = _buy(client, auth)
    ref = r.json()["ref"]
    pid = fake.pay(f"credits-{ref}", amount)
    _hook(client, pid)
    dup = fake.pay(f"credits-{ref}", amount)
    for _ in range(2):
        _hook(client, dup)
    assert _row(db, ref).duplicates == [dup] and _extra(client, auth) == before + 10

    fake.payments[pid]["transaction_amount_refunded"] = 100  # parcial: solo avisa
    _hook(client, pid)
    assert _row(db, ref).status == "approved" and _extra(client, auth) == before + 10

    # Devuelta entera cuando ya quedaban 3: nunca baja de cero
    tenant = db.get(models.Tenant, world["tenant_a"])
    ai_credits.get_balance(db, tenant, lock=True).extra_remaining = 3
    db.commit()
    assert client.get(f"{ADMIN}?status=approved", headers=auth("creator")).json()["items"][0]["refundable"] is False
    fake.payments[pid].update(status="refunded", transaction_amount_refunded=amount)
    for _ in range(2):
        _hook(client, pid)
    p = _row(db, ref)
    assert p.status == "refunded" and p.refunded_amount == amount and _extra(client, auth) == 0
    assert len([t for t in _notes(db, p) if "devuelto" in t]) == 2


def test_revision_periodica_y_otros_pagos(client, auth, world, db, fake, sent_emails):
    before = _extra(client, auth)
    r, amount = _buy(client, auth)
    fake.pay(f"credits-{r.json()['ref']}", amount)
    credit_payments.check_open()
    assert _extra(client, auth) == before + 10
    for ref in ("credits-nada", "otra-cosa", ""):
        assert _hook(client, fake.pay(ref, 1)).status_code == 200


def test_sin_respuesta_de_mercado_pago(client, auth, world, db, fake, monkeypatch):
    def fail(*_a):
        raise mercadopago.MercadoPagoError("caído")
    monkeypatch.setattr(mercadopago, "create_preference", fail)
    assert _buy(client, auth)[0].status_code == 502
    assert db.query(P).filter(P.tenant_id == world["tenant_a"]).count() == 0


def test_ingresos_descuentan_lo_devuelto(client, auth, world, db, fake, sent_emails):
    month = tz.get_now().date().replace(day=1)
    income = lambda: expenses.summary(db, month)["income"]  # noqa: E731
    before = str(income())
    r, amount = _buy(client, auth)
    assert str(income()) == before  # abierto sin pagar no es ingreso
    pid = fake.pay(f"credits-{r.json()['ref']}", amount)
    _hook(client, pid)
    db.expire_all()
    assert str(income()) != before
    fake.payments[pid].update(status="refunded", transaction_amount_refunded=amount)
    _hook(client, pid)
    db.expire_all()
    assert str(income()) == before
