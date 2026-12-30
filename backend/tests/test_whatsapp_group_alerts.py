"""Alertas PUSH al grupo de WhatsApp del equipo (PRO y ULTRA, publica el bot admin del grupo en EvoAPI), un grupo por evento.
EvoAPI se simula: nunca lista ni publica en grupos reales."""
from types import SimpleNamespace

import pytest

from app import models
from app.core.config import settings
from app.services import evoapi
from app.services import whatsapp_group_alerts as ga

BASE = "/api/internal/creator/whatsapp"
ORIGINAL_LIST_GROUPS = evoapi.list_groups  # el fixture autouse la reemplaza
GROUPS = [
    {"group_code": "grp_a_ingresos", "name": "🐾 Ingresos A", "jid": "1203@g.us",
     "invite_url": "https://chat.whatsapp.com/AAA", "announce_only": True},
    {"group_code": "grp_a_urgencias", "name": "🚨 Urgencias A", "jid": "1204@g.us",
     "invite_url": None, "announce_only": False},
]


@pytest.fixture(autouse=True)
def evo(monkeypatch):
    monkeypatch.setattr(settings, "EVOAPI_BASE_URL", "http://evo.test")
    monkeypatch.setattr(settings, "EVOAPI_API_KEY", "evo_key")
    monkeypatch.setattr(settings, "EVOAPI_ADMIN_KEY", "evo_admin")
    monkeypatch.setattr(settings, "EVOAPI_WEBHOOK_SECRET", "whsec")
    monkeypatch.setattr(evoapi, "upsert_account", lambda tenant, **kw: {
        "account_code": f"acc_t{tenant.id}", "channel_mode": kw["mode"], "status": kw["status"],
        "fallback_to_shared": kw["fallback_to_shared"]})
    monkeypatch.setattr(evoapi, "sync_workflow", lambda code, payload: {"success": True})
    monkeypatch.setattr(evoapi, "list_groups", lambda code: [dict(g) for g in GROUPS])
    # Lista global de EvoAPI: un grupo de otro crematorio y uno compartido «Global»
    monkeypatch.setattr(evoapi, "list_all_groups", lambda: [
        {"group_code": "grp_otro_crematorio", "name": "Otro", "assigned": {"account_code": "acc_otro", "external_ref": "tenant_999", "tenant_name": "Otro"}},
        {"group_code": "grp_global_dueno", "name": "Dueño Vinzer", "assigned": None, "is_managed_broadcast": True},
    ])
    sent = []

    def publish(payload, key):
        sent.append((payload, key))
        return {"success": True, "dispatch": {"group_code": payload["group_code"], "group_jid": "1203@g.us",
                                              "status": "sent", "provider_message_id": "BAE1"}}

    monkeypatch.setattr(ga, "publish", publish)
    return sent


@pytest.fixture
def clean(db, world):
    yield
    db.expire_all()
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_account_code = None
    t.evoapi_config = None
    db.commit()


@pytest.fixture
def ultra(monkeypatch):
    """El crematorio A es PRO en los datos de prueba: se simula un plan con la característica."""
    monkeypatch.setattr(ga, "plan_allows", lambda tenant: True)


@pytest.fixture
def live(monkeypatch):
    monkeypatch.setattr(evoapi, "delivery", lambda: {"mode": "live", "numbers": []})


def _dedicated(client, h):
    r = client.post(f"{BASE}/tenants/crematorio-a/account", headers=h, json={"mode": "dedicated_ultra"})
    assert r.status_code == 200, r.text


def _save(client, h, **body):
    return client.put(f"{BASE}/tenants/crematorio-a/group-alerts", headers=h, json=body)


def _tenant(db, world):
    db.expire_all()
    return db.query(models.Tenant).get(world["tenant_a"])


def test_solo_superadmin(client, auth):
    assert _save(client, auth("a"), enabled=True).status_code in (401, 403)
    assert client.get(f"{BASE}/tenants/crematorio-a/groups", headers=auth("a")).status_code in (401, 403)


def test_grupos_tambien_con_numero_compartido(client, auth, ultra, clean):
    """Desde 2026-12-10 publica el bot admin del grupo en EvoAPI: sirve con PRO (compartido)."""
    h = auth("creator")
    assert client.get(f"{BASE}/tenants/crematorio-a/groups", headers=h).status_code == 409  # sin cuenta
    client.post(f"{BASE}/tenants/crematorio-a/account", headers=h, json={"mode": "shared_pro"})
    assert client.get(f"{BASE}/tenants/crematorio-a/groups", headers=h).status_code == 200
    out = _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos"}).json()
    assert out["group_alerts"]["blocked"] is None
    _dedicated(client, h)
    groups = client.get(f"{BASE}/tenants/crematorio-a/groups", headers=h).json()["groups"]
    assert [g["group_code"] for g in groups if g["scope"] == "own"] == ["grp_a_ingresos", "grp_a_urgencias"]
    assert groups[0]["announce_only"] and groups[0]["invite_url"]


