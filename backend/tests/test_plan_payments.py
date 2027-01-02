"""Pago en línea de los planes y plan gratis (Mercado Pago simulado: las pruebas nunca llaman afuera)."""
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from dateutil.relativedelta import relativedelta

from app import models
from app.services import business_metrics, mercadopago, plan_payments, purchases
from app.utils import tz
from app.utils.subscription import is_subscription_locked
from tests.test_memorial_payments import HOOK, _hook, _subjects, fake  # noqa: F401

BASE = "/api/internal/billing"
T = models.Tenant


@pytest.fixture
def plans(db):
    """Dos planes propios de estas pruebas: chico 10.000 / 90.000 y grande 30.000 / 270.000."""
    out = []
    for code, price in (("PPCHICO", 10000), ("PPGRANDE", 30000)):
        p = db.query(models.SubscriptionPlan).filter(models.SubscriptionPlan.code == code).first()
        if not p:
            p = models.SubscriptionPlan(code=code, name=f"Plan {code}")
            db.add(p)
        p.price, p.annual_price, p.is_active, p.allowed_modules = price, price * 9, True, ["ordenes", "clientes"]
        out.append(p)
    db.commit()
    yield [p.id for p in out]
    db.rollback()
    for p in db.query(models.SubscriptionPlan).filter(models.SubscriptionPlan.code.in_(("PPCHICO", "PPGRANDE"))):
        p.is_active = False  # no aparecen en las pruebas de los demás
    db.commit()


@pytest.fixture
def tenant(db, world, plans):
    """El crematorio FREE, devuelto a como estaba al terminar."""
    def reset():
        db.rollback()
        t = db.get(T, world["tenant_free"])
        for M in (models.PlanPayment, models.PlanSubscription, models.Receipt, models.BillingTransaction, models.TenantSubscription):
            db.query(M).filter(M.tenant_id == t.id).delete()
        t.subscription_plan_id, t.plan, t.billing_cycle = world["free_plan_id"], "FREE", "monthly"
        t.billing_end_date = t.contracted_price = t.billing_exempt = t.scheduled_plan = t.billing_notice = None
        t.polar_cancel_at_period_end, t.environment = False, "production"
        db.commit()
        return t
    yield reset()
    reset()


@pytest.fixture
def subs(monkeypatch, fake):
    """Cobros automáticos como los respondería la API."""
    class S:
        items, charges, down = {}, {}, False
    s = S()
    s.items, s.charges = {}, {}

    def create(body, key):
        mp_id = uuid.uuid4().hex
        s.items[mp_id] = {**body, "id": mp_id, "init_point": f"https://mp.example/sub/{mp_id}"}
        return s.items[mp_id]

    def update(mp_id, body):
        if s.down:
            raise mercadopago.MercadoPagoError("sin respuesta")
        item = s.items[mp_id]
        item.update({k: v for k, v in body.items() if k != "auto_recurring"})
        item["auto_recurring"].update(body.get("auto_recurring", {}))
        return item

    def charge(mp_id, status="approved", amount=None):
        item = s.items[mp_id]
        pid = fake.pay(item["external_reference"], amount or item["auto_recurring"]["transaction_amount"], status)
        cid = str(len(s.charges) + 1)
        s.charges[cid] = {"id": cid, "preapproval_id": mp_id, "status": "processed", "payment": {"id": int(pid), "status": status}}
        return pid, cid

    s.charge = charge
    monkeypatch.setattr(mercadopago, "create_preapproval", create)
    monkeypatch.setattr(mercadopago, "update_preapproval", update)
    monkeypatch.setattr(mercadopago, "get_preapproval", lambda i: s.items.get(i))
    monkeypatch.setattr(mercadopago, "get_authorized_payment", lambda i: s.charges.get(i))
    monkeypatch.setattr(mercadopago, "authorized_payments", lambda i: [c for c in s.charges.values() if c["preapproval_id"] == i])
    return s


def _paid(db, t, plan_id, cycle="monthly", days=15, price=None):
    """Como si ya pagara ese plan."""
    plan = db.get(models.SubscriptionPlan, plan_id)
    t.subscription_plan_id, t.plan, t.billing_cycle = plan.id, plan.name, cycle
    t.contracted_price = price or (plan.annual_price if cycle == "annual" else plan.price)
    t.billing_end_date = (datetime.now(timezone.utc) + timedelta(days=days)).replace(tzinfo=None)
    db.commit()


