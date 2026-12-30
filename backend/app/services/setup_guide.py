"""Puesta en marcha del crematorio: qué le falta para recibir a su primera familia.

La ven el crematorio (Configuración → guía «Puesta en marcha», aviso en el inicio) y el SuperAdmin
(ficha y lista de crematorios). Cada paso se marca solo con datos reales y los que el plan no
incluye no aparecen. `action` = lo que la guía puede hacer sola (services/quick_start.py):
`quick_start` | `official_links`. `kind`: required (cuenta para el avance) | recommended (ideal, no obliga) |
later (opcional). `missing` = lo que falta, en palabras.

`progress_for` sirve para uno o para todos con la misma cantidad de consultas (agrupadas por crematorio).
"""
from __future__ import annotations

from sqlalchemy import func
from sqlalchemy.orm import Session

from app import models
from app.api.internal.catalog.models import CatalogShareToken, WeightPricing
from app.services import garden, google_review, official_links
from app.services.plan_features import PLAN_EXEMPT_MODULES, effective_allowed_modules, tenant_has

STAGES = [
    {"key": "crematorio", "title": "Tu crematorio"},
    {"key": "oferta", "title": "Lo que ofreces"},
    {"key": "precios", "title": "Tus precios"},
    {"key": "familia", "title": "Lo que ve la familia"},
    {"key": "prueba", "title": "Prueba final"},
    {"key": "despues", "title": "Para después"},
]
CONFIG = "/dashboard/configuracion?seccion="


def _facts(db: Session, ids: list[int]) -> dict:
    """{nombre: {tenant_id: cantidad}}, una consulta por dato."""
    def count(model, *filters):
        return dict(db.query(model.tenant_id, func.count(model.id))
                    .filter(model.tenant_id.in_(ids), *filters).group_by(model.tenant_id).all())

    M = models
    tokens = (db.query(CatalogShareToken.tenant_id, CatalogShareToken.catalog_type, CatalogShareToken.id)
              .filter(CatalogShareToken.tenant_id.in_(ids), CatalogShareToken.is_active.is_(True)).all())
    return {
        "services": count(M.Service, M.Service.is_active.is_(True)),
        "plans": count(M.Plan, M.Plan.is_active.is_(True)),
        "plans_any": count(M.Plan),
        "products": count(M.Product, M.Product.is_active.is_(True)),
        "tiers": count(WeightPricing),
        "steps": count(M.WorkflowStep, M.WorkflowStep.is_active.is_(True)),
        "forms": count(M.FormSubmission, func.coalesce(M.FormSubmission.status, "") != "deleted"),
        "orders": count(M.CremationOC),
        "users": count(M.User, M.User.is_active.is_(True)),
        "direct": garden.direct_tenant_id(db),  # el de Vinzer no necesita aceptar el jardín
        "tokens": {(t, kind, str(i)) for t, kind, i in tokens},
    }


