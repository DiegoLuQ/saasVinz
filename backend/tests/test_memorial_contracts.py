"""Contrato de memoriales: precio fundador (primeros N pagados), 2 años + renovación, 90 días de gracia
y varias mascotas por contrato."""
import threading
from datetime import datetime, timedelta

import pytest

from app.api.internal.admin.models import SaaSConfig
from app.api.internal.memorials import models as mem_models
from app.core.tenant_context import apply_bypass_rls
from app.database import SessionLocal
from app.services import memorial_contracts as mc
from app.services import memorial_expiry, memorial_plans
from tests.test_memorial_payments import _checkout, _hook, _memorial, _pending, fake  # noqa: F401
from tests.test_memorial_phase2 import _vinzer_memorial


@pytest.fixture
def slots(db):
    """`slots(n)` deja exactamente n cupos libres."""
    db.rollback()
    apply_bypass_rls(db)
    cfg = db.query(SaaSConfig).first()
    if cfg is None:
        cfg = SaaSConfig()
        db.add(cfg)
        db.flush()
    old = cfg.memorial_founders

    def leave(n, enabled=True):
        used, taken = mc._taken(db)
        db.query(SaaSConfig).first().memorial_founders = {"enabled": enabled, "limit": taken + n}
        db.commit()
        apply_bypass_rls(db)
    yield leave
    db.rollback()
    apply_bypass_rls(db)
    db.query(SaaSConfig).first().memorial_founders = old
    db.commit()


def _slot(db, m):
    return db.query(mem_models.FounderSlot).filter(mem_models.FounderSlot.id_recuerdo == m.id).first()


def _payments(db, m):
    return db.query(mem_models.MemorialPayment).filter(mem_models.MemorialPayment.id_recuerdo == m.id).order_by(
        mem_models.MemorialPayment.created_at).all()


def test_precios_publicos_con_y_sin_campana(client, world, slots):
    slots(1)
    plans = {p["key"]: p for p in client.get("/api/public/memorial-plans").json()}
    assert {k: (p["price"], p["original_price"], p["renewal_price"]) for k, p in plans.items()} == {
        "recuerdo": (17490, 28990, 5990), "eterno": (28990, 47990, 9990), "infinito": (49990, 84990, 14990)}
    assert plans["eterno"]["founder"] == {"available": True, "remaining": 1, "limit": plans["eterno"]["founder"]["limit"]}
    assert [plans[k]["features"]["max_pets"] for k in ("recuerdo", "eterno", "infinito")] == [1, 2, 3]
    slots(0)
    plans = {p["key"]: p for p in client.get("/api/public/memorial-plans").json()}
    assert [plans[k]["price"] for k in ("recuerdo", "eterno", "infinito")] == [28990, 47990, 84990]
    assert plans["recuerdo"]["founder"]["available"] is False


def test_compra_en_linea_reserva_y_usa_el_cupo(client, world, db, fake, slots, sent_emails):  # noqa: F811
    slots(1)
    a, b = _pending(client, "Fundador"), _pending(client, "Llegatarde")
    c = _checkout(client, a["id_recuerdo"])
    assert fake.preferences[-1]["items"][0]["unit_price"] == 17490
    used_before = mc.campaign(db)["used"]
    # el cupo quedó apartado: la otra familia ve precio normal, y si traía el fundador en pantalla se le avisa
    url = f"/api/public/memorial-payments/memorial/{b['id_recuerdo']}"
    assert client.get(url).json()["amount"] == 28990
    r = client.post(f"{url}/checkout", json={"amount": 17490})
    assert r.status_code == 409 and "$28.990" in r.json()["detail"]
    _checkout(client, b["id_recuerdo"])
    assert fake.preferences[-1]["items"][0]["unit_price"] == 28990

    _hook(client, fake.pay(c["id"], 17490))
    m = _memorial(db, a["id_recuerdo"])
    assert m.is_founder and m.plan_price == 17490 and m.renewal_price == 5990 and m.plan_billing == "biennial"
    assert m.valid_until.year == datetime.now().year + 2
    assert _slot(db, m).used_at and mc.campaign(db)["used"] == used_before + 1
    assert _payments(db, m)[0].valid_until == m.valid_until