def test_plan_sin_la_caracteristica_no_la_incluye(client, auth, clean, monkeypatch):
    monkeypatch.setattr(ga, "plan_allows", lambda tenant: False)
    h = auth("creator")
    _dedicated(client, h)
    out = _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos"}).json()["group_alerts"]
    assert out["blocked"] == "not_in_plan"
    assert client.post(f"{BASE}/tenants/crematorio-a/group-alerts/test", headers=h).status_code == 409


def test_un_grupo_por_evento_y_solo_los_de_su_cuenta(client, auth, db, world, ultra, live, clean):
    h = auth("creator")
    _dedicated(client, h)
    # Un grupo asignado a otro crematorio en EvoAPI se rechaza (ni siquiera escrito a mano)
    assert _save(client, h, enabled=True, routes={"form_submission": "grp_otro_crematorio"}).status_code == 409
    st = _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos",
                                                "product_request": "grp_a_urgencias"}).json()["group_alerts"]
    assert st["routes"]["form_submission"] == "grp_a_ingresos" and st["routes"]["product_request"] == "grp_a_urgencias"
    cat = {c["key"]: c for c in st["catalog"]}
    assert cat["form_submission"]["blocked"] is None
    assert cat["product_request"]["blocked"] == "event_soon"  # elegido, pero Vinzer aún no lo dispara
    assert cat["moon_activated"]["blocked"] == "no_group"
    t = _tenant(db, world)
    p = ga.build_payload(t, SimpleNamespace(id=7, code="ABC1234567", created_at=None,
                                            owner_data={"fullName": "Ana"}, pet_data={"name": "Luna"},
                                            selected_services=[]))
    assert p["group_code"] == "grp_a_ingresos" and p["account_code"] == t.evoapi_account_code
    assert p["json_payload"]["subtitle"] == t.name
    assert [k["label"] for k in p["json_payload"]["kpis"]] == ["Plan", "Mascota"]
    assert {"label": "Cliente", "value": "Ana"} in p["json_payload"]["rows"]
    # «No enviar» quita el grupo del evento
    st = _save(client, h, enabled=True, routes={"form_submission": None}).json()["group_alerts"]
    assert st["routes"]["form_submission"] is None and st["routes"]["product_request"] == "grp_a_urgencias"
    assert ga.blocked_reason(_tenant(db, world)) == "no_group"


def test_si_evoapi_no_responde_se_mantiene_lo_guardado(client, auth, ultra, clean, monkeypatch):
    h = auth("creator")
    _dedicated(client, h)
    _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos"})

    def down(code):
        raise evoapi.EvoApiError(0, "network_error", "no respondió")

    monkeypatch.setattr(evoapi, "list_groups", down)
    assert client.get(f"{BASE}/tenants/crematorio-a/groups", headers=h).status_code == 502
    # Guardar sin cambiar el grupo funciona; cambiarlo sin poder verificarlo, no
    ok = _save(client, h, enabled=False, routes={"form_submission": "grp_a_ingresos"})
    assert ok.status_code == 200 and not ok.json()["group_alerts"]["enabled"]
    assert _save(client, h, enabled=True, routes={"form_submission": "grp_a_urgencias"}).status_code == 409


def test_formato_anterior_un_solo_grupo(db, world, clean):
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_config = {"group_alerts": {"enabled": True, "group_code": "grp_viejo", "events": {"form_submission": True}}}
    db.commit()
    c = ga.config(_tenant(db, world))
    assert c["routes"]["form_submission"] == "grp_viejo" and c["routes"]["product_request"] is None


