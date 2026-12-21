"""Guía «Proceso de cremación» para las familias (services/process_guide.py)."""
import io

import pytest
from PIL import Image

from app.services import process_guide as pg
from app.services.email import render_vinzer_email

ADMIN_URL = "/api/internal/creator/config/process-guide"
TENANT_URL = "/api/internal/maintenance/process-guide"
SLUG = "crematorio-a"


def _png(w: int, h: int, alpha: bool = False) -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA" if alpha else "RGB", (w, h), (200, 220, 240, 128) if alpha else (200, 220, 240)).save(buf, "PNG")
    return buf.getvalue()


@pytest.fixture
def fake_storage(monkeypatch):
    stored, deleted = {}, []

    def store(data, key, content_type):
        stored[key] = (data, content_type)
        return f"https://media.example.com/{key}"

    monkeypatch.setattr(pg, "_store", store)
    monkeypatch.setattr(pg, "delete_files", lambda *urls: deleted.extend(u for u in urls if u))
    return stored, deleted


@pytest.fixture
def clean_guide(client, auth, db):
    yield
    client.delete(f"{ADMIN_URL}/image", headers=auth("creator"))
    client.put(ADMIN_URL, headers=auth("creator"), json={"title": None, "intro": None})
    client.delete(f"{TENANT_URL}/image", headers=auth("a"))
    client.put(TENANT_URL, headers=auth("a"), json={"enabled": False, "title": None, "intro": None})


def test_proporciones_y_formatos():
    for (w, h), ratio in {(800, 1200): "2:3", (900, 900): "1:1", (1600, 900): "16:9"}.items():
        webp, jpg, r = pg.process_image(_png(w, h))
        assert r == ratio
        assert Image.open(io.BytesIO(webp)).format == "WEBP"
        img = Image.open(io.BytesIO(jpg))
        assert img.format == "JPEG" and img.width <= pg.EMAIL_MAX_WIDTH
    # Transparencia: el JPG del correo sale con fondo blanco, el WebP la conserva
    webp, jpg, _ = pg.process_image(_png(600, 600, alpha=True))
    assert Image.open(io.BytesIO(webp)).mode == "RGBA"
    assert Image.open(io.BytesIO(jpg)).mode == "RGB"
    # Grande: se achica
    webp, _, _ = pg.process_image(_png(3000, 4500))
    assert max(Image.open(io.BytesIO(webp)).size) == pg.WEB_MAX_SIDE
    from fastapi import HTTPException
    for bad in (_png(1000, 700), _png(200, 200), b"no es imagen"):
        with pytest.raises(HTTPException):
            pg.process_image(bad)


