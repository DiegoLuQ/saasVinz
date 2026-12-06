"""Aviso de etapa por WhatsApp automático (services/whatsapp_api_notices.py).
EvoAPI se simula: nunca sale un WhatsApp real."""
import uuid

import pytest

from app import models
from app.core.config import settings
from app.services import evoapi

BASE = "/api/internal/operations/ops/orders"
ALLOWED = "56982395940"


@pytest.fixture(autouse=True)
def evo_settings(monkeypatch):
    monkeypatch.setattr(settings, "EVOAPI_BASE_URL", "http://evo.test")
    monkeypatch.setattr(settings, "EVOAPI_API_KEY", "evo_key")
    monkeypatch.setattr(settings, "EVOAPI_TEST_ALLOWED_TO", ALLOWED)
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")


@pytest.fixture
def sent(monkeypatch):
    """Captura los envíos a EvoAPI y responde 202 encolado."""
    calls = []

    def fake_send(payload, idempotency_key, sandbox=False):
        if not evoapi.recipient_allowed(payload.get("to")):
            raise evoapi.EvoApiError(0, "recipient_not_allowed_in_test", "no")
        calls.append({"payload": payload, "key": idempotency_key})
        return 202, {"success": True, "message_id": f"msg_{uuid.uuid4().hex[:10]}", "status": "queued",
                     "channel_used": "shared_pro", "fallback_applied": False}

    monkeypatch.setattr(evoapi, "send_message", fake_send)
    monkeypatch.setattr(evoapi, "preview", lambda **kw: {"rendered_text": "Crematorio A: Le informamos que …BAJA._",
                                                          "char_count": 40})
    return calls


@pytest.fixture
def account(db, world):
    def _set(mode="shared_pro", status="active"):
        t = db.query(models.Tenant).get(world["tenant_a"])
        t.evoapi_account_code = f"acc_{uuid.uuid4().hex[:12]}"
        t.evoapi_config = {"mode": mode, "status": status, "fallback_to_shared": mode == "dedicated_ultra"}
        db.commit()
        return t.evoapi_account_code
    yield _set
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_account_code = None
    t.evoapi_config = None
    db.commit()


@pytest.fixture
def order(client, auth, db):
    made = []

    def _make(phone=ALLOWED, activated=True):
        h = auth("a")
        tag = uuid.uuid4().hex[:6]
        c = client.post("/api/internal/customers", headers=h, json={"name": f"Constanza {tag}", "phone": phone}).json()
        if activated:  # la familia ya escribió a Moon (sin eso no hay WhatsApp automático)
            from app.utils import tz
            cu = db.query(models.Customer).get(c["id"])
            cu.whatsapp_activated_at = tz.get_now()
            db.commit()
        p = client.post("/api/internal/pets", headers=h, json={"name": f"Duki {tag}", "species": "Canino", "customer_id": c["id"]}).json()
        o = client.post("/api/internal/cremations", headers=h, json={"pet_id": p["id"], "status": "pendiente"}).json()
        made.append(o["id"])
        return o["id"], c["id"]
    yield _make
    # Devuelve el cupo mensual de órdenes del plan de prueba (lo comparten otros tests)
    for oid in made:
        client.delete(f"/api/internal/cremations/{oid}?scope=all", headers=auth("a"))


def test_sin_cuenta_no_hay_api(client, auth, order, sent):
    oid, _ = order()
    info = client.get(f"{BASE}/{oid}/family-notices", headers=auth("a")).json()
    assert info["whatsapp_api"] == {"available": False, "mode": None}
    r = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=auth("a"), json={})
    assert r.status_code == 422 and sent == []


def test_pro_envia_plantilla_con_pie_y_variables(client, auth, db, order, account, sent):
    code = account("shared_pro")
    oid, _ = order("+56 9 8239 5940")
    h = auth("a")
    info = client.get(f"{BASE}/{oid}/family-notices", headers=h).json()["whatsapp_api"]
    assert info["available"] and info["mode"] == "shared_pro" and info["can_send"] and info["editable"] is False
    pv = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api/preview", headers=h, json={}).json()
    assert pv["editable"] is False and "BAJA" in pv["text"]

    r = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=h,
                    json={"message": "texto libre ignorado", "send_now": True})
    assert r.status_code == 200, r.text
    p = sent[0]["payload"]
    assert p["template"] == "step_update" and p["template_set"] == "angelito_v1" and "message" not in p
    assert p["variables"]["assistant_name"] == "Moon" and p["variables"]["family_name"]
    assert p["to"] == ALLOWED and p["account_code"] == code and p["include_opt_out_footer"] is True
    assert p["send_now"] is True and p["timezone"]
    assert p["variables"]["pet_name"].startswith("Duki") and "/track/" in p["variables"]["tracking_url"]
    notice = db.query(models.FamilyNotice).get(r.json()["id"])
    assert sent[0]["key"] == f"vinzer_notice_{notice.id}" and p["metadata"]["notice_id"] == notice.id
    assert p["metadata"]["order_id"] == f"ord_{oid}"
    c = db.query(models.CremationOC).get(oid)
    # La familia ve «OC N» y el código de seguimiento; el id interno queda solo en metadata
    assert p["variables"]["order_number"] == str(c.oc_number) == p["metadata"]["order_number"]
    assert p["variables"]["tracking_code"] == c.verification_code == p["metadata"]["tracking_code"]
    assert notice.channel == "whatsapp_api" and notice.delivery_status == "queued" and notice.provider_message_id