def test_probar_publica_y_guarda_el_resultado(client, auth, ultra, evo, clean, monkeypatch):
    h = auth("creator")
    _dedicated(client, h)
    monkeypatch.setattr(evoapi, "delivery", lambda: {"mode": "test", "numbers": []})
    st = _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos"}).json()["group_alerts"]
    cat = {c["key"]: c for c in st["catalog"]}
    assert cat["form_submission"]["blocked"] == "test_mode" and cat["form_submission"]["can_test"]
    r = client.post(f"{BASE}/tenants/crematorio-a/group-alerts/test", headers=h)
    assert r.status_code == 200, r.text
    payload, key = evo[-1]
    assert payload["group_code"] == "grp_a_ingresos" and payload["send_mode"] == "both"
    assert payload["json_payload"]["Cliente"] == "Familia de prueba"
    assert key.startswith("vinzer_test_form_submission_")
    last = r.json()["group_alerts"]["last"]["form_submission"]
    assert last["ok"] and last["test"] and last["message_id"] == "BAE1"
    # Sin grupo para ese evento no se puede probar
    assert client.post(f"{BASE}/tenants/crematorio-a/group-alerts/test?event=moon_activated", headers=h).status_code == 409


def test_probar_evento_pronto_usa_su_grupo(client, auth, ultra, live, evo, clean):
    h = auth("creator")
    _dedicated(client, h)
    _save(client, h, enabled=True, routes={"product_request": "grp_a_urgencias"})
    r = client.post(f"{BASE}/tenants/crematorio-a/group-alerts/test?event=product_request", headers=h)
    assert r.status_code == 200, r.text
    payload, _ = evo[-1]
    assert payload["group_code"] == "grp_a_urgencias" and payload["metadata"]["event"] == "product_request"
    assert payload["json_payload"]["Solicitud"] == "PC-0012"
    assert client.post(f"{BASE}/tenants/crematorio-a/group-alerts/test?event=nada", headers=h).status_code == 409


def test_desactivar_y_disparo_en_segundo_plano(client, auth, db, world, ultra, live, clean, monkeypatch):
    h = auth("creator")
    _dedicated(client, h)
    _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos"})
    t = _tenant(db, world)
    assert ga.blocked_reason(t) is None
    started = []
    monkeypatch.setattr(ga.threading, "Thread", lambda target, args, daemon: SimpleNamespace(start=lambda: started.append(args)))
    assert ga.notify_submission(t, 123) and started == [(t.id, 123)]
    _save(client, h, enabled=False)
    t = _tenant(db, world)
    assert ga.blocked_reason(t) == "disabled" and not ga.notify_submission(t, 124)


def test_contenido_de_la_tarjeta(db, world):
    t = db.query(models.Tenant).get(world["tenant_a"])
    sub = SimpleNamespace(
        id=55, code="ABC1234567", created_at=None,
        owner_data={"fullName": "Carolina Soto", "commune": "Providencia", "phone": "+56 9 1234 5678"},
        pet_data={"name": "Bobby", "type": "Perro", "weightTier": {"label": "4,1 – 7 kg"}},
        selected_services=[{"type": "service", "name": "Retiro"}, {"type": "plan", "name": "Cremación Individual"}],
    )
    p = ga.build_payload(t, sub)["json_payload"]
    assert p["Cliente"] == "Carolina Soto" and p["Mascota"] == "Bobby (Perro)"
    assert p["Plan"] == "Cremación Individual" and p["Peso"] == "4,1 – 7 kg" and p["Ciudad"] == "Providencia"
    assert p["Seguimiento"].endswith(f"/{t.slug}/track/Bobby/ABC1234567")
    assert p["WhatsApp"] == "https://wa.me/56912345678" and "Teléfono" not in p
    sub.pet_data = {"name": "Luna", "weightKg": "14.5"}
    assert ga.build_payload(t, sub)["json_payload"]["Peso"] == "14,5 kg"


def test_reintenta_solo_red_y_5xx(monkeypatch):
    calls = []

    def flaky(payload, key):
        calls.append(key)
        if len(calls) < 3:
            raise evoapi.EvoApiError(503, "gateway_error", "caído")
        return {"success": True, "dispatch": {"provider_message_id": "X"}}

    monkeypatch.setattr(ga, "publish", flaky)
    r = ga.send_with_retry({}, "vinzer_lead_9", sleep=lambda s: None)
    assert r["ok"] and r["attempts"] == 3 and set(calls) == {"vinzer_lead_9"}  # misma llave

    def bad(payload, key):
        calls.append(key)
        raise evoapi.EvoApiError(422, "group_not_found", "no existe")

    calls.clear()
    monkeypatch.setattr(ga, "publish", bad)
    r = ga.send_with_retry({}, "vinzer_lead_10", sleep=lambda s: None)
    assert not r["ok"] and r["attempts"] == 1 and "group_not_found" in r["error"]


