"""Jardín Vinzer (services/garden.py): quién aparece, qué se entrega y parcelas perpetuas."""
import uuid

import pytest

from app import models
from app.api.internal.memorials import models as mem
from app.core.client_ip import get_client_ip
from app.core.config import settings
from app.services import garden, memorial_plans
from tests.conftest import PASSWORD

KEY = "clave-de-prueba"
G = {"X-Garden-Key": KEY}


@pytest.fixture
def on(monkeypatch, db, world):
    """Función encendida, plan que la incluye y crematorio A que aceptó."""
    calls = []
    monkeypatch.setattr(settings, "GARDEN_KEY", KEY)
    monkeypatch.setattr(garden, "refresh_garden", lambda: calls.append(1))
    plan = db.query(models.SubscriptionPlan).filter(models.SubscriptionPlan.id == world["pro_plan_id"]).one()
    before = plan.features
    plan.features = {**(before or {}), garden.FEATURE_KEY: True}
    db.query(mem.GardenPlace).delete()  # cada prueba parte con el jardín vacío
    db.commit()
    yield calls
    db.rollback()
    plan.features = before
    for t in db.query(models.Tenant).all():
        t.garden_accepted_at = None
        t.environment = "production"
    db.commit()


def _memorial(client, h, db, name):
    tag = uuid.uuid4().hex[:6]
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Dueño {tag}", "phone": "912345678", "email": f"{tag}@familia.cl"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": name, "species": "Perro", "customer_id": c["id"]}).json()
    pet = db.query(models.Pet).filter(models.Pet.id == p["id"]).one()
    pet.image_url, pet.images = f"https://cdn.test/{tag}.webp", [f"https://cdn.test/{tag}.webp"]
    db.commit()
    r = client.post("/api/internal/memorials", headers=h, json={"id_mascota": p["id"], "msg_despedida": "Siempre"}).json()
    m = db.query(mem.Memorial).filter(mem.Memorial.id_recuerdo == r["id_recuerdo"]).one()
    return m, {"access-key": m.access_key}, tag


def _url(m):
    return f"/api/internal/memorials/{m.id_recuerdo}/manage/garden"


def _ids(client):
    r = client.get("/api/public/garden", headers=G)
    assert r.status_code == 200, r.text
    return {x["id"]: x for x in r.json()["memorials"]}


def test_sin_clave_no_hay_jardin(client, auth, db):
    m, pin, _ = _memorial(client, auth("a"), db, "Sin")
    assert client.get("/api/public/garden", headers=G).status_code == 401
    assert client.get("/api/public/garden", headers={"X-Garden-Key": ""}).status_code == 401
    assert client.get(_url(m), headers=pin).json()["available"] is False
    assert client.put(_url(m), headers=pin, json={"authorized": True}).status_code == 409


def test_crematorio_y_familia_deben_aceptar(client, auth, db, world, on):
    h, cfg = auth("a"), "/api/internal/maintenance/garden"
    m, pin, tag = _memorial(client, h, db, "Luna")
    assert client.get("/api/public/garden", headers={"X-Garden-Key": "otra"}).status_code == 401
    # El crematorio no ha aceptado
    assert client.put(_url(m), headers=pin, json={"authorized": True}).status_code == 409
    # Un plan sin la característica no puede aceptar
    assert client.put(cfg, headers=auth("free"), json={"accepted": True}).status_code == 403
    st = client.put(cfg, headers=h, json={"accepted": True}).json()
    assert st["accepted"] and st["available"]
    assert client.get("/api/public/garden", headers=G).json()["spaces"][0]["slug"] == "crematorio-a"

    # Hasta que la familia lo activa, no aparece
    one = f"/api/public/garden/memorials/{m.id_recuerdo}"
    assert str(m.id_recuerdo) not in _ids(client) and client.get(one, headers=G).status_code == 404
    assert client.put(_url(m), json={"authorized": True}).status_code == 401
    r = client.put(_url(m), headers=pin, json={"authorized": True}).json()
    assert r["authorized"] and r["visible"]
    row = _ids(client)[str(m.id_recuerdo)]
    assert row["pet_name"] == "Luna" and row["plan"] == "partner"
    assert row["plot"] == {"space_id": "primeros", "number": 1, "origin_id": "crematorio-a"}
    assert row["memorial_path"] == f"/crematorio-a/luna-{m.short_code}" and row["melody_url"] is None

    # Nada de la familia
    body = client.get(one, headers=G).text
    for secret in (m.access_key, f"{tag}@familia.cl", f"Dueño {tag}", "912345678"):
        assert secret not in body

    # Retirarse y volver conserva la parcela; el siguiente toma otra
    m2, pin2, _ = _memorial(client, h, db, "Sol")
    client.put(_url(m2), headers=pin2, json={"authorized": True})
    client.put(_url(m), headers=pin, json={"authorized": False})
    assert str(m.id_recuerdo) not in _ids(client)
    client.put(_url(m), headers=pin, json={"authorized": True})
    ids = _ids(client)
    assert ids[str(m.id_recuerdo)]["plot"]["number"] == row["plot"]["number"]
    assert ids[str(m2.id_recuerdo)]["plot"]["number"] == row["plot"]["number"] + 1

    # Privado: desaparece al instante y se avisa al jardín
    n = len(on)
    assert client.patch(f"/api/internal/memorials/{m.id_recuerdo}/manage", headers=pin, json={"es_privado": True}).status_code == 200
    assert len(on) == n + 1 and str(m.id_recuerdo) not in _ids(client)
    assert client.get(one, headers=G).status_code == 404
    assert client.get(_url(m), headers=pin).json()["visible"] is False

    # Archivado, demo o crematorio que se retira: tampoco
    two = str(m2.id_recuerdo)
    m2.status = mem.MemorialStatus.archived
    db.commit()
    assert two not in _ids(client)
    m2.status = mem.MemorialStatus.active
    t = db.query(models.Tenant).filter(models.Tenant.id == world["tenant_a"]).one()
    t.environment = "demo"
    db.commit()
    assert two not in _ids(client)
    t.environment = "production"
    db.commit()
    assert two in _ids(client)
    client.put(cfg, headers=h, json={"accepted": False})
    assert two in _ids(client)  # el lugar es perpetuo


def test_lugar_perpetuo_si_el_crematorio_se_va(client, auth, db, world, shown, care):
    cfg, h = "/api/internal/maintenance/garden", auth("a")
    m, pin, one = shown("Perpetua")
    late, late_pin, _ = _memorial(client, h, db, "Tarde")
    mine, base = str(m.id_recuerdo), f"/api/internal/memorials/{m.id_recuerdo}/manage"
    gift = client.post(f"{one}/gifts", headers=G, json={"kind": "hueso", "from": "Ana", "text": "Hola"}).json()["gifts"][0]["id"]
    t = db.query(models.Tenant).filter(models.Tenant.id == world["tenant_a"]).one()
    plan = db.query(models.SubscriptionPlan).filter(models.SubscriptionPlan.id == world["pro_plan_id"]).one()
    before = (t.logo_url, t.region, t.address, t.phone)
    t.logo_url, t.region, t.address, t.phone = "https://cdn.test/logo.webp", "Biobío", "Calle 1", "912345678"
    db.commit()
    contact = ("logo_url", "region", "address", "whatsapp", "instagram", "website")

    def space():
        rows = client.get("/api/public/garden", headers=G).json()["spaces"]
        assert len(rows) == 1
        return rows[0]

    def gone():
        s = space()
        assert mine in _ids(client) and client.get(one, headers=G).status_code == 200
        assert s["participating"] is False and s["slug"] == "crematorio-a" and s["weather_city"] == t.city
        # Su nombre deja paso al de un lago, siempre el mismo
        assert s["name"] == "Jardín Lago Ranco" and s["city"] is None
        assert all(s[k] is None for k in contact)
        # Una familia nueva no puede sumarse
        assert client.get(_url(late), headers=late_pin).json()["available"] is False
        assert client.put(_url(late), headers=late_pin, json={"authorized": True}).status_code == 409

    try:
        assert space()["participating"] is True and space()["whatsapp"] == "56912345678"
        plot = _ids(client)[mine]["plot"]

        t.status = models.TenantStatus.suspended
        db.commit()
        gone()
        t.status = models.TenantStatus.active
        plan.features = {**plan.features, garden.FEATURE_KEY: False}
        db.commit()
        gone()
        plan.features = {**plan.features, garden.FEATURE_KEY: True}
        db.commit()
        client.put(cfg, headers=h, json={"accepted": False})
        gone()

        # Quien ya está conserva todo: regalos, aspecto, retirarse y volver al mismo lugar
        assert client.get(f"{base}/gifts", headers=pin).json()["total"] == 1
        assert client.patch(f"{base}/gifts/{gift}", headers=pin, json={"approved": True}).status_code == 200
        fam = care.family(one, pin)
        assert client.patch(f"{one}/place", headers=fam, json={"tree": "aromo"}).status_code == 200
        assert client.put(_url(m), headers=pin, json={"authorized": False}).json()["available"] is True
        assert client.get("/api/public/garden", headers=G).json() == {"spaces": [], "memorials": []}
        assert client.put(_url(m), headers=pin, json={"authorized": True}).json()["visible"] is True
        assert _ids(client)[mine]["plot"] == plot

        # Si vuelve a aceptar recupera su nombre; si se va otra vez, es el mismo lago
        client.put(cfg, headers=h, json={"accepted": True})
        assert space()["name"] == t.name and space()["city"] == t.city
        client.put(cfg, headers=h, json={"accepted": False})
        gone()

        t.environment = "demo"
        db.commit()
        assert mine not in _ids(client) and client.get(_url(m), headers=pin).json()["available"] is False
    finally:
        db.rollback()
        t.status = models.TenantStatus.active
        t.logo_url, t.region, t.address, t.phone = before
        t.garden_lake = None
        db.commit()


