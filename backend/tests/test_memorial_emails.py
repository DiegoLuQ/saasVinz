"""Correos de memoriales y deseos del lago (docs/JARDIN_VISITAS.md, partes 5 y 6)."""
import asyncio
import json
import re
from datetime import datetime, timedelta

import pytest
from fastapi import HTTPException

from app import models
from app.api.internal.admin.models import SaaSConfig
from app.api.internal.memorials import models as mem
from app.services import email as email_service
from app.services import garden, memorial_emails as me, memorial_notifications as mn, memorial_signup
from app.utils import tz
from tests.test_garden import G, _memorial, _url, care, on, shown  # noqa: F401
from tests.test_memorial_signup import _data, _photo

URL = "/api/internal/creator/memorials/emails"


@pytest.fixture(autouse=True)
def clean(db, monkeypatch):
    monkeypatch.setattr(email_service, "BATCH_EMAIL_DELAY_SECONDS", 0)
    yield
    db.rollback()
    cfg = db.query(SaaSConfig).first()
    if cfg:
        cfg.memorial_emails = None
    db.query(mem.GardenWish).delete()
    db.commit()


def _cfg(client, auth, **changes):
    body = client.get(URL, headers=auth("creator")).json()["config"]
    for key, value in changes.items():
        body[key].update(value)
    return client.put(URL, headers=auth("creator"), json=body)


def _at(hour, days=0, base=None):
    d = tz.to_santiago(base or tz.get_now()) + timedelta(days=days)
    return d.replace(hour=hour, minute=5, second=0, microsecond=0)


def test_configuracion_solo_superadmin(client, auth):
    assert client.get(URL, headers=auth("a")).status_code in (401, 403)
    c = client.get(URL, headers=auth("creator")).json()["config"]
    assert c == {"anniversary": {"enabled": True, "hour": 9}, "digest": {"enabled": True, "hour": 19}}
    for bad in ({"anniversary": {"hour": 3}}, {"digest": {"hour": 23}}):
        assert _cfg(client, auth, **bad).status_code == 400
    assert _cfg(client, auth, digest={"hour": 20}).json()["config"]["digest"]["hour"] == 20


# --------------------------------------------------------------------------- aniversario
def _anniversary(db, year, month, day, hour=9):
    return asyncio.run(mn.check_and_send_anniversary_reminders(db, datetime(year, month, day, hour, 5, tzinfo=tz.CHILE_TZ)))["sent"]


def _passed(db, m, *date, precision="day"):
    m.pet.death_date, m.pet.death_date_precision = datetime(*date), precision
    db.commit()


def test_aniversario_solo_con_dia_mes_y_anio(client, auth, db, shown, sent_emails):  # noqa: F811
    m, pin, one = shown("Dia")
    for precision, date in (("month", (2020, 5, 1)), ("year", (2020, 5, 1))):
        _passed(db, m, *date, precision=precision)
        assert _anniversary(db, 2026, 5, 1) == 0
    _passed(db, m, 2020, 5, 1)
    assert _anniversary(db, 2026, 5, 2) == 0 and _anniversary(db, 2026, 5, 1, hour=8) == 0
    assert _cfg(client, auth, anniversary={"enabled": False}).status_code == 200
    assert _anniversary(db, 2026, 5, 1) == 0
    _cfg(client, auth, anniversary={"enabled": True, "hour": 15})
    assert _anniversary(db, 2026, 5, 1) == 0
    assert _anniversary(db, 2026, 5, 1, hour=15) == 1 and _anniversary(db, 2026, 5, 1, hour=16) == 0  # una vez al año
    mail = sent_emails[-1]
    assert "se cumplen 6 años" in mail.subject and garden.place_url(m) in mail.body and m.access_key not in mail.body
    # Retirado del jardín: sin ese botón
    client.put(_url(m), headers=pin, json={"authorized": False})
    assert _anniversary(db, 2027, 5, 1, hour=15) == 1 and garden.place_url(m) not in sent_emails[-1].body


def test_aniversario_29_de_febrero(client, auth, db, shown):  # noqa: F811
    m, _, _ = shown("Bisiesta")
    _passed(db, m, 2024, 2, 29)
    assert _anniversary(db, 2025, 2, 28) == 1
    assert _anniversary(db, 2028, 2, 28) == 0 and _anniversary(db, 2028, 2, 29) == 1


