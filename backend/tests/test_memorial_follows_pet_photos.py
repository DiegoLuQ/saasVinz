"""Cambiar la foto en Mascotas llega al memorial, sin pisar lo que eligió o subió la familia."""
import uuid

import pytest

from app import models
from app.api.internal.memorials.models import Memorial

ROOT = "https://example.invalid/tenant_x/library"


@pytest.fixture
def maxi(client, auth, db):
    h, tag = auth("a"), uuid.uuid4().hex[:6]
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"Maxi {tag}", "species": "Canino", "customer_id": c["id"]}).json()
    old, new, mine = f"{ROOT}/submissions/old_{tag}.webp", f"{ROOT}/pets/new_{tag}.webp", f"{ROOT}/recuerdos/fam_{tag}.webp"
    pet = db.get(models.Pet, p["id"])
    pet.images, pet.image_url = [old], old
    db.commit()
    r = client.post("/api/internal/memorials", headers=h, json={"id_mascota": p["id"], "msg_despedida": "Te queremos"})
    assert r.status_code in (200, 201), r.text

    def photos():
        db.expire_all()
        m = db.query(Memorial).filter(Memorial.id_mascota == p["id"]).one()
        return m.main_image_url, m.lista_imagenes
    assert photos() == (old, [old])
    yield h, p["id"], old, new, mine, photos
    db.rollback()
    db.query(Memorial).filter(Memorial.id_mascota == p["id"]).delete()
    db.commit()


def _set(db, pid, **kw):
    m = db.query(Memorial).filter(Memorial.id_mascota == pid).one()
    for k, v in kw.items():
        setattr(m, k, v)
    db.commit()


def test_reemplazar_la_foto_como_en_mascotas(client, db, maxi):
    """La pantalla quita la antigua (se guarda al instante) y después guarda la nueva."""
    h, pid, old, new, _, photos = maxi
    r = client.delete("/api/internal/pets/delete-image", headers=h, params={"image_path": old, "pet_id": pid})
    assert r.status_code == 200, r.text
    assert photos() == (None, [])
    assert client.patch(f"/api/internal/pets/{pid}", headers=h, json={"images": [new], "image_url": new}).status_code == 200
    assert photos() == (new, [new])
    # Un memorial que ya había quedado atrás se arregla al guardar las fotos
    _set(db, pid, main_image_url=old, lista_imagenes=[old])
    assert client.patch(f"/api/internal/pets/{pid}", headers=h, json={"name": "Maxi Dos"}).status_code == 200
    assert photos() == (old, [old])
    client.patch(f"/api/internal/pets/{pid}", headers=h, json={"images": [new], "image_url": new})
    assert photos() == (new, [new])


def test_respeta_lo_de_la_familia(client, db, maxi):
    h, pid, old, new, mine, photos = maxi
    client.patch(f"/api/internal/pets/{pid}", headers=h, json={"images": [old, new], "image_url": old})
    # Sin elección de la familia, la principal sigue a la ficha
    client.put(f"/api/internal/pets/{pid}/main-image", headers=h, json={"url": new})
    assert photos() == (new, [new, old])
    # La familia subió una foto y la eligió: no se toca aunque cambie la ficha
    _set(db, pid, main_image_url=mine, lista_imagenes=[new, old, mine])
    client.put(f"/api/internal/pets/{pid}/main-image", headers=h, json={"url": old})
    assert photos() == (mine, [old, new, mine])
    # Si eligió una de la ficha y esa se quita, pasa a la principal
    _set(db, pid, main_image_url=new)
    client.delete("/api/internal/pets/delete-image", headers=h, params={"image_path": new, "pet_id": pid})
    assert photos() == (old, [old, mine])
