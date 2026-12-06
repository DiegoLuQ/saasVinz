"""Crematorio de demostración (app/services/demo_tenant.py): solo con environment='demo',
rellena y borra sus datos sin tocar otros crematorios y queda fuera de las métricas."""
import uuid

import pytest

from app import models
from app.auth import get_password_hash
from app.services import demo_tenant
from app.services.tenant_provisioning import provision_tenant
from tests.conftest import PASSWORD


@pytest.fixture
def demo(db, world):
    plan = db.query(models.SubscriptionPlan).get(world["pro_plan_id"])
    slug = f"demo-{uuid.uuid4().hex[:6]}"
    tenant, _ = provision_tenant(db, subscription_plan=plan, admin_password_hash=get_password_hash(PASSWORD),
                                 name="Crematorio Demo", slug=slug, email=f"admin-{slug}@vinzer-pruebas.cl", phone="912345678")
    db.commit()
    return tenant


def test_no_toca_un_crematorio_en_produccion(db, demo):
    with pytest.raises(demo_tenant.DemoError):
        demo_tenant.reset(db, demo)
    with pytest.raises(demo_tenant.DemoError):
        demo_tenant.seed(db, demo, {})


def test_rellena_y_borra_solo_el_demo(db, world, demo):
    other = db.query(models.Customer).filter(models.Customer.tenant_id == world["tenant_a"]).count()
    demo_tenant.mark_demo(db, demo)
    assert demo.environment == "demo"

    out = demo_tenant.seed(db, demo, {})
    assert out["orders"] == 12 and out["web_pending"] == 2 and out["memorials"] == 2
    orders = db.query(models.CremationOC).filter(models.CremationOC.tenant_id == demo.id).all()
    assert {o.status for o in orders} == {"entregado", "en_proceso", "pendiente"}
    assert demo.official_links["plans_token_id"] and demo.official_links["products_token_id"]
    with pytest.raises(demo_tenant.DemoError):  # ya tiene datos
        demo_tenant.seed(db, demo, {})

    demo_tenant.reset(db, demo)
    assert demo_tenant.summary(db, demo)["orders"] == 0
    assert db.query(models.Customer).filter(models.Customer.tenant_id == world["tenant_a"]).count() == other
    # Se puede volver a rellenar
    assert demo_tenant.seed(db, demo, {})["customers"] == 12


def test_demo_fuera_de_metricas(client, auth, db, demo):
    demo_tenant.mark_demo(db, demo)
    r = client.get("/api/internal/creator/business", headers=auth("creator"))
    assert r.status_code == 200, r.text
    rows = r.json()["at_risk"] + r.json()["opportunities"]
    assert all(x["slug"] != demo.slug for x in rows)
    f = client.get("/api/internal/creator/catalog-funnel", headers=auth("creator")).json()
    assert all(x.get("tenant_slug") != demo.slug for x in f["by_tenant"])