@pytest.fixture
def clean_push(db):
    cfg = db.query(models.SaaSConfig).first()
    before = cfg.evoapi_connection
    yield
    db.expire_all()
    cfg = db.query(models.SaaSConfig).first()
    cfg.evoapi_connection = before
    db.commit()
    evoapi.reset_connection_cache()


def test_catalogo_y_encendido_global(client, auth, db, world, ultra, live, clean, clean_push):
    h = auth("creator")
    assert client.get(f"{BASE}/push-events", headers=auth("a")).status_code in (401, 403)
    cat = client.get(f"{BASE}/push-events", headers=h).json()
    assert cat["endpoint"] == "/v1/broadcast/publish"
    ev = {e["key"]: e for e in cat["events"]}
    assert ev["form_submission"]["status"] == "active" and ev["form_submission"]["enabled"]
    assert ev["product_request"]["status"] == "soon"
    assert ev["form_submission"]["example"]["account_code"] and ev["form_submission"]["example"]["json_payload"]["Cliente"]
    assert client.put(f"{BASE}/push-events/no_existe", headers=h, json={"enabled": False}).status_code == 404

    _dedicated(client, h)
    _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos"})
    t = _tenant(db, world)
    assert ga.blocked_reason(t) is None
    off = client.put(f"{BASE}/push-events/form_submission", headers=h, json={"enabled": False}).json()
    assert not {e["key"]: e for e in off["events"]}["form_submission"]["enabled"]
    assert ga.blocked_reason(t) == "event_off"
    client.put(f"{BASE}/push-events/form_submission", headers=h, json={"enabled": True})
    assert ga.blocked_reason(t) is None


def test_lista_de_grupos_acepta_los_dos_formatos(monkeypatch):
    """EvoAPI documentó la lista con `group_code` y también solo con `jid`: ambos sirven."""
    monkeypatch.setattr(settings, "EVOAPI_BASE_URL", "http://evo.test")
    monkeypatch.setattr(settings, "EVOAPI_API_KEY", "evo_key")
    seen = {}

    def fake_request(method, path, **kw):
        seen.update(path=path, headers=kw.get("headers"))
        return 200, {"success": True, "groups": [
            {"group_code": "grp_a", "name": "Ingresos", "jid": "1@g.us", "invite_url": "https://chat.whatsapp.com/X",
             "announce_only": True},
            {"jid": "120363048921837492@g.us", "subject": "🚨 Alertas Operativas", "participants": 6, "is_admin": True},
            {"name": "sin identificador"},
        ]}

    monkeypatch.setattr(evoapi, "_request", fake_request)
    groups = ORIGINAL_LIST_GROUPS("acc_1")
    assert seen["path"] == "/v1/accounts/acc_1/groups" and seen["headers"]["x-api-key"] == "evo_key"
    assert [g["group_code"] for g in groups] == ["grp_a", "120363048921837492@g.us"]
    assert groups[1]["name"] == "🚨 Alertas Operativas" and groups[1]["participants"] == 6 and groups[1]["is_admin"]
    assert groups[0]["announce_only"] and groups[1]["invite_url"] is None


def test_grupo_por_jid_va_tambien_como_group_jid(db, world, clean):
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_config = {"group_alerts": {"enabled": True, "routes": {"form_submission": "120363048921837492@g.us"}}}
    db.commit()
    t = _tenant(db, world)
    sub = SimpleNamespace(id=8, code="ABC1234567", created_at=None, owner_data={}, pet_data={"name": "Luna"},
                          selected_services=[])
    p = ga.build_payload(t, sub)
    assert p["group_code"] == p["group_jid"] == "120363048921837492@g.us"
    t.evoapi_config = {"group_alerts": {"enabled": True, "routes": {"form_submission": "grp_a"}}}
    db.commit()
    assert "group_jid" not in ga.build_payload(_tenant(db, world), sub)


def test_vista_previa_sin_llamar_a_evoapi(client, auth, ultra, evo, clean):
    h = auth("creator")
    _dedicated(client, h)
    _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos"})
    r = client.get(f"{BASE}/tenants/crematorio-a/group-alerts/preview?event=form_submission", headers=h)
    assert r.status_code == 200, r.text
    pv = r.json()
    assert pv["endpoint"] == "/v1/broadcast/publish" and pv["payload"]["group_code"] == "grp_a_ingresos"
    assert pv["payload"]["metadata"]["alert_key"] == pv["idempotency_key"]
    assert pv["source"] in ("latest", "sample") and not any("evo_key" in x for x in pv["headers"])
    if pv["source"] == "latest":
        assert pv["idempotency_key"] == f"vinzer_lead_{pv['ref']['id']}"
    soon = client.get(f"{BASE}/tenants/crematorio-a/group-alerts/preview?event=product_request", headers=h).json()
    assert soon["source"] == "sample" and soon["payload"]["json_payload"]["Solicitud"] == "PC-0012"
    assert client.get(f"{BASE}/tenants/crematorio-a/group-alerts/preview?event=nada", headers=h).status_code == 404
    assert evo == []  # nada se publicó


