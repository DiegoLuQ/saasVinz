"""Partida rápida: planes y rangos con los precios del crematorio, y enlaces oficiales con un botón."""
import uuid

import pytest

from app import models
from app.api.internal.catalog.models import CatalogShareToken, WeightPricing
from tests.conftest import PASSWORD

BASE = "/api/internal/onboarding"


@pytest.fixture
def nuevo(db, client, world):
    """(tenant, cabeceras) de un crematorio recién creado, con el plan pedido."""
    from app.auth import get_password_hash
    from app.services.tenant_provisioning import provision_tenant
    made = []

    def make(plan="pro_plan_id"):
        slug = f"partida-{uuid.uuid4().hex[:8]}"
        t, _ = provision_tenant(db, subscription_plan=db.get(models.SubscriptionPlan, world[plan]),
                                admin_password_hash=get_password_hash(PASSWORD), seed_workflow=True,
                                name=slug, slug=slug, email=f"{slug}@vinzer-pruebas.cl", phone="+56911111111")
        db.commit()
        made.append(t.id)
        r = client.post("/api/internal/auth/login", data={"username": f"{slug}@vinzer-pruebas.cl", "password": PASSWORD})
        token = r.json()["access_token"]
        client.cookies.clear()
        return t, {"Authorization": f"Bearer {token}"}
    yield make
    db.rollback()
    for tid in made:
        t = db.get(models.Tenant, tid)
        t.official_links = None
        db.flush()
        for model in (models.PlanService, CatalogShareToken, models.Plan, models.Service, models.Product, WeightPricing):
            db.query(model).filter(model.tenant_id == tid).delete()
        t.status, t.environment = "inactive", "demo"  # fuera de las métricas de otras pruebas
        db.commit()


def _body(**kw):
    return {"plans": [{"key": "colectivo", "name": "  Colectivo ", "price": 60000, "extras": []},
                      {"key": "homenaje", "name": "Homenaje", "price": 180000, "extras": ["huella", "retiro"]}],
            "tiers": [{"label": "Pequeño", "min_weight": 0, "max_weight": 5, "price": 0},
                      {"label": "Grande", "min_weight": 5.1, "max_weight": None, "price": 20000}], **kw}


def test_crea_planes_servicios_y_rangos_una_sola_vez(client, db, nuevo):
    t, h = nuevo()
    o = client.get(f"{BASE}/quick-start", headers=h).json()
    assert o["can_plans"] and o["can_tiers"] and "price" not in o["plans"][0]
    steps = lambda: {s["key"]: s for s in client.get(f"{BASE}/progress", headers=h).json()["steps"]}
    assert steps()["planes"]["action"] == "quick_start" and steps()["enlaces"]["action"] is None
    # Sin precio, repetido o con rangos que se pisan: no se crea nada
    bad = _body()["plans"][0]
    assert client.post(f"{BASE}/quick-start", headers=h, json={"plans": [{**bad, "price": 0}]}).status_code == 422
    assert client.post(f"{BASE}/quick-start", headers=h, json={"plans": [bad, {**bad, "name": "colectivo"}]}).status_code == 400
    clash = [{"min_weight": 0, "max_weight": 5}, {"min_weight": 3, "max_weight": 9}]
    assert client.post(f"{BASE}/quick-start", headers=h, json=_body(tiers=clash)).status_code == 400
    assert client.get(f"{BASE}/quick-start", headers=h).json()["can_plans"]

    assert client.post(f"{BASE}/quick-start", headers=h, json=_body()).json() == {"plans": 2, "tiers": 2}
    db.expire_all()
    plans = db.query(models.Plan).filter_by(tenant_id=t.id).order_by(models.Plan.sort_order).all()
    assert [(p.name, p.price, [s.name for s in p.services]) for p in plans] == [
        ("Colectivo", 60000, ["Cremación colectiva"]),
        ("Homenaje", 180000, ["Cremación individual", "Retiro a domicilio", "Huella de recuerdo"])]
    assert all(not s.show_in_form for p in plans for s in p.services)
    s = steps()
    assert s["planes"]["done"] and s["servicios"]["done"] and s["precios"]["done"] and s["planes"]["action"] is None
    assert client.post(f"{BASE}/quick-start", headers=h, json=_body()).status_code == 409


def test_respeta_el_limite_del_plan_todo_o_nada(client, db, nuevo):
    t, h = nuevo()
    plan = db.get(models.SubscriptionPlan, t.subscription_plan_id)
    old, plan.max_plans = plan.max_plans, 1
    db.commit()
    try:
        assert client.get(f"{BASE}/quick-start", headers=h).json()["max_plans"] == 1
        assert client.post(f"{BASE}/quick-start", headers=h, json=_body()).status_code == 402
        assert db.query(models.Plan).filter_by(tenant_id=t.id).count() == 0
        assert db.query(models.Service).filter_by(tenant_id=t.id).count() == 0
    finally:
        plan.max_plans = old
        db.commit()


def test_enlaces_oficiales_con_un_boton(client, db, nuevo):
    t, h = nuevo()
    client.post(f"{BASE}/quick-start", headers=h, json=_body())
    assert client.post(f"{BASE}/official-links", headers=h).json()["created"] == ["Formulario oficial", "Catálogo de planes oficial"]
    st = client.get("/api/internal/official-links", headers=h).json()
    assert st["form"]["id"] == "main" and st["missing"] == ["products"]
    assert client.get(f"/api/public/catalog/{t.slug}/{st['plans']['token']}").status_code == 200
    assert client.post(f"{BASE}/official-links", headers=h).status_code == 409  # nada por crear
    # Al agregar productos completa solo lo que falta y conserva lo elegido
    db.add(models.Product(tenant_id=t.id, name="Ánfora", code="Q-1", sale_price=1000, stock=1, is_active=True))
    db.commit()
    assert client.post(f"{BASE}/official-links", headers=h).json()["created"] == ["Catálogo de productos oficial"]
    after = client.get("/api/internal/official-links", headers=h).json()
    assert after["complete"] and after["plans"]["id"] == st["plans"]["id"]


def test_plan_sin_catalogo_en_linea_no_lo_pide(client, db, nuevo, world):
    t, h = nuevo("free_plan_id")
    plan = db.get(models.SubscriptionPlan, world["free_plan_id"])
    old = plan.features
    plan.features = {**(old or {}), "servicios:planes:catalogo": False, "inventario:productos:catalogo": False}
    db.commit()
    try:
        s = {x["key"]: x for x in client.get(f"{BASE}/progress", headers=h).json()["steps"]}
        assert s["enlaces"]["missing"] == ["formulario oficial"] and s["productos"]["missing"] == ["cargar tus productos"]
        assert client.post(f"{BASE}/official-links", headers=h).json()["created"] == ["Formulario oficial"]
        s = {x["key"]: x for x in client.get(f"{BASE}/progress", headers=h).json()["steps"]}
        assert s["enlaces"]["done"]
    finally:
        plan.features = old
        db.commit()