def test_lagos_distintos_y_fijos(db, world):
    from app.services import garden_lakes
    ids = [world["tenant_a"], world["tenant_b"]]
    try:
        first = garden_lakes.assign(ids[1:])
        both = garden_lakes.assign(ids)
        assert both[ids[1]] == first[ids[1]] and len(set(both.values())) == 2
        assert garden_lakes._free(set(garden_lakes.LAKES)) == "Ranco 2"
        assert len(set(garden_lakes.LAKES)) == len(garden_lakes.LAKES)
    finally:
        db.rollback()
        db.query(models.Tenant).update({"garden_lake": None})
        db.commit()


def test_velas_compartidas(client, db, on, shown):
    from datetime import timedelta

    from sqlalchemy import event

    from app.database import engine
    from app.utils import tz
    m, pin, one = shown("Velas")
    mine, url = str(m.id_recuerdo), f"{one}/candles"
    ana, beto = {**G, "X-Garden-Client-IP": "1.2.3.4"}, {**G, "X-Garden-Client-IP": "5.6.7.8"}
    count = lambda c: (c["today"], c["total"])
    assert _ids(client)[mine]["candles"] == {"today": 0, "total": 0, "last_at": None}
    assert client.post(url).status_code == 401

    on.clear()
    r = client.post(url, headers=ana)
    assert r.status_code == 201 and count(r.json()["candles"]) == (1, 1) and r.json()["candles"]["last_at"]
    r = client.post(url, headers=ana)  # la misma persona: ni suma ni falla
    assert r.status_code == 200 and count(r.json()["candles"]) == (1, 1)
    assert client.post(url, headers=beto).status_code == 201 and not on

    # La del memorial es la misma vela; una flor no cuenta
    page = f"/api/internal/memorials/{mine}"
    for kind in ("vela", "flor"):
        r = client.post(f"{page}/rituals", json={"kind": kind})
        assert r.status_code == 200 and r.json()["counts"]["vela"] == 3
    assert count(_ids(client)[mine]["candles"]) == count(client.get(one, headers=G).json()["candles"]) == (3, 3)

    # A las 24 horas se apaga, sigue en el total y se puede encender otra
    db.query(mem.Ritual).filter(mem.Ritual.id_recuerdo == m.id).update({"created_at": tz.get_now() - timedelta(hours=25)})
    db.commit()
    assert count(_ids(client)[mine]["candles"]) == (0, 3)
    assert client.post(url, headers=ana).status_code == 201

    # Vencido también recibe; retirado, no
    m.status = mem.MemorialStatus.expired
    db.commit()
    assert count(client.post(url, headers=beto).json()["candles"]) == (2, 5)
    m.status = mem.MemorialStatus.active
    db.commit()

    # Más mascotas no suman consultas de velas
    shown("Velas dos")
    seen = []
    listen = lambda conn, cur, statement, *a: seen.append(statement) if "rec_rituals" in statement else None
    event.listen(engine, "before_cursor_execute", listen)
    try:
        _ids(client)
    finally:
        event.remove(engine, "before_cursor_execute", listen)
    assert len(seen) == 1
    client.put(_url(m), headers=pin, json={"authorized": False})
    assert client.post(url, headers=ana).status_code == 404


def test_recuerdos_desde_el_jardin(client, db, on, shown, care, monkeypatch):
    import io
    from types import SimpleNamespace

    from PIL import Image

    from app.api.internal.common.media_service import MediaService
    from app.services import memorial_timeline
    m, pin, one = shown("Con historia")
    _, pin2, two = shown("Ajena")
    url, fam, guard = f"{one}/moments", care.family(one, pin), care.guardian()
    buf = io.BytesIO()
    Image.new("RGB", (32, 32), (90, 120, 200)).save(buf, "PNG")
    uploads = []
    monkeypatch.setattr(MediaService, "upload_media", lambda **k: uploads.append(k) or SimpleNamespace(url="https://cdn.test/m.webp"))
    good = {"title": "Su travesura", "text": "Escondía calcetines", "date": "2020-03-05"}

    # Sin sesión, de otro memorial, o plan sin línea de tiempo
    assert client.post(url, headers=G, data=good).status_code == 401
    assert client.post(url, headers=care.family(two, pin2), data=good).status_code == 401
    assert client.get(f"{one}/place", headers=fam).json()["moments"] is None
    assert client.post(url, headers=fam, data=good).status_code == 403

    real = memorial_plans.features_of
    monkeypatch.setattr(memorial_plans, "features_of", lambda plan: {**real(plan), "timeline": True, "max_timeline": 2})
    assert client.get(f"{one}/place", headers=fam).json()["moments"] == {"used": 0, "max": 2}
    assert client.get(f"{one}/place", headers=guard).json()["moments"] is None
    assert client.post(url, headers=guard, data=good).status_code == 403

    for bad in ({}, {**good, "title": "x" * 81}, {**good, "text": "x" * 501}, {**good, "date": "2999-01-01"}, {**good, "date": "ayer"}):
        r = client.post(url, headers=fam, data=bad)
        assert r.status_code == 400 and isinstance(r.json()["detail"], str), r.text
    fake = {"photo": ("foto.png", b"<svg onload=alert(1)>", "image/png")}
    heavy = {"photo": ("foto.png", buf.getvalue() + b"0" * (4 * 1024 * 1024), "image/png")}
    assert [client.post(url, headers=fam, data=good, files=f).status_code for f in (fake, heavy)] == [400, 400]
    assert not uploads and memorial_timeline.used(db, m) == 0

    on.clear()
    r = client.post(url, headers=fam, data=good, files={"photo": ("foto.png", buf.getvalue(), "image/png")})
    assert r.status_code == 201 and r.json() == {"moments": {"used": 1, "max": 2}} and len(on) == 1
    card = client.get(one, headers=G).json()["timeline"]
    assert card == [{"date": "5 mar 2020", "title": "Su travesura", "text": "Escondía calcetines", "image_url": "https://cdn.test/m.webp"}]
    assert client.get(f"/api/internal/memorials/{m.id_recuerdo}").json()["timeline"][0]["titulo"] == "Su travesura"
    assert client.post(url, headers=fam, data={"title": "Solo título"}).json()["moments"]["used"] == 2
    r = client.post(url, headers=fam, data=good)
    assert r.status_code == 400 and "máximo" in r.json()["detail"]