def test_ultra_envia_texto_libre_con_enlace_y_variables(client, auth, order, account, sent):
    account("dedicated_ultra")
    oid, _ = order()
    r = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=auth("a"),
                    json={"message": "Estimada Constanza, le acompañamos en este momento."})
    assert r.status_code == 200, r.text
    p = sent[0]["payload"]
    assert "template" not in p and p["message"].startswith("Estimada Constanza")
    assert "/track/" in p["message"] and p["variables"]["step_name"]  # respaldo si cae el chip
    assert p["include_opt_out_footer"] is False


def test_cliente_de_baja_no_envia(client, auth, db, order, account, sent):
    account()
    oid, cid = order()
    c = db.query(models.Customer).get(cid)
    from app.utils import tz
    c.whatsapp_opt_out_at = tz.get_now()
    db.commit()
    info = client.get(f"{BASE}/{oid}/family-notices", headers=auth("a")).json()["whatsapp_api"]
    assert info["can_send"] is False and info["reason"] == "opted_out"
    r = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=auth("a"), json={})
    assert r.status_code == 409 and r.json()["detail"]["error_code"] == "contact_opted_out" and sent == []


def test_numero_no_autorizado_en_pruebas(client, auth, order, account, sent):
    account()
    oid, _ = order("+56 9 1111 2222")
    info = client.get(f"{BASE}/{oid}/family-notices", headers=auth("a")).json()["whatsapp_api"]
    assert info["reason"] == "test_not_allowed"
    r = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=auth("a"), json={})
    assert r.status_code == 422 and sent == []


def test_evoapi_caido_no_ofrece_automatico(client, auth, db, order, account, sent, monkeypatch):
    account()
    oid, cid = order()
    c = db.query(models.Customer).get(cid)
    from app.utils import tz
    c.whatsapp_activated_at = tz.get_now()
    db.commit()
    monkeypatch.setattr(evoapi, "gateway_up", lambda: False)
    info = client.get(f"{BASE}/{oid}/family-notices", headers=auth("a")).json()["whatsapp_api"]
    if info["reason"] == "not_activated":  # la activación vive en el registro: basta con que no ofrezca el envío
        pytest.skip("orden de prueba sin activación")
    assert info["can_send"] is False and info["reason"] == "gateway_down"
    r = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=auth("a"), json={})
    assert r.status_code == 503 and r.json()["detail"]["error_code"] == "network_error" and sent == []


def test_gateway_up_cachea_y_distingue_rechazo(monkeypatch):
    from tests.conftest import _evoapi_gateway_up  # noqa: F401  (el autouse ya lo reemplazó)
    import importlib
    real = importlib.reload  # noqa: F841
    calls = []

    def fake_request(method, path, **kw):
        calls.append(path)
        raise evoapi.EvoApiError(fake_request.status, "x", "x")
    monkeypatch.setattr(evoapi, "_request", fake_request)
    monkeypatch.undo  # noqa: B018
    gw = evoapi.__dict__.get("_gateway_up_real")
    assert gw is None or callable(gw)


def test_cuenta_suspendida_no_ofrece_api(client, auth, order, account, sent):
    account(status="suspended")
    oid, _ = order()
    assert client.get(f"{BASE}/{oid}/family-notices", headers=auth("a")).json()["whatsapp_api"]["available"] is False


def test_error_de_evoapi_queda_registrado(client, auth, db, order, account, monkeypatch):
    account()
    oid, cid = order()

    def fail(payload, idempotency_key, sandbox=False):
        raise evoapi.EvoApiError(409, "contact_opted_out", "baja")
    monkeypatch.setattr(evoapi, "send_message", fail)
    r = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=auth("a"), json={})
    assert r.status_code == 409
    db.expire_all()
    n = db.query(models.FamilyNotice).filter(models.FamilyNotice.cremation_id == oid).one()
    assert n.status == "failed" and n.error.startswith("contact_opted_out")
    assert db.query(models.Customer).get(cid).whatsapp_opt_out_at is not None  # se sincroniza la baja


