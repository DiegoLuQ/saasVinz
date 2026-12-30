"""Partida rápida de la guía «Puesta en marcha»: planes, servicios y rangos de peso de ejemplo, y
enlaces oficiales con un botón (Configuración; ver services/setup_guide.py).

- Los precios los escribe siempre el crematorio: aquí no se sugiere ninguno, para que una familia
  nunca vea un precio inventado. Sin precio no se crea el plan.
- Solo para partir: planes si no hay ninguno, rangos si la tabla General está vacía. Nunca cambia lo
  que ya existe (un servicio con el mismo nombre se reutiliza).
- Respeta los límites del plan (LimitChecker) y guarda todo o nada.
"""
from __future__ import annotations

import secrets

from fastapi import HTTPException
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app import models
from app.api.internal.catalog.models import CatalogShareToken, WeightPricing
from app.services import official_links
from app.services.plan_features import tenant_has
from app.services.plan_groups import existing_plan_groups
from app.services.public_form_config import get_weight_tiers, resolve_tier_inputs
from app.utils.limit_checker import LimitChecker

LOCK = 990  # pg_advisory_xact_lock(tenant, LOCK): dos clics seguidos no duplican nada

SERVICES = {
    "colectiva": "Cremación colectiva",
    "individual": "Cremación individual",
    "retiro": "Retiro a domicilio",
    "entrega": "Entrega de cenizas a domicilio",
    "certificado": "Certificado de cremación",
    "huella": "Huella de recuerdo",
}
# `base` = la cremación del plan, siempre incluida; `extras` = marcados al abrir la ventana
PLANS = [
    {"key": "colectivo", "name": "Plan Colectivo", "base": "colectiva", "extras": ["retiro"],
     "description": "Cremación junto a otras mascotas."},
    {"key": "individual", "name": "Plan Individual", "base": "individual", "extras": ["retiro", "certificado"],
     "description": "Cremación individual, solo para tu mascota."},
    {"key": "homenaje", "name": "Plan Homenaje", "base": "individual", "extras": ["retiro", "entrega", "certificado", "huella"],
     "description": "Cremación individual con un homenaje especial."},
]
EXTRAS = ["retiro", "entrega", "certificado", "huella"]
TIERS = [
    {"label": "Pequeño", "min_weight": 0, "max_weight": 5, "examples": "Gatos, conejos, perros toy"},
    {"label": "Mediano", "min_weight": 5.1, "max_weight": 15, "examples": "Beagle, Poodle, Cocker"},
    {"label": "Grande", "min_weight": 15.1, "max_weight": 30, "examples": "Labrador, Border Collie"},
    {"label": "Gigante", "min_weight": 30.1, "max_weight": None, "examples": "Pastor alemán, San Bernardo"},
]


def _has_plans(db: Session, tenant_id: int) -> bool:
    return db.query(models.Plan.id).filter(models.Plan.tenant_id == tenant_id).first() is not None


def options(db: Session, tenant) -> dict:
    """Ejemplos para la ventana y qué se puede crear todavía."""
    cap = getattr(tenant.effective_plan, "max_plans", None)
    return {
        "can_plans": not _has_plans(db, tenant.id),
        "can_tiers": not get_weight_tiers(db, tenant.id) and tenant_has(tenant, "configuracion:formulario", default=True),
        "max_plans": len(PLANS) if cap is None or cap < 0 else min(cap, len(PLANS)),
        "plans": PLANS, "tiers": TIERS,
        "extras": [{"key": k, "name": SERVICES[k]} for k in EXTRAS],
    }


def _service(db: Session, tenant_id: int, key: str):
    """El servicio con ese nombre (sin grupo) o uno nuevo. No sale solo en el formulario: va dentro del plan."""
    name = SERVICES[key]
    row = (db.query(models.Service)
           .filter(models.Service.tenant_id == tenant_id, func.lower(models.Service.name) == name.lower(),
                   func.coalesce(models.Service.group_name, "") == "").first())
    if row is not None and row.is_active:
        return row
    LimitChecker.check_limit(db, tenant_id, "services")
    if row is None:
        row = models.Service(tenant_id=tenant_id, name=name, price=0, cost=0, show_in_form=False)
        db.add(row)
    row.is_active = True
    db.flush()
    return row


