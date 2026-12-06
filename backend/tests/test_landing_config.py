"""Web vinzer.cl: la base solo guarda lo editable (imágenes, video, galería, WhatsApp, imagen al compartir).

Los textos (H1, meta SEO, botones) viven en el código: se descartan al guardar y al leer.
"""
from app.services import landing_config


def test_clean_descarta_textos():
    raw = {
        "seo": {"title": "X", "description": "Y", "keywords": "z", "canonical": "https://otro", "ogImage": "https://cdn/og.jpg"},
        "hero": {"h1": "Viejo", "subtitle": "s", "button1Text": "b", "backgroundImage": "https://cdn/h.webp", "bgOpacity": 0.7},
        "whatsapp": {"phone": "+56912345678", "message": "Hola", "show": True, "extra": 1},
        "carousel": {"images": [{"url": "https://cdn/1.webp"}]},
        "plans": [], "features": [], "theme": "warm",
    }
    out = landing_config.clean(raw)
    assert out["seo"] == {"ogImage": "https://cdn/og.jpg"}
    assert out["hero"] == {"backgroundImage": "https://cdn/h.webp", "bgOpacity": 0.7}
    assert out["whatsapp"] == {"phone": "+56912345678", "message": "Hola", "show": True}
    assert out["carousel"] == raw["carousel"]
    assert set(out) == {"seo", "hero", "whatsapp", "carousel"}


def test_og_image_invalida_se_descarta():
    assert landing_config.clean({"seo": {"ogImage": "javascript:alert(1)"}})["seo"] == {}
    assert landing_config.clean(None) == {"hero": {}, "whatsapp": {}, "seo": {}}


def test_put_y_get_guardan_solo_lo_editable(client, auth):
    body = {"config": {"seo": {"title": "No va", "ogImage": "/images/og.jpg"},
                       "hero": {"h1": "No va", "mediaType": "image", "backgroundImage": "/images/h.webp"}}}
    r = client.put("/api/internal/landing/landing-config", json=body, headers=auth("creator"))
    assert r.status_code == 200, r.text
    assert "title" not in r.json()["config"]["seo"]
    assert "h1" not in r.json()["config"]["hero"]
    got = client.get("/api/internal/landing/landing-config").json()["config"]
    assert got["seo"] == {"ogImage": "/images/og.jpg"}
    assert got["hero"] == {"mediaType": "image", "backgroundImage": "/images/h.webp"}
    assert "system_plans" in got  # el GET sigue inyectando planes y WhatsApp del SaaS


def test_put_solo_creator(client, auth):
    r = client.put("/api/internal/landing/landing-config", json={"config": {}}, headers=auth("a"))
    assert r.status_code in (401, 403)
