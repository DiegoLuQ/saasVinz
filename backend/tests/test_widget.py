"""Widget embebible (api/public/widget): seguridad (dominios, www, crematorio suspendido,
validación de dominios) y datos (mismas reglas que el catálogo público, fotos solo con
autorización de la familia, orden cancelada)."""
import secrets
import uuid

import pytest

from app import models
from app.api.internal.catalog.models import CatalogShareToken
from app.api.internal.integrations.models import TenantApiKey
from app.api.internal.integrations.schemas import normalize_domains

URL = "/api/public/widget"


@pytest.fixture
def widget_key(db, world):
    key = TenantApiKey(tenant_id=world["tenant_b"], name="Test", api_key=f"pk_vinzer_live_{secrets.token_urlsafe(16)}",
                       allowed_domains=["crematorio-widget.cl"], is_active=True)
    db.add(key)
    db.commit()
    yield key.api_key
    db.delete(key)
    db.commit()


def _get(client, path, key, origin="https://crematorio-widget.cl"):
    sep = "&" if "?" in path else "?"
    return client.get(f"{URL}{path}{sep}api_key={key}", headers={"Origin": origin} if origin else {})


def test_dominios_y_www(client, widget_key):
    r = _get(client, "/products-services", widget_key)
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == "https://crematorio-widget.cl"
    # La versión con www. es el mismo sitio
    assert _get(client, "/products-services", widget_key, "https://www.crematorio-widget.cl").status_code == 200
    # Otro sitio no
    assert _get(client, "/products-services", widget_key, "https://copia-ajena.cl").status_code == 403
    assert _get(client, "/products-services", widget_key, "https://crematorio-widget.cl.evil.com").status_code == 403
    # Clave inexistente
    assert _get(client, "/products-services", "pk_vinzer_live_nope").status_code == 401
    # Caché corta + ETag (304 sin cuerpo)
    r = _get(client, "/products-services", widget_key)
    assert "max-age=60" in r.headers["cache-control"]
    r2 = client.get(f"{URL}/products-services?api_key={widget_key}",
                    headers={"Origin": "https://crematorio-widget.cl", "If-None-Match": r.headers["etag"]})
    assert r2.status_code == 304


def test_dominios_validos():
    assert normalize_domains(["https://WWW.Mi-Crematorio.cl/precios", "mi-crematorio.cl"]) == ["www.mi-crematorio.cl", "mi-crematorio.cl"]
    for bad in ["*", "192.168.0.1", "localhost", "mi crematorio"]:
        with pytest.raises(ValueError):
            normalize_domains([bad])


def test_crematorio_suspendido(client, db, world, widget_key):
    t = db.get(models.Tenant, world["tenant_b"])
    old = t.status
    t.status = models.TenantStatus.suspended
    db.commit()
    try:
        assert _get(client, "/products-services", widget_key).status_code == 403
    finally:
        t.status = old
        db.commit()


def test_catalogo_con_las_reglas_publicas(client, auth, db, world, widget_key):
    h = auth("b")
    tag = uuid.uuid4().hex[:6]
    visible = client.post("/api/internal/services", headers=h, json={"name": f"Retiro {tag}", "price": 5000}).json()
    hidden = client.post("/api/internal/services", headers=h, json={"name": f"Oculto {tag}", "price": 1, "show_in_form": False}).json()
    quote = client.post("/api/internal/services", headers=h, json={
        "name": f"Huella {tag}", "price": 0, "is_special": True, "price_on_request": True,
        "important_note": "Se coordina aparte"}).json()
    made = client.post("/api/internal/products", headers=h, json={
        "name": f"Relicario {tag}", "cost_price": 0, "sale_price": 30000, "stock": 0, "made_to_order": True, "badge": "Nuevo"}).json()
    out = client.post("/api/internal/products", headers=h, json={"name": f"Urna {tag}", "cost_price": 0, "sale_price": 20000, "stock": 0}).json()
    in_group = client.post("/api/internal/plans", headers=h, json={
        "name": f"Plan Web {tag}", "price": 90000, "group_name": f"Web {tag}", "service_ids": [visible["id"]]}).json()
    other = client.post("/api/internal/plans", headers=h, json={
        "name": f"Plan Convenio {tag}", "price": 50000, "group_name": f"Convenio {tag}"}).json()

    try:
        data = _get(client, "/products-services", widget_key).json()
        svc = {s["id"]: s for s in data["services"]}
        assert visible["id"] in svc and hidden["id"] not in svc
        assert svc[quote["id"]]["precio"] is None and svc[quote["id"]]["precio_a_cotizar"] is True
        assert svc[quote["id"]]["nota"] == "Se coordina aparte"
        prod = {x["id"]: x for x in data["products"]}
        assert prod[made["id"]]["a_pedido"] is True and prod[made["id"]]["disponible"] is True and prod[made["id"]]["etiqueta"] == "Nuevo"
        assert prod[out["id"]]["disponible"] is False
        assert prod[out["id"]]["precio"] == 20000 and prod[out["id"]]["precio_original"] is None
        ids = {x["id"] for x in data["plans"]}
        assert {in_group["id"], other["id"]} <= ids  # sin catálogo oficial: todos los activos
        plan = next(x for x in data["plans"] if x["id"] == in_group["id"])
        assert plan["servicios"] == [visible["name"]]
        assert data["tenant"]["show_vinzer_brand"] is False  # PRO = marca blanca

        # Con catálogo de planes oficial, el widget muestra los mismos grupos
        link = CatalogShareToken(tenant_id=world["tenant_b"], token=secrets.token_urlsafe(16), catalog_type="plans",
                                 is_active=True, views_count=0, plan_groups=[f"Web {tag}"])
        db.add(link)
        db.flush()
        t = db.get(models.Tenant, world["tenant_b"])
        old_links = t.official_links
        t.official_links = {"plans_token_id": link.id}
        db.commit()
        try:
            ids = {x["id"] for x in _get(client, "/products-services", widget_key).json()["plans"]}
            assert in_group["id"] in ids and other["id"] not in ids
        finally:
            t.official_links = old_links
            db.delete(link)
            db.commit()
    finally:  # no dejar grupos de planes en el crematorio B (cambia otras pruebas)
        for pl in (in_group, other):
            client.delete(f"/api/internal/plans/{pl['id']}", headers=h)
        for pr in (made, out):
            client.delete(f"/api/internal/products/{pr['id']}", headers=h)
        for sv in (visible, hidden, quote):
            client.delete(f"/api/internal/services/{sv['id']}", headers=h)


