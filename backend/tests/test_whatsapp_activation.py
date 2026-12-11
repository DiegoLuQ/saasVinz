"""WhatsApp «angelito»: botón al terminar el formulario + mensaje entrante con el código
(services/whatsapp_activation.py). EvoAPI se simula: nunca sale un WhatsApp real."""
import hashlib
import hmac
import json
import time
import uuid
from datetime import timedelta

import pytest

from app import models
from app.core.config import settings
from app.services import evoapi, whatsapp_activation as wa
from app.utils import tz

URL = "/api/public/webhooks/evoapi"
SECRET = "whsec_pruebas"
FAMILY = "56982395940"
BOT = "56992785688"


@pytest.fixture(autouse=True)
def evo(monkeypatch):
    monkeypatch.setattr(settings, "EVOAPI_BASE_URL", "http://evo.test")
    monkeypatch.setattr(settings, "EVOAPI_API_KEY", "evo_key")
    monkeypatch.setattr(settings, "EVOAPI_WEBHOOK_SECRET", SECRET)
    monkeypatch.setattr(settings, "EVOAPI_WEBHOOK_SECRET_FALLBACK", "")
    monkeypatch.setattr(settings, "EVOAPI_TEST_ALLOWED_TO", f"{FAMILY},56911112222")
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    from app.services import whatsapp_families
    monkeypatch.setattr(whatsapp_families, "public_base", lambda: None)  # enlaces directos (cada test que mide lo cambia)
    monkeypatch.setattr(wa, "MAX_INBOUND_PER_HOUR", 10_000)  # todos los tests escriben desde el mismo número
    monkeypatch.setattr(evoapi, "active_channel", lambda code: {"phone": BOT, "channel": "shared_pro", "status": "connected"})
    sent = []

    def fake_send(payload, idempotency_key, sandbox=False):
        sent.append(payload)
        return 202, {"message_id": f"msg_{uuid.uuid4().hex[:8]}", "status": "queued"}
    monkeypatch.setattr(evoapi, "send_message", fake_send)
    monkeypatch.setattr(evoapi, "opt_in", lambda phone, account_code, inbound_id=None:
                        sent.append({"opt_in": phone, "account_code": account_code}) or {"previously_opted_out": False})
    return sent


def _msgs(sent):
    return [p for p in sent if "template" in p]


@pytest.fixture
def setup(db, world):
    """Crematorio A con cuenta compartida + un registro con su mascota y orden."""
    t = db.query(models.Tenant).get(world["tenant_a"])
    t.evoapi_account_code = f"acc_{uuid.uuid4().hex[:12]}"
    t.evoapi_config = {"mode": "shared_pro", "status": "active", "assistant_name": "Lucero"}
    tag = uuid.uuid4().hex[:6]
    c = models.Customer(tenant_id=t.id, name=f"Constanza {tag}", phone="+56 9 7777 6666")
    db.add(c)
    db.flush()
    p = models.Pet(tenant_id=t.id, name=f"Duki {tag}", species="Canino", customer_id=c.id)
    db.add(p)
    db.flush()
    sub = models.FormSubmission(
        tenant_id=t.id, slug=t.slug, status="processed", code=f"R{tag.upper()}", customer_id=c.id, pet_id=p.id,
        owner_data={"fullName": f"Constanza Pérez {tag}", "phone": "+56977776666"},
        pet_data={"name": f"Duki {tag}", "weightTier": {"label": "Mediano", "price": 10000}},
        selected_services=[{"type": "plan", "name": "Plan Eterno", "price": 150000},
                           {"type": "service", "name": "Huellita en yeso", "price": 25000},
                           {"type": "service", "name": "Ceremonia", "price": 0, "price_on_request": True}],
    )
    db.add(sub)
    db.commit()
    yield {"tenant": t, "sub": sub, "customer": c, "pet": p}
    t.evoapi_account_code = None
    t.evoapi_config = None
    db.commit()


