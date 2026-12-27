"""Plan sin retiro ni entrega (ej. «Colectivo»): el formulario no pide direcciones ni recuerdos.
Lógica en app/services/plan_form_rules.py."""
import json
import uuid

import pytest

from app import models
from app.services import plan_form_rules as rules
from tests.test_public_form import form_token  # noqa: F401  (fixture)
from tests.test_transport import traslado  # noqa: F401  (fixture)

ALL = {"pickup_at_local": True, "delivery_at_local": True, "hide_memories": True}


@pytest.fixture
def plan(client, auth, db, world):
    h = auth("a")
    r = client.post("/api/internal/plans", headers=h, json={
        "name": f"Colectivo {uuid.uuid4().hex[:5]}", "price": 50000, "form_rules": {**ALL, "otra": True, "x": 1}})
    assert r.status_code in (200, 201), r.text
    assert r.json()["form_rules"] == ALL  # solo claves conocidas
    tenant = db.query(models.Tenant).get(world["tenant_a"])
    antes = (tenant.address, tenant.city, tenant.form_config)
    tenant.address, tenant.city = "Av. Uno 123", "Iquique"
    db.commit()
    yield {"h": h, "id": r.json()["id"]}
    db.rollback()
    tenant = db.query(models.Tenant).get(world["tenant_a"])
    tenant.address, tenant.city, tenant.form_config = antes
    db.commit()
    client.patch(f"/api/internal/plans/{r.json()['id']}", headers=h, json={"is_active": False})


def _submit(client, world, token, plan_id, **owner):
    return client.post("/api/public/submit-form", data={
        "tenant_id": world["tenant_a"], "token": token, "recaptcha_token": "x",
        "owner_data": json.dumps({"fullName": "Familia Local", "phone": "+56912345678", **owner}),
        "pet_data": json.dumps({"name": f"Toby {uuid.uuid4().hex[:5]}", "type": "Canino", "species": "Canino",
                                "size": "Pequeño", "age": "8"}),
        "selected_services": json.dumps([f"plan_{plan_id}"] if plan_id else []),
    })


def _last(db, world):
    db.expire_all()
    return db.query(models.FormSubmission).filter(models.FormSubmission.tenant_id == world["tenant_a"]) \
        .order_by(models.FormSubmission.id.desc()).first()


def test_reglas_limpias():
    assert rules.clean(None) is None and rules.clean({"pickup_at_local": False}) is None
    assert rules.clean({"hide_memories": True, "pickup_at_local": "si"}) == {"hide_memories": True}


def test_api_publica_y_edicion(client, db, plan):
    svc = client.get("/api/public/tenant/crematorio-a/services").json()
    assert next(s for s in svc if s["id"] == f"plan_{plan['id']}")["form_rules"] == ALL
    assert client.get("/api/public/tenant/crematorio-a").json()["local_address"] == "Av. Uno 123, Iquique"
    copia = client.post(f"/api/internal/plans/{plan['id']}/copy", headers=plan["h"]).json()
    assert copia["form_rules"] == ALL
    url = f"/api/internal/plans/{plan['id']}"
    assert client.patch(url, headers=plan["h"], json={"price": 51000}).json()["form_rules"] == ALL  # no se pierde
    assert client.patch(url, headers=plan["h"], json={"form_rules": None}).json()["form_rules"] is None


def test_registro_y_orden_sin_direcciones(client, db, world, form_token, plan, traslado):
    tenant = db.query(models.Tenant).get(world["tenant_a"])
    cfg = tenant.form_config or {}
    tenant.form_config = {**cfg, "memories": {**(cfg.get("memories") or {}), "allow_photos": True, "require_photos": True}}
    db.commit()

    # Comuna opcional: se guarda, pero no cobra traslado; direcciones de un borrador antiguo se descartan
    r = _submit(client, world, form_token, plan["id"], commune="Maipú", region="RM",
                veterinary="Vieja 1", address="Vieja 2", pickupCommune="Maipú", pickupSameAsOwner=True)
    assert r.status_code == 200, r.text
    sub = _last(db, world)
    o = sub.owner_data
    assert o["atLocal"] == {"pickup": True, "delivery": True, "address": "Av. Uno 123, Iquique"}
    assert not o["veterinary"] and not o["address"] and o["commune"] == "Maipú" and "transport" not in o

    h = plan["h"]
    cid = client.post(f"/api/internal/submissions/{sub.id}/create-customer", headers=h).json()["customer_id"]
    pid = client.post(f"/api/internal/submissions/{sub.id}/create-pet?customer_id={cid}", headers=h).json()["pet_id"]
    r = client.post(f"/api/internal/submissions/{sub.id}/create-services?pet_id={pid}", headers=h)
    assert r.status_code == 200, r.text
    db.expire_all()
    log = db.query(models.CremationLogistics).filter_by(cremation_id=r.json()["cremation_id"]).first()
    assert log.pickup_address == rules.ORDER_PICKUP_TEXT and log.address == rules.ORDER_DELIVERY_TEXT
    assert log.city == "Maipú" and not log.pickup_city
    assert not db.query(models.Customer).get(cid).address  # el certificado sale sin dirección
    # No dejar la orden abierta: el resumen de órdenes abiertas (otra prueba) lista solo las 30 más antiguas
    db.query(models.CremationOC).filter_by(id=log.cremation_id).update({"status": "cancelado"})
    db.commit()


def test_sin_comuna_tambien_se_acepta(client, db, world, form_token, plan):
    assert _submit(client, world, form_token, plan["id"]).status_code == 200


def test_otros_planes_siguen_pidiendo_la_direccion(client, db, world, form_token, plan):
    # El navegador no puede saltarse la dirección: manda el plan guardado
    r = _submit(client, world, form_token, None, atLocal={"pickup": True, "delivery": True})
    assert r.status_code == 400 and "retiro" in r.json()["detail"].lower()
    url = f"/api/internal/plans/{plan['id']}"
    client.patch(url, headers=plan["h"], json={"form_rules": {"delivery_at_local": True}})  # solo entrega en el local
    assert _submit(client, world, form_token, plan["id"]).status_code == 400
    r = _submit(client, world, form_token, plan["id"], veterinary="Clínica Andes")
    assert r.status_code == 200, r.text
    o = _last(db, world).owner_data
    assert o["veterinary"] == "Clínica Andes" and o["atLocal"]["pickup"] is False


def test_textos_de_los_correos():
    o = {"atLocal": {"pickup": True, "delivery": True, "address": "Av. Uno 123"}}
    assert rules.family_rows(o, "Toby")[0] == ("Recepción", "Debes traer a Toby a nuestro local (Av. Uno 123)")
    assert len(rules.tenant_rows(o)) == 2
    assert rules.family_rows({}, "Toby") == [] and rules.tenant_rows({}) == []


def test_formulario_entrega_las_etapas_del_flujo(client, db, world):
    """La pantalla final explica el seguimiento con las etapas activas, en su orden."""
    t = db.query(models.Tenant).get(world["tenant_a"])
    paso = models.WorkflowStep(tenant_id=t.id, name="Etapa apagada", order_index=0, is_active=False)
    db.add(paso)
    db.commit()
    esperado = [n for (n,) in db.query(models.WorkflowStep.name).filter_by(tenant_id=t.id, is_active=True)
                .order_by(models.WorkflowStep.order_index)]
    assert client.get(f"/api/public/tenant/{t.slug}").json()["tracking_steps"] == esperado
    db.delete(paso)
    db.commit()