def test_superadmin_sube_la_predeterminada_y_el_crematorio_la_activa(client, auth, world, fake_storage, clean_guide):
    stored, deleted = fake_storage
    h = auth("creator")
    # Un crematorio no sube la predeterminada
    assert client.post(f"{ADMIN_URL}/image", headers=auth("a"),
                       files={"file": ("p.png", _png(800, 1200), "image/png")}).status_code in (401, 403)

    # Sin imagen predeterminada no se puede activar usando la de Vinzer
    assert client.put(TENANT_URL, headers=auth("a"), json={"enabled": True}).status_code == 400

    r = client.post(f"{ADMIN_URL}/image", headers=h, files={"file": ("p.png", _png(800, 1200), "image/png")})
    assert r.status_code == 200, r.text
    d = r.json()["default"]
    assert d["ratio"] == "2:3" and d["image_url"].endswith(".webp") and d["email_image_url"].endswith(".jpg")
    assert {k.split("/")[0] for k in stored} == {"global"}
    assert client.post(f"{ADMIN_URL}/image", headers=h,
                       files={"file": ("p.png", _png(1000, 700), "image/png")}).status_code == 400

    # Existe la predeterminada pero el crematorio no la activó: no se muestra
    assert client.get(f"/api/public/tenant/{SLUG}").json()["process_guide"] is None

    st = client.get(TENANT_URL, headers=auth("a")).json()
    assert st["default"]["available"] is True and st["config"]["enabled"] is False
    r = client.put(TENANT_URL, headers=auth("a"), json={"enabled": True, "intro": "  Te contamos   cada paso.  "})
    assert r.status_code == 200, r.text
    pub = client.get(f"/api/public/tenant/{SLUG}").json()
    guide = pub["process_guide"]
    assert guide == {"title": pg.DEFAULT_TITLE, "intro": "Te contamos   cada paso.",
                     "image_url": d["image_url"], "ratio": "2:3"}
    assert "process_guide" not in pub["form_config"]  # la copia JPG no viaja al navegador

    # Guardar el resto del formulario no la borra
    cfg = client.get("/api/internal/maintenance/form-config", headers=auth("a")).json()
    payload = {k: cfg[k] for k in ("phases", "show_weight_prices", "show_service_prices", "memories",
                                   "delivery_notice", "welcome_modal", "custom_forms")}
    payload["fields"] = {f["key"]: {"visible": f["visible"], "required": f["required"]} for f in cfg["fields"]}
    assert client.put("/api/internal/maintenance/form-config", headers=auth("a"), json=payload).status_code == 200
    assert client.get(f"/api/public/tenant/{SLUG}").json()["process_guide"] is not None

    # Imagen propia (cuadrada): reemplaza a la de Vinzer solo para este crematorio
    r = client.post(f"{TENANT_URL}/image", headers=auth("a"), files={"file": ("m.png", _png(900, 900), "image/png")})
    assert r.status_code == 200, r.text
    own = r.json()["config"]
    assert own["source"] == "own" and own["ratio"] == "1:1" and own["image_url"].startswith("https://media.example.com/tenant_")
    assert client.get(f"/api/public/tenant/{SLUG}").json()["process_guide"]["image_url"] == own["image_url"]

    # Quitar la propia: vuelve a la predeterminada y borra sus archivos
    r = client.delete(f"{TENANT_URL}/image", headers=auth("a"))
    assert r.json()["config"]["source"] == "default"
    assert own["image_url"] in deleted and own["email_image_url"] in deleted
    assert client.get(f"/api/public/tenant/{SLUG}").json()["process_guide"]["image_url"] == d["image_url"]

    # Sin imagen propia no se puede elegir «propia»
    assert client.put(TENANT_URL, headers=auth("a"), json={"source": "own"}).status_code == 400

    # El SuperAdmin quita la predeterminada: deja de mostrarse
    client.delete(f"{ADMIN_URL}/image", headers=h)
    assert client.get(f"/api/public/tenant/{SLUG}").json()["process_guide"] is None


def test_correo_lleva_la_imagen_jpg_y_el_enlace():
    guide = {"title": "Así es el proceso", "intro": None, "image_url": "https://m/x.webp",
             "email_image_url": "https://m/x.jpg", "ratio": "2:3"}
    card = pg.email_card(guide, "https://track/s/track/Luna/ABC?proceso=1", "Luna")
    assert card["image_url"].endswith(".jpg") and "Luna" in card["text"]
    html = render_vinzer_email("Recibimos tu solicitud", ["Hola"], process_card=card)
    assert "https://m/x.jpg" in html and "x.webp" not in html
    assert "proceso=1" in html and "Ver el proceso completo" in html
    assert pg.email_card(None, "u", "Luna") is None
    assert "Transparencia en cada etapa" not in render_vinzer_email("T", ["Hola"])


def test_apagada_por_defecto():
    assert pg.clean_tenant(None) == {"enabled": False, "source": "default", "image_url": None,
                                     "email_image_url": None, "ratio": None, "title": None, "intro": None}
    assert pg.clean_tenant({"image_url": "javascript:alert(1)"})["image_url"] is None