def test_estado_de_conexion_con_cada_grupo(client, auth, db, world, ultra, clean, monkeypatch):
    h = auth("creator")
    _dedicated(client, h)
    _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos", "product_request": "grp_a_urgencias"})
    hl = client.get(f"{BASE}/tenants/crematorio-a/groups", headers=h).json()["health"]
    assert hl["form_submission"]["state"] == "ok" and hl["form_submission"]["group_name"] == "🐾 Ingresos A"
    assert hl["moon_activated"]["state"] == "none"
    # Grupo «solo anuncios» y el chip no es admin: no podrá publicar
    monkeypatch.setattr(evoapi, "list_groups", lambda code: [dict(GROUPS[0], is_admin=False)])
    hl = client.get(f"{BASE}/tenants/crematorio-a/group-alerts/health", headers=h).json()["health"]
    assert hl["form_submission"]["state"] == "warn" and hl["form_submission"]["reason"] == "not_admin_announce"
    assert hl["product_request"]["state"] == "warn" and hl["product_request"]["reason"] == "group_missing"

    def down(code):
        raise evoapi.EvoApiError(0, "network_error", "no respondió")

    monkeypatch.setattr(evoapi, "list_groups", down)
    out = client.get(f"{BASE}/tenants/crematorio-a/group-alerts/health", headers=h).json()
    assert not out["evoapi_ok"] and out["health"]["form_submission"]["state"] == "unknown"
    # Chip desconectado: nada saldrá
    t = _tenant(db, world)
    cfg = dict(t.evoapi_config)
    cfg["channel"] = {"status": "disconnected"}
    t.evoapi_config = cfg
    db.commit()
    assert ga.route_health(_tenant(db, world), list(GROUPS))["form_submission"]["reason"] == "chip_disconnected"


def test_historial_entrega_y_grupo_roto(client, auth, db, world, ultra, live, evo, clean, monkeypatch):
    from app.api.internal.common.models import Notification
    from app.services import evoapi_webhooks
    import uuid

    h = auth("creator")
    _dedicated(client, h)
    _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos"})
    r = client.post(f"{BASE}/tenants/crematorio-a/group-alerts/test", headers=h).json()["group_alerts"]
    entry = r["history"][0]
    assert entry["delivery"] == "accepted" and entry["group"] == "grp_a_ingresos" and entry["test"]
    key = evo[-1][0]["metadata"]["alert_key"]
    assert key == entry["alert_key"]

    t = _tenant(db, world)

    def hook(kind, **data):
        env = {"event_id": f"evt_{uuid.uuid4().hex}", "event_type": kind, "account_code": t.evoapi_account_code,
               "data": {"metadata": {"kind": "staff_alert", "alert_key": key}, **data}}
        _, res = evoapi_webhooks.handle_event(db, env)
        db.commit()
        return res

    assert hook("message.delivered", message_id="BAE1") == "staff_alert"
    assert hook("message.sent") == "staff_alert"  # no retrocede
    c = ga.config(_tenant(db, world))
    assert c["history"][0]["delivery"] == "delivered" and c["last"]["form_submission"]["delivery"] == "delivered"

    # EvoAPI rechaza porque el chip ya no está en el grupo → ruta rota + un aviso al SuperAdmin
    def gone(payload, k):
        raise evoapi.EvoApiError(403, "not_group_member", "el chip no es miembro")

    monkeypatch.setattr(ga, "publish", gone)
    before = db.query(Notification).filter(Notification.type == "whatsapp_group").count()
    for _ in range(2):
        assert client.post(f"{BASE}/tenants/crematorio-a/group-alerts/test", headers=h).status_code == 502
    db.expire_all()
    assert db.query(Notification).filter(Notification.type == "whatsapp_group").count() == before + 1
    st = ga.status(_tenant(db, world))
    assert {x["key"]: x for x in st["catalog"]}["form_submission"]["broken"]["group"] == "grp_a_ingresos"
    assert len(st["history"]) == 3 and st["history"][0]["delivery"] == "failed"
    assert ga.route_health(_tenant(db, world), list(GROUPS))["form_submission"]["reason"] == "send_rejected"
    # Cambiar de grupo limpia la marca
    _save(client, h, enabled=True, routes={"form_submission": "grp_a_urgencias"})
    assert ga.config(_tenant(db, world))["broken"] == {}
    db.query(Notification).filter(Notification.type == "whatsapp_group").delete()
    db.commit()


