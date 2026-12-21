"""Recuerdos del crematorio en el memorial (services/memorial_keepsakes.py): el retrato IA
aparece solo cuando existe (y puede ser la foto principal); la familia descarga la tarjeta
de homenaje y arma el collage de la mascota."""
import uuid

from app import models
from app.api.internal.memorials import models as mem_models
from app.core.tenant_context import apply_bypass_rls
from app.database import SessionLocal


def _memorial(client, h, db, name):
    tag = uuid.uuid4().hex[:6]
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"{name} {tag}", "species": "Perro", "customer_id": c["id"]}).json()
    url = f"https://cdn.test/{tag}/foto.webp"
    assert client.patch(f"/api/internal/pets/{p['id']}", headers=h, json={"image_url": url, "images": [url]}).status_code == 200
    r = client.post("/api/internal/memorials", headers=h, json={"id_mascota": p["id"], "msg_despedida": "Siempre"})
    assert r.status_code == 200, r.text
    mem = db.query(mem_models.Memorial).filter(mem_models.Memorial.id_recuerdo == r.json()["id_recuerdo"]).one()
    return mem, p["id"], {"access-key": mem.access_key}, tag


def _export(s, tenant_id, pet_id, kind, url):
    s.add(models.TemplateExport(tenant_id=tenant_id, pet_id=pet_id, kind=kind, title=kind, media_url=url))
    s.commit()


def test_retrato_ia_y_recuerdos_para_la_familia(client, auth, db, world):
    h = auth("a")
    mem, pet_id, pin, tag = _memorial(client, h, db, "Retrato")
    pub_url = f"/api/internal/memorials/{mem.id_recuerdo}"
    keep_url = f"{pub_url}/manage/keepsakes"
    s = SessionLocal()
    apply_bypass_rls(s)
    tpl = None
    try:
        # Sin ilustración: nada que mostrar
        assert client.get(pub_url).json()["ai_portrait"] is None
        assert client.get(keep_url).status_code == 401
        k = client.get(keep_url, headers=pin).json()
        assert k["ai_portrait"] is None and k["farewell_card"] is None and k["portrait_is_main"] is False

        # Con ilustración y tarjeta: aparecen solas (la más reciente)
        _export(s, world["tenant_a"], pet_id, "illustration", f"https://cdn.test/{tag}/ia-1.webp")
        _export(s, world["tenant_a"], pet_id, "illustration", f"https://cdn.test/{tag}/ia-2.webp")
        _export(s, world["tenant_a"], pet_id, "digital", f"https://cdn.test/{tag}/tarjeta.webp")
        _export(s, world["tenant_b"], pet_id, "illustration", f"https://cdn.test/{tag}/otro.webp")  # otro crematorio
        pub = client.get(pub_url).json()
        assert pub["ai_portrait"].endswith("ia-2.webp")
        assert len(pub["lista_imagenes"]) == 1  # no ocupa cupo de fotos
        k = client.get(keep_url, headers=pin).json()
        assert k["ai_portrait"].endswith("ia-2.webp") and k["farewell_card"].endswith("tarjeta.webp")

        # La familia lo elige como foto principal
        r = client.patch(f"{pub_url}/manage", headers=pin, json={"diseno": {"retrato_principal": True}})
        assert r.status_code == 200, r.text
        assert r.json()["diseno"]["retrato_principal"] is True and r.json()["ai_portrait"].endswith("ia-2.webp")
        assert client.get(keep_url, headers=pin).json()["portrait_is_main"] is True

        # Collage: sin plantilla predeterminada no hay; con ella, fotos del memorial y datos sin contacto del dueño
        assert client.get(keep_url, headers=pin).json()["collage"] is None
        layer = {"type": "collage", "id": "c1", "cols": 3, "rows": 1, "x": 50, "y": 50, "width": 80, "height": 60}
        tpl = models.ImageTemplate(name=f"PCM {tag}", kind="collage", is_active=True,
                                   supported_ratios=["4:5"], definition={"layers": [layer]})
        s.add(tpl)
        s.commit()
        s.query(models.SaaSConfig).update({models.SaaSConfig.pet_collage_template_id: tpl.id})
        s.commit()
        # Con 1 foto no se arma: hacen falta 3 fotos distintas
        assert client.get(keep_url, headers=pin).json()["collage"] is None
        m = s.query(mem_models.Memorial).filter(mem_models.Memorial.id_recuerdo == mem.id_recuerdo).one()
        first = m.main_image_url or (m.lista_imagenes or [None])[0]
        m.lista_imagenes = [first, first, f"https://cdn.test/{tag}/foto-2.webp"]  # repetida = cuenta una vez
        s.commit()
        assert client.get(keep_url, headers=pin).json()["collage"] is None
        m.lista_imagenes = [first, f"https://cdn.test/{tag}/foto-2.webp", f"https://cdn.test/{tag}/foto-3.webp"]
        s.commit()
        col = client.get(keep_url, headers=pin).json()["collage"]
        assert col["template"]["id"] == tpl.id and len(col["photos"]) == 3
        assert col["bindings"]["pet_name"].startswith("Retrato") and col["bindings"]["owner_phone"] == ""
    finally:
        s.query(models.SaaSConfig).update({models.SaaSConfig.pet_collage_template_id: None})
        s.query(models.TemplateExport).filter(models.TemplateExport.pet_id == pet_id).delete(synchronize_session=False)
        if tpl is not None:
            s.query(models.ImageTemplate).filter(models.ImageTemplate.id == tpl.id).delete(synchronize_session=False)
        s.commit()
        s.close()
