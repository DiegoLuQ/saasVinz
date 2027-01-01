"""Tabla única de compras del SuperAdmin: memoriales, créditos y planes de crematorios."""
import uuid
from datetime import datetime

import pytest

from app import models
from app.api.internal.common.ai_credits.models import AiCreditPurchase
from app.api.internal.creator.subscriptions.models import BillingTransaction
from app.api.internal.memorials.models import MemorialPayment
from app.utils import tz

URL = "/api/internal/creator/purchases"
MONTH = {"date_from": "2032-05-01", "date_to": "2032-05-31"}  # sin datos de otras pruebas


def _at(day, hour=12):
    return datetime(2032, 5, day, hour, tzinfo=tz.CHILE_TZ)


@pytest.fixture
def rows(db, world):
    """Una compra de cada tipo y estado; el tenant B es demo."""
    a, demo = world["tenant_a"], db.get(models.Tenant, world["tenant_b"])
    before, demo.environment = demo.environment, "demo"

    def memorial(pet, amount, status="approved", **kw):
        return MemorialPayment(id=uuid.uuid4(), kind=kw.pop("kind", "new"), plan_key="recuerdo", plan_name="Recuerdo", pet_name=pet,
                               amount=amount, currency="CLP", status=status, created_at=_at(2), paid_at=_at(kw.pop("day", 2)), **kw)

    def credits(tenant, clp, status="approved", **kw):
        return AiCreditPurchase(tenant_id=tenant, quantity=10, unit_price_usd=1, total_usd=10, total_clp=clp, method=kw.pop("method", "mercadopago"),
                                status=status, created_at=_at(3), reviewed_at=_at(3), **kw)

    def plan(tenant, amount, status="completed", **kw):
        return BillingTransaction(tenant_id=tenant, amount=amount, payment_status=status, payment_method="transfer",
                                  payment_date=kw.pop("at", _at(4)), created_at=_at(4), **kw)
    items = [
        memorial("Ángel", 17490, mp_payment_id=f"t{uuid.uuid4().hex[:10]}", live_mode=True),
        memorial("Parcial", 28990, refunded_amount=8990, method="manual"),
        memorial("Devuelto", 2000, "refunded", refunded_amount=2000),
        memorial("Prueba", 5000, live_mode=False),
        memorial("Abandonado", 1000, "created"),
        memorial("Rechazado", 1500, "rejected"),
        credits(a, 8500), credits(a, 2850, "pending"), credits(a, 4000, "created"), credits(demo.id, 1000), credits(demo.id, 9999, method="transfer"),
        plan(a, 39900, at=_at(31, 23), payment_reference="TRF-778"), plan(a, 59990, "pending"), plan(demo.id, 70000),
    ]
    db.add_all(items)
    db.commit()
    yield items
    db.rollback()
    for i in items:
        db.delete(i)
    demo.environment = before
    db.commit()


def test_solo_superadmin(client, auth):
    assert client.get(URL).status_code == 401
    assert client.get(URL, headers=auth("a")).status_code == 403


def test_memoriales_de_vinzer_aunque_su_crematorio_sea_demo(client, auth, db, world, sent_emails, monkeypatch):
    """En producción el crematorio interno de Vinzer está marcado como demo: sus ventas son reales."""
    from app.services import memorial_signup
    from tests.test_memorial_phase2 import _vinzer_memorial
    tenant = db.get(models.Tenant, world["tenant_b"])
    monkeypatch.setattr(memorial_signup, "MEMORIAL_TENANT_SLUG", tenant.slug)
    before, tenant.environment = tenant.environment, "demo"
    db.commit()
    try:
        _vinzer_memorial(client, auth, db, plan="recuerdo", pet="Ventareal")
        d = client.get(URL, headers=auth("creator"), params={"q": "ventareal"}).json()
        assert d["totals"]["memorial"]["paid"] == 1 and d["totals"]["memorial"]["clp"] == 28990
    finally:
        tenant.environment = before
        db.commit()


def test_filtros_y_totales(client, auth, rows):
    h = auth("creator")

    def get(**p):
        r = client.get(URL, headers=h, params={**MONTH, **p})
        assert r.status_code == 200, r.text
        return r.json()
    d = get()
    # sin pagos abandonados ni lo demo, salvo lo pagado de verdad en Mercado Pago; lo más nuevo primero (el 31 a las 23:00 sigue siendo mayo)
    assert d["total"] == 10 and len(d["items"]) == 10
    assert d["items"][0]["category"] == "plan" and d["items"][0]["reference"] == "TRF-778"
    assert not {"Abandonado"} & {i["buyer"] for i in d["items"]}
    # recibido = pagado − devuelto, sin pruebas, pendientes ni devueltos
    assert {k: (v["count"], v["paid"], v["clp"]) for k, v in d["totals"].items()} == {
        "memorial": (5, 2, 17490 + 20000), "credits": (3, 2, 9500), "plan": (2, 1, 39900)}
    assert next(i for i in d["items"] if i["buyer"] == "Prueba")["test"] is True

    for cat, n in (("memorial", 5), ("credits", 3), ("plan", 2)):
        f = get(category=cat)
        assert f["total"] == n and {i["category"] for i in f["items"]} == {cat}
        assert f["totals"] == d["totals"]  # las tarjetas no cambian al elegir una
    assert {i["status"] for i in get(status="pending")["items"]} == {"pending"} and get(status="pending")["total"] == 2
    assert [i["buyer"] for i in get(status="refunded")["items"]] == ["Devuelto"]
    assert [i["buyer"] for i in get(q="angel recu")["items"]] == ["Ángel"]
    assert get(q="trf-778")["total"] == 1 and get(q="%")["total"] == 0
    assert get(date_to="2032-05-30")["totals"]["plan"]["paid"] == 0
    p = get(page=3, page_size=4)
    assert p["pages"] == 3 and len(p["items"]) == 2 and get(page=99, page_size=4)["page"] == 3
    assert client.get(URL, headers=h, params={"category": "otra"}).status_code == 422