def test_toggle_enviar_alertas_en_modo_prueba(client, auth, db, world, ultra, clean, clean_push, monkeypatch):
    h = auth("creator")
    monkeypatch.setattr(evoapi, "delivery", lambda: {"mode": "test", "numbers": []})
    _dedicated(client, h)
    _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos"})
    assert ga.blocked_reason(_tenant(db, world)) == "test_mode"
    assert client.put(f"{BASE}/push-settings", headers=auth("a"), json={"send_in_test_mode": True}).status_code in (401, 403)
    cat = client.put(f"{BASE}/push-settings", headers=h, json={"send_in_test_mode": True}).json()
    assert cat["send_in_test_mode"] and cat["delivery_mode"] == "test"
    assert ga.blocked_reason(_tenant(db, world)) is None
    # Guardar la conexión no borra el ajuste
    assert evoapi.connection()["push_settings"]["send_in_test_mode"]
    client.put(f"{BASE}/push-settings", headers=h, json={"send_in_test_mode": False})
    assert ga.blocked_reason(_tenant(db, world)) == "test_mode"


def test_estado_del_chip_sin_account_code_se_reconoce_por_el_canal(client, auth, db, world, ultra, clean):
    """EvoAPI a veces avisa channel.status del chip ULTRA solo con `channel` (sin account_code):
    antes Vinzer lo guardaba como estado del número compartido."""
    from app.services import evoapi_webhooks
    import uuid

    h = auth("creator")
    _dedicated(client, h)
    _save(client, h, enabled=True, routes={"form_submission": "grp_a_ingresos"})
    t = _tenant(db, world)
    shared_before = dict((db.query(models.SaaSConfig).first().evoapi_state or {}).get("shared_channel") or {})
    channel = f"vinzer_ultra_{t.slug.replace('-', '')}"

    def hook(status, ch):
        env = {"event_id": f"evt_{uuid.uuid4().hex}", "event_type": "channel.status", "account_code": None,
               "data": {"account_code": None, "channel": ch, "status": status, "reason": "state=close, code=401"}}
        _, res = evoapi_webhooks.handle_event(db, env)
        db.commit()
        return res

    assert hook("disconnected", channel) == "tenant"
    t = _tenant(db, world)
    assert t.evoapi_config["channel"]["status"] == "disconnected" and t.evoapi_config["evo_channel"] == channel
    assert ga.route_health(t, list(GROUPS))["form_submission"]["reason"] == "chip_disconnected"
    # El compartido no se toca, y un canal desconocido sigue yendo al compartido
    db.expire_all()
    assert dict((db.query(models.SaaSConfig).first().evoapi_state or {}).get("shared_channel") or {}) == shared_before
    assert hook("connected", "vinzer_pro_shared") == "shared"
    from app.api.internal.common.models import Notification
    db.query(Notification).filter(Notification.type == "whatsapp_channel").delete()
    cfg = db.query(models.SaaSConfig).first()
    state = dict(cfg.evoapi_state or {})
    if shared_before:
        state["shared_channel"] = shared_before
    else:
        state.pop("shared_channel", None)
    cfg.evoapi_state = state
    db.commit()


def test_canal_desconocido_no_pisa_el_numero_compartido(db):
    from app.services import evoapi_webhooks
    import uuid

    cfg = db.query(models.SaaSConfig).first()
    before = dict(cfg.evoapi_state or {})
    env = {"event_id": f"evt_{uuid.uuid4().hex}", "event_type": "channel.status", "account_code": None,
           "data": {"account_code": None, "channel": "vinzer_ultra_nadie", "status": "disconnected"}}
    _, res = evoapi_webhooks.handle_event(db, env)
    db.commit()
    db.expire_all()
    assert res == "unknown_channel"
    assert (db.query(models.SaaSConfig).first().evoapi_state or {}).get("shared_channel") == before.get("shared_channel")