def test_cada_cambio_de_la_familia_avisa_al_jardin(client, auth, db, on, shown, monkeypatch):
    """docs/JARDIN_VISITAS.md, parte 1: avisa si el lugar está autorizado y calla si no."""
    from types import SimpleNamespace

    from app.api.internal.memorials import router
    from app.services import memorial_media, memorial_timeline
    from app.api.internal.common.media_service import MediaService
    m, pin, _ = shown("Avisa")
    base, h = f"/api/internal/memorials/{m.id_recuerdo}", auth("a")
    photo = {"file": ("a.png", b"x", "image/png")}
    monkeypatch.setattr(MediaService, "upload_media", lambda **k: SimpleNamespace(url="https://cdn.test/nueva.webp"))
    monkeypatch.setattr(MediaService, "delete_media_by_url", lambda *a, **k: None)
    monkeypatch.setattr(memorial_timeline, "check_can_add", lambda *a: None)
    monkeypatch.setattr(memorial_media, "add", lambda *a: None)
    monkeypatch.setattr(memorial_media, "remove", lambda *a: None)
    monkeypatch.setattr(router, "_media_out", lambda *a: {})
    monkeypatch.setattr(memorial_plans, "is_vinzer", lambda *a: True)
    media = mem.MemorialMedia(id_recuerdo=m.id, kind="voice", url="https://cdn.test/v.m4a", duration=5)
    db.add(media)
    db.commit()

    def moment():
        return db.query(mem.TimelineMoment.id).filter(mem.TimelineMoment.id_recuerdo == m.id).scalar()
    changes = [
        lambda: client.patch(f"{base}/manage", headers=pin, json={"msg_despedida": "Nuevo"}),
        lambda: client.post(f"{base}/images", headers=pin, files=photo),
        lambda: client.delete(f"{base}/images", headers=pin, params={"url": "https://cdn.test/nueva.webp"}),
        lambda: client.put(f"{base}/melody", headers=h, json={"media_id": None, "activa": False}),
        lambda: client.put(f"{base}/manage/melody", headers=pin, json={"media_id": None, "activa": False, "favorites": []}),
        lambda: client.post(f"{base}/manage/timeline", headers=pin, data={"titulo": "Llegó"}),
        lambda: client.patch(f"{base}/manage/timeline/{moment()}", headers=pin, data={"titulo": "Llegó a casa"}),
        lambda: client.delete(f"{base}/manage/timeline/{moment()}", headers=pin),
        lambda: client.post(f"{base}/manage/media", headers=pin, data={"kind": "voice"}, files=photo),
        lambda: client.delete(f"{base}/manage/media/{media.id}", headers=pin),
    ]
    for authorized in (True, False):
        client.put(_url(m), headers=pin, json={"authorized": authorized})
        for i, change in enumerate(changes):
            on.clear()
            r = change()
            assert r.status_code < 300, (i, r.text)
            assert len(on) == int(authorized), i


def test_ficha_segun_plan_y_mensajes_aprobados(client, auth, db, world, on):
    h = auth("a")
    client.put("/api/internal/maintenance/garden", headers=h, json={"accepted": True})
    m, pin, _ = _memorial(client, h, db, "Nube")
    client.put(_url(m), headers=pin, json={"authorized": True})
    base = f"/api/internal/memorials/{m.id_recuerdo}"
    for txt in ("Visible", "Pendiente"):
        client.post(f"{base}/dedicatorias", json={"mensajero": "Ana", "mensaje": txt})
    d = db.query(mem.Dedication).filter(mem.Dedication.id_recuerdo == m.id, mem.Dedication.mensaje == "Visible").one()
    assert client.patch(f"/api/internal/memorials/dedications/{d.id_dedicatoria}", headers=pin, json={"estado": "aprobado"}).status_code == 200
    db.add(mem.TimelineMoment(id_recuerdo=m.id, titulo="Llegó a casa"))
    db.commit()
    one = f"/api/public/garden/memorials/{m.id_recuerdo}"
    f = client.get(one, headers=G).json()
    assert f["tributes"] == [{"author": "Ana", "text": "Visible"}] and len(f["photos"]) == 1
    assert f["timeline"] == [] and f["services"] == {"timeline": False, "media": False}

    memorial_plans.assign(m, memorial_plans.get_vinzer_plan(db, "eterno"), start_period=True)
    db.commit()
    f = client.get(one, headers=G).json()
    assert f["plan"] == "eterno" and f["services"]["timeline"] is True
    assert f["timeline"] == [{"date": None, "title": "Llegó a casa", "text": None, "image_url": None}]


def test_ip_del_visitante_solo_con_la_clave(monkeypatch):
    from types import SimpleNamespace
    req = lambda key: SimpleNamespace(client=SimpleNamespace(host="8.8.8.8"),
                                      headers={"x-garden-key": key, "x-garden-client-ip": "1.2.3.4"})
    monkeypatch.setattr(settings, "GARDEN_KEY", "")
    assert get_client_ip(req("")) == "8.8.8.8"
    monkeypatch.setattr(settings, "GARDEN_KEY", KEY)
    assert get_client_ip(req("mala")) == "8.8.8.8"
    assert get_client_ip(req(KEY)) == "1.2.3.4"


# --------------------------------------------------------------------------- regalos y dedicatorias
@pytest.fixture
def shown(client, auth, db, on):
    """Crea un memorial que ya aparece en el jardín."""
    from app.services import garden_gifts
    garden_gifts.reset_attempts()
    client.put("/api/internal/maintenance/garden", headers=auth("a"), json={"accepted": True})

    def make(name):
        m, pin, _ = _memorial(client, auth("a"), db, name)
        assert client.put(_url(m), headers=pin, json={"authorized": True}).status_code == 200
        return m, pin, f"/api/public/garden/memorials/{m.id_recuerdo}"
    return make


def _gifts(db, m):
    return db.query(mem.GardenGift).filter(mem.GardenGift.id_recuerdo == m.id).count()


def _dedications(db, m):
    return db.query(mem.Dedication).filter(mem.Dedication.id_recuerdo == m.id).count()


GIFT, TRIBUTE = {"kind": "hueso"}, {"author": "Camila", "text": "Siempre contigo"}


def test_regalos_exigen_clave_y_mascota_visible(client, auth, db, shown):
    m, pin, one = shown("Oculta")

    def rejected(code, headers=G):
        for path, body in (("gifts", GIFT), ("tributes", TRIBUTE)):
            r = client.post(f"{one}/{path}", headers=headers, json=body)
            assert r.status_code == code, (path, r.text)
        assert _gifts(db, m) == 0 and _dedications(db, m) == 0

    rejected(401, {})
    rejected(401, {"X-Garden-Key": "mala"})
    client.put(_url(m), headers=pin, json={"authorized": False})
    rejected(404)  # retirada
    client.put(_url(m), headers=pin, json={"authorized": True})
    m.es_privado = True
    db.commit()
    rejected(404)
    m.es_privado, m.status = False, mem.MemorialStatus.archived
    db.commit()
    rejected(404)
    m.status = mem.MemorialStatus.active
    db.commit()
    client.put("/api/internal/maintenance/garden", headers=auth("a"), json={"accepted": False})
    assert client.post(f"{one}/gifts", headers=G, json=GIFT).status_code == 201  # su lugar es perpetuo


def test_textos_del_regalo_esperan_a_la_familia(client, db, on, shown):
    m, pin, one = shown("Regalada")
    mine = str(m.id_recuerdo)
    notices = len(on)
    r = client.post(f"{one}/gifts", headers=G, json=GIFT)
    assert r.status_code == 201 and r.json()["pending"] is False and r.json()["gift_total"] == 1

    r = client.post(f"{one}/gifts", headers=G, json={"kind": "ramo", "from": "<b>Camila</b>", "text": "Te extrañamos"}).json()
    gid = r["gifts"][0]["id"]
    assert r["pending"] is True and r["gift_total"] == 2 and r["gifts"][0]["kind"] == "ramo"
    assert len(on) == notices  # crear no vacía la caché del jardín
    listed, card = _ids(client)[mine], client.get(one, headers=G).json()
    for source in (r, listed, card):
        assert source["gift_total"] == 2 and [g["kind"] for g in source["gifts"]] == ["ramo", "hueso"]
        assert set(source["gifts"][0]) == {"id", "kind", "from", "text", "at"}
        assert source["gifts"][0]["from"] is None and source["gifts"][0]["text"] is None

    base = f"/api/internal/memorials/{mine}/manage/gifts"
    assert client.get(base).status_code == 401
    family = client.get(base, headers=pin).json()
    assert family["total"] == 2 and family["gifts"][0] | {"at": ""} == {
        "id": gid, "kind": "ramo", "from": "Camila", "text": "Te extrañamos", "at": "", "pending": True}

    # Otra familia no los ve, aprueba ni quita
    m2, pin2, _ = shown("Vecina")
    other = f"/api/internal/memorials/{m2.id_recuerdo}/manage/gifts"
    assert client.get(other, headers=pin2).json() == {"total": 0, "in_garden": True, "gifts": []}
    for url, pin_used, code in ((f"{other}/{gid}", pin2, 404), (f"{base}/{gid}", pin2, 401)):
        assert client.patch(url, headers=pin_used, json={"approved": True}).status_code == code
        assert client.delete(url, headers=pin_used).status_code == code

    notices = len(on)
    assert client.patch(f"{base}/{gid}", headers=pin, json={"approved": True}).status_code == 200
    assert len(on) == notices + 1
    for source in (_ids(client)[mine], client.get(one, headers=G).json()):
        assert (source["gifts"][0]["from"], source["gifts"][0]["text"]) == ("Camila", "Te extrañamos")
    assert client.delete(f"{base}/{gid}", headers=pin).json()["total"] == 1
    assert len(on) == notices + 2 and _ids(client)[mine]["gift_total"] == 1


