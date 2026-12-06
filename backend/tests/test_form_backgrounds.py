"""Fondos del formulario de las familias (services/form_backgrounds.py)."""
import pytest

from app.services import form_backgrounds as fb

URL = "/api/internal/creator/config/form-backgrounds"
TENANT_URL = "/api/internal/maintenance/form-background"
IMG_V = "https://cdn.example.com/fondos/jardin-916.webp"
IMG_H = "https://cdn.example.com/fondos/jardin-169.webp"


@pytest.fixture
def clean_bg(client, auth):
    yield
    client.put(URL, headers=auth("creator"), json={"backgrounds": []})


def test_superadmin_crea_fondos_y_el_plan_decide(client, auth, world, clean_bg, monkeypatch):
    h = auth("creator")
    # Un crematorio no los edita
    assert client.put(URL, headers=auth("a"), json={"backgrounds": []}).status_code in (401, 403)
    body = {"backgrounds": [
        {"name": "Jardín", "portrait_url": IMG_V, "landscape_url": IMG_H, "accent": "sky", "veil": 99},
        {"name": "Solo B", "landscape_url": IMG_H, "tenant_id": world["tenant_b"]},
        {"name": "Inactivo", "portrait_url": IMG_V, "active": False},
    ]}
    r = client.put(URL, headers=h, json=body)
    assert r.status_code == 200, r.text
    jardin, solo_b, _ = r.json()["backgrounds"]
    assert jardin["id"] == "jardin" and jardin["veil"] == fb.MAX_VEIL and jardin["accent"] == "sky"
    assert solo_b["tenant_id"] == world["tenant_b"]
    # Validaciones
    assert client.put(URL, headers=h, json={"backgrounds": [{"name": "X"}]}).status_code == 400
    assert client.put(URL, headers=h, json={"backgrounds": [{"name": "X", "portrait_url": "javascript:1"}]}).status_code == 400
    assert client.put(URL, headers=h, json={"backgrounds": [{"name": "X", "portrait_url": IMG_V, "tenant_id": 999999}]}).status_code == 400

    # A es PRO: sin la característica no ve fondos ni puede elegir
    d = client.get(TENANT_URL, headers=auth("a")).json()
    assert d["allowed"] is False and d["backgrounds"] == []
    assert client.put(TENANT_URL, headers=auth("a"), json={"main": "jardin"}).status_code == 403

    # Con la característica: ve el global activo, no el exclusivo de B ni el inactivo
    monkeypatch.setattr(fb, "allowed", lambda tenant: True)
    d = client.get(TENANT_URL, headers=auth("a")).json()
    assert [b["id"] for b in d["backgrounds"]] == ["jardin"]
    assert client.put(TENANT_URL, headers=auth("a"), json={"main": "solo-b"}).status_code == 400
    r = client.put(TENANT_URL, headers=auth("a"), json={"main": "jardin"})
    assert r.status_code == 200 and r.json()["choices"]["main"] == "jardin"

    # El formulario público lo recibe; guardar el resto del formulario no lo borra
    slug = "crematorio-a"
    bg = client.get(f"/api/public/tenant/{slug}").json()["form_background"]
    assert bg == {"id": "jardin", "portrait_url": IMG_V, "landscape_url": IMG_H, "accent": "sky", "veil": fb.MAX_VEIL}
    cfg = client.get("/api/internal/maintenance/form-config", headers=auth("a")).json()
    payload = {k: cfg[k] for k in ("phases", "show_weight_prices", "show_service_prices", "memories",
                                   "delivery_notice", "welcome_modal", "custom_forms")}
    payload["fields"] = {f["key"]: {"visible": f["visible"], "required": f["required"]} for f in cfg["fields"]}
    assert client.put("/api/internal/maintenance/form-config", headers=auth("a"), json=payload).status_code == 200
    assert client.get(f"/api/public/tenant/{slug}").json()["form_background"]["id"] == "jardin"

    # Desactivado por el SuperAdmin → vuelve al cielo sin tocar la elección
    client.put(URL, headers=h, json={"backgrounds": [{**jardin, "active": False}]})
    assert client.get(f"/api/public/tenant/{slug}").json()["form_background"] is None

    # Volver al cielo
    client.put(URL, headers=h, json={"backgrounds": [jardin]})
    assert client.put(TENANT_URL, headers=auth("a"), json={"main": None}).status_code == 200
    assert client.get(f"/api/public/tenant/{slug}").json()["form_background"] is None


def test_elecciones_por_formulario():
    ch = fb.clean_choices({"main": "sky", "f1": "jardin", "f2": "sky", "f3": None})
    assert ch == {"main": None, "f1": "jardin", "f2": "sky"}
    bg = fb.public_out({"id": "x", "portrait_url": None, "landscape_url": IMG_H, "accent": "gold", "veil": 20})
    assert bg["portrait_url"] == IMG_H  # falta la vertical: usa la horizontal