def test_mascotas_solo_con_autorizacion(client, auth, db, world, widget_key):
    h = auth("b")
    tag = uuid.uuid4().hex[:6]
    cust = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    ids = {}
    for name, consent in (("Si", True), ("No", False), ("Sin", None)):
        pid = client.post("/api/internal/pets", headers=h, json={
            "name": f"{name} {tag}", "species": "Canino", "customer_id": cust["id"]}).json()["id"]
        pet = db.get(models.Pet, pid)
        pet.photo_consent = consent
        pet.image_url = f"https://example.com/{tag}-{name}.webp"
        ids[name] = pid
    db.commit()
    shown = {x["id"] for x in _get(client, "/recent-pets?limit=24", widget_key).json()["mascotas"]}
    assert ids["Si"] in shown and ids["No"] not in shown and ids["Sin"] not in shown


def test_seguimiento_de_orden_cancelada(client, auth, db, world, widget_key):
    h = auth("b")
    tag = uuid.uuid4().hex[:6]
    cust = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    pid = client.post("/api/internal/pets", headers=h, json={"name": f"Toby {tag}", "species": "Canino", "customer_id": cust["id"]}).json()["id"]
    oid = client.post("/api/internal/cremations", headers=h, json={"pet_id": pid, "status": "pendiente"}).json()["id"]
    code = db.get(models.Cremation, oid).verification_code
    r = _get(client, f"/tracking/{code}", widget_key)
    assert r.status_code == 200 and r.json()["status"] == "Acompañando el proceso"
    assert client.patch(f"/api/internal/cremations/{oid}", headers=h, json={"status": "cancelado"}).status_code == 200
    d = _get(client, f"/tracking/{code}", widget_key).json()
    assert d["status"] == "Servicio cancelado" and d["progreso"] == 0 and d["etapa"] is None
    # Código de otro crematorio / inexistente
    assert _get(client, "/tracking/NOEXISTE00", widget_key).status_code == 404


def test_vista_previa_del_panel(client, auth, db, world):
    """Admin → Widgets: catálogo, mascotas y el seguimiento de la última orden (no cancelada)."""
    h = auth("b")
    tag = uuid.uuid4().hex[:6]
    cust = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    pid = client.post("/api/internal/pets", headers=h, json={"name": f"Luna {tag}", "species": "Felino", "customer_id": cust["id"]}).json()["id"]
    oid = client.post("/api/internal/cremations", headers=h, json={"pet_id": pid, "status": "pendiente"}).json()["id"]
    code = db.get(models.Cremation, oid).verification_code
    slug = db.get(models.Tenant, world["tenant_b"]).slug

    url = f"/api/internal/creator/widgets/tenants/{slug}/preview"
    assert client.get(url, headers=h).status_code in (401, 403)  # solo SuperAdmin
    d = client.get(url, headers=auth("creator")).json()
    assert {"catalog", "recent_pets", "tracking"} <= d.keys()
    assert d["tracking"]["codigo"] == code and d["tracking"]["mascota"].startswith("Luna")


def test_formulario_incrustado_usa_el_oficial(client, db, world, widget_key, monkeypatch):
    """El iframe del formulario abre el formulario oficial (Enlaces oficiales), no siempre el principal."""
    from app.api.public.widget import router as widget_router
    monkeypatch.setattr(widget_router, "tenant_can_use_form_embed", lambda t: True)
    t = db.get(models.Tenant, world["tenant_b"])
    old_cfg, old_links = t.form_config, t.official_links
    try:
        assert _get(client, "/form-embed/config", widget_key).json()["form"] is None
        cfg = dict(old_cfg or {})
        cfg["custom_forms"] = [{"id": "huella", "name": "Huella"}]
        t.form_config = cfg
        t.official_links = {**(old_links or {}), "form": "huella"}
        db.commit()
        assert _get(client, "/form-embed/config", widget_key).json()["form"] == "huella"
    finally:
        t.form_config, t.official_links = old_cfg, old_links
        db.commit()
