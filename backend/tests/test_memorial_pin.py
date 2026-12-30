"""PIN de la familia (services/memorial_pin.py): letras y números, freno a los intentos y cambio solo por el SuperAdmin."""
import uuid

import pytest

from app.api.internal.memorials import models as mem
from app.services import memorial_pin


@pytest.fixture(autouse=True)
def _clean():
    memorial_pin.reset_attempts()
    yield
    memorial_pin.reset_attempts()


def _memorial(client, h, db):
    tag = uuid.uuid4().hex[:6]
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Pin {tag}", "phone": "912345678"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"Pin {tag}", "species": "Gato", "customer_id": c["id"]}).json()
    r = client.post("/api/internal/memorials", headers=h, json={"id_mascota": p["id"], "msg_despedida": "Siempre"}).json()
    return db.query(mem.Memorial).filter(mem.Memorial.id_recuerdo == r["id_recuerdo"]).one()


def test_pin_nuevo_con_letras_y_numeros(client, auth, db):
    assert all(len(p) == 6 and set(p) <= set(memorial_pin.ALPHABET) for p in (memorial_pin.new_pin() for _ in range(50)))
    m = _memorial(client, auth("a"), db)
    assert set(m.access_key) <= set(memorial_pin.ALPHABET)
    base = f"/api/internal/memorials/{m.id_recuerdo}"
    # Mayúsculas o minúsculas dan lo mismo
    assert client.post(f"{base}/login", json={"pin": f" {m.access_key.lower()} "}).status_code == 200
    assert client.get(f"{base}/manage", headers={"access-key": m.access_key.lower()}).status_code == 200


def test_freno_en_todas_las_puertas(client, auth, db, monkeypatch):
    m = _memorial(client, auth("a"), db)
    base = f"/api/internal/memorials/{m.id_recuerdo}"
    monkeypatch.setattr("app.core.client_ip.get_client_ip", lambda r: r.headers.get("x-ip", "familia"))
    ok = {"access-key": m.access_key}
    assert client.get(f"{base}/manage", headers=ok).status_code == 200  # la familia ya entró

    # Los errores se suman aunque cambie de puerta
    bad = {"access-key": "ZZZZZZ", "x-ip": "curioso"}
    assert client.get(f"{base}/manage").status_code == 401  # sin PIN no cuenta
    for i in range(memorial_pin.MAX_PER_VISITOR):
        url = f"{base}/manage" if i % 2 else f"{base}/manage/keepsakes"
        assert client.get(url, headers=bad).status_code == 401
    assert client.post(f"{base}/login", json={"pin": "ZZZZZZ"}, headers={"x-ip": "curioso"}).status_code == 429
    assert client.get(f"{base}/manage", headers={**ok, "x-ip": "curioso"}).status_code == 429

    # Muchas IP contra el mismo memorial: se cierra para desconocidos, no para la familia
    for i in range(memorial_pin.MAX_PER_MEMORIAL):
        client.get(f"{base}/manage", headers={"access-key": "ZZZZZZ", "x-ip": f"ip{i}"})
    assert client.get(f"{base}/manage", headers={**ok, "x-ip": "nueva"}).status_code == 429
    assert client.get(f"{base}/manage", headers=ok).status_code == 200


def test_solo_el_superadmin_cambia_el_pin(client, auth, db):
    m = _memorial(client, auth("a"), db)
    old, base = m.access_key, f"/api/internal/memorials/{m.id_recuerdo}"
    assert client.post(f"{base}/reset-pin", headers=auth("a")).status_code in (404, 405)
    client.patch(f"{base}/manage", headers={"access-key": old}, json={"access_key": "AAAAAA", "pin": "AAAAAA", "status": "archived"})
    db.refresh(m)
    assert m.access_key == old and m.status == mem.MemorialStatus.active  # el estado tampoco lo cambia la familia

    admin = f"/api/internal/creator/memorials/{m.id}"
    assert client.patch(admin, headers=auth("a"), json={"access_key": "LUNA24"}).status_code == 403
    assert client.patch(admin, headers=auth("creator"), json={"access_key": "LU-24"}).status_code == 400
    assert client.patch(admin, headers=auth("creator"), json={"access_key": "luna24"}).status_code == 200
    assert client.get(f"{base}/manage", headers={"access-key": old}).status_code == 401
    assert client.get(f"{base}/manage", headers={"access-key": "Luna24"}).status_code == 200
