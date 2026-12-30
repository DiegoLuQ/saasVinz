"""Puesta en marcha: pasos según el plan, avance real, siempre disponible y visible para el SuperAdmin."""
from datetime import timedelta

import pytest

from app import models
from app.api.internal.catalog.models import CatalogShareToken
from app.services import setup_guide

URL = "/api/internal/onboarding/progress"


@pytest.fixture
def nuevo(db, world):
    from app.services.tenant_provisioning import provision_tenant
    plan = db.get(models.SubscriptionPlan, world["pro_plan_id"])
    t, _ = provision_tenant(db, subscription_plan=plan, admin_password_hash="x", seed_workflow=True,
                            name="Guía Nueva", slug="guia-nueva", email="guia-nueva@vinzer-pruebas.cl", phone=None)
    db.flush()
    yield t
    db.rollback()


def _guide(db, t):
    db.flush()
    data = setup_guide.progress_for(db, [t])[t.id]
    return data, {s["key"]: s for s in data["steps"]}


def test_pasos_de_un_crematorio_nuevo(db, nuevo):
    data, s = _guide(db, nuevo)
    assert not data["complete"] and data["total"] == sum(x["kind"] == "required" for x in data["steps"])
    assert s["datos"]["missing"] == ["logo", "teléfono", "dirección o ciudad"]
    assert s["flujo"]["done"] and not s["planes"]["done"]
    # Un servicio no basta: el plan es otro paso. Uno inactivo no cuenta.
    db.add(models.Service(tenant_id=nuevo.id, name="Individual", price=1000, is_active=True))
    db.add(models.Plan(tenant_id=nuevo.id, name="Básico", price=1000, is_active=False))
    _, s = _guide(db, nuevo)
    assert s["servicios"]["done"] and not s["planes"]["done"]
    # Lo recomendado y lo opcional no frenan el avance
    assert s["productos"]["kind"] == "recommended" and s["productos"]["href"] == "/dashboard/inventario/productos"
    assert s["equipo"]["kind"] == "later"


def test_enlaces_no_exigen_productos(db, nuevo):
    tok = CatalogShareToken(tenant_id=nuevo.id, token="guia-planes", catalog_type="plans", is_active=True)
    db.add(tok)
    db.flush()
    nuevo.official_links = {"form": "main", "plans_token_id": tok.id, "products_token_id": None}
    _, s = _guide(db, nuevo)
    assert s["enlaces"]["done"] and "elegir tu catálogo oficial de productos" in s["productos"]["missing"]
    tok.is_active = False
    _, s = _guide(db, nuevo)
    assert s["enlaces"]["missing"] == ["catálogo de planes oficial"]


def test_equipo_solo_si_el_plan_admite_mas_usuarios(db, nuevo, monkeypatch):
    monkeypatch.setattr(nuevo.subscription_plan, "max_users", 1)
    _, s = _guide(db, nuevo)
    assert "equipo" not in s


def test_siempre_disponible_y_avance_para_el_superadmin(client, auth, db, world):
    t = db.get(models.Tenant, world["tenant_a"])
    old = (t.created_at, t.signup_source, t.onboarding_dismissed_at, t.logo_url)
    t.created_at, t.signup_source, t.logo_url = t.created_at - timedelta(days=400), None, None
    t.onboarding_dismissed_at = None
    db.commit()
    try:
        r = client.get(URL, headers=auth("a")).json()
        assert r["available"] and r["show"]  # antes desaparecía a los 90 días
        assert client.post("/api/internal/onboarding/dismiss", headers=auth("a")).status_code == 200
        r = client.get(URL, headers=auth("a")).json()
        assert r["available"] and not r["show"] and r["steps"]
        base = "/api/internal/creator"
        one = client.get(f"{base}/tenants/{t.slug}/setup", headers=auth("creator")).json()
        assert (one["done"], one["total"]) == (r["done"], r["total"])
        row = client.get(f"{base}/setup-progress", headers=auth("creator")).json()[t.slug]
        assert row == {"done": r["done"], "total": r["total"], "next": "Sube tu logo y completa tus datos"}
        for path in (f"{base}/setup-progress", f"{base}/tenants/{t.slug}/setup"):
            assert client.get(path, headers=auth("a")).status_code == 403
    finally:
        db.refresh(t)
        t.created_at, t.signup_source, t.onboarding_dismissed_at, t.logo_url = old
        db.commit()