def test_reserva_vencida_sin_cupos_queda_en_revision(client, world, db, fake, slots, sent_emails):  # noqa: F811
    slots(1)
    a = _pending(client, "Demorada")
    c = _checkout(client, a["id_recuerdo"])
    m = _memorial(db, a["id_recuerdo"])
    _slot(db, m).reserved_until = datetime.now().astimezone() - timedelta(minutes=1)
    db.commit()
    slots(0)
    _hook(client, fake.pay(c["id"], 17490))
    m = _memorial(db, a["id_recuerdo"])
    assert m.status.value == "pending" and not m.is_founder
    assert _payments(db, m)[0].status == "review"


def test_pago_en_proceso_mantiene_el_cupo(client, world, db, fake, slots):  # noqa: F811
    slots(1)
    a = _pending(client, "Enproceso")
    c = _checkout(client, a["id_recuerdo"])
    pid = fake.pay(c["id"], 17490, "in_process")
    _hook(client, pid)
    m = _memorial(db, a["id_recuerdo"])
    assert _slot(db, m).reserved_until > datetime.now().astimezone() + timedelta(days=30)
    fake.payments[pid]["status"] = "rejected"
    _hook(client, pid)
    m = _memorial(db, a["id_recuerdo"])
    assert _slot(db, m).reserved_until < datetime.now().astimezone() + timedelta(hours=2)


def test_compras_simultaneas_no_pasan_del_limite(client, world, db, slots):
    ids = [_memorial(db, _pending(client, f"Carrera{x}")["id_recuerdo"]).id for x in "abcde"[:3]]
    slots(1)
    results, barrier = [], threading.Barrier(len(ids))

    def buy(mid):
        s = SessionLocal()
        try:
            apply_bypass_rls(s)
            m = s.get(mem_models.Memorial, mid)
            plan = memorial_plans.get_vinzer_plan(s, "recuerdo")
            barrier.wait(10)
            done = mc.confirm_purchase(s, m, plan, founder=True)
            s.commit() if done else s.rollback()
            results.append(bool(done))
        finally:
            s.close()

    threads = [threading.Thread(target=buy, args=(i,)) for i in ids]
    [t.start() for t in threads]
    [t.join(30) for t in threads]
    assert sorted(results) == [False, False, True]
    db.expire_all()
    apply_bypass_rls(db)
    assert mc.campaign(db)["available"] is False


def test_admin_confirma_pago_por_whatsapp(client, world, auth, db, slots, sent_emails):
    h = auth("creator")
    slots(1)
    m = _memorial(db, _pending(client, "Whats")["id_recuerdo"])
    url = f"/api/internal/creator/memorials/{m.id}"
    for _ in range(2):  # guardar dos veces no cobra dos veces
        r = client.patch(url, json={"status": "active", "plan": "recuerdo", "valid_until": None} if _ == 0
                         else {"status": "active", "plan": "recuerdo"}, headers=h)
        assert r.status_code == 200, r.text
    assert r.json()["is_founder"] is True and r.json()["valid_until"]
    db.expire_all()
    pays = _payments(db, m)
    assert [(p.kind, p.amount, p.method, p.founder) for p in pays] == [("new", 17490, "manual", True)]
    # sin cupos: precio normal
    slots(0)
    m2 = _memorial(db, _pending(client, "Whatsdos")["id_recuerdo"])
    assert client.patch(f"/api/internal/creator/memorials/{m2.id}", json={"status": "active"}, headers=h).status_code == 200
    m2 = _memorial(db, m2.id_recuerdo)
    assert m2.plan_price == 28990 and not m2.is_founder and _slot(db, m2) is None
    # cortesía del SuperAdmin: no usa cupo ni queda como ingreso
    slots(1)
    m3 = _memorial(db, _pending(client, "Regalo")["id_recuerdo"])
    assert client.patch(f"/api/internal/creator/memorials/{m3.id}", json={"status": "active", "payment_amount": 0},
                        headers=h).status_code == 200
    m3 = _memorial(db, m3.id_recuerdo)
    assert not m3.is_founder and not _payments(db, m3) and m3.plan_price == 0