def _quote(client, auth, plan_id, cycle):
    r = client.get(f"{BASE}/quote", params={"plan_id": plan_id, "billing_cycle": cycle}, headers=auth("free"))
    assert r.status_code == 200, r.text
    return r.json()


def _checkout(client, auth, plan_id, cycle, amount=None):
    amount = _quote(client, auth, plan_id, cycle)["amount"] if amount is None else amount
    return client.post(f"{BASE}/checkout", json={"plan_id": plan_id, "billing_cycle": cycle, "amount": amount}, headers=auth("free"))


def _sub_hook(client, topic, data_id):
    import hashlib
    import hmac
    from tests.test_memorial_payments import SECRET
    ts, rid = "1767100000", uuid.uuid4().hex
    v1 = hmac.new(SECRET.encode(), f"id:{data_id};request-id:{rid};ts:{ts};".encode(), hashlib.sha256).hexdigest()
    return client.post(f"{HOOK}?data.id={data_id}&type={topic}", json={}, headers={"x-signature": f"ts={ts},v1={v1}", "x-request-id": rid})


def _get(db, t):
    db.expire_all()
    return db.get(T, t.id)


def _near(a, b, hours=13):  # los vencimientos se guardan al mediodía
    b = b.replace(tzinfo=timezone.utc) if not b.tzinfo else b
    a = a.replace(tzinfo=timezone.utc) if not a.tzinfo else a
    return abs(a - b) < timedelta(hours=hours)


def _subscribe(client, auth, subs, plan_id):
    r = _checkout(client, auth, plan_id, "monthly")
    assert r.status_code == 200 and r.json()["type"] == "subscription", r.text
    mp_id = r.json()["url"].rsplit("/", 1)[1]
    subs.items[mp_id]["status"] = "authorized"
    assert _sub_hook(client, "subscription_preapproval", mp_id).status_code == 200
    return mp_id, r.json()["ref"]


def test_solo_el_superadmin_aprueba_o_borra_pagos(client, auth, db, tenant, plans):
    r = client.post(f"{BASE}/change-plan-request", json={"plan_id": plans[1], "billing_cycle": "monthly"}, headers=auth("free"))
    tx = r.json()["transaction_id"]
    body = {"start_date": tz.get_now().isoformat(), "end_date": (tz.get_now() + timedelta(days=30)).isoformat()}
    assert client.post(f"{BASE}/approve-payment/{tx}", json=body, headers=auth("free")).status_code == 403
    assert client.delete(f"{BASE}/transactions/{tx}", headers=auth("free")).status_code == 403
    assert client.post(f"{BASE}/transactions/batch-delete", json={"transaction_ids": [tx]}, headers=auth("free")).status_code == 403
    assert client.get(f"{BASE}/transactions/{tx}", headers=auth("a")).status_code in (403, 404)  # dueño de otro crematorio
    assert _get(db, tenant).subscription_plan_id != plans[1]
    assert client.post(f"{BASE}/approve-payment/{tx}", json=body, headers=auth("creator")).status_code == 200
    t = _get(db, tenant)
    assert t.subscription_plan_id == plans[1] and t.plan == "Plan PPGRANDE" and t.contracted_price == 30000


def test_sin_clave_no_hay_pago_en_linea(client, auth, tenant, plans):
    assert client.get(f"{BASE}/pricing", headers=auth("free")).json()["online_payment"] is False
    assert _checkout(client, auth, plans[0], "annual").status_code == 409


