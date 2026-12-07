"""Cambio de dirección de los archivos: se reconocen la nueva y las anteriores, y el
reemplazo en la base cubre texto, JSON y HTML sin tocar direcciones ajenas."""
import uuid

import pytest

from app import models
from app.api.internal.common import media_service
from app.core.config import settings
from app.services import form_video, media_domain, pet_photos
from app.utils import r2

OLD = "https://pub-antigua.r2.dev"
NEW = "https://media.vinzer-pruebas.cl"


@pytest.fixture
def bases(monkeypatch):
    monkeypatch.setattr(settings, "R2_PUBLIC_URL", NEW)
    monkeypatch.setattr(settings, "R2_PUBLIC_ALIASES", f" {OLD}/ , ")


def test_reconoce_nueva_y_anterior(bases):
    assert r2.own_key(f"{NEW}/tenant_1/a.webp") == "tenant_1/a.webp"
    assert r2.own_key(f"{OLD}/tenant_1/a.webp") == "tenant_1/a.webp"
    for url in (None, "", NEW, f"{NEW}/", f"{NEW}.malo.cl/a.webp", "https://otro.cl/a.webp", "/storage/a.webp"):
        assert r2.own_key(url) is None
        assert not pet_photos._allowed(url)
    assert form_video.normalize_video({"source": "upload", "url": f"{OLD}/tenant_1/form-video/v.mp4", "duration": 9})


def test_sin_direccion_configurada_nada_es_propio(monkeypatch):
    monkeypatch.setattr(settings, "R2_PUBLIC_URL", "")
    monkeypatch.setattr(settings, "R2_PUBLIC_ALIASES", "")
    assert r2.own_key("/a.webp") is None
    assert r2.own_key("https://otro.cl/a.webp") is None


def test_borra_archivos_con_la_direccion_anterior(bases, db, monkeypatch):
    deleted = []
    monkeypatch.setattr(settings, "USE_R2", True)
    monkeypatch.setattr(media_service, "delete_file_from_r2", lambda bucket, key: deleted.append(key))
    assert media_service.MediaService.delete_media_by_url(db, f"{OLD}/tenant_1/x.webp")
    assert not media_service.MediaService.delete_media_by_url(db, "https://otro.cl/y.webp")
    assert deleted == ["tenant_1/x.webp"]


def test_reemplaza_en_la_base(client, auth, db):
    old = f"https://pub-{uuid.uuid4().hex}.r2.dev"
    h = auth("a")
    c = client.post("/api/internal/customers", headers=h, json={"name": "Dominio Prueba", "phone": "912345678"}).json()
    foreign = f"{old}.otro.cl/z.webp"
    p = client.post("/api/internal/pets", headers=h, json={
        "name": "Nube", "species": "Canino", "customer_id": c["id"],
        "images": [f"{old}/t/a.webp", f"{old}/t/b.webp", foreign], "image_url": f"{old}/t/a.webp"}).json()

    hits = media_domain.find(db, old)
    assert {("crm_pets", "image_url"), ("crm_pets", "images")} <= {(x["table"], x["column"]) for x in hits}
    assert set(media_domain.sample_keys(db, old, hits)) == {"t/a.webp", "t/b.webp"}

    media_domain.replace(db, old, NEW, hits)
    db.commit()
    db.expire_all()
    pet = db.get(models.Pet, p["id"])
    assert pet.image_url == f"{NEW}/t/a.webp"
    assert pet.images == [f"{NEW}/t/a.webp", f"{NEW}/t/b.webp", foreign]
    assert media_domain.find(db, old) == []


def test_detecta_dominio_de_otro_bucket(monkeypatch):
    status = {f"{NEW}/ok": 200, f"{NEW}/perdido": 404, f"{OLD}/perdido": 404, f"{NEW}/falta": 404, f"{OLD}/falta": 200,
              f"{NEW}/bloqueado": 403, f"{OLD}/bloqueado": 200}
    monkeypatch.setattr(media_domain, "_status", lambda url: status[url])
    assert media_domain.missing_in_new(OLD, NEW, ["ok", "perdido", "falta", "bloqueado"]) == ["falta", "bloqueado"]
    with pytest.raises(media_domain.DomainError):
        media_domain.clean_base("media.vinzer.cl")