def test_fundador_mejora_pagando_la_diferencia_sin_otro_cupo(client, world, auth, db, slots, sent_emails):
    slots(1)
    m, pin = _vinzer_memorial(client, auth, db, plan="recuerdo", pet="Subefundador")
    m.valid_until = until = datetime.now() + timedelta(days=100)
    db.commit()
    slots(0)
    offers = client.get(f"/api/internal/memorials/{m.id_recuerdo}/manage", headers={"access-key": pin}).json()["contract"]["offers"]
    assert offers["eterno"]["amount"] == 28990 - 17490 and offers["infinito"]["founder"] is True
    used = mc.campaign(db)["used"]
    assert client.patch(f"/api/internal/creator/memorials/{m.id}", json={"plan": "infinito"}, headers=auth("creator")).status_code == 200
    m = _memorial(db, m.id_recuerdo)
    assert m.plan_price == 49990 and m.renewal_price == 14990 and m.valid_until == until
    assert mc.campaign(db)["used"] == used and _payments(db, m)[-1].amount == 49990 - 17490


def test_mejora_regalada_conserva_precio_y_renovacion(client, world, auth, db, slots, sent_emails):
    slots(1)
    h = auth("creator")
    m, pin = _vinzer_memorial(client, auth, db, plan="recuerdo", pet="Regalada")
    m.valid_until = until = datetime.now() + timedelta(days=100)
    db.commit()
    before, used = len(_payments(db, m)), mc.campaign(db)["used"]
    r = client.patch(f"/api/internal/creator/memorials/{m.id}", json={"plan": "infinito", "payment_amount": 0}, headers=h)
    assert r.status_code == 200, r.text
    m = _memorial(db, m.id_recuerdo)
    assert (m.plan, m.plan_price, m.renewal_price, m.valid_until, m.is_founder) == ("infinito", 17490, 5990, until, True)
    assert len(_payments(db, m)) == before and mc.campaign(db)["used"] == used
    assert "Sin costo" in str(sent_emails[-1])
    # al renovar paga lo mismo de antes y sigue en Infinito
    m.valid_until = datetime.now() + timedelta(days=10)
    db.commit()
    r = client.post(f"/api/internal/creator/memorials/{m.id}/renew", headers=h)
    assert r.status_code == 200 and r.json()["renewal_price"] == 5990
    m = _memorial(db, m.id_recuerdo)
    assert m.plan == "infinito" and _payments(db, m)[-1].amount == 5990
    # regalar un plan a una cortesía: 2 años y la renovación normal del plan (no tenía otra)
    m, _ = _vinzer_memorial(client, auth, db, plan="recuerdo", pet="Cortesia")
    memorial_plans.assign(m, memorial_plans.partner_plan(db), start_period=False)
    db.query(mem_models.MemorialPayment).filter(mem_models.MemorialPayment.id_recuerdo == m.id).delete()
    db.query(mem_models.FounderSlot).filter(mem_models.FounderSlot.id_recuerdo == m.id).delete()
    m.is_founder = False
    db.commit()
    assert client.patch(f"/api/internal/creator/memorials/{m.id}", json={"plan": "infinito", "payment_amount": 0}, headers=h).status_code == 200
    m = _memorial(db, m.id_recuerdo)
    assert (m.plan_price, m.renewal_price) == (0, 14990) and m.valid_until and not _payments(db, m)