def test_contratar_anual_una_sola_vez(client, auth, db, tenant, plans, fake, sent_emails):
    assert _checkout(client, auth, plans[1], "annual", amount=1).status_code == 409  # el monto lo pone el servidor
    r = _checkout(client, auth, plans[1], "annual")
    ref = r.json()["ref"]
    assert _checkout(client, auth, plans[1], "annual").json()["ref"] == ref and len(fake.preferences) == 1  # doble clic
    assert fake.preferences[0]["items"][0]["unit_price"] == 270000 and "@" not in str(fake.preferences[0])
    sent_emails.clear()
    pid = fake.pay(f"plan-{ref}", 270000, live_mode=True)
    for _ in range(3):
        assert _hook(client, pid).status_code == 200
    t = _get(db, tenant)
    assert (t.subscription_plan_id, t.billing_cycle, t.contracted_price) == (plans[1], "annual", 270000)
    assert _near(t.billing_end_date, tz.get_now() + relativedelta(months=12))
    assert db.query(models.BillingTransaction).filter_by(tenant_id=t.id).count() == 1
    assert sum(s == "Recibimos tu pago" for s in _subjects(sent_emails)) == 1
    st = client.get(f"{BASE}/online/payment/{ref}", headers=auth("free")).json()
    assert st["status"] == "approved"
    assert client.get(f"{BASE}/online/payment/{ref}", headers=auth("a")).status_code == 404
    mods = {c.module_key for c in db.query(models.TenantModuleConfig).filter_by(tenant_id=t.id, is_active=True)}
    assert "ordenes" in mods and "inventario" not in mods  # los módulos siguen al plan nuevo
    assert _quote(client, auth, plans[1], "annual")["action"] == "blocked"  # ya pagado: no se puede pagar de nuevo por error
    row = [i for i in purchases.listing(db, q=pid)["items"]]
    assert len(row) == 1 and row[0]["status"] == "paid" and row[0]["amount"] == 270000

    fake.payments[pid].update(status="refunded", transaction_amount_refunded=270000)
    _hook(client, pid)
    assert purchases.listing(db, q=pid)["items"][0]["status"] == "refunded"
    assert _get(db, tenant).subscription_plan_id == plans[1]  # devolver no cambia el plan solo


def test_subir_de_plan_paga_la_diferencia(client, auth, db, tenant, plans, fake):
    _paid(db, tenant, plans[0], "annual", days=146, price=90000)  # quedan 146 de 365,25 días
    end = _get(db, tenant).billing_end_date
    q = _quote(client, auth, plans[1], "annual")
    assert q["kind"] == "upgrade" and abs(q["amount"] - 180000 * 146 / 365.25) <= 2
    assert _quote(client, auth, plans[1], "monthly")["action"] == "blocked"
    ref = _checkout(client, auth, plans[1], "annual").json()["ref"]
    _hook(client, fake.pay(f"plan-{ref}", q["amount"]))
    t = _get(db, tenant)
    assert t.subscription_plan_id == plans[1] and _near(t.billing_end_date, end) and t.contracted_price == 270000


def test_de_mensual_a_anual_descuenta_lo_pagado(client, auth, db, tenant, plans, fake):
    _paid(db, tenant, plans[0], days=15)
    q = _quote(client, auth, plans[0], "annual")
    assert abs(q["amount"] - (90000 - 10000 * 15 / 30.4375)) <= 2
    ref = _checkout(client, auth, plans[0], "annual").json()["ref"]
    _hook(client, fake.pay(f"plan-{ref}", q["amount"]))
    t = _get(db, tenant)
    assert t.billing_cycle == "annual" and _near(t.billing_end_date, tz.get_now() + relativedelta(months=12))


def test_pago_que_no_calza_queda_en_revision(client, auth, db, tenant, plans, fake):
    ref = _checkout(client, auth, plans[0], "annual").json()["ref"]
    _hook(client, fake.pay(f"plan-{ref}", 5))
    assert _get(db, tenant).subscription_plan_id != plans[0]
    assert db.get(models.PlanPayment, uuid.UUID(ref)).status == "review"
    # Se abrió un pago y, antes de pagarlo, cambió el plan por otro camino
    ref = _checkout(client, auth, plans[0], "annual").json()["ref"]
    _paid(db, _get(db, tenant), plans[1], days=20)
    pid = fake.pay(f"plan-{ref}", 90000)
    _hook(client, pid)
    db.expire_all()
    assert db.get(models.PlanPayment, uuid.UUID(ref)).status == "review" and _get(db, tenant).subscription_plan_id == plans[1]
    assert purchases.listing(db, q=pid)["items"][0]["status"] == "review"


def test_renovar_conserva_el_precio_y_sigue_desde_el_vencimiento(client, auth, db, tenant, plans, fake):
    _paid(db, tenant, plans[1], "annual", days=20, price=200000)
    end = _get(db, tenant).billing_end_date
    q = _quote(client, auth, plans[1], "annual")
    assert q["amount"] == 200000 and q["kind"] == "renewal"  # su precio congelado, no el de lista
    ref = _checkout(client, auth, plans[1], "annual").json()["ref"]
    _hook(client, fake.pay(f"plan-{ref}", 200000))
    t = _get(db, tenant)
    assert _near(t.billing_end_date, end.replace(tzinfo=timezone.utc) + relativedelta(months=12)) and t.contracted_price == 200000