def create(db: Session, tenant, plans: list, tiers: list) -> dict:
    """plans: [{key, name, price, extras}] · tiers: rangos con su recargo. Hace commit."""
    db.execute(text("SELECT pg_advisory_xact_lock(:t, :k)"), {"t": tenant.id, "k": LOCK})
    if plans and _has_plans(db, tenant.id):
        raise HTTPException(409, "Ya tienes planes. Edítalos en Gestión de Servicios.")
    if tiers and get_weight_tiers(db, tenant.id):
        raise HTTPException(409, "Ya tienes rangos de peso. Edítalos en Configuración → Precios.")
    if not plans and not tiers:
        raise HTTPException(400, "Elige al menos un plan o los rangos de peso.")
    names = [p.name.lower() for p in plans]
    if len(set(names)) != len(names):
        raise HTTPException(400, "Dos planes tienen el mismo nombre.")

    by_key = {p["key"]: p for p in PLANS}
    for i, p in enumerate(plans):
        sample = by_key[p.key]
        LimitChecker.check_limit(db, tenant.id, "plans")
        plan = models.Plan(tenant_id=tenant.id, name=p.name, description=sample["description"], price=p.price,
                           cost=0, is_active=True, sort_order=i)
        db.add(plan)
        db.flush()
        for n, key in enumerate([sample["base"], *(k for k in EXTRAS if k in p.extras)]):
            db.add(models.PlanService(tenant_id=tenant.id, plan_id=plan.id, sort_order=n,
                                      service_id=_service(db, tenant.id, key).id))
    for t, min_w in resolve_tier_inputs(tiers):
        db.add(WeightPricing(tenant_id=tenant.id, label=t.label, min_weight=min_w, max_weight=t.max_weight,
                             price=t.price, examples=t.examples))
    db.commit()
    return {"plans": len(plans), "tiers": len(tiers)}


def complete_official_links(db: Session, tenant, user_id: int | None) -> dict:
    """Completa los enlaces oficiales que faltan y respeta los ya elegidos. Crea enlaces nuevos en vez de
    tomar uno compartido con alguien (podría tener otro mensaje, grupo o tabla de precios)."""
    db.execute(text("SELECT pg_advisory_xact_lock(:t, :k)"), {"t": tenant.id, "k": LOCK})
    now = official_links.status(db, tenant)
    chosen = {"form": (now["form"] or {}).get("id") or "main",
              "plans_token_id": (now["plans"] or {}).get("id"), "products_token_id": (now["products"] or {}).get("id")}
    created = []
    for kind, model, feature, name in (
        ("plans", models.Plan, "servicios:planes:catalogo", "Catálogo de planes oficial"),
        ("products", models.Product, "inventario:productos:catalogo", "Catálogo de productos oficial"),
    ):
        some = db.query(model.id).filter(model.tenant_id == tenant.id, model.is_active.is_(True)).first()
        if now[kind] or not some or not tenant_has(tenant, feature, default=True):
            continue
        groups = None
        if kind == "plans" and (named := existing_plan_groups(db, tenant.id)):
            groups = [*named, ""]  # todos, también los «Sin grupo»
        token = CatalogShareToken(tenant_id=tenant.id, token=secrets.token_urlsafe(16), name=name, catalog_type=kind,
                                  plan_groups=groups, is_active=True, created_by=user_id)
        db.add(token)
        db.flush()
        chosen[f"{kind}_token_id"] = token.id
        created.append(name)
    if not now["form"]:
        created.insert(0, "Formulario oficial")
    if not created:
        raise HTTPException(409, "No hay enlaces por crear. Primero activa al menos un plan o un producto.")
    official_links.save(db, tenant, chosen)
    return {"created": created}