def test_publicacion_automatica_y_memorial_vencido(client, db, shown):
    from datetime import datetime, timedelta
    m, _, one = shown("Auto")
    m.diseno = {**(m.diseno or {}), "auto_publicar_mensajes": True}
    db.commit()
    r = client.post(f"{one}/gifts", headers=G, json={"kind": "corazon", "from": "Ana"}).json()
    assert r["pending"] is False and r["gifts"][0]["from"] == "Ana"
    assert client.post(f"{one}/tributes", headers=G, json=TRIBUTE).json() == {"pending": False}

    m.valid_until = datetime.now() - timedelta(days=2)
    db.commit()
    assert client.post(f"{one}/gifts", headers=G, json=GIFT).status_code == 201
    assert client.post(f"{one}/tributes", headers=G, json=TRIBUTE).status_code == 400


def test_textos_de_regalos_sin_aprobar(client, db, shown):
    m, pin, one = shown("Abierta")
    mine, manage = str(m.id_recuerdo), f"/api/internal/memorials/{m.id_recuerdo}/manage"
    signed = {"kind": "ramo", "from": "Ana", "text": "Te queremos"}

    def choose(**keys):  # parte de cero: solo las claves indicadas
        db.refresh(m)
        m.diseno = {k: v for k, v in (m.diseno or {}).items() if not k.startswith("auto_publicar")}
        db.commit()
        if keys:
            assert client.patch(manage, headers=pin, json={"diseno": keys}).status_code == 200
        db.query(mem.GardenGift).filter(mem.GardenGift.id_recuerdo == m.id).delete()
        db.commit()

    GIFTS, MSGS = "auto_publicar_regalos", "auto_publicar_mensajes"
    for keys, gifts_open, messages_open in (({}, False, False), ({GIFTS: True}, True, False), ({MSGS: True}, True, True),
                                            ({MSGS: True, GIFTS: False}, False, True), ({GIFTS: "si"}, False, False)):
        choose(**keys)
        r = client.post(f"{one}/gifts", headers={**G, "X-Garden-Client-IP": f"9.9.9.{len(str(keys))}"}, json=signed).json()
        assert r["pending"] is not gifts_open, keys
        card = client.get(one, headers=G).json()
        assert card["gift_texts_open"] is gifts_open
        seen = "Te queremos" if gifts_open else None
        assert [x["gifts"][0]["text"] for x in (r, card, _ids(client)[mine])] == [seen] * 3
        assert client.post(f"{one}/tributes", headers=G, json=TRIBUTE).json() == {"pending": not messages_open}

    # Encender no aprueba lo pendiente; apagar no oculta lo publicado; otro cambio no mueve los interruptores
    choose()
    client.post(f"{one}/gifts", headers=G, json=signed)
    client.patch(manage, headers=pin, json={"diseno": {GIFTS: True}})
    client.post(f"{one}/gifts", headers=G, json={**signed, "text": "Segundo"})
    texts = lambda: [x["text"] for x in client.get(one, headers=G).json()["gifts"]]
    assert texts() == ["Segundo", None]
    client.patch(manage, headers=pin, json={"diseno": {"tema": "oscuro"}})
    assert client.get(one, headers=G).json()["gift_texts_open"] is True
    client.patch(manage, headers=pin, json={"diseno": {GIFTS: False}})
    assert texts() == ["Segundo", None]


def test_tarjeta_de_regalos_antes_del_primero(client, shown):
    m, pin, one = shown("Sin regalos")
    url = f"/api/internal/memorials/{m.id_recuerdo}/manage/gifts"
    assert client.get(url, headers=pin).json() == {"total": 0, "in_garden": True, "gifts": []}
    client.post(f"{one}/gifts", headers=G, json=GIFT)
    gift = client.get(url, headers=pin).json()["gifts"][0]["id"]
    assert client.delete(f"{url}/{gift}", headers=pin).json()["in_garden"] is True
    client.put(_url(m), headers=pin, json={"authorized": False})
    assert client.get(url, headers=pin).json()["in_garden"] is False