def test_dejar_de_recibir_el_aniversario(client, auth, db, shown, sent_emails):  # noqa: F811
    m, pin, _ = shown("Baja")
    _passed(db, m, 2020, 6, 3)
    assert _anniversary(db, 2026, 6, 3) == 1
    token = re.search(r"/memorials/avisos/([\w.\-]+)", sent_emails[-1].body).group(1)
    url = f"/api/public/memorial-notices/{token}"
    assert client.get(url).json() == {"kind": "aniversario", "pet_name": "Baja", "subscribed": True}  # abrir no da de baja
    assert client.put(url, json={"subscribed": False}).json()["subscribed"] is False
    assert _anniversary(db, 2027, 6, 3) == 0
    assert "sin_aniversario" not in client.get(f"/api/internal/memorials/{m.id_recuerdo}").json()["diseno"]
    # Guardar el diseño no la vuelve a suscribir
    assert client.patch(f"/api/internal/memorials/{m.id_recuerdo}/manage", headers=pin, json={"diseno": {"tema": "celeste"}}).status_code == 200
    assert client.get(url).json()["subscribed"] is False
    assert client.put(url, json={"subscribed": True}).json()["subscribed"] is True
    db.expire_all()
    assert _anniversary(db, 2027, 6, 3) == 1
    for bad in (token[:-1] + ("a" if token[-1] != "a" else "b"), token.replace("aniversario", "resumen"), "x", "aniversario.x.y", "ñ.ñ.ñ"):
        assert client.get(f"/api/public/memorial-notices/{bad}").status_code == 404


# --------------------------------------------------------------------------- datos del memorial
def test_correo_con_los_datos_explica_memorial_y_jardin(client, auth, db, on, sent_emails, monkeypatch):  # noqa: F811
    h = auth("a")
    client.put("/api/internal/maintenance/garden", headers=h, json={"accepted": False})
    m, pin, _ = _memorial(client, h, db, "Guia")

    def pending():
        return client.get(f"/api/internal/memorials/by-pet/{m.id_mascota}", headers=h).json()["credentials_sent"] is False

    def send():
        r = client.post(f"/api/internal/memorials/{m.id_recuerdo}/send-credentials", headers=h, json={"email": "guia@familia.cl"})
        assert r.status_code == 200, r.text
        return sent_emails[-1].body
    n = len(sent_emails)
    assert pending()
    # El crematorio no participa en el jardín (PRO, o ULTRA sin aceptar): solo el memorial
    body = send()
    assert len(sent_emails) == n + 1 and not pending()
    assert "¿Qué es el memorial?" in body and "/images/memorial-guia/memorial.jpg" in body and m.access_key in body
    assert "/como-funciona" in body and "Jardín Vinzer" not in body
    # Participa y la familia aún no decide: se explica y se ofrece, sin publicarlo
    client.put("/api/internal/maintenance/garden", headers=h, json={"accepted": True})
    body = send()
    assert "¿Qué es el Jardín Vinzer?" in body and "Darle un lugar en el jardín" in body and garden.place_url(m) not in body
    assert client.get(_url(m), headers=pin).json()["authorized"] is False
    # Ya está en el jardín
    client.put(_url(m), headers=pin, json={"authorized": True})
    body = send()
    assert "Visitar su lugar" in body and garden.place_url(m) in body and "Darle un lugar" not in body
    # El jardín aún no está publicado
    monkeypatch.setattr(garden, "enabled", lambda: False)
    assert "Jardín Vinzer" not in send()


# --------------------------------------------------------------------------- resumen
def _digest(db, when, sent_emails):
    db.expire_all()
    n = len(sent_emails)
    asyncio.run(me.send_digests(db, when))
    return sent_emails[n:]


def test_resumen_diario(client, auth, db, shown, sent_emails):  # noqa: F811
    m, pin, one = shown("Resumen")
    st = client.get(_url(m), headers=pin).json()
    assert st["digest"] is False and st["digest_available"] is True
    client.post(f"{one}/gifts", headers=G, json={"kind": "hueso"})
    assert not _digest(db, _at(19, 1), sent_emails)  # apagado por defecto
    assert client.put(_url(m), headers=pin, json={"digest": True}).json()["digest"] is True
    assert not _digest(db, _at(19, 1), sent_emails)  # lo anterior a encenderlo no se resume

    for _ in range(2):
        client.post(f"{one}/gifts", headers=G, json={"kind": "hueso", "from": "Ana", "text": "Secreto por aprobar"})
    client.post(f"{one}/candles", headers=G)
    assert not _digest(db, _at(18, 1), sent_emails)
    (mail,) = _digest(db, _at(19, 1), sent_emails)
    assert "Resumen recibió 2 regalos y 1 vela. Hay 2 mensajes por aprobar." in mail.body
    assert "Secreto" not in mail.body and "Ana" not in mail.body and m.access_key not in mail.body
    assert garden.place_url(m) in mail.body
    assert not _digest(db, _at(20, 1), sent_emails)  # uno al día
    assert not _digest(db, _at(19, 2), sent_emails)  # sin novedades

    token = re.search(r"/memorials/avisos/([\w.\-]+)", mail.body).group(1)
    assert client.put(f"/api/public/memorial-notices/{token}", json={"subscribed": False}).json()["subscribed"] is False
    assert client.get(_url(m), headers=pin).json()["digest"] is False
    # Sin lugar en el jardín no se puede pedir; si el SuperAdmin lo apaga, no se ofrece
    client.put(_url(m), headers=pin, json={"authorized": False})
    assert client.put(_url(m), headers=pin, json={"digest": True}).status_code == 409
    _cfg(client, auth, digest={"enabled": False})
    assert client.get(_url(m), headers=pin).json()["digest_available"] is False
    assert client.put(_url(m), headers=pin, json={}).status_code == 400