def test_cobro_automatico_mensual(client, auth, db, tenant, plans, subs, sent_emails):
    mp_id, ref = _subscribe(client, auth, subs, plans[0])
    assert "start_date" not in subs.items[mp_id]["auto_recurring"]
    assert _get(db, tenant).subscription_plan_id != plans[0]  # autorizar no basta: falta el cobro
    pid, cid = subs.charge(mp_id)
    _hook(client, pid)
    _sub_hook(client, "subscription_authorized_payment", cid)  # el mismo cargo por el otro aviso
    t = _get(db, tenant)
    assert t.subscription_plan_id == plans[0] and _near(t.billing_end_date, tz.get_now() + relativedelta(months=1))
    assert client.get(f"{BASE}/online/subscription/{ref}", headers=auth("free")).json()["status"] == "approved"
    assert _quote(client, auth, plans[0], "monthly")["action"] == "blocked"
    first_end = t.billing_end_date.replace(tzinfo=timezone.utc)

    sent_emails.clear()
    for _ in range(3):
        _hook(client, subs.charge(mp_id, "rejected")[0])
    assert _subjects(sent_emails).count("No pudimos cobrar tu plan") == 1  # un aviso por vencimiento
    _hook(client, subs.charge(mp_id)[0])
    assert _near(_get(db, tenant).billing_end_date, first_end + relativedelta(months=1))
    assert db.query(models.BillingTransaction).filter_by(tenant_id=tenant.id).count() == 2


def test_subir_con_cobro_automatico_cambia_el_monto(client, auth, db, tenant, plans, fake, subs):
    mp_id, _ = _subscribe(client, auth, subs, plans[0])
    _hook(client, subs.charge(mp_id)[0])
    q = _quote(client, auth, plans[1], "monthly")
    ref = _checkout(client, auth, plans[1], "monthly").json()["ref"]
    subs.down = True
    _hook(client, fake.pay(f"plan-{ref}", q["amount"]))
    assert _get(db, tenant).subscription_plan_id == plans[1]
    assert subs.items[mp_id]["auto_recurring"]["transaction_amount"] == 10000
    subs.down = False
    plan_payments.check_open()
    assert subs.items[mp_id]["auto_recurring"]["transaction_amount"] == 30000
    _hook(client, subs.charge(mp_id)[0])
    t = _get(db, tenant)
    assert t.subscription_plan_id == plans[1] and t.contracted_price == 30000


def test_bajar_de_plan_parte_en_la_renovacion(client, auth, db, tenant, plans, subs):
    mp_id, _ = _subscribe(client, auth, subs, plans[1])
    _hook(client, subs.charge(mp_id)[0])
    assert _quote(client, auth, plans[0], "monthly")["action"] == "schedule"
    body = {"plan_id": plans[0], "billing_cycle": "monthly"}
    r = client.post(f"{BASE}/schedule", json=body, headers=auth("free"))
    assert r.status_code == 200 and r.json()["scheduled"]["plan"] == "Plan PPCHICO"
    assert subs.items[mp_id]["auto_recurring"]["transaction_amount"] == 10000
    assert _get(db, tenant).subscription_plan_id == plans[1]  # sigue con lo pagado
    assert client.delete(f"{BASE}/schedule", headers=auth("free")).json()["scheduled"] is None  # se arrepiente
    assert subs.items[mp_id]["auto_recurring"]["transaction_amount"] == 30000
    client.post(f"{BASE}/schedule", json=body, headers=auth("free"))
    _hook(client, subs.charge(mp_id)[0])
    t = _get(db, tenant)
    assert t.subscription_plan_id == plans[0] and t.scheduled_plan is None and t.contracted_price == 10000


def test_bajar_sin_tarjeta_parte_solo_al_vencer(client, auth, db, tenant, plans, fake):
    _paid(db, tenant, plans[1], "annual", days=200)
    client.post(f"{BASE}/schedule", json={"plan_id": plans[0], "billing_cycle": "annual"}, headers=auth("free"))
    plan_payments.housekeeping()
    t = _get(db, tenant)
    assert t.subscription_plan_id == plans[1]
    past = tz.get_now() - timedelta(hours=1)
    t.billing_end_date = past.astimezone(timezone.utc).replace(tzinfo=None)
    t.scheduled_plan = {**t.scheduled_plan, "at": past.isoformat()}
    db.commit()
    plan_payments.housekeeping()
    t = _get(db, tenant)
    assert t.subscription_plan_id == plans[0] and t.scheduled_plan is None and not is_subscription_locked(t)
    # Dentro de los 60 días se paga por adelantado el plan menor: cambia recién al terminar
    _paid(db, t, plans[1], "annual", days=20)
    ref = _checkout(client, auth, plans[0], "annual").json()["ref"]
    _hook(client, fake.pay(f"plan-{ref}", 90000))
    t = _get(db, tenant)
    assert t.subscription_plan_id == plans[1] and t.scheduled_plan["paid"] is True
    assert client.delete(f"{BASE}/schedule", headers=auth("free")).status_code == 409