def test_quien_compro_sin_vencimiento_lo_conserva(client, world, auth, db, slots):
    slots(0)
    m, _ = _vinzer_memorial(client, auth, db, plan="recuerdo", pet="Antiguo")
    m.plan_billing, m.plan_price, m.renewal_price, m.valid_until = "one_time", 24990, None, None
    db.commit()
    assert client.patch(f"/api/internal/creator/memorials/{m.id}", json={"plan": "eterno"}, headers=auth("creator")).status_code == 200
    m = _memorial(db, m.id_recuerdo)
    assert m.plan_billing == "one_time" and m.valid_until is None and m.plan_price == 47990
    assert _payments(db, m)[-1].amount == 23000
    assert client.post(f"/api/internal/creator/memorials/{m.id}/renew", headers=auth("creator")).status_code == 400


def test_gracia_renovacion_y_fechas(client, world, auth, db, slots, sent_emails):
    slots(0)
    h = auth("creator")
    m, pin = _vinzer_memorial(client, auth, db, plan="eterno", pet="Gracia")
    url, renew = f"/api/internal/memorials/{m.id_recuerdo}", f"/api/internal/creator/memorials/{m.id}/renew"
    assert client.post(renew, headers=h).status_code == 409  # falta mucho: evita renovar dos veces
    until = (datetime.now() - timedelta(days=60)).replace(microsecond=0)
    m.valid_until = until
    db.commit()
    # en gracia: completo y recibe cariño
    pub = client.get(url).json()
    assert pub["expired"] is False and pub["status"] == "active"
    assert client.get(f"{url}/manage", headers={"access-key": pin}).json()["contract"]["in_grace"] is True
    r = client.post(renew, headers=h)
    assert r.status_code == 200 and r.json()["renewal_price"] == 9990
    m = _memorial(db, m.id_recuerdo)
    assert m.valid_until == memorial_plans.add_years(until, 2)  # corre desde la fecha original
    assert client.post(renew, headers=h).status_code == 409
    # pasada la gracia: conservación limitada, y al renovar corre desde hoy
    m.valid_until = datetime.now() - timedelta(days=91)
    db.commit()
    assert client.get(url).json()["expired"] is True
    assert client.post(renew, headers=h).status_code == 200
    m = _memorial(db, m.id_recuerdo)
    assert m.status.value == "active" and m.valid_until > datetime.now() + timedelta(days=725)
    assert [p.amount for p in _payments(db, m)] == [47990, 9990, 9990]


def test_renovar_en_linea(client, world, auth, db, fake, slots, sent_emails):  # noqa: F811
    m, pin = _vinzer_memorial(client, auth, db, plan="recuerdo", pet="Renueva")
    url, h = f"/api/internal/memorials/{m.id_recuerdo}/manage/checkout", {"access-key": pin}
    assert client.post(url, json={"renew": True}, headers=h).status_code == 409
    m.valid_until = until = (datetime.now() + timedelta(days=30)).replace(microsecond=0)
    plan = memorial_plans.get_vinzer_plan(db, "recuerdo")
    plan.renewal_price = 8990  # subir la renovación no cambia a quien ya contrató
    db.commit()
    try:
        r = client.post(url, json={"renew": True}, headers=h)
        assert r.status_code == 200, r.text
        assert fake.preferences[-1]["items"][0]["unit_price"] == 5990
        _hook(client, fake.pay(r.json()["id"], 5990))
        m = _memorial(db, m.id_recuerdo)
        assert m.valid_until == memorial_plans.add_years(until, 2)
        assert _payments(db, m)[-1].kind == "renewal"
    finally:
        memorial_plans.get_vinzer_plan(db, "recuerdo").renewal_price = 5990
        db.commit()