def test_miembros_del_grupo_marca_chip_y_telefono_oficial(monkeypatch):
    """GET /v1/broadcast/groups/{code}/participants: el chip que publica y el teléfono oficial
    salen marcados; un grupo que no es del chip de este crematorio = ValueError."""
    from types import SimpleNamespace
    from app.services import evoapi, whatsapp_group_alerts as wga

    t = SimpleNamespace(id=7, slug="x", phone="+56 9 1111 2222", evoapi_account_code="acc_7",
                        evoapi_config={"mode": "dedicated_ultra", "channel": {"phone": "56933334444"}})
    monkeypatch.setattr(evoapi, "list_groups", lambda code: [
        {"group_code": "grp_1", "name": "Equipo", "jid": "1@g.us", "announce_only": True}])
    monkeypatch.setattr(evoapi, "channel_status", lambda code: {"phone_number": "56933334444"})
    monkeypatch.setattr(evoapi, "_request", lambda *a, **k: (200, {
        "subject": "Equipo", "count": 3, "participants": [
            {"id": "56900000000@s.whatsapp.net", "phone": "56900000000", "admin": None, "tenant": None},
            {"id": "56911112222@s.whatsapp.net", "phone": "56911112222", "admin": "superadmin",
             "tenant": {"account_code": "acc_7", "external_ref": "tenant_7", "tenant_name": "X"}},
            {"id": "56933334444@s.whatsapp.net", "phone": "56933334444", "admin": None, "tenant": None},
        ]}))
    monkeypatch.setattr(evoapi, "connection", lambda: {"api_key": "k"})
    r = wga.group_members(t, "grp_1")
    assert [p["phone"] for p in r["participants"]][:2] == ["56933334444", "56911112222"]
    assert r["chip"] == {"phone": "56933334444", "in_group": True, "role": "member"}
    assert r["official"]["in_group"] and r["official"]["role"] == "superadmin"
    assert r["participants"][1]["is_this_tenant"]
    # «Solo anuncios» y el chip no es admin: no puede publicar
    assert r["announce_only"] and not r["can_publish"]
    import pytest
    with pytest.raises(ValueError):
        wga.group_members(t, "grp_de_otro")


def test_grupo_administrado_por_evoapi_no_depende_del_chip(monkeypatch):
    """Grupo de EvoAPI (is_managed_broadcast): publica su bot admin; chip caído o «solo
    anuncios» sin chip admin no lo bloquean."""
    from types import SimpleNamespace
    t = SimpleNamespace(id=9, evoapi_account_code="acc_9", evoapi_config={
        "mode": "dedicated_ultra", "status": "active", "channel": {"status": "disconnected"},
        "group_alerts": {"enabled": True, "routes": {"form_submission": "grp_m"}}})
    monkeypatch.setattr(ga, "account_block", lambda tenant: None)
    managed = [{"group_code": "grp_m", "name": "M", "announce_only": True, "is_admin": False, "is_managed_broadcast": True}]
    h = ga.route_health(t, managed)["form_submission"]
    assert h["state"] == "ok" and h["managed"]
    own = [{**managed[0], "is_managed_broadcast": False}]
    assert ga.route_health(t, own)["form_submission"]["reason"] == "chip_disconnected"


def test_grupo_compartido_y_codigo_escrito_a_mano(client, auth, db, world, ultra, live, clean):
    """Grupos compartidos «Global» (del dueño del SaaS) y códigos escritos a mano se aceptan;
    los de otro crematorio no aparecen en la lista."""
    h = auth("creator")
    _dedicated(client, h)
    r = client.get(f"{BASE}/tenants/crematorio-a/groups", headers=h).json()
    scopes = {g["group_code"]: g["scope"] for g in r["groups"]}
    assert scopes.get("grp_global_dueno") == "global" and "grp_otro_crematorio" not in scopes
    assert r["groups"][0]["scope"] == "own"  # propios primero
    assert r["publish_url"].endswith("/v1/broadcast/publish")
    st = _save(client, h, enabled=True, routes={"form_submission": "grp_global_dueno",
                                                "product_request": "grp_escrito_a_mano"})
    assert st.status_code == 200
    hl = client.get(f"{BASE}/tenants/crematorio-a/groups", headers=h).json()["health"]
    assert hl["form_submission"]["state"] == "ok" and hl["form_submission"]["scope"] == "global"
    assert hl["product_request"]["state"] == "warn"  # no aparece en EvoAPI: «Probar» lo confirma
    t = client.post(f"{BASE}/tenants/crematorio-a/group-alerts/test", headers=h).json()
    assert t["test_result"]["http_status"] == 200


# --- Resumen de órdenes abiertas (PULL de EvoAPI) ------------------------------------