def test_activar_tarjeta_con_periodo_pagado_cobra_al_vencer_y_cancelar(client, auth, db, tenant, plans, subs, fake):
    _paid(db, tenant, plans[0], days=10)
    mp_id, _ = _subscribe(client, auth, subs, plans[0])
    assert subs.items[mp_id]["auto_recurring"]["start_date"].startswith(f"{_get(db, tenant).billing_end_date:%Y-%m-%d}")
    subs.down = True
    assert client.delete(f"{BASE}/subscription", headers=auth("free")).status_code == 502  # no decimos «cancelado» si no lo está
    assert client.get(f"{BASE}/pricing", headers=auth("free")).json()["mandate"]["status"] == "authorized"
    subs.down = False
    assert client.delete(f"{BASE}/subscription", headers=auth("free")).json()["mandate"] is None
    assert subs.items[mp_id]["status"] == "cancelled" and _get(db, tenant).subscription_plan_id == plans[0]
    other, _ = _subscribe(client, auth, subs, plans[0])
    assert _get(db, tenant).polar_cancel_at_period_end is False
    # Pagar el año deja sin efecto la tarjeta mensual
    q = _quote(client, auth, plans[0], "annual")
    ref = _checkout(client, auth, plans[0], "annual").json()["ref"]
    _hook(client, fake.pay(f"plan-{ref}", q["amount"]))
    assert subs.items[other]["status"] == "cancelled"


def test_gratis_para_siempre_y_por_anios(client, auth, db, tenant, plans, subs, fake):
    url = f"/api/internal/creator/tenants/{tenant.slug}/billing-exempt"
    mp_id, _ = _subscribe(client, auth, subs, plans[0])
    _hook(client, subs.charge(mp_id)[0])
    assert client.put(url, json={"label": "socio"}, headers=auth("free")).status_code == 403
    r = client.put(url, json={"label": "fundador", "plan_id": plans[1], "amount": 50000, "note": "trato"}, headers=auth("creator"))
    assert r.status_code == 200 and r.json()["active"], r.text
    assert subs.items[mp_id]["status"] == "cancelled"  # nunca más se le cobra
    t = _get(db, tenant)
    assert t.subscription_plan_id == plans[1] and t.billing_end_date is None
    assert business_metrics.tenant_mrr(t) == 0 and not is_subscription_locked(t)
    assert db.query(models.BillingTransaction).filter_by(tenant_id=t.id, amount=50000, payment_status="completed").count() == 1
    boot = client.get("/api/internal/auth/bootstrap", headers=auth("free")).json()["tenant"]
    assert boot["next_billing_date"] is None and boot["billing_exempt"] == {"label": "Fundador", "until": None}  # la nota no sale
    assert _quote(client, auth, plans[1], "annual")["action"] == "blocked"

    client.put(url, json={"label": "socio", "years": 2}, headers=auth("creator"))
    t = _get(db, tenant)
    assert _near(t.billing_end_date, tz.get_now() + relativedelta(years=2)) and business_metrics.tenant_mrr(t) == 0
    assert client.delete(url, headers=auth("creator")).status_code == 200
    t = _get(db, tenant)
    assert t.billing_exempt is None and business_metrics.tenant_mrr(t) > 0 and not is_subscription_locked(t)
    assert client.delete(url, headers=auth("creator")).status_code == 409


def test_gracia_de_siete_dias_y_avisos(db, tenant, plans, monkeypatch):
    for days, locked in ((-6.5, False), (-7.5, True)):
        _paid(db, _get(db, tenant), plans[0], days=days)
        assert is_subscription_locked(_get(db, tenant)) is locked
    at = tz.get_now().replace(hour=12, minute=0)
    monkeypatch.setattr(plan_payments.tz, "get_now", lambda: at)
    assert not plan_payments._run(plan_payments._expiry_notices)  # fuera de producción no se escribe a nadie
    monkeypatch.setattr(type(plan_payments.settings), "IS_PRODUCTION", True)
    for days, cycle, title in ((25, "monthly", None), (25, "annual", "termina el"), (5, "monthly", "termina el"), (0, "monthly", "termina hoy"),
                               (-5, "monthly", "venció el"), (-8, "monthly", "Pausamos")):
        t = _get(db, tenant)
        _paid(db, t, plans[0], cycle)
        t.billing_end_date, t.billing_notice = (at + timedelta(days=days)).astimezone(timezone.utc).replace(tzinfo=None), None
        db.commit()
        mine = [x for x in plan_payments.housekeeping() if "Plan PPCHICO" in str(x)]
        assert (title in mine[0][2]) if title else not mine, (days, cycle)
        assert not [x for x in plan_payments.housekeeping() if "Plan PPCHICO" in str(x)]  # no se repite