def test_otra_mascota_sigue_el_contrato(client, world, auth, db, slots, sent_emails):
    h = auth("creator")
    slots(0)
    m, _ = _vinzer_memorial(client, auth, db, plan="infinito", pet="Principal")
    c, _ = _vinzer_memorial(client, auth, db, plan="recuerdo", pet="Hermana")
    c.principal_id = m.id
    db.flush()
    m.valid_until = datetime.now() + timedelta(days=10)
    mc.sync_group(db, m)
    db.commit()
    c = _memorial(db, c.id_recuerdo)
    assert c.plan == "infinito" and c.valid_until == _memorial(db, m.id_recuerdo).valid_until
    assert client.post(f"/api/internal/creator/memorials/{c.id}/renew", headers=h).status_code == 409
    assert client.patch(f"/api/internal/creator/memorials/{c.id}", json={"plan": "recuerdo"}, headers=h).status_code == 409
    assert client.delete(f"/api/internal/creator/memorials/{m.id}", headers=h).status_code == 409
    assert client.post(f"/api/internal/creator/memorials/{m.id}/renew", headers=h).status_code == 200
    c, m = _memorial(db, c.id_recuerdo), _memorial(db, m.id_recuerdo)
    assert c.valid_until == m.valid_until and not memorial_expiry.is_expired(c)

# ----------------------------- otra mascota en el mismo contrato -----------------------------

def _add_pet(client, m, pin, pet, **over):
    import json

    from tests.test_memorial_signup import _photo
    data = {"pet": {"name": pet, "species": "Gato"}, "message": f"Para {pet}", "garden": False, **over}
    return client.post(f"/api/internal/memorials/{m.id_recuerdo}/manage/pets", data={"data": json.dumps(data)},
                       files=[_photo()], headers={"access-key": pin})


def test_familia_agrega_otra_mascota(client, world, auth, db, slots, sent_emails):
    slots(0)
    m, pin = _vinzer_memorial(client, auth, db, plan="eterno", pet="Primera")
    assert _add_pet(client, m, "ZZZZZZ", "Segunda").status_code == 401
    r = _add_pet(client, m, pin, "Segunda")
    assert r.status_code == 200, r.text
    c, m = _memorial(db, r.json()["uuid"]), _memorial(db, m.id_recuerdo)
    assert (c.principal_id, c.access_key, c.plan, c.valid_until, c.status.value) == (m.id, m.access_key, "eterno", m.valid_until, "active")
    assert not _payments(db, c)
    # memorial propio, con todos los límites del plan
    body = client.get(f"/api/internal/memorials/{c.id_recuerdo}/manage", headers={"access-key": pin}).json()
    assert body["img_limit"] == client.get(f"/api/internal/memorials/{m.id_recuerdo}/manage", headers={"access-key": pin}).json()["img_limit"]
    assert [(p["name"], p["current"]) for p in body["contract"]["pets"]] == [("Primera", False), ("Segunda", True)]
    assert body["contract"]["can_add_pet"] is False
    r = _add_pet(client, m, pin, "Tercera")
    assert r.status_code == 409 and "2 mascotas" in r.json()["detail"]
    # enlaces entre compañeros: solo si la familia lo pide
    url = f"/api/internal/memorials/{c.id_recuerdo}"
    assert client.get(url).json()["companions"] == []
    assert client.put(f"{url}/manage/pets", json={"show_group": True}, headers={"access-key": pin}).status_code == 200
    assert [x["name"] for x in client.get(url).json()["companions"]] == ["Primera"]
    assert [x["name"] for x in client.get(f"/api/internal/memorials/{m.id_recuerdo}").json()["companions"]] == ["Segunda"]
    # un PIN para todos
    r = client.patch(f"/api/internal/creator/memorials/{c.id}", json={"access_key": "LUNA24"}, headers=auth("creator"))
    assert r.status_code == 200, r.text
    db.expire_all()
    assert _memorial(db, m.id_recuerdo).access_key == _memorial(db, c.id_recuerdo).access_key == "LUNA24"


def test_quien_no_puede_agregar(client, world, auth, db, slots, sent_emails):
    from tests.test_memorial_signup import _data, _photo
    slots(0)
    m, pin = _vinzer_memorial(client, auth, db, plan="recuerdo", pet="Sola")
    assert _add_pet(client, m, pin, "Otra").status_code == 409
    m, pin = _vinzer_memorial(client, auth, db, plan="infinito", pet="Vencida")
    m.valid_until = datetime.now() - timedelta(days=5)
    db.commit()
    assert _add_pet(client, m, pin, "Otra").status_code == 409
    free = client.post("/api/public/memorial-signup", files=[_photo()], data={"data": _data(
        "Gratuita", plan="gratis", design={"scenario": "normal"})}).json()
    fm = _memorial(db, free["id_recuerdo"])
    assert _add_pet(client, fm, fm.access_key, "Otra").status_code == 409


