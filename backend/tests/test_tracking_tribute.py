"""Seguimiento público, parte «Homenaje»: collage con 3 fotos e imagen creada con IA."""
import uuid

import pytest

from app import models
from app.services import pet_collage


@pytest.fixture
def orden(client, auth, db):
    h = auth("a")
    tag = uuid.uuid4().hex[:6]
    c = client.post("/api/internal/customers", headers=h, json={
        "name": f"Fam {tag}", "phone": "912345678", "email": f"fam{tag}@example.com"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"Nala {tag}", "species": "Perro", "customer_id": c["id"]}).json()
    o = client.post("/api/internal/cremations", headers=h, json={"pet_id": p["id"], "status": "en_proceso"})
    assert o.status_code in (200, 201), o.text
    cr = db.query(models.Cremation).get(o.json()["id"])
    url = f"/api/public/tracking/crematorio-a/Nala-{tag}/{cr.details.tracking_token}"
    tpl = models.ImageTemplate(name=f"Collage {tag}", kind="collage", is_active=True, supported_ratios=["4:5"],
                               definition={"layers": [{"type": "collage", "layout": "l3-top"}]})
    db.add(tpl)
    db.commit()
    yield {"url": url, "pet": p["id"], "tenant": cr.tenant_id, "tpl": tpl.id, "email": f"fam{tag}@example.com"}
    db.rollback()
    db.query(models.TemplateExport).filter_by(pet_id=p["id"]).delete()
    db.query(models.ImageTemplate).filter_by(id=tpl.id).delete()
    db.query(models.Cremation).filter_by(id=cr.id).update({"status": "cancelado"})
    db.commit()


def _fotos(db, pet_id, *nombres):
    urls = [f"https://fotos.example.com/{n}.webp" for n in nombres]
    db.query(models.Pet).filter_by(id=pet_id).update({"image_url": urls[0], "images": urls})
    db.commit()
    return urls


def test_collage_solo_con_tres_fotos_distintas(client, db, orden, monkeypatch):
    _fotos(db, orden["pet"], "1", "2", "2")
    assert client.get(orden["url"]).json()["pet_collage"] is None

    urls = _fotos(db, orden["pet"], "1", "2", "3", "4")
    r = client.get(orden["url"])
    assert r.status_code == 200, r.text
    col = r.json()["pet_collage"]
    assert col["photos"] == urls[:3] and col["template"]["definition"]["layers"]
    assert orden["email"] not in r.text  # sin contacto del tutor

    # Plan sin la función = sin collage, y el seguimiento sigue funcionando
    from app.services import plan_features
    real = plan_features.tenant_has
    monkeypatch.setattr(plan_features, "tenant_has",
                        lambda t, k, default=None: False if k == pet_collage.FEATURE else real(t, k, default))
    r = client.get(orden["url"])
    assert r.status_code == 200 and r.json()["pet_collage"] is None


def test_imagen_ia_siempre_visible(client, db, orden):
    def export(kind, **kw):
        db.add(models.TemplateExport(tenant_id=orden["tenant"], pet_id=orden["pet"], title=kind, kind=kind, **kw))
        db.commit()

    export("illustration", media_url="https://fotos.example.com/ia/retrato.webp")
    d = client.get(orden["url"]).json()
    assert d["ai_design"]["kind"] == "illustration" and d["ai_illustration"] is None

    # Un diseño que no usa la ilustración: se muestran los dos
    export("design", template_id=orden["tpl"], meta={"ratio": "1:1", "photos": {"photo_1": {"url": "https://x.example.com/f.webp"}}})
    d = client.get(orden["url"]).json()
    assert d["ai_design"]["kind"] == "design" and d["ai_illustration"]["url"].endswith("retrato.webp")

    # Un diseño que sí la usa (aunque cambie el dominio): no se repite
    export("design", template_id=orden["tpl"], meta={"ratio": "1:1", "photos": {"ai": {"url": "https://otro.example.com/ia/retrato.webp"}}})
    assert client.get(orden["url"]).json()["ai_illustration"] is None
