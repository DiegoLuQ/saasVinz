"""Pago en línea de memoriales (Mercado Pago simulado: las pruebas nunca llaman afuera)."""
import hashlib
import hmac
import itertools
import uuid

import pytest

from app.api.internal.common.models import Notification
from app.api.internal.memorials import models as mem_models
from app.core.config import settings
from app.services import memorial_payments as mp
from app.services import memorial_plans, mercadopago
from tests.test_memorial_phase2 import _vinzer_memorial
from tests.test_memorial_signup import _data, _photo

SECRET = "secreto-de-prueba"
HOOK = "/api/public/webhooks/mercadopago"
_ids = itertools.count(uuid.uuid4().int % 10**9 * 1000)


class FakeMP:
    """Lo que respondería la API: preferencias creadas y pagos por id."""

    def __init__(self):
        self.preferences, self.payments = [], {}

    def pay(self, ref, amount, status="approved", pid=None, **extra):
        pid = pid or str(next(_ids))
        self.payments[pid] = {"id": int(pid), "status": status, "external_reference": ref, "currency_id": "CLP",
                              "transaction_amount": amount, "live_mode": False, **extra}
        return pid


@pytest.fixture
def fake(monkeypatch):
    f = FakeMP()
    monkeypatch.setattr(settings, "MERCADOPAGO_ACCESS_TOKEN", "APP_USR-prueba")
    monkeypatch.setattr(settings, "MERCADOPAGO_WEBHOOK_SECRET", SECRET)

    def create(body, key):
        f.preferences.append(body)
        return {"id": f"pref-{key}", "init_point": f"https://mp.example/{key}"}

    monkeypatch.setattr(mercadopago, "create_preference", create)
    monkeypatch.setattr(mercadopago, "get_payment", lambda pid: f.payments.get(str(pid)))
    monkeypatch.setattr(mercadopago, "search_payments",
                        lambda ref: [p for p in f.payments.values() if p["external_reference"] == ref])
    return f


def _hook(client, pid, secret=SECRET):
    ts, rid = "1767100000", uuid.uuid4().hex
    v1 = hmac.new(secret.encode(), f"id:{pid};request-id:{rid};ts:{ts};".encode(), hashlib.sha256).hexdigest()
    return client.post(f"{HOOK}?data.id={pid}&type=payment", json={"type": "payment", "data": {"id": pid}},
                       headers={"x-signature": f"ts={ts},v1={v1}", "x-request-id": rid})


def _pending(client, pet, plan="recuerdo"):
    r = client.post("/api/public/memorial-signup", data={"data": _data(pet, plan=plan)}, files=[_photo()])
    assert r.status_code == 200, r.text
    return r.json()


def _checkout(client, memorial_uuid):
    r = client.post(f"/api/public/memorial-payments/memorial/{memorial_uuid}/checkout")
    assert r.status_code == 200, r.text
    return r.json()


def _memorial(db, memorial_uuid):
    db.expire_all()
    return db.query(mem_models.Memorial).filter(mem_models.Memorial.id_recuerdo == memorial_uuid).first()


def _notes(db, ref):
    return [n for n in db.query(Notification).filter(Notification.type == "memorial_payment").all()
            if (n.data or {}).get("payment_id") == ref]


def _subjects(sent):
    return [e.subject or "" for e in sent]


def test_sin_clave_sigue_por_whatsapp(client, world, db, sent_emails):
    out = _pending(client, "Sinclave")
    assert out["online_payment"] is False
    assert client.post(f"/api/public/memorial-payments/memorial/{out['id_recuerdo']}/checkout").status_code == 409
    assert client.post(f"{HOOK}?data.id=1&type=payment").status_code == 503