def _get_open_orders(client, code, secret="whsec", ts=None, path=None):
    import hashlib
    import hmac
    import time
    path = path or f"/api/public/evoapi/accounts/{code}/open-orders"
    ts = str(ts if ts is not None else int(time.time()))
    sig = "sha256=" + hmac.new(secret.encode(), f"{ts}.GET.{path}".encode(), hashlib.sha256).hexdigest()
    return client.get(f"/api/public/evoapi/accounts/{code}/open-orders",
                      headers={"X-Evo-Timestamp": ts, "X-Evo-Signature": sig})


def _open_order(client, h, tag, status="pendiente"):
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"Kira {tag}", "species": "Canino", "customer_id": c["id"]}).json()
    r = client.post("/api/internal/cremations", headers=h, json={"pet_id": p["id"], "status": status})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def test_resumen_ordenes_abiertas_pull(client, auth, db, world, ultra, live, clean, evo):
    import uuid
    h = auth("creator")
    _dedicated(client, h)
    code = _tenant(db, world).evoapi_account_code

    # Firma: sin cabeceras, otra clave, otro path o timestamp viejo = 401; cuenta desconocida = 404
    url = f"/api/public/evoapi/accounts/{code}/open-orders"
    assert client.get(url).status_code == 401
    assert _get_open_orders(client, code, secret="otra").status_code == 401
    assert _get_open_orders(client, code, path="/api/public/evoapi/accounts/otra/open-orders").status_code == 401
    assert _get_open_orders(client, code, ts=1000).status_code == 401
    assert _get_open_orders(client, "acc_no_existe").status_code == 404

    # Sin grupo elegido para el evento = enabled false y sin órdenes
    tag = "1" + uuid.uuid4().hex[:5]  # empieza con número: el nombre se guarda con mayúscula inicial
    oid = _open_order(client, auth("a"), tag)
    done = _open_order(client, auth("a"), tag + "x", status="entregado")
    body = _get_open_orders(client, code).json()
    assert body["enabled"] is False and body["total"] == 0 and body["orders"] == [] and body["summary_text"] == ""

    _save(client, h, enabled=True, routes={"open_orders_digest": "grp_a_urgencias"})
    body = _get_open_orders(client, code).json()
    assert body["enabled"] is True and body["group_code"] == "grp_a_urgencias" and body["account_code"] == code
    pets = [o["pet_name"] for o in body["orders"]]
    assert f"Kira {tag}" in pets and f"Kira {tag}x" not in pets  # la entregada no está
    assert body["total"] >= 1 and body["summary_text"].startswith(f"📋 Órdenes abiertas ({body['total']})")
    assert body["dedupe_key"].startswith(f"vinzer_open_orders_{code}_")
    o = next(o for o in body["orders"] if o["pet_name"] == f"Kira {tag}")
    assert o["order_number"].startswith("OC ") and o["stage"] and o["plan"]
    assert "Fam" not in str(body)  # sin datos de la familia

    # El interruptor global apagado o el crematorio apagado = no publicar
    _save(client, h, enabled=False)
    assert _get_open_orders(client, code).json()["enabled"] is False
    _save(client, h, enabled=True)

    # «Probar» no aplica (lo publica EvoAPI); la vista previa muestra el GET real
    assert ga.send_test(db, _tenant(db, world), "open_orders_digest")["error"] == "pull_event"
    pv = ga.preview(db, _tenant(db, world), "open_orders_digest")
    assert pv["method"] == "GET" and pv["payload"]["enabled"] is True and not pv["can_test"]

    # El webhook de EvoAPI crea la entrada del historial y luego la actualiza
    t = _tenant(db, world)

    def hook(kind):
        env = {"event_id": f"evt_{uuid.uuid4().hex}", "event_type": kind, "account_code": code,
               "data": {"message_id": "BAE9", "metadata": {"kind": "open_orders_digest", "alert_key": body["dedupe_key"]}}}
        _, res = evoapi_webhooks.handle_event(db, env)
        db.commit()
        return res

    from app.services import evoapi_webhooks
    assert hook("message.sent") == "staff_alert"
    assert hook("message.delivered") == "staff_alert"
    hist = [x for x in ga.config(_tenant(db, world))["history"] if x.get("alert_key") == body["dedupe_key"]]
    assert len(hist) == 1 and hist[0]["event"] == "open_orders_digest" and hist[0]["delivery"] == "delivered"
    assert not evo  # Vinzer nunca publicó: lo hizo EvoAPI

    for i in (oid, done):
        client.delete(f"/api/internal/cremations/{i}?scope=order", headers=auth("a"))
    assert t is not None
