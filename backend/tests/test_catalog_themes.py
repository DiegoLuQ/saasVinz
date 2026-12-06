"""Temas del catálogo de planes (services/catalog_themes.py)."""
import secrets

import pytest

from app.api.internal.catalog.models import CatalogShareToken
from app.services import catalog_themes as ct

URL = "/api/internal/creator/config/catalog-themes"
HERO_URL = "/api/internal/maintenance/catalog-hero"
IMG_V = "https://cdn.example.com/temas/atardecer-916.webp"
IMG_H = "https://cdn.example.com/temas/atardecer-169.webp"


@pytest.fixture
def clean_themes(client, auth, db, world):
    yield
    client.put(URL, headers=auth("creator"), json={"themes": []})
    from app import models
    for key in ("tenant_a", "tenant_b", "tenant_free"):
        t = db.get(models.Tenant, world.get(key)) if world.get(key) else None
        if t:
            t.catalog_theme_id = None
            t.catalog_hero = None
    db.commit()


def _link(db, tenant_id):
    link = CatalogShareToken(tenant_id=tenant_id, token=secrets.token_urlsafe(16),
                             catalog_type="plans", is_active=True, views_count=0)
    db.add(link)
    db.commit()
    return link.token


def test_superadmin_crea_temas_y_los_asigna(client, auth, db, world, clean_themes):
    h = auth("creator")
    # Un crematorio no edita los temas
    assert client.put(URL, headers=auth("a"), json={"themes": []}).status_code in (401, 403)
    body = {"themes": [
        {"name": "Atardecer", "layout": "cards", "portrait_url": IMG_V, "landscape_url": IMG_H, "veil": 99},
        {"name": "Solo B", "layout": "nada", "landscape_url": IMG_H, "tenant_id": world["tenant_b"]},
        {"name": "Inactivo", "portrait_url": IMG_V, "active": False},
    ]}
    r = client.put(URL, headers=h, json=body)
    assert r.status_code == 200, r.text
    atardecer, solo_b, _ = r.json()["themes"]
    assert atardecer["id"] == "atardecer" and atardecer["veil"] == ct.MAX_VEIL and atardecer["layout"] == "cards"
    assert solo_b["layout"] == ct.DEFAULT_LAYOUT and solo_b["tenant_id"] == world["tenant_b"]
    # Validaciones
    assert client.put(URL, headers=h, json={"themes": [{"name": "X"}]}).status_code == 400
    assert client.put(URL, headers=h, json={"themes": [{"name": "X", "portrait_url": "javascript:1"}]}).status_code == 400

    # Asignación por crematorio: A (PRO) ve el global activo, no el exclusivo de B ni el inactivo
    d = client.get(f"{URL}/tenant/crematorio-a", headers=h).json()
    assert d["allowed"] is True and [t["id"] for t in d["themes"]] == ["atardecer"]
    assert client.put(f"{URL}/tenant/crematorio-a", headers=h, json={"theme_id": "solo-b"}).status_code == 400
    assert client.put(f"{URL}/tenant/crematorio-a", headers=auth("a"), json={"theme_id": "atardecer"}).status_code in (401, 403)
    r = client.put(f"{URL}/tenant/crematorio-a", headers=h, json={"theme_id": "atardecer"})
    assert r.status_code == 200 and r.json()["theme_id"] == "atardecer"

    # El catálogo público lo recibe con los textos por defecto
    token = _link(db, world["tenant_a"])
    data = client.get(f"/api/public/catalog/crematorio-a/{token}?preview=true").json()
    assert data["theme"] == {"id": "atardecer", "layout": "cards", "portrait_url": IMG_V,
                             "landscape_url": IMG_H, "veil": ct.MAX_VEIL}
    assert data["hero"]["title"] == ct.DEFAULT_TITLE and len(data["hero"]["badges"]) == ct.BADGES

    # Desactivar el tema = vuelve el diseño de siempre (la asignación no se borra)
    themes = client.get(URL, headers=h).json()["themes"]
    themes[0]["active"] = False
    client.put(URL, headers=h, json={"themes": themes})
    data = client.get(f"/api/public/catalog/crematorio-a/{token}?preview=true").json()
    assert data["theme"] is None and data["hero"] is None


def test_textos_del_crematorio(client, auth, db, world, clean_themes):
    d = client.get(HERO_URL, headers=auth("a")).json()
    assert d["allowed"] is True and d["saved"]["title"] == "" and d["defaults"]["title"] == ct.DEFAULT_TITLE

    # Límites
    assert client.put(HERO_URL, headers=auth("a"), json={"title": "x" * (ct.TITLE_MAX + 1)}).status_code == 400
    bad = {"badges": [{"title": "y" * (ct.BADGE_TITLE_MAX + 1)}]}
    assert client.put(HERO_URL, headers=auth("a"), json=bad).status_code == 400

    # Guarda solo lo escrito; lo vacío usa el texto por defecto
    payload = {"title": "Un adiós con amor", "subtitle": "",
               "badges": [{"icon": "star", "title": "Atención 24/7", "text": "siempre contigo"}]}
    r = client.put(HERO_URL, headers=auth("a"), json=payload)
    assert r.status_code == 200, r.text
    from app import models
    tenant = db.get(models.Tenant, world["tenant_a"])
    db.refresh(tenant)
    hero = ct.hero_of(tenant)
    assert hero["title"] == "Un adiós con amor" and hero["subtitle"] == ct.DEFAULT_SUBTITLE
    assert hero["badges"][0] == {"icon": "star", "title": "Atención 24/7", "text": "siempre contigo"}
    assert hero["badges"][1]["title"] == ct.default_badges(tenant)[1]["title"]

    # Todo vacío = vuelve a NULL (por defecto)
    client.put(HERO_URL, headers=auth("a"), json={"title": "", "subtitle": "", "badges": []})
    db.refresh(tenant)
    assert tenant.catalog_hero is None

    # FREE: sin la característica
    assert client.get(HERO_URL, headers=auth("free")).json()["allowed"] is False
    assert client.put(HERO_URL, headers=auth("free"), json={"title": "x"}).status_code == 403


def test_el_crematorio_elige_su_tema(client, auth, db, world, clean_themes):
    client.put(URL, headers=auth("creator"), json={"themes": [
        {"name": "Global", "landscape_url": IMG_H},
        {"name": "Solo B", "landscape_url": IMG_H, "tenant_id": world["tenant_b"]},
    ]})
    d = client.get(HERO_URL, headers=auth("a")).json()
    assert d["theme_id"] is None and [t["id"] for t in d["themes"]] == ["global"]
    # No puede elegir el exclusivo de otro crematorio
    assert client.put("/api/internal/maintenance/catalog-theme", headers=auth("a"), json={"theme_id": "solo-b"}).status_code == 400
    r = client.put("/api/internal/maintenance/catalog-theme", headers=auth("a"), json={"theme_id": "global"})
    assert r.status_code == 200 and r.json()["theme_id"] == "global"
    assert client.get(HERO_URL, headers=auth("a")).json()["theme_id"] == "global"
    # Volver al predeterminado
    client.put("/api/internal/maintenance/catalog-theme", headers=auth("a"), json={"theme_id": None})
    assert client.get(HERO_URL, headers=auth("a")).json()["theme_id"] is None
    # FREE: sin la característica
    assert client.get(HERO_URL, headers=auth("free")).json()["themes"] == []
    assert client.put("/api/internal/maintenance/catalog-theme", headers=auth("free"), json={"theme_id": "global"}).status_code == 403