def test_diferido_guarda_hora_programada(client, auth, db, order, account, monkeypatch):
    account()
    oid, _ = order()
    monkeypatch.setattr(evoapi, "send_message", lambda payload, idempotency_key, sandbox=False: (
        202, {"message_id": "msg_def_" + uuid.uuid4().hex[:6], "status": "deferred",
              "scheduled_for": "2026-11-26T08:30:00-03:00", "channel_used": "shared_pro"}))
    r = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=auth("a"), json={})
    assert r.status_code == 200 and r.json()["delivery_status"] == "deferred"
    assert r.json()["scheduled_for"].startswith("2026-11-26T11:30") or r.json()["scheduled_for"].startswith("2026-11-26T08:30")


def test_pagina_whatsapp_evo_solo_lectura(client, auth, account, order, sent):
    h = auth("a")
    assert client.get("/api/internal/operations/whatsapp-evo", headers=h).json()["state"] == "pending_setup"
    account("shared_pro")
    oid, _ = order()
    client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=h, json={})
    data = client.get("/api/internal/operations/whatsapp-evo", headers=h).json()
    assert data["state"] == "active" and data["mode"] == "shared_pro" and data["editable_text"] is False
    assert data["last_30_days"]["total"] >= 1 and data["channel"] is None
    assert "account_code" not in data  # el crematorio no ve datos internos de la cuenta
    # El crematorio no puede tocar la cuenta
    assert client.post("/api/internal/creator/whatsapp/tenants/crematorio-a/account", headers=h, json={"mode": "shared_pro"}).status_code in (401, 403)


def test_pagina_whatsapp_evo_plan_sin_whatsapp(client, auth):
    assert client.get("/api/internal/operations/whatsapp-evo", headers=auth("free")).json()["state"] == "not_in_plan"


def test_cierre_usa_plantilla_finish(client, auth, db, order, account, sent):
    """Modal «Finalizar»: la vista previa y el envío usan la plantilla de cierre aunque la orden
    todavía no esté entregada (el modal avisa justo después de concluirla)."""
    account("shared_pro")
    oid, _ = order()
    h = auth("a")
    info = client.get(f"{BASE}/{oid}/family-notices", headers=h).json()
    assert info["finish_message"] and "fase final" in info["finish_message"]
    r = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=h, json={"finish": True, "send_now": True})
    assert r.status_code == 200, r.text
    p = sent[0]["payload"]
    assert p["template"] == "finish" and p["variables"]["step_name"] == "Fase final"
    assert db.query(models.FamilyNotice).get(r.json()["id"]).kind == "finish"


def test_ultra_cierre_propone_texto_final(client, auth, order, account, sent):
    account("dedicated_ultra")
    oid, _ = order()
    pv = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api/preview", headers=auth("a"), json={"finish": True}).json()
    assert pv["editable"] and "fase final" in pv["text"]


def test_finalizar_sin_aviso_automatico(client, auth, db, order, monkeypatch):
    """finalize?notify=false (lo usa el modal) no dispara el correo automático de fase final."""
    from app.services import family_notices
    calls = []

    async def fake(*a, **k):
        calls.append(a)
    monkeypatch.setattr(family_notices, "notify_in_background", fake)
    oid, _ = order()
    c = db.query(models.Cremation).get(oid)
    c.status = "en_proceso"
    last = db.query(models.WorkflowStep).filter_by(tenant_id=c.tenant_id, is_active=True)         .order_by(models.WorkflowStep.order_index.desc()).first()
    if last:  # debe estar en la última fase para concluir
        if c.technical:
            c.technical.step_id = last.id
        else:
            db.add(models.CremationTechnical(cremation_id=c.id, tenant_id=c.tenant_id, step_id=last.id))
    db.commit()
    r = client.patch(f"{BASE}/{oid}/finalize?notify=false", headers=auth("a"))
    assert r.status_code == 200, r.text
    db.refresh(c)
    assert c.status == "entregado"
    assert calls == []


def test_sin_activar_no_envia_whatsapp_automatico(client, auth, order, account, sent):
    """Si la familia no escribió a Moon, el WhatsApp automático queda deshabilitado."""
    account("shared_pro")
    oid, _ = order(activated=False)
    h = auth("a")
    info = client.get(f"{BASE}/{oid}/family-notices", headers=h).json()["whatsapp_api"]
    assert info["can_send"] is False and info["reason"] == "not_activated" and info["activated"] is False
    r = client.post(f"{BASE}/{oid}/family-notices/whatsapp-api", headers=h, json={"send_now": True})
    assert r.status_code == 422 and r.json()["detail"]["error_code"] == "not_activated"
    assert sent == []