def test_sin_pagar_no_se_ve_nada(client, world, auth, db, fake):
    out = _pending(client, "Oculta")
    url = f"/api/internal/memorials/{out['id_recuerdo']}"
    m = _memorial(db, out["id_recuerdo"])
    r = client.get(url)
    assert r.status_code == 403 and r.json()["detail"] == {
        "code": "pending_payment", "message": "Este memorial se publicará en cuanto se confirme el pago.",
        "pet_name": "Oculta", "payable": True}
    assert m.main_image_url and m.main_image_url not in r.text
    assert client.get(f"{url}/og-image.jpg").status_code == 404
    assert client.post(f"{url}/dedicatorias", json={"mensajero": "Ana", "mensaje": "Hola"}).status_code == 403
    assert client.post(f"{url}/rituals", json={"kind": "vela"}).status_code == 403
    # La familia sigue entrando con su PIN para prepararlo
    assert client.get(f"{url}/manage", headers={"access-key": m.access_key}).status_code == 200

    # La vista previa del SuperAdmin lleva un pase propio de ese memorial
    rows = client.get("/api/internal/creator/memorials", headers=auth("creator"), params={"search": "Oculta"}).json()["items"]
    key = rows[0]["preview_key"]
    assert client.get(url, params={"preview": key}).status_code == 200
    assert client.get(url, params={"preview": "x"}).status_code == 403
    otra = _pending(client, "Otraoculta")
    assert client.get(f"/api/internal/memorials/{otra['id_recuerdo']}", params={"preview": key}).status_code == 403

    c = _checkout(client, out["id_recuerdo"])
    assert _hook(client, fake.pay(c["id"], 28990)).status_code == 200
    assert client.get(url).json()["mascota"]["name"] == "Oculta"


def test_pago_aprobado_activa_una_sola_vez(client, world, db, fake, sent_emails):
    out = _pending(client, "Pagado")
    assert out["online_payment"] is True and out["status"] == "pending"
    info = client.get(f"/api/public/memorial-payments/memorial/{out['id_recuerdo']}").json()
    assert info["pending"] and info["amount"] == 28990 and info["pet_name"] == "Pagado"
    c = _checkout(client, out["id_recuerdo"])
    assert _checkout(client, out["id_recuerdo"])["id"] == c["id"]  # doble clic: mismo cobro
    assert len(fake.preferences) == 1
    pref = fake.preferences[0]
    assert pref["items"][0]["unit_price"] == 28990 and pref["external_reference"] == c["id"]
    assert "Pagado" not in str(pref) and "@" not in str(pref)  # sin datos de la familia

    sent_emails.clear()
    pid = fake.pay(c["id"], 28990)
    assert _hook(client, pid, secret="otra").status_code == 401
    assert _memorial(db, out["id_recuerdo"]).status.value == "pending"
    for _ in range(3):  # Mercado Pago repite los avisos
        assert _hook(client, pid).status_code == 200
    m = _memorial(db, out["id_recuerdo"])
    assert m.status.value == "active" and m.valid_until and m.plan_price == 28990
    assert len(_notes(db, c["id"])) == 1
    assert len([s for s in _subjects(sent_emails) if "Pago recibido" in s]) == 1
    assert len(sent_emails) == 2  # bienvenida + aviso al SuperAdmin
    st = client.get(f"/api/public/memorial-payments/{c['id']}").json()
    assert st["applied"] and st["status"] == "approved" and st["memorial_url"]
    # ya pagado: no se puede volver a cobrar
    assert client.post(f"/api/public/memorial-payments/memorial/{out['id_recuerdo']}/checkout").status_code == 409


