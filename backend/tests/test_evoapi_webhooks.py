"""Webhook de EvoAPI (POST /api/public/webhooks/evoapi) y recuperación con GET /v1/events.
Nunca llama a EvoAPI: los eventos se firman aquí y list_events se simula."""
import hashlib
import hmac
import json
import time
import uuid

import pytest

from app import models
from app.core.config import settings
from app.services import evoapi, evoapi_webhooks

URL = "/api/public/webhooks/evoapi"
SECRET = "whsec_pruebas"


@pytest.fixture(autouse=True)
def evo_settings(monkeypatch):
    monkeypatch.setattr(settings, "EVOAPI_BASE_URL", "http://evo.test")
    monkeypatch.setattr(settings, "EVOAPI_API_KEY", "evo_key")
    monkeypatch.setattr(settings, "EVOAPI_WEBHOOK_SECRET", SECRET)
    monkeypatch.setattr(settings, "EVOAPI_WEBHOOK_SECRET_FALLBACK", "")


def _post(client, envelope: dict, secret: str = SECRET, ts: int | None = None):
    raw = json.dumps(envelope).encode()
    ts = str(ts if ts is not None else int(time.time()))
    sig = "sha256=" + hmac.new(secret.encode(), f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()
    return client.post(URL, content=raw, headers={"Content-Type": "application/json",
                                                  "X-Evo-Timestamp": ts, "X-Evo-Signature": sig})


def _evt(event_type: str, account_code: str | None, data: dict) -> dict:
    return {"event_id": f"evt_{uuid.uuid4().hex[:16]}", "event_type": event_type,
            "occurred_at": "2026-11-25T14:30:07-03:00", "account_code": account_code, "data": data}


@pytest.fixture
def account(db, world):
    """Crematorio A con cuenta EvoAPI compartida."""
    code = f"acc_{uuid.uuid4().hex[:16]}"
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_account_code = code
    t.evoapi_config = {"mode": "shared_pro", "status": "active"}
    db.commit()
    yield code
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_account_code = None
    t.evoapi_config = None
    db.commit()


@pytest.fixture
def notice(db, world, client, auth):
    h = auth("a")
    tag = uuid.uuid4().hex[:6]
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Familia {tag}", "phone": "+56 9 8239 5940"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"Duki {tag}", "species": "Canino", "customer_id": c["id"]}).json()
    o = client.post("/api/internal/cremations", headers=h, json={"pet_id": p["id"], "status": "pendiente"}).json()
    n = models.FamilyNotice(tenant_id=world["tenant_a"], cremation_id=o["id"], kind="step", channel="whatsapp_api",
                            sent_to="56982395940", status="sent", delivery_status="queued",
                            provider_message_id=f"msg_{tag}")
    db.add(n)
    db.commit()
    yield {"id": n.id, "message_id": n.provider_message_id, "customer_id": c["id"]}
    # Devuelve el cupo mensual de órdenes del plan de prueba (lo comparten otros tests)
    client.delete(f"/api/internal/cremations/{o['id']}?scope=all", headers=h)


def test_firma_invalida_401_y_sin_secreto_503(client, monkeypatch):
    env = _evt("message.sent", None, {})
    assert _post(client, env, secret="otro").status_code == 401
    assert _post(client, env, ts=int(time.time()) - 400).status_code == 401
    assert client.post(URL, json=env).status_code == 401  # sin cabeceras
    monkeypatch.setattr(settings, "EVOAPI_WEBHOOK_SECRET", "")
    assert _post(client, env).status_code == 503  # 503 = EvoAPI reintenta


def test_estados_avanzan_y_no_retroceden(client, db, account, notice):
    meta = {"order_id": "ord_1", "notice_id": notice["id"]}
    base = {"message_id": notice["message_id"], "channel_used": "shared_pro", "fallback_applied": False, "metadata": meta}
    assert _post(client, _evt("message.sent", account, {**base, "status": "sent"})).status_code == 200
    r = _post(client, _evt("message.read", account, {**base, "status": "read", "read_at": "2026-11-25T14:32:15-03:00"}))
    assert r.status_code == 200 and r.json()["result"] == "ok"
    # un «delivered» atrasado no pisa el «read»
    _post(client, _evt("message.delivered", account, {**base, "status": "delivered", "delivered_at": "2026-11-25T14:30:07-03:00"}))
    db.expire_all()
    n = db.query(models.FamilyNotice).get(notice["id"])
    assert n.delivery_status == "read" and n.read_at is not None and n.delivered_at is not None
    assert n.channel_used == "shared_pro"


def test_evento_duplicado_se_procesa_una_vez(client, db, account, notice):
    env = _evt("message.failed", account, {"message_id": notice["message_id"], "error_code": "no_whatsapp",
                                           "error": "Sin WhatsApp", "metadata": {}})
    assert _post(client, env).json()["duplicate"] is False
    r = _post(client, env)
    assert r.status_code == 200 and r.json()["duplicate"] is True
    db.expire_all()
    n = db.query(models.FamilyNotice).get(notice["id"])
    assert n.delivery_status == "failed" and n.status == "failed" and n.error.startswith("no_whatsapp")


def test_busca_por_notice_id_si_no_hay_message_id_guardado(client, db, account, notice):
    n = db.query(models.FamilyNotice).get(notice["id"])
    n.provider_message_id = None
    db.commit()
    mid = f"msg_{uuid.uuid4().hex[:12]}"
    _post(client, _evt("message.sent", account, {"message_id": mid, "metadata": {"notice_id": notice["id"]}}))
    db.expire_all()
    n = db.query(models.FamilyNotice).get(notice["id"])
    assert n.provider_message_id == mid and n.delivery_status == "sent"


def test_superseded_solo_sobre_diferido(client, db, account, notice):
    n = db.query(models.FamilyNotice).get(notice["id"])
    n.delivery_status = "deferred"
    db.commit()
    _post(client, _evt("message.superseded", account, {"message_id": notice["message_id"],
                                                         "superseded_by_message_id": "msg_x", "metadata": {}}))
    db.expire_all()
    assert db.query(models.FamilyNotice).get(notice["id"]).delivery_status == "superseded"


def test_baja_y_alta_marcan_al_cliente(client, db, account, notice):
    r = _post(client, _evt("contact.opted_out", account, {"phone": "56982395940", "keyword": "BAJA", "scope": "ambiguous"}))
    # todos los clientes del crematorio con ese celular (la base de pruebas acumula varios)
    assert r.json()["result"].startswith("customers:") and r.json()["result"] != "customers:0"
    db.expire_all()
    c = db.query(models.Customer).get(notice["customer_id"])
    assert c.whatsapp_opt_out_at is not None and c.whatsapp_opt_out_scope == "ambiguous"
    _post(client, _evt("contact.opted_in", account, {"phone": "56982395940", "keyword": "ALTA", "scope": "order"}))
    db.expire_all()
    c = db.query(models.Customer).get(notice["customer_id"])
    assert c.whatsapp_opt_out_at is None and c.whatsapp_opt_out_scope is None


def test_cuenta_desconocida_responde_200(client, db):
    env = _evt("contact.opted_out", "acc_no_existe", {"phone": "56982395940"})
    r = _post(client, env)
    assert r.status_code == 200 and "unknown_account" in r.json()["result"]
    row = db.query(models.EvoapiEvent).get(env["event_id"])
    assert row and row.tenant_id is None


def test_canal_compartido_desconectado_avisa_al_superadmin(client, db):
    from app.api.internal.common.models import Notification
    env = _evt("channel.status", None, {"account_code": None, "channel": "vinzer_pro_backup",
                                        "previous_channel": "vinzer_pro_shared", "status": "switched_to_backup",
                                        "reason": "manual_superadmin_failover", "active_phone": "56999887766"})
    assert _post(client, env).json()["result"] == "shared"
    db.expire_all()
    state = db.query(models.SaaSConfig).first().evoapi_state
    assert state["shared_channel"]["channel"] == "vinzer_pro_backup"
    assert db.query(Notification).filter(Notification.type == "whatsapp_channel").count() >= 1


def test_chip_ultra_guarda_estado(client, db, world, account):
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_config = {"mode": "dedicated_ultra", "status": "active", "fallback_to_shared": True}
    db.commit()
    _post(client, _evt("channel.status", account, {"account_code": account, "status": "disconnected", "phone": "56988776655"}))
    db.expire_all()
    cfg = db.query(models.Tenant).get(world["tenant_a"]).evoapi_config
    assert cfg["channel"]["status"] == "disconnected" and cfg["channel"]["phone"] == "56988776655"


def test_recuperacion_procesa_eventos_y_avanza_la_marca(db, account, notice, monkeypatch):
    env = _evt("message.delivered", account, {"message_id": notice["message_id"], "metadata": {}})
    old = _evt("message.sent", account, {"message_id": notice["message_id"], "metadata": {}})
    calls = []
    pages = iter([
        {"events": [{"event_id": env["event_id"], "created_at": "2026-11-25T14:40:00-03:00", "payload": env}],
         "next_cursor": "c1", "has_more": True},
        {"events": [{"event_id": env["event_id"], "created_at": "2026-11-25T14:40:00-03:00", "payload": env},
                    {"event_id": old["event_id"], "created_at": "2026-11-25T14:30:00-03:00", "payload": old}],
         "next_cursor": None, "has_more": False},
    ])

    def fake(cursor=None, limit=100, since=None):
        calls.append((cursor, since))
        return next(pages)

    monkeypatch.setattr(evoapi, "list_events", fake)
    cfg = db.query(models.SaaSConfig).first()
    cfg.evoapi_state = {"events_since": "2026-11-25T14:20:00-03:00"}
    db.commit()
    assert evoapi_webhooks.recover_once(db) == 2  # el repetido de la 2.ª página no cuenta
    assert calls[0] == (None, "2026-11-25T14:10:00-03:00")  # marca − 10 min de margen
    assert calls[1][0] == "c1"
    db.expire_all()
    # el «sent» más antiguo no retrocede el «delivered»
    assert db.query(models.FamilyNotice).get(notice["id"]).delivery_status == "delivered"
    assert db.query(models.SaaSConfig).first().evoapi_state["events_since"].startswith("2026-11-25T14:40:00")