def test_borrar_el_principal_no_deja_sin_contrato_a_los_demas(client, world, auth, db, slots, sent_emails):
    slots(1)
    m, pin = _vinzer_memorial(client, auth, db, plan="infinito", pet="Mayor")
    a = _add_pet(client, m, pin, "Mediana").json()["uuid"]
    b = _add_pet(client, m, pin, "Menor").json()["uuid"]
    m = _memorial(db, m.id_recuerdo)
    price, until = m.plan_price, m.valid_until
    mc.promote_before_delete(db, m)
    db.delete(m)
    db.commit()
    a, b = _memorial(db, a), _memorial(db, b)
    assert (a.principal_id, a.plan_price, a.renewal_price, a.valid_until, b.principal_id) == (None, price, 14990, until, a.id)
    assert _slot(db, a) is not None


def test_avisos_de_renovacion(client, world, auth, db, slots, sent_emails):
    import asyncio
    slots(0)
    m, pin = _vinzer_memorial(client, auth, db, plan="eterno", pet="Avisada")
    _add_pet(client, m, pin, "Compa")
    seen = []
    for days in (40, 25, 24, -1, -2, -80, -81, -95):
        m = _memorial(db, m.id_recuerdo)
        m.valid_until = datetime.now() + timedelta(days=days)
        mc.sync_group(db, m)
        if days in (25, -1, -80):  # la fecha se mueve en la prueba: el aviso anterior queda atrás
            m.expiry_notice_for = None if days == 25 else m.expiry_notice_for and m.expiry_notice_for - timedelta(days=60)
        db.commit()
        sent_emails.clear()
        asyncio.run(memorial_expiry.send_expiry_notices(db))
        seen.append([e for e in sent_emails if "Avisada y Compa" in str(e)])
    assert [len(x) for x in seen] == [0, 1, 0, 1, 0, 1, 0, 0]


def test_panel_de_fundadores_y_renovaciones(client, world, auth, db, slots, sent_emails):
    url, h = "/api/internal/creator/memorials/contracts", auth("creator")
    assert client.get(url, headers=auth("a")).status_code in (401, 403)
    slots(1)
    m, _ = _vinzer_memorial(client, auth, db, plan="eterno", pet="Panelito")
    before = client.get(url, headers=h).json()
    assert before["founders"][0]["pet_name"] == "Panelito" and before["founders"][0]["price"] == 28990
    assert m.id not in [p["id"] for p in before["pending"]]
    m.valid_until = until = (datetime.now() - timedelta(days=3)).replace(microsecond=0)
    db.commit()
    row = next(p for p in client.get(url, headers=h).json()["pending"] if p["id"] == m.id)
    assert (row["state"], row["renewal_price"]) == ("grace", 9990)
    assert client.post(f"/api/internal/creator/memorials/{m.id}/renew", headers=h).status_code == 200
    after = client.get(url, headers=h).json()
    assert m.id not in [p["id"] for p in after["pending"]]
    assert after["renewals"]["total"]["amount"] - before["renewals"]["total"]["amount"] == 9990
    assert after["renewals"]["recent"][0]["valid_until"].startswith(str(memorial_plans.add_years(until, 2).date()))
    # interruptor y cupo de la campaña
    limit = before["campaign"]["limit"]
    assert client.put(f"{url}/campaign", json={"enabled": True, "limit": 0}, headers=h).status_code == 400
    r = client.put(f"{url}/campaign", json={"enabled": False, "limit": limit + 5}, headers=h).json()
    assert (r["available"], r["remaining"]) == (False, before["campaign"]["remaining"] + 5)
    assert client.get("/api/public/memorial-plans").json()[0]["price"] == 28990
