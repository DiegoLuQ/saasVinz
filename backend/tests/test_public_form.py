"""Formulario público de las familias: acceso por token, campos obligatorios y máximo de fotos."""
import io
import json
import uuid

import pytest
from PIL import Image

from app import models


@pytest.fixture
def form_token(db, world):
    tenant = db.query(models.Tenant).get(world["tenant_a"])
    if not tenant.public_token:
        tenant.public_token = uuid.uuid4().hex
        db.commit()
    return tenant.public_token


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 40), (120, 180, 200)).save(buf, format="PNG")
    return buf.getvalue()


def _submit(client, world, token, owner=None, pet=None, photos=0):
    # Campos obligatorios por defecto (services/public_form_config.py): retiro, entrega, tamaño y edad.
    owner = owner if owner is not None else {"fullName": "Familia Formulario", "phone": "+56912345678",
                                             "veterinary": "Domicilio", "address": "Av. Siempre Viva 742"}
    pet = pet if pet is not None else {"name": "Copito", "type": "Felino", "species": "Felino", "size": "Pequeño", "age": "8"}
    files = [("files", (f"foto{i}.png", _png(), "image/png")) for i in range(photos)]
    return client.post("/api/public/submit-form", data={
        "tenant_id": world["tenant_a"], "owner_data": json.dumps(owner), "pet_data": json.dumps(pet),
        "token": token or "", "recaptcha_token": "x",
    }, files=files or None)


def test_sin_token_valido_no_se_acepta(client, world):
    assert _submit(client, world, "token-falso").status_code == 403


def test_registro_valido_crea_la_solicitud(client, db, world, form_token):
    antes = db.query(models.FormSubmission).filter(models.FormSubmission.tenant_id == world["tenant_a"]).count()
    r = _submit(client, world, form_token, photos=1)
    assert r.status_code == 200, r.text
    assert db.query(models.FormSubmission).filter(models.FormSubmission.tenant_id == world["tenant_a"]).count() == antes + 1


def test_faltan_campos_obligatorios(client, world, form_token):
    r = _submit(client, world, form_token, owner={"fullName": "Sin teléfono"})
    assert r.status_code in (400, 422), r.text


def test_maximo_tres_fotos(client, world, form_token):
    r = _submit(client, world, form_token, photos=4)
    assert r.status_code in (400, 413, 422), r.text


def test_email_invalido_se_rechaza(client, world, form_token):
    r = _submit(client, world, form_token, owner={"fullName": "Familia", "phone": "+56912345678", "email": "no-es-correo"})
    assert r.status_code == 400


@pytest.fixture
def flaky_upload(monkeypatch):
    """Hace fallar las primeras N subidas de fotos del formulario."""
    from app.api.public.forms import router as forms
    real = forms.MediaService.upload_media
    state = {"fail": 0, "calls": 0}

    def fake(**kw):
        state["calls"] += 1
        if state["calls"] <= state["fail"]:
            raise Exception("Failed to upload to R2")
        return real(**kw)
    monkeypatch.setattr(forms.MediaService, "upload_media", fake)
    monkeypatch.setattr(forms, "PHOTO_RETRY_SECONDS", 0)
    return state


def _last(db, r):
    db.expire_all()
    sid = r.json()["submission_id"]
    notif = next(n for n in db.query(models.Notification).filter(models.Notification.type == "new_submission")
                 .order_by(models.Notification.id.desc()) if (n.data or {}).get("submission_id") == sid)
    return db.get(models.FormSubmission, sid), notif


def test_foto_se_reintenta(client, db, world, form_token, flaky_upload):
    flaky_upload["fail"] = 2
    r = _submit(client, world, form_token, photos=1)
    assert r.status_code == 200, r.text
    sub, notif = _last(db, r)
    assert len(sub.images) == 1 and flaky_upload["calls"] == 3
    assert "photosFailed" not in sub.pet_data and "no se pud" not in notif.message


def test_foto_perdida_avisa_al_crematorio(client, db, world, form_token, flaky_upload):
    # La 1.ª foto agota los 3 intentos y la 2.ª su único intento; la 3.ª se guarda.
    flaky_upload["fail"] = 4
    r = _submit(client, world, form_token, photos=3)
    assert r.status_code == 200, r.text
    sub, notif = _last(db, r)
    assert len(sub.images) == 1 and sub.pet_data["photosFailed"] == 2
    assert "2 fotos que adjuntó la familia no se pudieron guardar" in notif.message
    assert notif.data["photos_failed"] == 2


def test_el_navegador_no_puede_marcar_fotos_perdidas(client, db, world, form_token):
    r = _submit(client, world, form_token, pet={"name": "Copito", "type": "Felino", "species": "Felino",
                                                "size": "Pequeño", "age": "8", "photosFailed": 9})
    assert r.status_code == 200, r.text
    assert "photosFailed" not in _last(db, r)[0].pet_data