def test_rechazado_luego_pendiente_y_aprobado_al_volver(client, world, db, fake, sent_emails):
    out = _pending(client, "Reintento")
    c = _checkout(client, out["id_recuerdo"])
    _hook(client, fake.pay(c["id"], 28990, "rejected", status_detail="cc_rejected_other_reason"))
    st = client.get(f"/api/public/memorial-payments/{c['id']}").json()
    assert st["status"] == "rejected" and st["checkout_url"] and not st["applied"]
    pid = fake.pay(c["id"], 28990, "in_process")
    _hook(client, pid)
    db.expire_all()
    row = db.get(mp.Payment, uuid.UUID(c["id"]))
    assert row.status == "pending" and _memorial(db, out["id_recuerdo"]).status.value == "pending"
    # sin webhook: la página de regreso pregunta a Mercado Pago
    fake.payments[pid]["status"] = "approved"
    row.checked_at = None
    db.commit()
    st = client.get(f"/api/public/memorial-payments/{c['id']}").json()
    assert st["applied"] is True and _memorial(db, out["id_recuerdo"]).status.value == "active"


def _recheck(db, ref):
    db.expire_all()
    db.get(mp.Payment, uuid.UUID(ref)).checked_at = None
    db.commit()


def test_con_un_pago_en_proceso_no_se_ofrece_pagar_otra_vez(client, world, db, fake, sent_emails):
    out = _pending(client, "Enproceso")
    url = f"/api/public/memorial-payments/memorial/{out['id_recuerdo']}"
    c = _checkout(client, out["id_recuerdo"])
    pid = fake.pay(c["id"], 28990, "in_process", status_detail="pending_contingency")
    # la familia cerró la ventana: la página de pago pregunta sola
    info = client.get(url).json()
    assert info["pending"] and info["in_process"] == c["id"]
    r = client.post(f"{url}/checkout")
    assert r.status_code == 409 and "en proceso" in r.json()["detail"] and len(fake.preferences) == 1
    # aún no transfiere: puede elegir otro medio
    fake.payments[pid]["status_detail"] = "pending_waiting_transfer"
    _recheck(db, c["id"])
    assert client.get(url).json()["in_process"] is None
    assert client.post(f"{url}/checkout").status_code == 200
    # rechazado al final: se puede reintentar
    fake.payments[pid].update(status="rejected", status_detail="cc_rejected_other_reason")
    _recheck(db, c["id"])
    assert client.get(url).json()["in_process"] is None


def test_pagado_sin_volver_no_cobra_otra_vez_y_avisa(client, world, db, fake, sent_emails):
    out = _pending(client, "Cerro")
    c = _checkout(client, out["id_recuerdo"])
    fake.pay(c["id"], 28990)
    sent_emails.clear()
    r = client.post(f"/api/public/memorial-payments/memorial/{out['id_recuerdo']}/checkout")
    assert r.status_code == 409 and "ya está pagado" in r.json()["detail"]
    assert _memorial(db, out["id_recuerdo"]).status.value == "active" and len(fake.preferences) == 1
    assert len(sent_emails) >= 2  # familia y SuperAdmin


def test_mejora_en_proceso_no_abre_otro_pago(client, world, auth, db, fake, sent_emails):
    m, pin = _vinzer_memorial(client, auth, db, plan="recuerdo", pet="Mejorando")
    url, h = f"/api/internal/memorials/{m.id_recuerdo}/manage/checkout", {"access-key": pin}
    ref = client.post(url, json={"plan": "eterno"}, headers=h).json()["id"]
    fake.pay(ref, 47990 - 28990, "in_process", status_detail="pending_review_manual")
    assert client.post(url, json={"plan": "infinito"}, headers=h).status_code == 409
    assert len(fake.preferences) == 1


def test_revision_periodica_recupera_el_pago(client, world, db, fake, sent_emails):
    out = _pending(client, "Olvidado")
    c = _checkout(client, out["id_recuerdo"])
    fake.pay(c["id"], 28990)
    assert mp._check_open()
    assert _memorial(db, out["id_recuerdo"]).status.value == "active"


def test_monto_distinto_no_activa_y_avisa(client, world, db, fake, sent_emails):
    out = _pending(client, "Monto")
    c = _checkout(client, out["id_recuerdo"])
    pid = fake.pay(c["id"], 100)
    _hook(client, pid)
    _hook(client, pid)
    assert _memorial(db, out["id_recuerdo"]).status.value == "pending"
    notes = _notes(db, c["id"])
    assert len(notes) == 1 and "Revisar pago" in notes[0].title


