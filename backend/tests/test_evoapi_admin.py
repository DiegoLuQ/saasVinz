"""Panel del SuperAdmin para WhatsApp EvoAPI (/api/internal/creator/whatsapp).
EvoAPI se simula: nunca crea cuentas ni QR reales."""
import pytest

from app import models
from app.core.config import settings
from app.services import evoapi

BASE = "/api/internal/creator/whatsapp"


@pytest.fixture(autouse=True)
def evo(monkeypatch):
    monkeypatch.setattr(settings, "EVOAPI_BASE_URL", "http://evo.test")
    monkeypatch.setattr(settings, "EVOAPI_API_KEY", "evo_key")
    monkeypatch.setattr(settings, "EVOAPI_ADMIN_KEY", "evo_admin")
    monkeypatch.setattr(settings, "EVOAPI_WEBHOOK_SECRET", "whsec")
    calls = []

    def upsert(tenant, **kw):
        calls.append(("upsert", kw))
        return {"account_code": f"acc_t{tenant.id}", "external_ref": f"tenant_{tenant.id}",
                "channel_mode": kw["mode"], "status": kw["status"], "fallback_to_shared": kw["fallback_to_shared"]}

    def patch(code, **kw):
        calls.append(("patch", kw))
        return {"account_code": code, **{k: v for k, v in kw.items() if v is not None}}

    monkeypatch.setattr(evoapi, "upsert_account", upsert)
    monkeypatch.setattr(evoapi, "patch_account", patch)
    monkeypatch.setattr(evoapi, "health", lambda: {"status": "ok", "active_shared_channel": "sandbox_wsp",
                                                    "channels": [{"name": "sandbox_wsp", "state": "open", "phone": "56992785688"}]})
    monkeypatch.setattr(evoapi, "channel_connect", lambda code: {"qr_base64": "iVBORw0KGgo", "expires_in": 60})
    monkeypatch.setattr(evoapi, "channel_status", lambda code: {"status": "connected", "state": "open", "phone_number": "56988776655"})
    monkeypatch.setattr(evoapi, "shared_switch", lambda target: {"success": True, "active": target})
    monkeypatch.setattr(evoapi, "sync_workflow", lambda code, payload: calls.append(("workflow", payload)) or {"success": True})
    return calls


@pytest.fixture
def clean(db, world):
    t = db.query(models.Tenant).get(world["tenant_a"])
    old_phone = t.phone
    yield
    db.expire_all()
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_account_code = None
    t.evoapi_config = None
    t.phone = old_phone
    db.commit()


def test_solo_superadmin(client, auth):
    assert client.get(f"{BASE}/overview", headers=auth("a")).status_code in (401, 403)
    assert client.post(f"{BASE}/tenants/crematorio-a/account", headers=auth("a"), json={"mode": "shared_pro"}).status_code in (401, 403)


def test_overview_muestra_gateway_y_crematorios(client, auth, world, clean):
    r = client.get(f"{BASE}/overview", headers=auth("creator"))
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["configured"] and data["health"]["active_shared_channel"] == "sandbox_wsp"
    slugs = {t["slug"]: t for t in data["tenants"]}
    assert "crematorio-a" in slugs and slugs["crematorio-a"]["plan_allows"]   # PRO
    assert "crematorio-free" not in slugs                                    # FREE sin la característica
    assert "EVOAPI" not in r.text and "evo_admin" not in r.text               # las claves nunca salen