def test_registro_con_plan_elegido(client, db, plans, sent_emails, monkeypatch):
    from app.api.public.signup import router as signup

    async def ok(_token):
        return True
    monkeypatch.setattr(signup, "verify_recaptcha", ok)
    for plan, expected in (("ppgrande", "&plan=PPGRANDE&ciclo=annual"), ("noexiste", None), ("FREE", None)):
        sent_emails.clear()
        mail = f"plan-{uuid.uuid4().hex[:8]}@correo.cl"
        r = client.post("/api/public/signup", json={
            "business_name": "Huellas Nuevas", "slug": f"huellas-{uuid.uuid4().hex[:6]}", "admin_name": "Ana Soto", "email": mail,
            "phone": "+56912345678", "password": "clave-segura-1", "accept_terms": True, "plan": plan, "billing_cycle": "annual"})
        assert r.status_code == 200, r.text
        text = str([getattr(m, "__dict__", m) for m in sent_emails])
        assert "confirmar-cuenta" in text
        assert (expected in text or expected.replace("&", "&amp;") in text) if expected else "plan=" not in text.split("confirmar-cuenta", 1)[1][:3000]


def test_fecha_a_mano_y_precio_congelado(client, auth, db, tenant, plans):
    _paid(db, tenant, plans[0], "annual", days=20, price=50000)
    t = _get(db, tenant)
    t.billing_end_date = t.billing_end_date.replace(hour=0, minute=0, second=0, microsecond=0)  # fecha escrita en el admin
    day = t.billing_end_date.strftime("%d/%m/%Y")
    db.commit()
    assert day in _quote(client, auth, plans[0], "annual")["message"]
    r = client.post(f"{BASE}/change-plan-request", json={"plan_id": plans[0], "billing_cycle": "annual"}, headers=auth("free"))
    assert db.get(models.BillingTransaction, r.json()["transaction_id"]).amount == 50000


def test_superadmin_pasa_al_plan_gratuito(client, auth, db, world, tenant, plans, subs):
    mp_id, _ = _subscribe(client, auth, subs, plans[0])
    _hook(client, subs.charge(mp_id)[0])
    r = client.put(f"/api/internal/creator/tenants/{tenant.slug}", headers=auth("creator"), json={
        "subscription_plan_id": world["free_plan_id"], "billing_cycle": "annual", "billing_end_date": "2027-02-02"})
    assert r.status_code == 200, r.text
    t = _get(db, tenant)
    assert t.subscription_plan_id == world["free_plan_id"] and t.billing_end_date is None and t.contracted_price is None
    assert subs.items[mp_id]["status"] == "cancelled" and not is_subscription_locked(t) and business_metrics.tenant_mrr(t) == 0


def test_recibo_de_un_pago_en_linea(client, auth, db, world, tenant, plans, subs, monkeypatch):
    from app.api.internal.creator.subscriptions import service
    from app.api.internal.creator.subscriptions.models import BillingTransaction
    asked = []
    monkeypatch.setattr(service.ReceiptService, "create_receipt_from_transaction", lambda _db, tx_id: asked.append(tx_id))
    mp_id, _ = _subscribe(client, auth, subs, plans[0])
    _hook(client, subs.charge(mp_id)[0])
    tx = db.query(BillingTransaction).filter_by(tenant_id=tenant.id).order_by(BillingTransaction.id.desc()).first()
    asked.clear()
    base = "/api/internal/creator/receipts/by-reference/"
    for ref in (f"tx-{tx.id}", tx.payment_reference):  # encuentra el pago y pide su recibo
        client.get(base + ref, headers=auth("free"))
    assert asked == [tx.id, tx.id]
    assert client.get(base + f"tx-{tx.id}", headers=auth("a")).status_code == 404 and len(asked) == 2