def test_pago_de_prueba_no_vale_en_produccion(client, world, db, fake, sent_emails, monkeypatch):
    out = _pending(client, "Prueba")
    c = _checkout(client, out["id_recuerdo"])
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    mp._apply_in_session([fake.payments[fake.pay(c["id"], 28990)]])
    assert _memorial(db, out["id_recuerdo"]).status.value == "pending"


def test_pago_repetido_y_devolucion_avisan_sin_tocar_el_memorial(client, world, auth, db, fake, sent_emails):
    out = _pending(client, "Repetido")
    c = _checkout(client, out["id_recuerdo"])
    first, second = fake.pay(c["id"], 28990), fake.pay(c["id"], 28990)
    _hook(client, first)
    _hook(client, second)
    _hook(client, second)
    db.expire_all()
    row = db.get(mp.Payment, uuid.UUID(c["id"]))
    assert row.mp_payment_id == first and row.duplicates == [second]
    # devolver el repetido no marca como devuelto el bueno
    fake.payments[second].update(status="refunded", transaction_amount_refunded=28990)
    _hook(client, second)
    db.expire_all()
    assert db.get(mp.Payment, uuid.UUID(c["id"])).status == "approved"
    fake.payments[first].update(status="refunded", transaction_amount_refunded=28990)
    _hook(client, first)
    _hook(client, first)
    db.expire_all()
    row = db.get(mp.Payment, uuid.UUID(c["id"]))
    assert row.status == "refunded" and row.refunded_amount == 28990
    assert _memorial(db, out["id_recuerdo"]).status.value == "active"
    assert len(_notes(db, c["id"])) == 3  # recibido, repetido, devuelto
    items = client.get("/api/internal/creator/memorials/payments", headers=auth("creator")).json()["items"]
    assert next(i for i in items if i["id"] == c["id"])["status"] == "refunded"
    assert client.get("/api/internal/creator/memorials/payments", headers=auth("a")).status_code in (401, 403)


def test_suspender_el_memorial_de_una_compra_devuelta(client, world, auth, db, fake, sent_emails):
    from app.services import memorial_contracts as mc
    out = _pending(client, "Suspendido", plan="eterno")
    c = _checkout(client, out["id_recuerdo"])
    pid = fake.pay(c["id"], 47990)
    _hook(client, pid)
    other = _pending(client, "Acompañante")["id_recuerdo"]
    mc.join(db, _memorial(db, other), _memorial(db, out["id_recuerdo"]))
    db.commit()
    url, h = f"/api/internal/creator/memorials/payments/{c['id']}/suspension", auth("creator")
    public = [f"/api/internal/memorials/{u}" for u in (out["id_recuerdo"], other)]

    # con el pago vigente o una devolución parcial no se puede
    assert client.put(url, json={"suspended": True}, headers=h).status_code == 409
    fake.payments[pid]["transaction_amount_refunded"] = 1000
    _hook(client, pid)
    assert client.put(url, json={"suspended": True}, headers=h).status_code == 409

    fake.payments[pid].update(status="refunded", transaction_amount_refunded=47990)
    _hook(client, pid)
    assert any("Memoriales → Pagos" in n.message for n in _notes(db, c["id"]))
    assert client.put(url, json={"suspended": True}, headers=auth("a")).status_code in (401, 403)
    assert [client.get(u).status_code for u in public] == [200, 200]  # nada cambia solo
    r = client.put(url, json={"suspended": True}, headers=h)
    assert r.status_code == 200 and r.json()["refunded_memorial"] == "archived"
    assert [client.get(u).status_code for u in public] == [403, 403]
    upgrade = client.post(f"/api/internal/memorials/{out['id_recuerdo']}/manage/checkout", json={"plan": "infinito"},
                          headers={"access-key": _memorial(db, out["id_recuerdo"]).access_key})
    assert upgrade.status_code == 409  # no puede mejorar pagando solo la diferencia
    r = client.put(url, json={"suspended": False}, headers=h)
    assert r.json()["refunded_memorial"] == "active"
    assert [client.get(u).status_code for u in public] == [200, 200]