def _inbound(client, text, account_code=None, phone=FAMILY, occurred=None):
    env = {"event_id": f"evt_{uuid.uuid4().hex[:16]}", "event_type": "message.inbound",
           "occurred_at": (occurred or tz.get_now()).isoformat(), "account_code": account_code,
           "data": {"message_id": f"in_{uuid.uuid4().hex[:8]}", "from": phone, "type": "text", "text": text,
                    "routing": "ambiguous" if not account_code else "direct"}}
    raw = json.dumps(env).encode()
    ts = str(int(time.time()))
    sig = "sha256=" + hmac.new(SECRET.encode(), f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()
    r = client.post(URL, content=raw, headers={"Content-Type": "application/json", "X-Evo-Timestamp": ts, "X-Evo-Signature": sig})
    assert r.status_code == 200, r.text
    return r.json()["result"], env["data"]["message_id"]


def test_offer_crea_codigo_y_enlace(db, setup):
    out = wa.offer(db, setup["tenant"], setup["sub"])
    assert out["code"].startswith("VZ-") and len(out["code"]) == 10
    assert out["url"].startswith(f"https://wa.me/{BOT}?text=") and out["code"] in out["url"]
    assert out["assistant_name"] == "Moon"  # PRO: siempre Moon
    assert wa.offer(db, setup["tenant"], setup["sub"])["code"] == out["code"]  # estable


def test_sin_whatsapp_automatico_no_hay_boton(db, setup):
    setup["tenant"].evoapi_config = {"mode": "shared_pro", "status": "suspended"}
    db.commit()
    assert wa.offer(db, setup["tenant"], setup["sub"]) is None


def test_interruptor_por_crematorio_apaga_moon(client, auth, db, setup):
    """«Ofrecer Moon» apagado en un crematorio: sin QR / botón; la cuenta sigue activa."""
    r = client.put(f"/api/internal/creator/whatsapp/tenants/{setup['tenant'].slug}/moon-offer",
                   headers=auth("creator"), json={"enabled": False})
    assert r.status_code == 200 and r.json()["offer_moon"] is False and r.json()["status"] == "active"
    db.expire_all()
    assert wa.offer(db, setup["tenant"], setup["sub"]) is None
    assert client.put(f"/api/internal/creator/whatsapp/tenants/{setup['tenant'].slug}/moon-offer",
                      headers=auth("a"), json={"enabled": True}).status_code in (401, 403)
    client.put(f"/api/internal/creator/whatsapp/tenants/{setup['tenant'].slug}/moon-offer",
               headers=auth("creator"), json={"enabled": True})
    db.expire_all()
    assert wa.offer(db, setup["tenant"], setup["sub"]) is not None


def test_resumen_con_total_y_a_cotizar(setup):
    lines, total = wa.summary(setup["sub"])
    assert lines == ["Plan Eterno", "Huellita en yeso", "Ceremonia (a cotizar)", "Tamaño: Mediano"]
    assert total == "$185.000"


def test_codigo_valido_activa_y_responde_bienvenida(client, db, setup, evo):
    code = wa.offer(db, setup["tenant"], setup["sub"])["code"]
    result, in_id = _inbound(client, f"Hola, soy Constanza. Registré a Duki. Código {code.lower()}")
    assert result == "inbound:activated"
    assert {"opt_in": FAMILY, "account_code": setup["tenant"].evoapi_account_code} in evo  # opt-in solo de esta cuenta
    p = _msgs(evo)[-1]
    assert p["template"] == "welcome" and p["template_set"] == "angelito_v1" and p["reply_to"] == in_id
    assert p["send_now"] is True and p["to"] == FAMILY and p["include_opt_out_footer"] is True
    v = p["variables"]
    assert v["family_name"] == "Constanza" and v["assistant_name"] == "Moon" and v["total"] == "$185.000"
    assert "total_line" not in v
    assert v["summary_lines"][0] == "Plan Eterno" and v["support_phone"] is not None
    db.expire_all()
    st = db.query(models.FormSubmission).get(setup["sub"].id).wa_state
    assert st["activated_at"] and st["phone"] == FAMILY and st["welcome_message_id"]
    c = db.query(models.Customer).get(setup["customer"].id)
    assert c.whatsapp_activated_at and c.whatsapp_phone == FAMILY


def test_codigo_repetido_mismo_numero_no_responde_y_otro_numero_es_invalido(client, db, setup, evo):
    code = wa.offer(db, setup["tenant"], setup["sub"])["code"]
    _inbound(client, f"Código {code}")
    n = len(evo)
    assert _inbound(client, f"Código {code}")[0] == "inbound:already_active" and len(evo) == n
    result, _ = _inbound(client, f"Código {code}", phone="56911112222")
    assert result == "inbound:code_used" and _msgs(evo)[-1]["template"] == "code_invalid"


def _subscribed(client, code, account_code=None, phone=FAMILY):
    env = {"event_id": f"evt_{uuid.uuid4().hex[:16]}", "event_type": "contact.subscribed",
           "occurred_at": tz.get_now().isoformat(), "account_code": account_code,
           "data": {"account_code": account_code, "phone": phone, "subscription_code": code,
                    "pet_name": "Duki", "raw_text": f"Hola, Código {code}"}}
    raw = json.dumps(env).encode()
    ts = str(int(time.time()))
    sig = "sha256=" + hmac.new(SECRET.encode(), f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()
    r = client.post(URL, content=raw, headers={"Content-Type": "application/json", "X-Evo-Timestamp": ts, "X-Evo-Signature": sig})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def test_contact_subscribed_activa_sin_duplicar(client, db, setup, evo):
    # Caso OC 1018: EvoAPI reconoce el código y avisa contact.subscribed sin reenviar el mensaje
    code = wa.offer(db, setup["tenant"], setup["sub"])["code"]
    acc = setup["tenant"].evoapi_account_code
    assert _subscribed(client, code, account_code=acc) == "inbound:activated"
    db.expire_all()
    assert db.query(models.Customer).get(setup["customer"].id).whatsapp_activated_at
    welcomes = [p for p in _msgs(evo) if p.get("template") == "welcome"]
    assert len(welcomes) == 1
    # Si después llega también el message.inbound: no hay segunda bienvenida
    n = len(evo)
    assert _inbound(client, f"Código {code}", account_code=acc)[0] == "inbound:already_active" and len(evo) == n
    # Código desconocido por contact.subscribed: no se responde nada
    assert _subscribed(client, "VZ-ZZZZZ", account_code=acc, phone="56911113333") == "inbound:code_invalid"
    assert len(evo) == n


def test_codigo_inexistente_o_vencido(client, db, setup, evo):
    # Sin cuenta (número compartido ambiguo) no se puede responder: solo se registra
    assert _inbound(client, "Código VZ-ZZZZZ")[0] == "inbound:code_invalid" and evo == []
    # Con cuenta: responde code_invalid
    code = wa.offer(db, setup["tenant"], setup["sub"])["code"]
    setup["sub"].wa_state = {"expires_at": (tz.get_now() - timedelta(days=1)).isoformat()}
    db.commit()
    result, _ = _inbound(client, f"Código {code}", account_code=setup["tenant"].evoapi_account_code)
    assert result == "inbound:code_invalid" and _msgs(evo)[-1]["template"] == "code_invalid"


def test_mensaje_sin_codigo_de_numero_desconocido_no_hace_nada(client, setup, evo):
    assert _inbound(client, "gracias por todo", phone="56933334444")[0] == "inbound:no_code" and evo == []


def test_mensaje_sin_codigo_de_familia_activada_recibe_auto_reply_cada_12h(client, db, setup, evo):
    code = wa.offer(db, setup["tenant"], setup["sub"])["code"]
    _inbound(client, f"Código {code}")
    assert _inbound(client, "gracias por todo")[0] == "inbound:auto_reply"
    p = _msgs(evo)[-1]
    assert p["template"] == "auto_reply" and p["account_code"] == setup["tenant"].evoapi_account_code
    assert p["variables"]["support_phone"].startswith("+56 9")
    assert _inbound(client, "otra cosa")[0] == "inbound:no_code"  # no se repite antes de 12 h


def test_bienvenida_que_no_salio_se_reintenta(client, db, setup, evo, monkeypatch):
    code = wa.offer(db, setup["tenant"], setup["sub"])["code"]
    monkeypatch.setattr(settings, "EVOAPI_TEST_ALLOWED_TO", "56911112222")
    assert _inbound(client, f"Código {code}")[0] == "inbound:activated" and _msgs(evo) == []
    db.expire_all()
    assert "no autorizado" in db.query(models.FormSubmission).get(setup["sub"].id).wa_state["welcome_error"]
    monkeypatch.setattr(settings, "EVOAPI_TEST_ALLOWED_TO", FAMILY)
    assert _inbound(client, f"Código {code}")[0] == "inbound:welcome_resent" and _msgs(evo)[-1]["template"] == "welcome"


def test_evento_viejo_activa_sin_responder(client, db, setup, evo):
    code = wa.offer(db, setup["tenant"], setup["sub"])["code"]
    result, _ = _inbound(client, f"Código {code}", occurred=tz.get_now() - timedelta(hours=3))
    assert result == "inbound:activated" and _msgs(evo) == []


def test_orden_usa_el_numero_que_escribio(client, auth, db, setup, evo):
    code = wa.offer(db, setup["tenant"], setup["sub"])["code"]
    o = client.post("/api/internal/cremations", headers=auth("a"), json={"pet_id": setup["pet"].id, "status": "pendiente"}).json()
    info = client.get(f"/api/internal/operations/ops/orders/{o['id']}/family-notices", headers=auth("a")).json()["whatsapp_api"]
    assert info["activated"] is False
    _inbound(client, f"Código {code}")
    info = client.get(f"/api/internal/operations/ops/orders/{o['id']}/family-notices", headers=auth("a")).json()["whatsapp_api"]
    assert info["activated"] is True and info["phone"] == FAMILY and info["can_send"]
    client.delete(f"/api/internal/cremations/{o['id']}?scope=order", headers=auth("a"))


def test_demasiados_mensajes_se_ignoran(client, db, setup, evo, monkeypatch):
    monkeypatch.setattr(wa, "MAX_INBOUND_PER_HOUR", 0)
    code = wa.offer(db, setup["tenant"], setup["sub"])["code"]
    assert _inbound(client, f"Código {code}")[0] == "inbound:flood" and evo == []


def test_procesar_registro_copia_la_activacion_al_cliente(client, auth, db, setup):
    code = wa.offer(db, setup["tenant"], setup["sub"])["code"]
    _inbound(client, f"Código {code}")
    # Registro nuevo del mismo número, aún sin cliente: al procesarlo queda activado
    tag = uuid.uuid4().hex[:6]
    sub2 = models.FormSubmission(
        tenant_id=setup["tenant"].id, slug=setup["tenant"].slug, status="pending", code=f"S{tag.upper()}",
        owner_data={"fullName": f"Rocío Soto {tag}", "phone": f"+5698{tag[:3].encode().hex()[:7]}"},
        pet_data={"name": f"Kira {tag}"}, wa_code=f"VZ-{tag[:5].upper().replace('0', 'A').replace('1', 'B')}",
        wa_state={"activated_at": tz.get_now().isoformat(), "phone": FAMILY},
    )
    db.add(sub2)
    db.commit()
    r = client.post(f"/api/internal/submissions/{sub2.id}/create-customer", headers=auth("a"))
    assert r.status_code == 200, r.text
    db.expire_all()
    c = db.query(models.Customer).get(r.json()["customer_id"])
    assert c.whatsapp_activated_at and c.whatsapp_phone == FAMILY


def test_eventos_viejos_se_borran(db):
    from sqlalchemy import text
    from app.services import evoapi_webhooks
    eid = f"evt_old_{uuid.uuid4().hex[:10]}"
    db.execute(text("""INSERT INTO sys_evoapi_events (event_id, event_type, payload, source, received_at)
                       VALUES (:id, 'message.sent', '{}', 'webhook', now() - interval '91 days')"""), {"id": eid})
    db.commit()
    assert evoapi_webhooks.purge_old_events(db) >= 1
    assert db.execute(text("SELECT 1 FROM sys_evoapi_events WHERE event_id = :id"), {"id": eid}).first() is None


def test_correo_lleva_el_mismo_enlace_que_la_pantalla_final(db, setup, monkeypatch):
    """El correo invita con el MISMO mensaje (mismo código): es la constancia de que aceptó.
    Con host público pasa por el enlace contado (/api/public/moon/r/...), que redirige a ese
    mismo wa.me; en local va directo."""
    from app.services import whatsapp_families as wf
    monkeypatch.setattr(wf, "public_base", lambda: None)
    screen = wa.offer(db, setup["tenant"], setup["sub"])
    card = wa.email_card(db, setup["tenant"], submission=setup["sub"])
    assert card["url"] == screen["url"] and "Moon" in card["title"] and "Enviar" in card["note"]
    # Desde la orden (correo de etapa): misma familia → mismo enlace
    from types import SimpleNamespace
    order = SimpleNamespace(tenant_id=setup["tenant"].id, pet_id=setup["pet"].id, pet=setup["pet"])
    assert wa.email_card(db, setup["tenant"], cremation=order)["url"] == screen["url"]
    monkeypatch.setattr(wf, "public_base", lambda: "https://track.vinzer.test")
    counted = wa.email_card(db, setup["tenant"], submission=setup["sub"])["url"]
    assert counted == f"https://track.vinzer.test/api/public/moon/r/{setup['tenant'].slug}/{screen['code']}?src=email"


def test_codigo_vencido_se_renueva_sin_cambiar_el_mensaje(db, setup):
    first = wa.offer(db, setup["tenant"], setup["sub"])
    st = dict(setup["sub"].wa_state)
    st["expires_at"] = (tz.get_now() - timedelta(days=1)).isoformat()
    setup["sub"].wa_state = st
    db.commit()
    card = wa.email_card(db, setup["tenant"], submission=setup["sub"])
    assert card["url"] == first["url"]
    assert wa.evoapi_dt(setup["sub"].wa_state["expires_at"]) > tz.get_now()


def test_si_ya_activo_el_correo_no_insiste(db, setup):
    wa.offer(db, setup["tenant"], setup["sub"])
    setup["sub"].wa_state = {**setup["sub"].wa_state, "activated_at": tz.get_now().isoformat()}
    db.commit()
    assert wa.email_card(db, setup["tenant"], submission=setup["sub"]) is None


def test_bloque_whatsapp_en_el_html_del_correo():
    from app.services.email import render_vinzer_email
    html = render_vinzer_email("Título", ["Hola Ana:", "Segundo párrafo"], whatsapp_card={
        "title": "Deja que Moon acompañe a Duki", "text": "Te avisará…", "button_label": "Activar los avisos de Duki",
        "url": "https://wa.me/56992785688?text=Hola", "note": "Se abrirá WhatsApp: solo toca Enviar."})
    assert "Activar los avisos de Duki" in html and "#128C7E" in html
    assert html.index("Hola Ana:") < html.index("Deja que Moon") < html.index("Segundo párrafo")  # tras el saludo


def test_formato_codigo_7_y_antiguo_5():
    """VZ-XXXXXXX (7) desde 30-11-2026; los VZ-XXXXX (5) ya entregados se siguen leyendo."""
    from app.services.whatsapp_activation import CODE_RE
    assert CODE_RE.search("Hola, mi código es VZ-7KQ3M9A").group(1) == "7KQ3M9A"
    assert CODE_RE.search("vz 7kq3m9a").group(1) == "7kq3m9a"
    assert CODE_RE.search("Código VZ-7K3M9").group(1) == "7K3M9"
    assert CODE_RE.search("VZ-7K3M9A") is None  # 6 no es un largo válido


def test_actividad_de_moon_en_la_ficha(client, auth, db, setup, monkeypatch):
    """La guía «Moon (familias)» sabe si alguna familia ya activó los avisos."""
    from app.services import evoapi
    monkeypatch.setattr(evoapi, "moon_channel", lambda t: None)
    monkeypatch.setattr(evoapi, "active_numbers", lambda: [])
    sub = setup["sub"]
    sub.wa_code = f"VZ-{uuid.uuid4().hex[:7].upper()}"
    sub.wa_state = {"activated_at": "2026-12-10T10:00:00+00:00"}
    db.commit()
    r = client.get(f"/api/internal/creator/whatsapp/tenants/{setup['tenant'].slug}", headers=auth("creator"))
    act = r.json()["moon_activity"]
    assert act["activations"] >= 1 and act["last_activated_at"] and act["last_offered_at"]