def test_el_crematorio_no_abre_los_mensajes(client, auth, db):
    h = auth("a")
    c = client.post("/api/internal/customers", headers=h, json={"name": "Familia Cerrada"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": "Nube", "species": "Gato", "customer_id": c["id"]}).json()
    r = client.post("/api/internal/memorials", headers=h, json={"id_mascota": p["id"], "msg_despedida": "Te queremos",
                    "diseno": {"tema": "claro", "auto_publicar_regalos": True, "auto_publicar_mensajes": True}})
    m = db.query(mem.Memorial).filter(mem.Memorial.id_recuerdo == r.json()["id_recuerdo"]).one()
    assert m.diseno["tema"] == "claro" and not any(k.startswith("auto_publicar") for k in m.diseno)
    client.delete(f"/api/internal/pets/{p['id']}", headers=h)


def test_regalos_invalidos_y_limpieza(client, db, shown):
    m, _, one = shown("Limpia")
    for bad in ({"kind": "auto"}, {}, {"kind": "hueso", "from": "a" * 41}, {"kind": "hueso", "text": "a" * 141}):
        r = client.post(f"{one}/gifts", headers=G, json=bad)
        assert r.status_code == 400 and isinstance(r.json()["detail"], str), r.text
    assert _gifts(db, m) == 0
    # Un texto que queda vacío al limpiarlo cuenta como nulo: nace aprobado
    r = client.post(f"{one}/gifts", headers=G, json={"kind": "hueso", "from": "  ", "text": "<img src=x>"}).json()
    assert r["pending"] is False
    assert client.post(f"{one}/gifts", headers=G, json={"kind": "hueso", "from": "a" * 40, "text": "b" * 140}).status_code == 201


def test_nueve_regalos_en_orden_y_limite_por_visitante(client, db, shown, monkeypatch):
    from types import SimpleNamespace
    m, _, one = shown("Popular")
    ana, beto = {**G, "X-Garden-Client-IP": "1.2.3.4"}, {**G, "X-Garden-Client-IP": "5.6.7.8"}
    ids = [client.post(f"{one}/gifts", headers=ana, json=GIFT).json()["gifts"][0]["id"] for _ in range(9)]
    ids.reverse()
    listed, card = _ids(client)[str(m.id_recuerdo)], client.get(one, headers=G).json()
    assert listed["gift_total"] == card["gift_total"] == 9
    assert [g["id"] for g in listed["gifts"]] == ids[:8] and [g["id"] for g in card["gifts"]] == ids

    assert client.post(f"{one}/gifts", headers=ana, json=GIFT).status_code == 201
    assert client.post(f"{one}/gifts", headers=ana, json=GIFT).status_code == 429
    assert client.post(f"{one}/gifts", headers=beto, json=GIFT).status_code == 201
    # El límite es por memorial
    assert client.post(f"{shown('Otra')[2]}/gifts", headers=ana, json=GIFT).status_code == 201

    for _ in range(10):
        assert client.post(f"{one}/tributes", headers=ana, json=TRIBUTE).status_code == 201
    r = client.post(f"{one}/tributes", headers=ana, json=TRIBUTE)
    assert r.status_code == 429 and "10 dedicatorias hoy" in r.json()["detail"]
    assert client.post(f"{one}/tributes", headers=beto, json=TRIBUTE).status_code == 201
    assert client.post(f"{shown('Otra más')[2]}/tributes", headers=ana, json=TRIBUTE).status_code == 201

    # Son 24 horas corridas: a los 16 minutos sigue el tope; al día siguiente, no
    from app.core import window_limiter
    real = window_limiter.time.time
    for later, status in ((16 * 60, 429), (24 * 3600 + 60, 201)):
        monkeypatch.setattr(window_limiter, "time", SimpleNamespace(time=lambda: real() + later))
        assert client.post(f"{one}/tributes", headers=ana, json=TRIBUTE).status_code == status


def test_dedicatoria_del_jardin_es_la_del_memorial(client, db, shown):
    m, pin, one = shown("Escrita")
    base = f"/api/internal/memorials/{m.id_recuerdo}"
    for bad in ({"author": "Ana"}, {"author": " ", "text": "hola"}, {"author": "a" * 41, "text": "hola"},
                {"author": "Ana", "text": "a" * 501}, {"author": "Ana", "text": "<script>"}):
        r = client.post(f"{one}/tributes", headers=G, json=bad)
        assert r.status_code == 400 and isinstance(r.json()["detail"], str), r.text
    r = client.post(f"{one}/tributes", headers=G, json=TRIBUTE)
    assert r.status_code == 201 and r.json() == {"pending": True}
    d = client.get(f"{base}/manage", headers=pin).json()["dedicatorias"]
    assert [(x["mensajero"], x["mensaje"], x["estado"]) for x in d] == [("Camila", "Siempre contigo", "pendiente")]
    assert client.get(one, headers=G).json()["tributes"] == []

    # Comparten cupo; cada lugar da su propio aviso
    limit = memorial_plans.limits(db, m)["max_dedications"]
    for _ in range(limit - 1):
        db.add(mem.Dedication(id_recuerdo=m.id, mensajero="X", mensaje="Y"))
    db.commit()
    r = client.post(f"{one}/tributes", headers=G, json=TRIBUTE)
    assert r.status_code == 400 and r.json()["detail"] == "Este memorial ya no recibe más mensajes."
    r = client.post(f"{base}/dedicatorias", json={"mensajero": "Ana", "mensaje": "Hola"})
    assert r.status_code == 400 and f"límite máximo de {limit}" in r.json()["detail"]


# --------------------------------------------------------------------------- cuidar su lugar y Ángel Guardián
PUBLIC = "/api/public/garden"


@pytest.fixture
def care(client, auth, db, world, shown):
    """Ingresos listos: care.family(pin, url) y care.guardian() devuelven las cabeceras de la sesión."""
    from types import SimpleNamespace
    from app.services import garden_care, memorial_pin
    garden_care.reset_attempts()
    memorial_pin.reset_attempts()
    creator = db.query(models.User).filter(models.User.id == world["creator"]).one()

    def family(one, pin):
        r = client.post(f"{one}/session", headers=G, json={"pin": pin["access-key"].lower()})
        assert r.status_code == 201 and r.json()["expires_in"] == 7200, r.text
        return {**G, "X-Garden-Session": r.json()["token"]}

    def guardian():
        r = client.post(f"{PUBLIC}/guardian/session", headers=G, json={"email": creator.email.upper(), "password": PASSWORD})
        assert r.status_code == 201 and r.json()["expires_in"] == 14400, r.text
        return {**G, "X-Garden-Session": r.json()["token"]}
    yield SimpleNamespace(family=family, guardian=guardian, creator=creator)
    garden_care.reset_attempts()
    memorial_pin.reset_attempts()


def _routes(one):
    gid = uuid.uuid4()
    return [("GET", f"{one}/place", None), ("PATCH", f"{one}/place", {"tree": "aromo"}),
            ("PUT", f"{one}/place/visibility", {"visible": False}), ("GET", f"{one}/messages", None),
            ("PATCH", f"{one}/messages/gift/{gid}", {"approved": True}), ("DELETE", f"{one}/messages/tribute/1", None),
            ("GET", f"{PUBLIC}/guardian/places", None)]


def test_sesiones_del_jardin(client, auth, db, shown, care):
    from app.services import garden_care
    m, pin, one = shown("Sesion")
    m2, pin2, two = shown("Ajena")
    fam, guard = care.family(one, pin), care.guardian()
    token = fam["X-Garden-Session"]
    old, garden_care.TTL[garden_care.FAMILY] = garden_care.TTL[garden_care.FAMILY], -5
    try:
        expired = garden_care._token(garden_care.FAMILY, mem=str(m.id_recuerdo), pin=garden_care._pin_mark(m))["token"]
    finally:
        garden_care.TTL[garden_care.FAMILY] = old
    panel = auth("creator")["Authorization"].split()[1]
    head, body, sig = token.split(".")
    altered = f"{head}.{body}.{'A' if sig[0] != 'A' else 'B'}{sig[1:]}"

    for method, url, data in _routes(one):
        assert client.request(method, url, headers={"X-Garden-Session": token}, json=data).status_code == 401  # sin clave
        for bad in ("", "x", expired, altered, panel):
            r = client.request(method, url, headers={**G, "X-Garden-Session": bad}, json=data)
            assert r.status_code == 401 and isinstance(r.json()["detail"], str), (method, url)
    for url, data in ((f"{one}/session", {"pin": "x"}), (f"{PUBLIC}/guardian/session", {})):
        assert client.post(url, json=data).status_code == 401

    # La sesión de una familia no sirve en otro memorial ni para la lista
    for method, url, data in _routes(two):
        assert client.request(method, url, headers=fam, json=data).status_code == 401
    # Nada del jardín abre el panel
    for t in (token, guard["X-Garden-Session"]):
        assert client.get("/api/internal/auth/me", headers={"Authorization": f"Bearer {t}"}).status_code == 401

    # Otro PIN cierra la sesión de esa familia, no la de otra
    fam2 = care.family(two, pin2)
    m.access_key = "NUEVA2"
    db.commit()
    assert client.get(f"{one}/place", headers=fam).status_code == 401
    assert client.get(f"{two}/place", headers=fam2).status_code == 200

    # Clave nueva o usuario desactivado: se cierra la del SuperAdmin
    care.creator.token_version = (care.creator.token_version or 0) + 1
    db.commit()
    assert client.get(f"{two}/place", headers=guard).status_code == 401
    guard = care.guardian()
    try:
        care.creator.is_active = False
        db.commit()
        assert client.get(f"{two}/place", headers=guard).status_code == 401
        r = client.post(f"{PUBLIC}/guardian/session", headers=G, json={"email": care.creator.email, "password": PASSWORD})
        assert r.status_code == 401
    finally:
        care.creator.is_active = True
        db.commit()


def test_ingresos_con_limite_por_visitante(client, db, world, shown, care, caplog):
    m, pin, one = shown("Limite")
    ana, beto = {**G, "X-Garden-Client-IP": "1.2.3.4"}, {**G, "X-Garden-Client-IP": "5.6.7.8"}
    admin = db.query(models.User).filter(models.User.id == world["admin_a"]).one()
    url = f"{PUBLIC}/guardian/session"
    same = {client.post(url, headers=ana, json=b).text for b in (
        {"email": admin.email, "password": PASSWORD}, {"email": care.creator.email, "password": "mala"},
        {"email": "nadie@x.cl", "password": "mala"}, {"email": ["raro"], "password": {"clave-secreta": 1}}, {})}
    assert same == {'{"detail":"El correo o la contraseña no son correctos."}'}
    good = {"email": care.creator.email, "password": PASSWORD}
    assert client.post(url, headers=ana, json=good).status_code == 429
    for _ in range(7):  # entrar bien no cuenta
        assert client.post(url, headers=beto, json=good).status_code == 201

    for _ in range(10):
        assert client.post(f"{one}/session", headers=ana, json={"pin": "MALO22"}).status_code == 401
    assert client.post(f"{one}/session", headers=ana, json={"pin": pin["access-key"]}).status_code == 429
    assert client.post(f"{one}/session", headers=beto, json={"pin": pin["access-key"]}).status_code == 201
    client.post(f"{one}/session", headers=beto, json=["pin-secreto"])
    assert "clave-secreta" not in caplog.text and "pin-secreto" not in caplog.text
    # Quien no aparece no recibe ni la pista de si el PIN es bueno
    client.put(_url(m), headers=pin, json={"authorized": False})
    assert client.post(f"{one}/session", headers=beto, json={"pin": pin["access-key"]}).status_code == 404


def test_arbol_y_flores_segun_el_plan(client, db, on, shown, care):
    m, pin, one = shown("Florida")
    fam = care.family(one, pin)
    r = client.get(f"{one}/place", headers=fam).json()
    assert r == {"plan": "partner", "guardian": False, "look": {}, "moments": None,
                 "options": {"trees": ["cerezo", "aromo", "arrayan"], "flowers": []}}
    for bad in ({"tree": "magnolia"}, {"flowers": "lilas"}, {"tree": "aromo", "flowers": "blancas"}, {"tree": ["aromo"]}):
        r = client.patch(f"{one}/place", headers=fam, json=bad)
        assert r.status_code == 400 and r.json()["detail"] == "Esa opción no está incluida en el plan."
    notices = len(on)
    assert client.patch(f"{one}/place", headers=fam, json={"tree": "aromo"}).json()["look"] == {"tree": "aromo"}
    assert len(on) == notices + 1

    partner_id = m.plan_id
    memorial_plans.assign(m, memorial_plans.get_vinzer_plan(db, "eterno"), start_period=True)
    db.commit()
    r = client.patch(f"{one}/place", headers=fam, json={"flowers": "lilas"}).json()
    assert r["plan"] == "eterno" and r["look"] == {"tree": "aromo", "flowers": "lilas"} and len(r["options"]["trees"]) == 6
    client.patch(f"{one}/place", headers=fam, json={"tree": "magnolia"})
    for source in (_ids(client)[str(m.id_recuerdo)], client.get(one, headers=G).json()):
        assert source["look"] == {"tree": "magnolia", "flowers": "lilas"}
    # Si el plan baja, deja de verse lo que ya no incluye
    m.plan_id, m.plan = partner_id, "PRO"
    db.commit()
    assert client.get(one, headers=G).json()["look"] == {}


def test_retirarse_y_ocultar_son_distintos(client, db, on, shown, care):
    m, pin, one = shown("Oculta y vuelve")
    mine, vis = str(m.id_recuerdo), f"{one}/place/visibility"
    fam, guard = care.family(one, pin), care.guardian()
    plot = _ids(client)[mine]["plot"]

    def status():
        rows = client.get(f"{PUBLIC}/guardian/places", headers=guard, params={"q": "oculta y"}).json()["items"]
        return next(x["status"] for x in rows if x["id"] == mine)

    # El SuperAdmin oculta: no se ve ni recibe nada
    notices = len(on)
    assert client.put(vis, headers=guard, json={"visible": False}).json() == {"visible": False}
    assert len(on) == notices + 1 and status() == "hidden"
    assert mine not in _ids(client) and client.get(one, headers=G).status_code == 404
    assert client.post(f"{one}/gifts", headers=G, json=GIFT).status_code == 404
    assert client.post(f"{one}/tributes", headers=G, json=TRIBUTE).status_code == 404
    assert client.get(f"{one}/place", headers=fam).status_code == 404
    assert client.patch(f"{one}/place", headers=guard, json={"tree": "arrayan"}).status_code == 200
    # La familia lo apaga y lo enciende: sigue oculto
    for on_off in (False, True):
        st = client.put(_url(m), headers=pin, json={"authorized": on_off}).json()
        assert st["authorized"] is on_off and st["hidden"] is True and st["visible"] is False
    assert mine not in _ids(client)
    assert client.put(vis, headers=guard, json={"visible": True}).json() == {"visible": True}
    row = _ids(client)[mine]
    assert row["plot"] == plot and row["look"] == {"tree": "arrayan"}

    # La familia se retira: solo ella puede volver
    assert client.put(vis, headers=fam, json={"visible": True}).status_code == 403
    assert client.put(vis, headers=fam, json={"visible": False}).json() == {"visible": False}
    assert mine not in _ids(client) and status() == "withdrawn"
    assert client.put(vis, headers=guard, json={"visible": True}).status_code == 409
    assert mine not in _ids(client) and client.get(f"{one}/place", headers=guard).status_code == 404
    client.put(_url(m), headers=pin, json={"authorized": True})
    assert _ids(client)[mine]["plot"] == plot

    m.es_privado = True
    db.commit()
    assert status() == "unavailable"


def test_mensajes_desde_el_jardin_y_la_gestion(client, db, on, shown, care):
    m, pin, one = shown("Mensajera")
    m2, pin2, two = shown("Vecina dos")
    fam = care.family(one, pin)
    for body in (GIFT, {"kind": "ramo", "from": "Camila", "text": "Te extrañamos"}):
        client.post(f"{one}/gifts", headers=G, json=body)
    for t in ("Primera", "Segunda", "Rechazada"):
        client.post(f"{one}/tributes", headers=G, json={"author": "Ana", "text": t})
    client.post(f"{two}/tributes", headers=G, json=TRIBUTE)
    client.post(f"{two}/gifts", headers=G, json={"kind": "ramo", "from": "Otra"})
    rejected = db.query(mem.Dedication).filter(mem.Dedication.id_recuerdo == m.id, mem.Dedication.mensaje == "Rechazada").one()
    manage = "/api/internal/memorials/dedications"
    client.patch(f"{manage}/{rejected.id_dedicatoria}", headers=pin, json={"estado": "rechazado"})

    url = f"{one}/messages"
    rows = client.get(url, headers=fam).json()
    assert [(x["type"], x["text"], x["pending"]) for x in rows] == [
        ("tribute", "Segunda", True), ("tribute", "Primera", True), ("gift", "Te extrañamos", True), ("gift", None, False)]
    assert set(rows[0]) == {"type", "id", "kind", "from", "text", "at", "pending"} and rows[0]["kind"] is None
    assert isinstance(rows[0]["id"], str)

    # Aprobar y quitar en el jardín se ve en la gestión, y al revés
    notices = len(on)
    after = client.patch(f"{url}/tribute/{rows[0]['id']}", headers=fam, json={"approved": True}).json()
    assert [x["text"] for x in after if x["pending"]] == ["Primera", "Te extrañamos"]
    client.patch(f"{url}/gift/{rows[2]['id']}", headers=fam, json={"approved": True})
    client.delete(f"{url}/tribute/{rows[1]['id']}", headers=fam)
    assert len(on) == notices + 3
    base = f"/api/internal/memorials/{m.id_recuerdo}/manage"
    states = {d["mensaje"]: d["estado"] for d in client.get(base, headers=pin).json()["dedicatorias"]}
    assert states == {"Segunda": "aprobado", "Rechazada": "rechazado"}
    assert not any(g["pending"] for g in client.get(f"{base}/gifts", headers=pin).json()["gifts"])
    client.delete(f"{manage}/{rows[0]['id']}", headers=pin)
    assert [x["type"] for x in client.get(url, headers=fam).json()] == ["gift", "gift"]

    # Ni los de otro memorial, ni los rechazados, ni ids raros
    other = client.get(f"{two}/messages", headers=care.family(two, pin2)).json()
    targets = [(x["type"], x["id"]) for x in other] + [("tribute", str(rejected.id_dedicatoria)), ("gift", "1"),
                                                       ("tribute", "x"), ("tribute", "9" * 30), ("foto", "1")]
    for kind, item in targets:
        for h in (fam, care.guardian()):
            assert client.patch(f"{url}/{kind}/{item}", headers=h, json={"approved": True}).status_code == 404
            assert client.delete(f"{url}/{kind}/{item}", headers=h).status_code == 404
    assert client.get(f"{two}/messages", headers=care.family(two, pin2)).json() == other


def test_angel_guardian_lista_y_registro(client, auth, db, shown, care):
    m, pin, one = shown("Ñandú Ángel")
    shown("Angelina")
    guard = care.guardian()

    def names(**params):
        r = client.get(f"{PUBLIC}/guardian/places", headers=guard, params=params).json()
        return r["total"], [x["pet_name"] for x in r["items"]]
    assert "Angelina" in names(q="a")[1] and "Ñandú Ángel" not in names(q="a")[1]
    total, both = names(q="ANGEL")
    assert total == len(both) and {"Angelina", "Ñandú Ángel"} <= set(both) and both == sorted(both, key=lambda n: n.replace("Ñ", "N"))
    assert names(q="angel", limit=1) == (total, both[:1])
    assert names(q="angel", space="crematorio-a")[0] == total
    assert names(q="angel", space="general")[0] == names(q="angel", space="no-existe")[0] == 0
    row = next(x for x in client.get(f"{PUBLIC}/guardian/places", headers=guard, params={"q": "nandu"}).json()["items"]
               if x["id"] == str(m.id_recuerdo))
    assert set(row) == {"id", "pet_name", "birth_label", "death_label", "plan", "plot", "status"}
    assert row["status"] == "visible" and row["plot"]["origin_id"] == "crematorio-a"

    last = db.query(models.AuditLog.id).order_by(models.AuditLog.id.desc()).first()[0]
    client.post(f"{one}/gifts", headers=G, json={"kind": "ramo", "from": "Camila", "text": "Privado"})
    guard = care.guardian()
    gid = client.get(f"{one}/messages", headers=guard).json()[0]["id"]
    client.patch(f"{one}/place", headers=guard, json={"tree": "aromo"})
    client.patch(f"{one}/place", headers=guard, json={"tree": "magnolia"})  # rechazado: no se registra
    client.patch(f"{one}/messages/gift/{gid}", headers=guard, json={"approved": True})
    client.delete(f"{one}/messages/gift/{gid}", headers=guard)
    client.delete(f"{one}/messages/gift/{gid}", headers=guard)  # ya no existe: tampoco
    for visible in (False, False, True):
        client.put(f"{one}/place/visibility", headers=guard, json={"visible": visible})
    client.patch(f"{one}/place", headers=care.family(one, pin), json={"tree": "cerezo"})  # la familia no se registra
    db.expire_all()
    logs = (db.query(models.AuditLog).filter(models.AuditLog.id > last, models.AuditLog.resource_type == "garden_place")
            .order_by(models.AuditLog.id).all())
    assert [x.action for x in logs] == ["garden_login", "garden_look", "garden_message_approve", "garden_message_remove",
                                        "garden_hide", "garden_show"]
    assert all(x.tenant_id is None and x.user_id == care.creator.id for x in logs)
    assert all(x.resource_id == m.id for x in logs[1:])
    dump = " ".join(str(v) for x in logs for v in vars(x).values())
    for secret in (guard["X-Garden-Session"], PASSWORD, m.access_key, "Privado"):
        assert secret not in dump


def test_boton_del_jardin_en_el_memorial(client, auth, db, world, shown, care, monkeypatch):
    m, pin, one = shown("Visitable")
    page = f"/api/internal/memorials/{m.id_recuerdo}"

    def link():
        return client.get(page).json()["garden_url"]
    assert link().endswith(f"/?memorial={m.id_recuerdo}")
    # Lo apaga el SuperAdmin, la familia o el servidor; el crematorio no (el lugar es perpetuo)
    client.put("/api/internal/maintenance/garden", headers=auth("a"), json={"accepted": False})
    assert link()
    guard = care.guardian()
    client.put(f"{one}/place/visibility", headers=guard, json={"visible": False})
    assert link() is None
    client.put(f"{one}/place/visibility", headers=guard, json={"visible": True})
    client.put(_url(m), headers=pin, json={"authorized": False})
    assert link() is None
    client.put(_url(m), headers=pin, json={"authorized": True})
    assert link()
    monkeypatch.setattr(settings, "GARDEN_KEY", "")
    assert link() is None


def test_sin_crematorio_la_gestion_no_muestra_el_jardin(client, auth, db, shown):
    """Crematorio que no participa y mascota sin lugar: la familia no ve la tarjeta ni los regalos."""
    shown("Otra")
    m, h, _ = _memorial(client, auth("a"), db, "Pausada")
    base = f"/api/internal/memorials/{m.id_recuerdo}/manage"
    db.add(mem.GardenGift(id_recuerdo=m.id, kind="hueso", approved=True))
    db.commit()
    accept = lambda v: client.put("/api/internal/maintenance/garden", headers=auth("a"), json={"accepted": v})
    seen = lambda: (client.get(f"{base}/garden", headers=h).json()["available"], client.get(f"{base}/gifts", headers=h).json()["total"],
                    bool(client.get(f"/api/internal/memorials/{m.id_recuerdo}").json()["garden_url"]))
    assert seen() == (True, 1, False)
    assert accept(False).status_code == 200 and seen() == (False, 0, False)
    assert accept(True).status_code == 200 and seen() == (True, 1, False)


def test_memorial_creado_en_la_web_nace_en_el_jardin(client, auth, db, world, on, monkeypatch, sent_emails):
    """Casilla marcada = lugar desde el inicio; con pago pendiente se ve recién al activarse."""
    import io
    import json

    from PIL import Image

    from app.services import garden as g
    from app.services import memorial_signup
    slug = db.query(models.Tenant.slug).filter(models.Tenant.id == world["tenant_a"]).scalar()
    monkeypatch.setattr(memorial_signup, "MEMORIAL_TENANT_SLUG", slug)
    assert client.get("/api/public/memorial-signup").json()["garden"] is True

    def create(name, plan, **extra):
        buf = io.BytesIO()
        Image.new("RGB", (32, 32), (90, 120, 200)).save(buf, "PNG")
        tag = uuid.uuid4().hex[:8]
        r = client.post("/api/public/memorial-signup", data={"data": json.dumps({
            "family": {"name": "Ana", "email": f"{tag}@vinzer-pruebas.cl"}, "pet": {"name": name, "species": "Gato"},
            "plan": plan, "design": {"scenario": "normal"}, **extra})}, files=[("photos", ("a.png", buf.getvalue(), "image/png"))])
        assert r.status_code == 200, r.text
        return db.query(mem.Memorial).filter(mem.Memorial.id_recuerdo == r.json()["id_recuerdo"]).one()

    free = create("Copo", "gratis", garden=True)
    pin = {"access-key": free.access_key}
    assert str(free.id_recuerdo) in _ids(client)
    # Se retira y se vuelve a poner cuando la familia quiera, conservando su parcela
    assert client.put(_url(free), headers=pin, json={"authorized": False}).json()["visible"] is False
    assert str(free.id_recuerdo) not in _ids(client)
    assert client.put(_url(free), headers=pin, json={"authorized": True}).json()["visible"] is True

    # Desmarcada (o sin el dato): fuera del jardín
    assert str(create("Uno", "gratis", garden=False).id_recuerdo) not in _ids(client)
    assert str(create("Dos", "gratis").id_recuerdo) not in _ids(client)

    paid = create("Tres", "recuerdo", garden=True)
    st = client.get(_url(paid), headers={"access-key": paid.access_key}).json()
    assert st["authorized"] and st["pending"] and not st["visible"] and str(paid.id_recuerdo) not in _ids(client)
    assert client.patch(f"/api/internal/creator/memorials/{paid.id}", json={"status": "active"}, headers=auth("creator")).status_code == 200
    assert str(paid.id_recuerdo) in _ids(client)

    # Correo: compartir, jardín y administrar
    from app.services.memorial_notifications import build_memorial_urls, memorial_link_cards
    db.expire_all()
    urls = build_memorial_urls(free, free.tenant)
    links = [b["url"] for c in memorial_link_cards(db, free, urls) for b in c["buttons"]]
    assert len(links) == 5 and links[0] == urls["portal_url"] and links[1] == g.place_url(free) and links[2].startswith("https://wa.me/?text=")


def test_cartel_del_crematorio(client, auth, db, world, on):
    """docs/JARDIN_CREMATORIO.md: datos del cartel y aviso al jardín cuando cambian."""
    h, cfg, me = auth("a"), "/api/internal/maintenance/garden", "/api/internal/tenants/me"
    t = db.query(models.Tenant).filter(models.Tenant.id == world["tenant_a"]).one()
    fields = ("region", "address", "phone", "email", "rut", "social_media", "city", "name")
    before = {k: getattr(t, k) for k in fields}
    contact = ("region", "address", "whatsapp", "instagram", "website")

    def save(**values):
        for k, v in values.items():
            setattr(t, k, v)
        db.commit()

    def spaces():
        return client.get("/api/public/garden", headers=G).json()["spaces"]

    try:
        save(region="La Araucanía", address=" Los Aromos 123 ", phone="+56 2 2345 6789", email="privado@crematorio.cl",
             rut="76.543.210-K", social_media={"whatsapp": "9 1234 5678", "instagram": "@huellas", "website": "huellas.cl",
                                               "google_review": "https://g.page/r/secreto/review"})
        assert spaces() == [] and not on  # no ha aceptado: ni aparece ni se avisa
        client.put(cfg, headers=h, json={"accepted": True})
        r = client.get("/api/public/garden", headers=G)
        assert [r.json()["spaces"][0][k] for k in contact] == ["La Araucanía", "Los Aromos 123", "56912345678", "@huellas", "huellas.cl"]
        for private in ("privado@crematorio.cl", "76.543.210-K", "g.page"):
            assert private not in r.text

        # Sin WhatsApp en redes vale el teléfono; redes nulas o que no son un objeto no fallan
        for odd in (None, {}, [], "texto", {"whatsapp": " ", "instagram": "", "website": 5}):
            save(social_media=odd, region=None, address="  ")
            assert [spaces()[0][k] for k in contact] == [None, None, "56223456789", None, None]
        save(phone=None)
        assert spaces()[0]["whatsapp"] is None

        # Se avisa una vez por cambio real, solo de los datos del cartel
        on.clear()
        assert client.patch(me, headers=h, json={"address": "Nueva 1"}).status_code == 200 and len(on) == 1
        client.patch(me, headers=h, json={"address": "Nueva 1"})
        client.patch(me, headers=h, json={"catalog_tagline": "Hola"})
        assert len(on) == 1
        t.city = "Otra"
        db.flush()
        db.rollback()
        db.commit()
        assert len(on) == 1  # deshecho: no hay nada que avisar
        client.put(cfg, headers=h, json={"accepted": False})
        on.clear()
        client.patch(me, headers=h, json={"address": "Nueva 2"})
        assert not on and spaces() == []
    finally:
        db.rollback()
        db.refresh(t)
        save(**before, catalog_tagline=None)


# --------------------------------------------------------------------------- los primeros, en la entrada
@pytest.fixture
def plant(db, world, on):
    """plant("tenant_a", n): n memoriales de ese crematorio con su lugar; devuelve [(memorial, lugar)]."""
    for key in ("tenant_a", "tenant_b"):
        t = db.query(models.Tenant).filter(models.Tenant.id == world[key]).one()
        t.garden_accepted_at = garden.tz.get_now()
        t.subscription_plan_id = world["pro_plan_id"]
    db.commit()

    def make(tenant, n=1, authorize=True):
        c = models.Customer(tenant_id=world[tenant], name="Familia Primera", phone="912345678")
        db.add(c)
        db.flush()
        out = []
        for i in range(n):
            pet = models.Pet(tenant_id=world[tenant], name=f"Primera {i}", species="Gato", customer_id=c.id)
            db.add(pet)
            db.flush()
            m = mem.Memorial(id_mascota=pet.id, id_tenant=world[tenant], msg_despedida="x", access_key="ABC234",
                             plan="partner", status=mem.MemorialStatus.active, diseno={})
            db.add(m)
            db.flush()
            if authorize:
                garden.authorize_new(db, m)
                db.flush()
            out.append((m, db.query(mem.GardenPlace).filter(mem.GardenPlace.id_recuerdo == m.id).first()))
        db.commit()
        return out
    return make


def _spot(place):
    return place.garden_key, place.plot


def test_los_primeros_van_a_la_entrada(client, db, world, plant, care, monkeypatch):
    from app.services import memorial_signup
    home_a = f"t{world['tenant_a']}"
    mine = plant("tenant_a", 22)
    assert [_spot(p) for _, p in mine] == [("primeros", n) for n in range(1, 21)] + [(home_a, 1), (home_a, 2)]
    (mb, pb), = plant("tenant_b")
    assert _spot(pb) == ("primeros", 21)  # otro crematorio todavía entra

    # Retirarse y volver conserva el lugar; borrar no libera su número
    garden.set_authorized(db, mb, False)
    garden.set_authorized(db, mb, True)
    assert _spot(pb) == ("primeros", 21)
    db.delete(mb)
    db.commit()
    assert _spot(plant("tenant_b")[0][1]) == ("primeros", 22)

    # Lo que recibe el jardín
    rows = _ids(client)
    slugs = {k: db.query(models.Tenant.slug).filter(models.Tenant.id == world[k]).scalar() for k in ("tenant_a", "tenant_b")}
    assert rows[str(mine[0][0].id_recuerdo)]["plot"] == {"space_id": "primeros", "number": 1, "origin_id": slugs["tenant_a"]}
    assert rows[str(mine[20][0].id_recuerdo)]["plot"] == {"space_id": slugs["tenant_a"], "number": 1, "origin_id": None}
    one = client.get(f"{PUBLIC}/memorials/{mine[0][0].id_recuerdo}", headers=G).json()
    assert one["plot"]["origin_id"] == slugs["tenant_a"]

    # Ángel Guardián: por crematorio salen los de los dos lugares
    guard = care.guardian()
    total = {s: client.get(f"{PUBLIC}/guardian/places", headers=guard, params={"space": s}).json()["total"]
             for s in (*slugs.values(), "primeros", "general", "no-existe")}
    assert total == {slugs["tenant_a"]: 22, slugs["tenant_b"]: 1, "primeros": 21, "general": 0, "no-existe": 0}

    # Entrada llena: al jardín de su crematorio
    db.add(mem.GardenPlace(garden_key="primeros", plot=99))
    db.commit()
    assert [_spot(p) for _, p in plant("tenant_b", 2)] == [("primeros", 100), (f"t{world['tenant_b']}", 1)]

    # Venta directa: sin cambios
    monkeypatch.setattr(memorial_signup, "MEMORIAL_TENANT_SLUG", slugs["tenant_b"])
    (md, pd), = plant("tenant_b")
    assert _spot(pd) == ("general", 1)
    assert _ids(client)[str(md.id_recuerdo)]["plot"] == {"space_id": "general", "number": 1, "origin_id": None}


def test_mudanza_unica_a_la_entrada(db, world, plant):
    import importlib.util
    from datetime import timedelta
    from pathlib import Path
    path = next((Path(__file__).parents[1] / "alembic" / "versions").glob("e6a8c0d2f4b5_*.py"))
    spec = importlib.util.spec_from_file_location("mudanza", path)
    mudanza = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mudanza)
    assert (mudanza.TOTAL, mudanza.PER_TENANT) == (garden.FIRST_TOTAL, garden.FIRST_PER_TENANT)

    now = garden.tz.get_now()
    a = [m for m, _ in plant("tenant_a", 22, authorize=False)]
    b, d = (plant("tenant_b", 1, authorize=False)[0][0] for _ in range(2))
    for i, m in enumerate(a):  # el de número más alto llegó primero
        db.add(mem.GardenPlace(id_recuerdo=m.id, garden_key=f"t{world['tenant_a']}", plot=i + 1, authorized=i != 21,
                               look={"tree": "aromo"}, created_at=now - timedelta(minutes=i)))
    db.add(mem.GardenPlace(id_recuerdo=b.id, garden_key=f"t{world['tenant_b']}", plot=1, created_at=now - timedelta(days=1)))
    db.add(mem.GardenPlace(id_recuerdo=d.id, garden_key="general", plot=1, created_at=now - timedelta(days=2)))
    db.add(mem.GardenPlace(garden_key=f"t{world['tenant_a']}", plot=23, created_at=now - timedelta(days=3)))  # memorial borrado
    db.commit()

    def spots():
        db.expire_all()
        return {p.id_recuerdo: (*_spot(p), p.authorized, p.look) for p in db.query(mem.GardenPlace)}
    assert mudanza.move(db.connection()) == 21
    db.commit()
    after = spots()
    assert after[b.id][:2] == ("primeros", 1) and after[d.id][:2] == ("general", 1)
    assert after[a[21].id] == ("primeros", 2, False, {"tree": "aromo"}) and after[a[2].id][:2] == ("primeros", 21)
    home = f"t{world['tenant_a']}"
    assert [after[x][:2] for x in (a[0].id, a[1].id, None)] == [(home, 1), (home, 2), (home, 23)]
    assert mudanza.move(db.connection()) == 0
    db.commit()
    assert spots() == after


def test_nombres_del_jardin_reservados(client, auth, db, world):
    adm, api = auth("creator"), "/api/internal/creator/tenants"
    slug = db.query(models.Tenant.slug).filter(models.Tenant.id == world["tenant_a"]).scalar()
    for name in ("primeros", "general"):
        r = client.post(api, headers=adm, json={"name": "X", "slug": name})
        assert r.status_code == 400 and "reservada" in r.json()["detail"], r.text
        r = client.put(f"{api}/{world['tenant_a']}", headers=adm, json={"slug": name})
        assert r.status_code == 400, r.text
    assert client.put(f"{api}/{world['tenant_a']}", headers=adm, json={"slug": slug}).status_code == 200