# --------------------------------------------------------------------------- fechas en /crear
def test_crear_con_fechas_parciales(client, db, world):
    pet = {"name": "Parcial", "species": "Perro", "birth_date": "2015", "death_date": "2020-03"}
    data = json.dumps({**json.loads(_data()), "pet": pet})
    r = client.post("/api/public/memorial-signup", data={"data": data}, files=[_photo()])
    assert r.status_code == 200, r.text
    row = db.query(models.Pet).filter(models.Pet.name == "Parcial").order_by(models.Pet.id.desc()).first()
    assert (row.birth_date_precision, row.death_date_precision) == ("year", "month")
    assert row.death_date.date().isoformat() == "2020-03-01"

    def dates(birth, death):
        return memorial_signup._dates({"birth_date": birth, "death_date": death})
    v = dates("2015", "2020-03")
    assert (v["birth_date"], v["birth_date_precision"]) == (datetime(2015, 1, 1), "year")
    assert (v["death_date"], v["death_date_precision"]) == (datetime(2020, 3, 1), "month")
    assert dates("2020-05-03", "2020")["death_date_precision"] == "year"  # posible: solo se sabe el año
    assert dates(None, "2020-03-12")["death_date_precision"] == "day"
    for bad in (("2021", "2020-03"), ("2020-04", "2020-03-12"), (None, "2999"), (None, "2020-13"), (None, "ayer"), ("1900", None)):
        with pytest.raises(HTTPException) as e:
            dates(*bad)
        assert e.value.status_code == 400


# --------------------------------------------------------------------------- deseos
def test_deseos_del_lago(client, db, on, care):  # noqa: F811
    url, admin = "/api/public/garden/wishes", "/api/public/garden/guardian/wishes"
    h = {**G, "X-Garden-Client-IP": "10.9.8.7"}
    assert client.post(url, json={"text": "Hola"}).status_code == 401
    for bad in ("", "   ", "x" * 141, None):
        assert client.post(url, headers=h, json={"text": bad}).status_code == 400
    for text in ("Que descansen", "Volver a verte", "<b>Paz</b>"):
        r = client.post(url, headers=h, json={"text": text})
        assert r.status_code == 201 and r.json() == {"pending": True}
    r = client.post(url, headers=h, json={"text": "Otro"})
    assert r.status_code == 429 and isinstance(r.json()["detail"], str)
    assert client.post(url, headers={**G, "X-Garden-Client-IP": "10.9.8.8"}, json={"text": "Desde otra casa"}).status_code == 201
    assert client.get(url, headers=G).json() == {"wishes": []}  # sin aprobar no se ven

    assert client.get(admin, headers=G).status_code == 401
    guard = care.guardian()
    listed = client.get(admin, headers=guard).json()
    assert listed["pending"] == 4 and all(w["pending"] for w in listed["wishes"]) and "<b>" not in str(listed)
    ids = {w["text"]: w["id"] for w in listed["wishes"]}
    n = len(on)
    r = client.patch(f"{admin}/{ids['Volver a verte']}", headers=guard, json={"approved": True}).json()
    assert r["pending"] == 3 and r["wishes"][-1]["text"] == "Volver a verte" and len(on) == n + 1
    assert client.get(url, headers=G).json() == {"wishes": [{"id": ids["Volver a verte"], "text": "Volver a verte"}]}
    client.delete(f"{admin}/{ids['Volver a verte']}", headers=guard)
    assert client.get(url, headers=G).json() == {"wishes": []}
    assert client.delete(f"{admin}/{ids['Volver a verte']}", headers=guard).status_code == 404
    log = db.query(models.AuditLog.action).filter(models.AuditLog.action.like("garden_wish%")).all()
    assert {a for (a,) in log} >= {"garden_wish_approve", "garden_wish_remove"}


def test_deseos_solo_angel_guardian(client, shown, care):  # noqa: F811
    m, pin, one = shown("Familiar")
    fam = care.family(one, pin)
    assert client.get("/api/public/garden/guardian/wishes", headers=fam).status_code == 401