def _steps(tenant, facts: dict) -> list[dict]:
    plan = tenant.effective_plan
    modules = set(effective_allowed_modules(plan, tenant)) | PLAN_EXEMPT_MODULES
    n = lambda key: facts[key].get(tenant.id, 0)  # noqa: E731
    has = lambda key: tenant_has(tenant, key, default=True)  # noqa: E731
    links = official_links._config(tenant)
    link_ok = lambda kind: (tenant.id, kind, str(links[f"{kind}_token_id"])) in facts["tokens"]  # noqa: E731
    form_ok = links["form"] in {f["id"] for f in official_links.form_options(tenant)}
    transport = tenant.transport_config if isinstance(tenant.transport_config, dict) else {}
    form_feature = has("configuracion:formulario")
    # El plan FREE no puede crear catálogos en línea: no se le piden
    plans_online, products_online = has("servicios:planes:catalogo"), has("inventario:productos:catalogo")
    out: list[dict] = []

    def add(key, stage, section, title, description, href, checks, kind="required", when=True, action=None):
        """checks: [(cumplido, «lo que falta»)]"""
        if when:
            missing = [text for ok, text in checks if not ok]
            out.append({"key": key, "stage": stage, "section": section, "kind": kind, "title": title,
                        "description": description, "href": href, "done": not missing, "missing": missing,
                        "action": action if missing else None})

    add("datos", "crematorio", "crematorio", "Sube tu logo y completa tus datos",
        "Aparecen en certificados, seguimiento y formulario.", f"{CONFIG}crematorio",
        [(tenant.logo_url, "logo"), (tenant.phone, "teléfono"), (tenant.address or tenant.city, "dirección o ciudad")])

    add("servicios", "oferta", "catalogo", "Agrega tus servicios",
        "Cremación individual, comunitaria, retiro a domicilio…", "/dashboard/gestion-servicios",
        [(n("services"), "al menos un servicio activo")], when="servicios" in modules)
    add("planes", "oferta", "catalogo", "Arma tus planes",
        "Lo que elige la familia: agrupa servicios con un precio.", "/dashboard/gestion-servicios",
        [(n("plans"), "al menos un plan activo")], when="servicios" in modules,
        action=None if n("plans_any") else "quick_start")
    add("productos", "oferta", "catalogo", "Agrega ánforas y recuerdos",
        "No es obligatorio, pero es lo ideal" + (": con su catálogo oficial activas la tiendita de recuerdos."
                                                 if products_online else ": los agregas a tus planes y órdenes."),
        f"{CONFIG}catalogo&tarjeta=enlaces" if n("products") and products_online else "/dashboard/inventario/productos",
        [(n("products"), "cargar tus productos"),
         (link_ok("products") or not products_online, "elegir tu catálogo oficial de productos")],
        kind="recommended", when="inventario" in modules, action="official_links" if n("products") else None)

    add("precios", "precios", "precios", "Define los rangos de peso",
        "Según el tamaño de la mascota cambia el precio.", f"{CONFIG}precios",
        [(n("tiers"), "al menos un rango de peso")], when=form_feature, action="quick_start")
    add("traslados", "precios", "precios", "Pon precio a los traslados",
        "Por comuna o zona. Si no cobras traslado, déjalo así.", f"{CONFIG}precios",
        [(transport.get("enabled") and transport.get("zones"), "activar los traslados por comuna")],
        kind="recommended", when=form_feature)

    add("flujo", "familia", "seguimiento", "Revisa las fases de tu servicio",
        "Son las etapas que la familia ve en el seguimiento. Cámbialas si trabajas distinto.",
        f"{CONFIG}seguimiento&tarjeta=flujo", [(n("steps"), "al menos una fase")], when=has("configuracion:flujo"))
    add("enlaces", "familia", "catalogo", "Elige tus enlaces oficiales",
        "El formulario y el catálogo de planes que compartes con las familias." if plans_online
        else "El formulario que compartes con las familias.", f"{CONFIG}catalogo&tarjeta=enlaces",
        [(form_ok, "formulario oficial"), (link_ok("plans") or not plans_online, "catálogo de planes oficial")],
        when=has("configuracion:enlaces_oficiales"), action="official_links" if n("plans") or not plans_online else None)

    add("formulario", "prueba", "formulario", "Envía un formulario de prueba",
        "Abre tu enlace como si fueras la familia: el registro llega a tu panel.", f"{CONFIG}formulario",
        [(n("forms"), "recibir un formulario")], when=form_feature)
    add("orden", "prueba", None, "Crea tu primera orden",
        "Procesa ese registro o créala directo en Recepción y Pedidos.", "/dashboard/recepcion-pedidos",
        [(n("orders"), "crear una orden")], when="ordenes" in modules)

    review = google_review.config(tenant)["enabled"] and google_review.review_link(tenant)
    later = {"kind": "later"}
    add("certificados", "despues", "documentos", "Elige tu certificado", "La plantilla que se usa por defecto.",
        f"{CONFIG}documentos&tarjeta=certificados", [(tenant.default_certificate_template_id, "elegir una plantilla")],
        when="certificados" in modules, **later)
    add("resenas", "despues", "seguimiento", "Pide reseñas en Google", "Un correo después de la entrega.",
        f"{CONFIG}seguimiento&tarjeta=resenas", [(review, "activar la invitación")],
        when=google_review.feature_on(tenant), **later)
    add("whatsapp", "despues", "seguimiento", "WhatsApp automático", "Lo conecta Vinzer: escríbenos para activarlo.",
        f"{CONFIG}seguimiento&tarjeta=whatsapp", [((tenant.evoapi_config or {}).get("status") == "active", "pedir la conexión a Vinzer")],
        when=tenant_has(tenant, "operaciones:whatsapp_api"), **later)
    add("jardin", "despues", "crematorio", "Jardín Vinzer", "Un lugar en 3D para recordar a las mascotas.",
        f"{CONFIG}crematorio&tarjeta=jardin", [(tenant.garden_accepted_at, "aceptar la participación")],
        when=garden.enabled() and tenant.id != facts["direct"] and garden.tenant_can(tenant), **later)
    add("equipo", "despues", "equipo", "Suma a tu equipo", "Las cuentas las crea Vinzer: escríbenos con nombre y correo.",
        f"{CONFIG}equipo", [(n("users") > 1, "pedir una cuenta para tu equipo")],
        when=(getattr(plan, "max_users", 0) or 0) > 1, **later)
    return out


def progress_for(db: Session, tenants: list) -> dict[int, dict]:
    """{tenant_id: {steps, stages, done, total, complete}}. El avance cuenta solo lo necesario."""
    if not tenants:
        return {}
    facts = _facts(db, [t.id for t in tenants])
    out = {}
    for t in tenants:
        steps = _steps(t, facts)
        required = [s for s in steps if s["kind"] == "required"]
        done = sum(s["done"] for s in required)
        out[t.id] = {"steps": steps, "stages": STAGES, "done": done, "total": len(required), "complete": done == len(required)}
    return out