def test_crear_cuenta_pro_y_suspender(client, auth, db, world, evo, clean, monkeypatch):
    h = auth("creator")
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.phone = "+56 9 8888 7777"  # teléfono del perfil del crematorio
    db.commit()
    r = client.post(f"{BASE}/tenants/crematorio-a/account", headers=h, json={"mode": "shared_pro"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["account_code"] == f"acc_t{world['tenant_a']}" and out["mode"] == "shared_pro"
    assert out["active_mode"] == "shared_pro" and out["tenant_phone"] == "56988887777"
    kw = evo[0][1]
    assert kw["mode"] == "shared_pro" and kw["channel_name"] is None and kw["fallback_to_shared"] is False
    assert kw["tenant_phone"] == "56988887777"

    r = client.patch(f"{BASE}/tenants/crematorio-a/account", headers=h, json={"status": "suspended"})
    assert r.status_code == 200 and r.json()["status"] == "suspended" and r.json()["active_mode"] is None
    r = client.patch(f"{BASE}/tenants/crematorio-a/account", headers=h, json={"status": "active"})
    assert r.json()["active_mode"] == "shared_pro"


def test_ultra_qr_y_estado_del_chip(client, auth, db, world, evo, clean):
    h = auth("creator")
    # Sin cuenta dedicada no hay QR
    assert client.post(f"{BASE}/tenants/crematorio-a/channel/connect", headers=h).status_code == 409
    r = client.post(f"{BASE}/tenants/crematorio-a/account", headers=h, json={"mode": "dedicated_ultra", "fallback_to_shared": True})
    assert r.status_code == 200 and r.json()["channel_name"] == "ultra_crematorio_a"
    up = [c for c in evo if c[0] == "upsert"][-1]
    assert up[1]["channel_name"] == "ultra_crematorio_a" and up[1]["fallback_to_shared"] is True
    assert evo[-1][0] == "workflow"  # la cuenta nueva recibe sus etapas
    qr = client.post(f"{BASE}/tenants/crematorio-a/channel/connect", headers=h).json()
    assert qr["qr_base64"] and qr["expires_in"] == 60
    st = client.get(f"{BASE}/tenants/crematorio-a/channel", headers=h).json()
    assert st["status"] == "connected" and st["phone"] == "56988776655"
    db.expire_all()
    assert db.query(models.Tenant).get(world["tenant_a"]).evoapi_config["channel"]["status"] == "connected"


def test_telefono_de_atencion_es_el_del_perfil(client, auth, db, world, evo, clean, monkeypatch):
    """tenant_phone = teléfono del perfil del crematorio (no se elige en el admin). Cuando el
    crematorio lo cambia en Configuración → General, se envía a EvoAPI con PATCH."""
    from app.services import evoapi_contact
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.phone = "123"  # inválido = sin teléfono (EvoAPI omite la frase)
    db.commit()
    r = client.post(f"{BASE}/tenants/crematorio-a/account", headers=auth("creator"), json={"mode": "shared_pro", "tenant_phone": "56911112222"})
    assert r.status_code == 200 and r.json()["tenant_phone"] is None  # lo enviado a mano se ignora
    assert [c for c in evo if c[0] == "upsert"][-1][1]["tenant_phone"] is None

    patches = []
    monkeypatch.setattr(evoapi, "_request", lambda method, path, **kw: patches.append((method, path, kw["json"])) or (200, {}))
    monkeypatch.setattr(evoapi_contact, "schedule", lambda tenant: evoapi_contact._run(tenant.id))  # sin hilo
    r = client.patch("/api/internal/tenants/me", headers=auth("a"), json={"phone": "+56 9 7777 6666"})
    assert r.status_code == 200, r.text
    assert patches == [("PATCH", f"/v1/accounts/acc_t{world['tenant_a']}", {"tenant_phone": "56977776666"})]
    db.expire_all()
    t = db.query(models.Tenant).get(world["tenant_a"])
    assert t.evoapi_config["tenant_phone"] == "56977776666" and not evoapi_contact.needs_sync(t)
    # Sin cambios no se vuelve a enviar
    assert evoapi_contact.sync_pending(db) == 0 and len(patches) == 1


def test_error_de_evoapi_no_es_500(client, auth, monkeypatch, clean):
    def boom(tenant, **kw):
        raise evoapi.EvoApiError(0, "network_error", "El servicio de WhatsApp no respondió.")
    monkeypatch.setattr(evoapi, "upsert_account", boom)
    r = client.post(f"{BASE}/tenants/crematorio-a/account", headers=auth("creator"), json={"mode": "shared_pro"})
    assert r.status_code == 502 and r.json()["detail"]["error_code"] == "network_error"


def test_conmutar_canal_compartido(client, auth, db):
    r = client.post(f"{BASE}/shared-channel/switch", headers=auth("creator"), json={"target_instance": "vinzer_pro_backup"})
    assert r.status_code == 200
    db.expire_all()
    assert db.query(models.SaaSConfig).first().evoapi_state["shared_channel"]["channel"] == "vinzer_pro_backup"


# --- Conexión con EvoAPI desde el admin ---------------------------------------------

@pytest.fixture
def clean_connection(db):
    cfg = db.query(models.SaaSConfig).first()
    before = cfg.evoapi_connection
    cfg.evoapi_connection = None
    db.commit()
    evoapi.reset_connection_cache()
    yield cfg
    db.refresh(cfg)
    cfg.evoapi_connection = before
    db.commit()
    evoapi.reset_connection_cache()


def test_conexion_se_guarda_cifrada_y_manda_sobre_env(client, auth, db, clean_connection):
    url = "/api/internal/creator/whatsapp/connection"
    assert client.get(url, headers=auth("creator")).json()["source"] == "env"
    r = client.put(url, headers=auth("creator"), json={
        "base_url": "https://evo.ejemplo.cl/", "api_key": "evo_live_abc123456789",
        "admin_key": "evo_admin_zzz987654321", "webhook_secret": "whsec_nuevo_123456"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["source"] == "db" and out["base_url"] == "https://evo.ejemplo.cl"
    assert out["keys"]["api_key"]["set"] and "abc123456789" not in str(out)
    db.refresh(clean_connection)
    raw = clean_connection.evoapi_connection
    assert raw["api_key"] != "evo_live_abc123456789"  # cifrada
    c = evoapi.connection()
    assert c["api_key"] == "evo_live_abc123456789" and c["webhook_secret"] == "whsec_nuevo_123456"
    # Vacío = se mantiene la clave guardada
    client.put(url, headers=auth("creator"), json={"base_url": "https://evo2.ejemplo.cl"})
    assert evoapi.connection()["admin_key"] == "evo_admin_zzz987654321"
    assert evoapi.connection()["base_url"] == "https://evo2.ejemplo.cl"


def test_conexion_solo_superadmin_y_url_valida(client, auth, clean_connection):
    url = "/api/internal/creator/whatsapp/connection"
    assert client.get(url, headers=auth("a")).status_code in (401, 403)
    r = client.put(url, headers=auth("creator"), json={"base_url": "ftp://x.cl", "api_key": "k" * 12})
    assert r.status_code == 400


def test_modo_de_envio_desde_el_admin_manda_sobre_env(client, auth, monkeypatch, clean_connection):
    url = f"{BASE}/delivery"
    monkeypatch.setattr(settings, "EVOAPI_TEST_ALLOWED_TO", "56982395940")
    assert client.get(url, headers=auth("a")).status_code in (401, 403)
    d = client.get(url, headers=auth("creator")).json()
    assert d["source"] == "env" and d["mode"] == "test" and d["numbers"] == ["56982395940"]
    assert not evoapi.recipient_allowed("56931738491")
    # Prueba con la lista del admin (el .env deja de mandar)
    r = client.put(url, headers=auth("creator"), json={"mode": "test", "numbers": ["+56 9 3173 8491", "931738491", ""]})
    assert r.status_code == 200, r.text
    assert r.json()["source"] == "admin" and r.json()["numbers"] == ["56931738491"]
    assert evoapi.recipient_allowed("56931738491") and not evoapi.recipient_allowed("56982395940")
    assert client.put(url, headers=auth("creator"), json={"mode": "test", "numbers": ["123"]}).status_code == 400
    # Guardar la conexión no borra el modo de envío
    client.put(f"{BASE}/connection", headers=auth("creator"), json={"base_url": "https://evo.ejemplo.cl", "api_key": "evo_live_abc123456789"})
    assert evoapi.delivery()["numbers"] == ["56931738491"]
    # Producción = a todas las familias
    client.put(url, headers=auth("creator"), json={"mode": "live", "numbers": []})
    assert evoapi.recipient_allowed("56911111111")
    assert client.get(f"{BASE}/overview", headers=auth("creator")).json()["delivery"]["mode"] == "live"


def test_detalle_liviano_no_llama_a_evoapi(client, auth, monkeypatch):
    def boom(*a, **k):
        raise AssertionError("no debe llamar a EvoAPI")
    monkeypatch.setattr(evoapi, "active_channel", boom)
    monkeypatch.setattr(evoapi, "active_numbers", boom)
    r = client.get(f"{BASE}/tenants/crematorio-a?light=true", headers=auth("creator"))
    assert r.status_code == 200 and "sender" not in r.json() and "plan_allows" in r.json()


def test_nombre_del_angelito_fijo_en_pro_y_libre_en_ultra(client, auth, evo, clean):
    """bot_name: PRO (número compartido) siempre «Moon»; ULTRA (chip propio) el que se escriba."""
    h = auth("creator")
    r = client.post(f"{BASE}/tenants/crematorio-a/account", headers=h, json={"mode": "shared_pro", "assistant_name": "Anubis"})
    assert r.status_code == 200 and r.json()["assistant_name"] == "Moon"
    assert [c for c in evo if c[0] == "upsert"][-1][1]["bot_name"] == "Moon"

    r = client.post(f"{BASE}/tenants/crematorio-a/account", headers=h, json={"mode": "dedicated_ultra", "assistant_name": "Anubis"})
    assert r.status_code == 200 and r.json()["assistant_name"] == "Anubis"
    assert [c for c in evo if c[0] == "upsert"][-1][1]["bot_name"] == "Anubis"

    r = client.post(f"{BASE}/tenants/crematorio-a/account", headers=h, json={"mode": "dedicated_ultra", "assistant_name": ""})
    assert r.json()["assistant_name"] == "Moon"  # vacío = vuelve a Moon


def test_ver_lo_que_enviamos(client, auth, db, world, evo, clean):
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.phone = "+56 9 8888 7777"
    db.commit()
    client.post(f"{BASE}/tenants/crematorio-a/account", headers=auth("creator"), json={"mode": "shared_pro"})
    r = client.get(f"{BASE}/tenants/crematorio-a/sent-data", headers=auth("creator"))
    assert r.status_code == 200, r.text
    reqs = {x["title"]: x for x in r.json()["requests"]}
    acc = reqs["Cuenta del crematorio"]["body"]
    assert acc["tenant_phone"] == "56988887777" and acc["bot_name"] == "Moon" and acc["channel_mode"] == "shared_pro"
    assert "stages" in reqs["Flujo operativo"]["body"]
    assert "evo_key" not in r.text and "evo_admin" not in r.text  # nunca las claves
    assert client.get(f"{BASE}/tenants/crematorio-a/sent-data", headers=auth("a")).status_code in (401, 403)


def test_estado_on_off(client, auth, monkeypatch):
    from app.services import evoapi
    monkeypatch.setattr(evoapi, "configured", lambda: True)
    monkeypatch.setattr(evoapi, "health", lambda: {"status": "ok", "active_shared_channel": "vinzer_pro_shared",
                                                   "channels": [{"name": "vinzer_pro_shared", "state": "open"}]})
    r = client.get(f"{BASE}/status", headers=auth("creator"))
    assert r.status_code == 200 and r.json()["state"] == "on" and r.json()["ms"] >= 0
    assert r.json()["channels"] == [{"name": "vinzer_pro_shared", "state": "open"}]

    def down():
        raise evoapi.EvoApiError(0, "network_error", "El servicio de WhatsApp no respondió.")
    monkeypatch.setattr(evoapi, "health", down)
    assert client.get(f"{BASE}/status", headers=auth("creator")).json()["state"] == "off"

    def rejected():
        raise evoapi.EvoApiError(401, "unauthorized", "API Key inválida")
    monkeypatch.setattr(evoapi, "health", rejected)
    out = client.get(f"{BASE}/status", headers=auth("creator")).json()
    assert out["state"] == "error" and out["http_status"] == 401
    assert client.get(f"{BASE}/status", headers=auth("a")).status_code in (401, 403)


def test_interruptor_de_la_conexion_con_evoapi(client, auth, db, monkeypatch):
    """«Desactivar conexión»: Vinzer deja de llamar a EvoAPI sin borrar las claves."""
    from app.services import evoapi
    h = auth("creator")
    monkeypatch.setattr(evoapi, "connection", evoapi.connection)  # restaurado al terminar
    r = client.put("/api/internal/creator/whatsapp/connection/enabled", headers=h, json={"enabled": False})
    assert r.status_code == 200 and r.json()["enabled"] is False
    try:
        assert not evoapi.enabled() and not evoapi.configured()
        assert client.get("/api/internal/creator/whatsapp/status", headers=h).json()["state"] == "disabled"
        assert client.put("/api/internal/creator/whatsapp/connection/enabled", headers=auth("a"),
                          json={"enabled": True}).status_code in (401, 403)
    finally:
        r = client.put("/api/internal/creator/whatsapp/connection/enabled", headers=h, json={"enabled": True})
    assert r.json()["enabled"] is True and evoapi.enabled()