def test_mejorar_paga_la_diferencia_con_pin(client, world, auth, db, fake, sent_emails):
    m, pin = _vinzer_memorial(client, auth, db, plan="recuerdo", pet="Sube")
    url = f"/api/internal/memorials/{m.id_recuerdo}/manage/checkout"
    assert client.post(url, json={"plan": "infinito"}).status_code == 401
    h = {"access-key": pin}
    assert client.post(url, json={"plan": "recuerdo"}, headers=h).status_code == 409
    r = client.post(url, json={"plan": "infinito"}, headers=h)
    assert r.status_code == 200, r.text
    assert fake.preferences[-1]["items"][0]["unit_price"] == 84990 - 28990
    sent_emails.clear()
    _hook(client, fake.pay(r.json()["id"], 56000))
    m = _memorial(db, m.id_recuerdo)
    assert m.plan == "infinito" and m.plan_price == 84990
    assert any("ahora es Plan" in s for s in _subjects(sent_emails))
    man = client.get(f"/api/internal/memorials/{m.id_recuerdo}/manage", headers=h).json()
    assert man["online_payment"] is True


def test_activado_a_mano_antes_del_pago_queda_en_revision(client, world, auth, db, fake, sent_emails):
    out = _pending(client, "Amano")
    c = _checkout(client, out["id_recuerdo"])
    m = _memorial(db, out["id_recuerdo"])
    assert client.patch(f"/api/internal/creator/memorials/{m.id}", json={"status": "active"},
                        headers=auth("creator")).status_code == 200
    _hook(client, fake.pay(c["id"], 28990))
    db.expire_all()
    assert db.get(mp.Payment, uuid.UUID(c["id"])).status == "review"


def test_borrar_el_memorial_conserva_el_cobro(client, world, auth, db, fake, sent_emails):
    out = _pending(client, "Borrado")
    c = _checkout(client, out["id_recuerdo"])
    m = _memorial(db, out["id_recuerdo"])
    assert client.delete(f"/api/internal/creator/memorials/{m.id}", headers=auth("creator")).status_code == 200
    _hook(client, fake.pay(c["id"], 28990))
    db.expire_all()
    row = db.get(mp.Payment, uuid.UUID(c["id"]))
    assert row.id_recuerdo is None and row.status == "review"


def test_avisos_ajenos_se_ignoran(client, world, fake):
    assert client.post(f"{HOOK}?topic=merchant_order&id=1").json()["result"] == "ignored"
    assert _hook(client, "123456").status_code == 200  # el simulador del panel usa un pago inexistente
    assert _hook(client, fake.pay("otra-tienda", 500)).status_code == 200


def test_firma_y_url_de_pago(monkeypatch):
    monkeypatch.setattr(settings, "MERCADOPAGO_WEBHOOK_SECRET", SECRET)
    v1 = hmac.new(SECRET.encode(), b"id:9;ts:5;", hashlib.sha256).hexdigest()
    assert mercadopago.valid_signature(f"ts=5,v1={v1}", None, "9")
    assert not mercadopago.valid_signature(f"ts=6,v1={v1}", None, "9")
    assert not mercadopago.valid_signature("basura", None, "9") and not mercadopago.valid_signature(None, None, "9")
    pref = {"init_point": "https://a", "sandbox_init_point": "https://b"}
    monkeypatch.setattr(settings, "MERCADOPAGO_ACCESS_TOKEN", "TEST-1")
    assert mercadopago.checkout_url(pref) == "https://b"
    monkeypatch.setattr(settings, "MERCADOPAGO_ACCESS_TOKEN", "APP_USR-1")
    assert mercadopago.checkout_url(pref) == "https://a"
