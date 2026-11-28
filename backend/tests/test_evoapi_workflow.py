"""Flujo Operativo → EvoAPI (PUT /v1/accounts/{code}/workflow). EvoAPI se simula."""
import pytest

from app import models
from app.core.config import settings
from app.services import evoapi, evoapi_workflow


@pytest.fixture
def evo(monkeypatch, db, world):
    monkeypatch.setattr(settings, "EVOAPI_BASE_URL", "http://evo.test")
    monkeypatch.setattr(settings, "EVOAPI_API_KEY", "evo_key")
    evoapi.reset_connection_cache()
    sent = []
    monkeypatch.setattr(evoapi, "sync_workflow", lambda code, payload: sent.append((code, payload)) or {"success": True})
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_account_code = "acc_wf"
    t.evoapi_config = {"mode": "shared_pro", "status": "active"}
    db.commit()
    yield sent
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_account_code = None
    t.evoapi_config = None
    db.commit()


def _tenant(db, world):
    db.expire_all()
    return db.query(models.Tenant).get(world["tenant_a"])


def test_payload_etapas_activas_y_final(db, world, evo):
    t = _tenant(db, world)
    p = evoapi_workflow.build_payload(db, t)
    steps = (db.query(models.WorkflowStep).filter_by(tenant_id=t.id, is_active=True)
             .order_by(models.WorkflowStep.order_index, models.WorkflowStep.id).all())
    assert p["opt_out_keyword"] == "STOPNOT" and "{opt_out_keyword}" in p["opt_out_footer_template"]
    assert [s["stage_code"] for s in p["stages"]] == [f"vz_step_{s.id}" for s in steps]
    assert [s["stage_order"] for s in p["stages"]] == list(range(1, len(steps) + 1))
    if steps:
        assert p["stages"][-1]["is_final"] is True and not any(s["is_final"] for s in p["stages"][:-1])
        assert "{mascota}" in p["stages"][0]["message_template"] and "{codigo}" in p["stages"][0]["message_template"]


def test_sync_guarda_estado_y_recuperacion_solo_si_cambio(db, world, evo):
    t = _tenant(db, world)
    st = evoapi_workflow.sync(db, t)
    db.commit()
    assert st["synced_at"] and st["error"] is None and len(evo) == 1 and evo[0][0] == "acc_wf"
    assert not evoapi_workflow.needs_sync(db, _tenant(db, world))
    step = models.WorkflowStep(tenant_id=world["tenant_a"], name="Fase nueva wf", order_index=999, is_active=True)
    db.add(step)
    db.commit()
    try:
        assert evoapi_workflow.needs_sync(db, _tenant(db, world))
        assert evoapi_workflow.sync_pending(db) == 1 and len(evo) == 2
        assert evo[-1][1]["stages"][-1]["stage_name"] == "Fase nueva wf"
        assert evoapi_workflow.sync_pending(db) == 0 and len(evo) == 2  # sin cambios no reenvía
    finally:
        db.delete(db.query(models.WorkflowStep).get(step.id))
        db.commit()


def test_fallo_queda_registrado_y_se_reintenta(db, world, evo, monkeypatch):
    def boom(code, payload):
        raise evoapi.EvoApiError(0, "network_error", "El servicio de WhatsApp no respondió.")
    monkeypatch.setattr(evoapi, "sync_workflow", boom)
    t = _tenant(db, world)
    st = evoapi_workflow.sync(db, t)
    db.commit()
    assert "no respondió" in st["error"] and not st["synced_at"]
    assert evoapi_workflow.needs_sync(db, _tenant(db, world))


def test_guardar_paso_programa_el_envio(client, auth, db, world, evo, monkeypatch):
    called = []
    monkeypatch.setattr(evoapi_workflow, "schedule", lambda t: called.append(t.id if t else None))
    r = client.post("/api/internal/operations/steps", headers=auth("a"), json={"name": "Fase wf api", "order_index": 998})
    assert r.status_code == 200, r.text
    sid = r.json()["id"]
    try:
        r = client.put(f"/api/internal/operations/steps/{sid}", headers=auth("a"), json={"name": "Fase wf api 2"})
        assert r.status_code == 200
        assert called == [world["tenant_a"], world["tenant_a"]]
    finally:
        db.delete(db.query(models.WorkflowStep).get(sid))
        db.commit()


def test_boton_sincronizar_flujo(client, auth, db, world, evo):
    r = client.post("/api/internal/creator/whatsapp/tenants/crematorio-a/workflow/sync", headers=auth("creator"))
    assert r.status_code == 200, r.text
    assert r.json()["workflow"]["synced_at"] and len(evo) == 1
    assert client.post("/api/internal/creator/whatsapp/tenants/crematorio-a/workflow/sync", headers=auth("a")).status_code in (401, 403)
