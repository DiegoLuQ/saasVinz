"""Cliente EvoAPI (services/evoapi.py): teléfonos, protección de pruebas, firma y modo.
Nunca llama a EvoAPI: todo es lógica local."""
import hashlib
import hmac
import time
from types import SimpleNamespace

import pytest

from app.core.config import settings
from app.services import evoapi


@pytest.fixture
def evo_settings(monkeypatch):
    monkeypatch.setattr(settings, "EVOAPI_BASE_URL", "http://evo.test")
    monkeypatch.setattr(settings, "EVOAPI_API_KEY", "evo_key")
    monkeypatch.setattr(settings, "EVOAPI_ADMIN_KEY", "evo_admin")
    monkeypatch.setattr(settings, "EVOAPI_WEBHOOK_SECRET", "whsec_new")
    monkeypatch.setattr(settings, "EVOAPI_WEBHOOK_SECRET_FALLBACK", "whsec_old")
    monkeypatch.setattr(settings, "EVOAPI_TEST_ALLOWED_TO", "56982395940")
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    return settings


@pytest.mark.parametrize("raw,expected", [
    ("+56 9 8239 5940", "56982395940"),
    ("982395940", "56982395940"),
    ("82395940", "56982395940"),
    ("56982395940", "56982395940"),
    ("+56 2 2345 6789", None),   # fijo
    ("123", None),
    (None, None),
])
def test_normaliza_celular_chileno(raw, expected):
    assert evoapi.normalize_phone(raw) == expected


def test_fuera_de_produccion_solo_numeros_autorizados(evo_settings, monkeypatch):
    assert evoapi.recipient_allowed("56982395940")
    assert not evoapi.recipient_allowed("56911111111")
    monkeypatch.setattr(settings, "EVOAPI_TEST_ALLOWED_TO", "")
    assert not evoapi.recipient_allowed("56982395940")  # sin lista = a nadie
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    assert evoapi.recipient_allowed("56911111111")


def test_send_message_rechaza_destino_no_autorizado_sin_llamar(evo_settings, monkeypatch):
    def boom(*a, **k):
        raise AssertionError("no debe llamar a EvoAPI")
    monkeypatch.setattr(evoapi.httpx, "request", boom)
    with pytest.raises(evoapi.EvoApiError) as e:
        evoapi.send_message({"to": "56911111111"}, "k1")
    assert e.value.code == "recipient_not_allowed_in_test"


def _sign(secret: str, ts: str, body: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode(), f"{ts}.".encode() + body, hashlib.sha256).hexdigest()


def test_firma_valida_actual_y_anterior(evo_settings):
    body = b'{"event_id":"evt_1"}'
    ts = str(int(time.time()))
    assert evoapi.verify_signature(ts, body, [_sign("whsec_new", ts, body)]) is None
    # Rotación: la firma con el secreto anterior llega en X-Evo-Signature-Fallback
    assert evoapi.verify_signature(ts, body, ["sha256=bad", _sign("whsec_old", ts, body)]) is None


def test_firma_invalida_o_fuera_de_tiempo(evo_settings):
    body = b'{"event_id":"evt_1"}'
    ts = str(int(time.time()))
    assert evoapi.verify_signature(ts, body, [_sign("otro", ts, body)]) == "invalid_signature"
    assert evoapi.verify_signature(ts, body + b" ", [_sign("whsec_new", ts, body)]) == "invalid_signature"
    old = str(int(time.time()) - 301)
    assert evoapi.verify_signature(old, body, [_sign("whsec_new", old, body)]) == "timestamp_out_of_tolerance"
    assert evoapi.verify_signature(None, body, [None]) == "missing_headers"
    assert evoapi.verify_signature("abc", body, ["sha256=x"]) == "invalid_timestamp"


def _tenant(code="PRO", features=None, account="acc_1", cfg=None):
    plan = SimpleNamespace(code=code, name=code, features=features or {})
    return SimpleNamespace(id=7, name="Crematorio X", effective_plan=plan, created_at=None,
                           evoapi_account_code=account, evoapi_config=cfg if cfg is not None else
                           {"mode": "shared_pro", "status": "active"})


def test_modo_activo_segun_plan_cuenta_y_estado(evo_settings):
    assert evoapi.active_mode(_tenant("PRO")) == "shared_pro"
    assert evoapi.active_mode(_tenant("ULTRA", cfg={"mode": "dedicated_ultra"})) == "dedicated_ultra"
    assert evoapi.active_mode(_tenant("NORMAL")) is None                   # plan sin la característica
    assert evoapi.active_mode(_tenant("NORMAL", {"operaciones:whatsapp_api": True})) == "shared_pro"
    assert evoapi.active_mode(_tenant("PRO", {"operaciones:whatsapp_api": False})) is None
    assert evoapi.active_mode(_tenant("PRO", account=None)) is None         # sin cuenta
    assert evoapi.active_mode(_tenant("PRO", cfg={"mode": "shared_pro", "status": "suspended"})) is None


def test_sin_configurar_no_hay_modo(monkeypatch):
    monkeypatch.setattr(settings, "EVOAPI_BASE_URL", "")
    assert evoapi.active_mode(_tenant("PRO")) is None


def test_external_ref_inmutable():
    assert evoapi.external_ref(SimpleNamespace(id=104)) == "tenant_104"


def test_moon_nunca_es_el_telefono_del_crematorio(monkeypatch):
    """EvoAPI devolvió en /v1/channels/active el teléfono oficial del crematorio en vez del chip:
    la familia le escribía al dueño y no a Moon."""
    from types import SimpleNamespace
    from app.services import evoapi

    tenant = SimpleNamespace(evoapi_account_code="acc_x", phone="+56 9 8239 5940",
                             evoapi_config={"mode": "dedicated_ultra", "channel_name": "ultra_x",
                                            "tenant_phone": "56982395940"})
    evoapi._MOON_CACHE.clear()
    monkeypatch.setattr(evoapi, "active_channel", lambda code: {"phone": "56982395940", "channel": "dedicated_ultra",
                                                                "status": "connected", "channel_name": "ultra_x"})
    monkeypatch.setattr(evoapi, "health", lambda: {"channels": [
        {"name": "vinzer_pro_shared", "phone": "56992785688", "state": "open"},
        {"name": "ultra_x", "phone": "56931738491", "state": "open"}]})
    ch = evoapi.moon_channel(tenant)
    assert ch["phone"] == "56931738491" and ch["corrected"]
    # Sin un número válido en /v1/health: no se ofrece ninguno
    evoapi._MOON_CACHE.clear()
    monkeypatch.setattr(evoapi, "health", lambda: {"channels": []})
    assert evoapi.moon_channel(tenant) is None
    # Caso normal: el número del chip se usa tal cual
    monkeypatch.setattr(evoapi, "active_channel", lambda code: {"phone": "56931738491", "channel_name": "ultra_x"})
    assert evoapi.moon_channel(tenant)["phone"] == "56931738491"
    evoapi._MOON_CACHE.clear()
