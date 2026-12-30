"""Crematorio de demostración (hoy Cielo Norte): borrar y volver a rellenar sus datos.

Sirve para vender: el prospecto ve el panel con datos creíbles (catálogo, productos con
fotos, familias, órdenes en cada fase, registros web pendientes, memoriales) y el flujo
en vivo. Solo actúa sobre crematorios con `sys_tenants.environment = 'demo'` (columna de
la migración c3e5a7b9d1f6), que además quedan fuera de las métricas del SuperAdmin.

- Escribe directo en la base: no manda correos ni WhatsApp, no crea alertas a grupos ni
  notificaciones y no gasta créditos de IA. No genera imágenes con IA.
- Fotos: las de `scripts/demo/assets/` (fotos que ya teníamos), subidas una sola vez a R2
  en `demo/<archivo>` del bucket del entorno. `reset` nunca borra esa carpeta.
- Correos de las familias en `@example.com` y teléfonos +56 9 0000 0xxx: no son de nadie.

CLI: `scripts/demo/demo_tenant.py`.
"""
from __future__ import annotations

import logging
import random
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import models
from app.api.internal.catalog.models import CatalogShareToken
from app.core.config import settings
from app.services import memorial_pin
from app.utils import tz
from app.utils.generators import generate_unique_code

logger = logging.getLogger(__name__)

DEMO_SLUG = "cielo-norte"
ASSETS_DIR = Path(__file__).resolve().parents[2] / "scripts" / "demo" / "assets"
R2_PREFIX = "demo"


class DemoError(Exception):
    pass


def is_demo(tenant) -> bool:
    return (getattr(tenant, "environment", None) or "production") == "demo"


def form_autofill_allowed(tenant) -> bool:
    """¿El formulario público ofrece «Llenar con datos de prueba»? En el crematorio demo
    siempre; en los demás solo si el servidor declara un ENVIRONMENT que no es producción
    (sin la variable cuenta como producción: nunca debe aparecerle a una familia real)."""
    if is_demo(tenant):
        return True
    return "ENVIRONMENT" in settings.model_fields_set and not settings.IS_PRODUCTION


def get_tenant(db: Session, slug: str = DEMO_SLUG) -> models.Tenant:
    t = db.query(models.Tenant).filter(models.Tenant.slug == slug).first()
    if not t:
        raise DemoError(f"No existe un crematorio con slug «{slug}».")
    return t


def mark_demo(db: Session, tenant: models.Tenant) -> None:
    """Marca el crematorio como demo y le da el plan ULTRA (para mostrar todo)."""
    from app.services.plan_features import plan_code
    ultra = next((p for p in db.query(models.SubscriptionPlan).all() if plan_code(p) == "ULTRA"), None)
    tenant.environment = "demo"
    if ultra:
        tenant.subscription_plan_id = ultra.id
        tenant.plan = ultra.name
    db.commit()


def _require_demo(tenant) -> None:
    if not is_demo(tenant):
        raise DemoError(f"«{tenant.slug}» no está marcado como demo (environment='demo'). No se toca.")


# ---------------------------------------------------------------- fotos

def asset_urls() -> dict[str, str]:
    """{archivo: URL pública}. Sube a R2 (`demo/…`) solo los que faltan. Sin R2 = sin fotos."""
    files = sorted(p for p in ASSETS_DIR.glob("*.webp"))
    if not files:
        logger.warning("No hay fotos en %s", ASSETS_DIR)
        return {}
    if not (settings.USE_R2 and settings.R2_PUBLIC_URL and settings.R2_BUCKET_NAME):
        logger.warning("R2 desactivado: el demo queda sin fotos")
        return {}
    from app.utils.r2 import get_r2_client, upload_file_to_r2
    s3 = get_r2_client()
    base = settings.R2_PUBLIC_URL.rstrip("/")
    out = {}
    for f in files:
        key = f"{R2_PREFIX}/{f.name}"
        try:
            s3.head_object(Bucket=settings.R2_BUCKET_NAME, Key=key)
        except Exception:
            if not upload_file_to_r2(str(f), settings.R2_BUCKET_NAME, key, content_type="image/webp"):
                logger.warning("No se pudo subir %s", f.name)
                continue
        out[f.stem] = f"{base}/{key}"
    return out


# ---------------------------------------------------------------- borrar

# Hijos sin tenant_id (por la orden / el memorial)
_CHILD_DELETES = [
    "DELETE FROM ops_order_evidence WHERE cremation_id IN (SELECT id FROM oc_cremations WHERE tenant_id = :t)",
    "DELETE FROM oc_cremation_technical WHERE cremation_id IN (SELECT id FROM oc_cremations WHERE tenant_id = :t)",
    "DELETE FROM ptn_partner_commissions WHERE cremation_id IN (SELECT id FROM oc_cremations WHERE tenant_id = :t)",
    "DELETE FROM rec_dedicatoria WHERE id_recuerdo IN (SELECT id FROM rec_recuerdos WHERE id_tenant = :t)",
    "DELETE FROM rec_rituals WHERE id_recuerdo IN (SELECT id FROM rec_recuerdos WHERE id_tenant = :t)",
    "DELETE FROM rec_timeline WHERE id_recuerdo IN (SELECT id FROM rec_recuerdos WHERE id_tenant = :t)",
    "DELETE FROM rec_media WHERE id_recuerdo IN (SELECT id FROM rec_recuerdos WHERE id_tenant = :t)",
]

# Datos del crematorio que se borran (en este orden; lo que falle por FK se reintenta).
# Se conservan: usuarios, permisos, módulos, facturación, tema, plantillas, API keys y créditos IA.
_TENANT_TABLES = [
    "ops_certificates", "ops_documents", "ops_logistics_tasks", "ops_family_notices", "ops_service_feedback",
    "sys_document_jobs", "sys_document_runs", "sys_template_exports",
    "inv_product_requests",
    "oc_services", "oc_plans", "oc_products", "oc_details", "oc_financial", "oc_logistics", "oc_scheduling",
    "oc_cremations",
    "rec_recuerdos",
    "web_form_events", "web_form_submissions",
    "inv_catalog_events", "inv_catalog_tokens",
    "srv_price_simulations",
    "srv_plan_products", "srv_plan_services", "srv_plans", "srv_weight_pricing", "srv_price_lists", "srv_services",
    "inv_products", "inv_categories", "inv_providers",
    "crm_pets", "crm_customers", "crm_agreements", "ptn_partner_links",
    "ops_workflow_steps",
    "sys_notifications", "sys_public_link_views", "sys_temporary_tokens", "web_media_library",
]
_ID_COLUMN = {"rec_recuerdos": "id_tenant"}


def reset(db: Session, tenant: models.Tenant) -> dict:
    """Borra los datos de demostración del crematorio (no toca archivos de R2)."""
    _require_demo(tenant)
    t = tenant.id
    for sql in _CHILD_DELETES:
        db.execute(text(sql), {"t": t})
    deleted: dict[str, int] = {}
    pending = list(_TENANT_TABLES)
    for _ in range(4):
        failed = []
        for table in pending:
            col = _ID_COLUMN.get(table, "tenant_id")
            sp = db.begin_nested()
            try:
                n = db.execute(text(f"DELETE FROM {table} WHERE {col} = :t"), {"t": t}).rowcount
                sp.commit()
                if n:
                    deleted[table] = deleted.get(table, 0) + n
            except Exception as e:  # FK: se reintenta en la siguiente vuelta
                sp.rollback()
                failed.append((table, str(e).splitlines()[0]))
        pending = [tb for tb, _ in failed]
        if not pending:
            break
    if pending:
        db.rollback()
        raise DemoError("No se pudo borrar: " + "; ".join(f"{tb}: {err}" for tb, err in failed))
    tenant.official_links = None
    tenant.transport_config = None
    db.commit()
    return deleted


# ---------------------------------------------------------------- datos

STEPS = ["Retiro de la mascota", "Recepción en el crematorio", "Cremación", "Preparación de cenizas",
         "Listo para entrega", "Entrega a la familia"]

TIERS = [  # (label, min, max, recargo, ejemplos)
    ("Pequeño", 0, 5, 0, "Gatos, conejos, perros toy"),
    ("Mediano", 5.1, 15, 15000, "Beagle, Poodle, Cocker"),
    ("Grande", 15.1, 30, 30000, "Labrador, Border Collie"),
    ("Gigante", 30.1, None, 45000, "Pastor alemán, San Bernardo"),
]

SERVICES = {  # clave: (nombre, precio, costo, grupo, especial, a_cotizar, nota, visible en formulario)
    "individual": ("Cremación individual", 120000, 40000, "Cremación", False, False, None, False),
    "colectiva": ("Cremación colectiva", 60000, 20000, "Cremación", False, False, None, False),
    "retiro": ("Retiro a domicilio o clínica", 15000, 5000, "Traslados", False, False, None, False),
    "certificado": ("Certificado de cremación", 0, 0, "Documentos", False, False, None, False),
    "huella": ("Huella en arcilla", 18000, 5000, "Recuerdos", True, False, "Se toma antes de la cremación.", True),
    "mechon": ("Mechón de pelo en relicario", 12000, 3000, "Recuerdos", True, False, None, True),
    "ceremonia": ("Ceremonia de despedida", 0, 0, "Recuerdos", True, True, "Coordinamos contigo el día y la hora.", True),
}

CATEGORIES = {"anforas": "Ánforas y urnas", "relicarios": "Relicarios y joyas"}

PRODUCTS = {  # clave: (nombre, código, categoría, precio, costo, stock, badge, a pedido, especial, nota, foto)
    "ceramica": ("Ánfora de cerámica esmaltada", "ANF-CER-01", "anforas", 38000, 14000, 15, "Más vendido", False, False, None, "prod_anfora_ceramica"),
    "rosada": ("Ánfora rosada con huella", "ANF-ROS-02", "anforas", 26000, 9000, 8, None, False, False, None, "prod_anfora_rosada"),
    "roble": ("Urna de roble tallada", "URN-ROB-01", "anforas", 65000, 24000, 6, "Recomendado", False, False, None, "prod_urna_roble"),
    "marmol": ("Urna de mármol pulido", "URN-MAR-02", "anforas", 95000, 40000, 0, None, True, False, "Fabricación en 10 días hábiles.", "prod_urna_marmol"),
    "eco": ("Urna ecológica biodegradable", "URN-ECO-03", "anforas", 25000, 8000, 10, "Nuevo", False, False, "Para plantar junto a un árbol.", "prod_urna_eco"),
    "plata": ("Relicario de plata para cenizas", "REL-PLT-01", "relicarios", 35000, 12000, 12, "Popular", False, True, "Incluye grabado del nombre.", "prod_relicario_plata"),
    "cuarzo": ("Relicario de cuarzo rosa", "REL-CRZ-02", "relicarios", 45000, 16000, 5, None, False, True, "Pieza única, hecha a mano.", "prod_relicario_cuarzo"),
}

PLANS = [  # (clave, nombre, precio, costo, descripción, servicios, producto incluido, destacado, prioridad)
    ("esencial", "Plan Esencial", 89900, 30000, "Cremación colectiva con retiro a domicilio y certificado.",
     ["colectiva", "retiro", "certificado"], None, False, False),
    ("recuerdo", "Plan Recuerdo", 149900, 55000, "Cremación individual, retiro, certificado y ánfora de cerámica.",
     ["individual", "retiro", "certificado"], "ceramica", True, False),
    ("eterno", "Plan Eterno", 239900, 90000, "Cremación individual con huella en arcilla, mechón de pelo y urna de roble.",
     ["individual", "retiro", "certificado", "huella", "mechon"], "roble", False, True),
]

# Familias. stage: delivered:<meses atrás> | step:<índice de fase> | pending | web (registro sin procesar)
FAMILIES = [
    # (tutor, ciudad, mascota, especie, raza, kg, plan, extras, foto, stage, memorial, desde formulario)
    ("Camila Rojas Fuentes", "Antofagasta", "Rocky", "Perro", "Pitbull", 24, "eterno", [], "pet_rocky", "step:2", False, True),
    ("Felipe Araya Castillo", "Calama", "Luna", "Gato", "Mestizo", 4, "recuerdo", ["plata"], "pet_luna", "step:1", False, True),
    ("Valentina Muñoz Díaz", "Antofagasta", "Coquis", "Gato", "Común europeo", 3.5, "esencial", [], "pet_coquis", "step:4", False, False),
    ("Tomás Pizarro Olivares", "Mejillones", "Duki", "Perro", "Golden Retriever", 9, "recuerdo", [], "pet_duki", "step:0", False, True),
    ("Javiera Cortés Vega", "Antofagasta", "Agus", "Perro", "Mestizo", 12, "esencial", [], "pet_agus", "pending", False, False),
    ("Ignacio Torres Saavedra", "Tocopilla", "Ryuk", "Perro", "Golden Retriever", 31, "eterno", ["cuarzo"], "pet_ryuk", "delivered:0", True, True),
    ("Daniela Morales Pérez", "Antofagasta", "Pelusa", "Perro", "Pitbull", 22, "recuerdo", [], "pet_pelusa", "delivered:0", False, False),
    ("Sebastián Castro Rivera", "Calama", "Joshesito", "Perro", "Golden Retriever", 28, "eterno", [], "pet_joshesito", "delivered:1", True, False),
    ("Francisca Soto Bravo", "Antofagasta", "Mela", "Perro", "Pitbull", 20, "recuerdo", ["plata"], "pet_mela", "delivered:2", False, False),
    ("Matías Herrera Lagos", "Antofagasta", "Michi", "Gato", "Siamés", 4.2, "esencial", [], None, "delivered:3", False, False),
    ("Constanza Vargas Núñez", "Calama", "Toby", "Perro", "Beagle", 11, "recuerdo", [], None, "delivered:4", False, False),
    ("Diego Fernández Rojas", "Mejillones", "Nala", "Perro", "Labrador", 27, "eterno", [], None, "delivered:5", False, False),
    ("Paula Reyes Contreras", "Antofagasta", "Pío", "Ave", "Canario", 0.1, "esencial", [], "pet_pio", "web", False, True),
    ("Andrés Silva Medina", "Antofagasta", "Tuko", "Gato", "Atigrado", 5, "recuerdo", [], "pet_tuko", "web", False, True),
]

DEDICATIONS = [
    ("Familia Torres", "Gracias por tantos años de compañía. Te extrañamos cada día, campeón."),
    ("Tía Carmen", "Siempre vas a estar en nuestros corazones. Vuela alto."),
    ("Martina", "Mi mejor amigo. Gracias por cuidarme siempre."),
]


def _tier_for(tiers, kg):
    for t in tiers:
        if t.max_weight is None or kg <= t.max_weight:
            return t
    return tiers[-1]


def _tier_text(t) -> str:
    from app.services.public_form_config import tier_range_text
    return f"{t.label} ({tier_range_text(t.min_weight, t.max_weight)})"


def _plan_snapshot(plan, services_by_id) -> dict:
    return {
        "type": "plan", "id": plan.id, "name": plan.name, "price": plan.price, "cost": plan.cost,
        "image_url": plan.image_url,
        "items": [{"type": "service", "origin_id": ps.service_id, "name": services_by_id[ps.service_id].name,
                   "price": 0.0, "cost": 0.0, "quantity": 1} for ps in plan._demo_services],
    }


def seed(db: Session, tenant: models.Tenant, photos: dict[str, str] | None = None) -> dict:
    """Crea los datos de demostración. Requiere el crematorio vacío (corre `reset` antes)."""
    _require_demo(tenant)
    t = tenant.id
    if db.query(models.Customer).filter(models.Customer.tenant_id == t).count():
        raise DemoError("El crematorio ya tiene clientes: corre reset primero.")
    photos = photos or {}
    from app.services import order_snapshot
    order_snapshot.register()

    rnd = random.Random(20261130)
    now = tz.get_now()

    # Flujo operativo
    steps = []
    for i, name in enumerate(STEPS):
        s = models.WorkflowStep(tenant_id=t, name=name, order_index=i + 1, is_active=True, notify_family=False)
        db.add(s)
        steps.append(s)

    # Rangos de peso
    tiers = []
    for label, lo, hi, price, examples in TIERS:
        w = models.WeightPricing(tenant_id=t, label=label, min_weight=lo, max_weight=hi, price=price, examples=examples)
        db.add(w)
        tiers.append(w)

    # Servicios
    services = {}
    for key, (name, price, cost, group, special, on_request, note, in_form) in SERVICES.items():
        s = models.Service(tenant_id=t, name=name, price=price, cost=cost, group_name=group, is_active=True,
                           is_special=special, price_on_request=on_request, important_note=note,
                           show_in_form=in_form)
        db.add(s)
        services[key] = s

    # Productos
    cats = {}
    for key, name in CATEGORIES.items():
        c = models.Category(tenant_id=t, name=name)
        db.add(c)
        cats[key] = c
    db.flush()
    products = {}
    for key, (name, code, cat, price, cost, stock, badge, mto, special, note, photo) in PRODUCTS.items():
        url = photos.get(photo)
        p = models.Product(tenant_id=t, category_id=cats[cat].id, code=code, name=name, sale_price=price,
                           cost_price=cost, stock=stock, badge=badge, made_to_order=mto, is_special=special,
                           note=note, image_url=url, images=[url] if url else [], is_active=True,
                           availability_status="A pedido" if mto else ("Disponible" if stock > 0 else "Agotado"), show_purchases=True)
        db.add(p)
        products[key] = p

    # Planes
    db.flush()
    plans = {}
    for i, (key, name, price, cost, desc, srv_keys, prod_key, featured, priority) in enumerate(PLANS):
        p = models.Plan(tenant_id=t, name=name, price=price, cost=cost, description=desc, is_active=True,
                        is_featured=featured, is_priority=priority, sort_order=i)
        db.add(p)
        db.flush()
        p._demo_services = []
        for j, sk in enumerate(srv_keys):
            ps = models.PlanService(tenant_id=t, plan_id=p.id, service_id=services[sk].id, sort_order=j, is_optional=False)
            db.add(ps)
            p._demo_services.append(ps)
        if prod_key:
            db.add(models.PlanProduct(tenant_id=t, plan_id=p.id, product_id=products[prod_key].id))
        p._demo_product = products[prod_key] if prod_key else None
        plans[key] = p
    db.flush()
    services_by_id = {s.id: s for s in services.values()}

    # Enlaces de catálogo + enlaces oficiales (completos = tiendita de recuerdos visible)
    plans_link = CatalogShareToken(tenant_id=t, token=_token(), name="Catálogo de planes", catalog_type="plans",
                                          is_active=True, expires_at=None)
    products_link = CatalogShareToken(tenant_id=t, token=_token(), name="Catálogo de recuerdos",
                                             catalog_type="products", is_active=True, expires_at=None)
    db.add_all([plans_link, products_link])
    db.flush()
    tenant.official_links = {"form": "main", "plans_token_id": plans_link.id, "products_token_id": products_link.id}

    # Familias, mascotas, registros y órdenes
    from app.api.internal.operations import schemas as ops_schemas
    from app.api.internal.operations.services import CremationService
    service = CremationService(db)
    created = {"customers": 0, "pets": 0, "orders": 0, "web_pending": 0, "memorials": 0}
    for n, (owner, city, pet_name, species, breed, kg, plan_key, extras, photo, stage, memorial, from_form) in enumerate(FAMILIES, start=1):
        plan = plans[plan_key]
        tier = _tier_for(tiers, kg)
        url = photos.get(photo) if photo else None
        phone = f"+5690000{n:04d}"
        email = f"{_slug(owner)}@example.com"
        when = _when(now, stage, rnd)
        age = rnd.randint(6, 15) if species != "Ave" else 4
        death = (when - timedelta(days=1)).replace(tzinfo=None)

        owner_data = {"fullName": owner, "email": email, "phone": phone, "address": f"Calle {rnd.randint(1, 40)} #{rnd.randint(100, 2999)}",
                      "commune": city, "region": "Antofagasta", "rut": "", "comments": "", "contactPreference": "whatsapp",
                      "pickupRegion": "Antofagasta", "pickupCommune": city, "pickupSameAsOwner": True}
        pet_data = {"name": pet_name, "type": species, "breed": breed, "age": str(age), "ageUnit": "years",
                    "size": _tier_text(tier), "weightTierId": str(tier.id), "weightKg": "", "dedication": "",
                    "weightTier": {"id": tier.id, "label": tier.label, "min_weight": tier.min_weight,
                                   "max_weight": tier.max_weight, "price": tier.price}}
        selected = [_plan_snapshot(plan, services_by_id)]

        if stage == "web":  # registro del formulario aún sin procesar
            db.add(models.FormSubmission(tenant_id=t, slug=tenant.slug, owner_data=owner_data, pet_data=pet_data,
                                         selected_services=selected, images=[url] if url else [], status="pending",
                                         code=generate_unique_code(), created_at=when.replace(tzinfo=None)))
            created["web_pending"] += 1
            continue

        customer = models.Customer(tenant_id=t, name=owner, email=email, phone=phone, address=owner_data["address"],
                                   country="Chile", region="Antofagasta", city=city, created_at=when)
        db.add(customer)
        db.flush()
        pet = models.Pet(tenant_id=t, customer_id=customer.id, name=pet_name, species=species, breed=breed,
                         size=_tier_text(tier), age=age, age_unit="years", death_date=death,
                         image_url=url, images=[url] if url else [], photo_consent=bool(url) or None,
                         created_at=when.replace(tzinfo=None))
        db.add(pet)
        db.flush()
        created["customers"] += 1
        created["pets"] += 1

        # Líneas: plan + su producto incluido ($0) + productos extra
        lines = [ops_schemas.ProductoOCCreate(product_id=plan._demo_product.id, cantidad=1, precio_venta=0, plan_id=plan.id)] \
            if plan._demo_product else []
        extras_total = 0
        for ek in extras:
            pr = products[ek]
            lines.append(ops_schemas.ProductoOCCreate(product_id=pr.id, cantidad=1, precio_venta=pr.sale_price))
            extras_total += pr.sale_price
        status = "entregado" if stage.startswith("delivered") else ("pendiente" if stage == "pending" else "en_proceso")
        order = service.create(t, ops_schemas.CremationOCCreate(
            pet_id=pet.id, status=status, weight=kg, weight_price=tier.price,
            planes=[ops_schemas.PlanOCCreate(plan_id=plan.id, cantidad=1, precio_venta=plan.price, precio_costo=plan.cost)],
            products=lines, total_price=plan.price + tier.price + extras_total,
            region="Antofagasta", city=city, address=owner_data["address"],
            pickup_region="Antofagasta", pickup_city=city, pickup_address=owner_data["address"],
        ))
        created["orders"] += 1

        # Fechas y fase (como si se hubiera avanzado desde el panel)
        order.created_at = when
        tech = order.technical
        timeline = {}
        if stage.startswith("delivered"):
            done = steps
            tech.step_id = steps[-1].id
            tech.end_at = when + timedelta(days=4)
            order.scheduling.completed_at = when + timedelta(days=4)
            fin = order.financial
            fin.payment_status, fin.payment_method = "paid", ("transferencia", "tarjeta", "efectivo")[n % 3]
            fin.paid_at, fin.paid_amount = when + timedelta(days=1), fin.total_price
        elif stage.startswith("step:"):
            idx = int(stage.split(":")[1])
            done = steps[:idx]
            tech.step_id = steps[idx].id
        else:
            done = []
        for i, st in enumerate(done):
            timeline[str(st.id)] = {"completed_at": (when + timedelta(hours=6 * (i + 1))).isoformat()}
        tech.timeline = timeline
        if stage != "pending":
            tech.start_at = when + timedelta(hours=1)
        # Agenda: las abiertas, para hoy (pestaña «Hoy» del Panel de Trabajo); las entregadas, a los 2 días
        order.scheduling.scheduled_at = (when + timedelta(days=2)) if stage.startswith("delivered") else             now.replace(hour=10 + n % 7, minute=0, second=0, microsecond=0)

        if from_form:  # la orden vino de un registro web ya procesado
            db.add(models.FormSubmission(tenant_id=t, slug=tenant.slug, owner_data=owner_data, pet_data=pet_data,
                                         selected_services=selected, images=[url] if url else [], status="processed",
                                         code=generate_unique_code(), customer_id=customer.id, pet_id=pet.id,
                                         created_at=(when - timedelta(hours=2)).replace(tzinfo=None),
                                         processed_at=when.replace(tzinfo=None)))

        if memorial:
            _memorial(db, tenant, pet, when, rnd)
            created["memorials"] += 1
        db.commit()

    db.commit()
    return {**created, "services": len(services), "plans": len(plans), "products": len(products),
            "steps": len(steps), "photos": len(photos)}


def _memorial(db: Session, tenant, pet, when: datetime, rnd: random.Random) -> None:
    from app.services import memorial_plans
    partner = memorial_plans.partner_plan(db)
    allowed = memorial_plans.features_of(partner)["scenarios"] if partner else ["normal"]
    m = models.Memorial(
        id_mascota=pet.id, id_tenant=tenant.id, msg_despedida=f"Gracias por tanto amor, {pet.name}. Siempre en nuestro corazón.",
        diseno={"tipo_diseno": allowed[0]}, es_privado=False, access_key=memorial_pin.new_pin(),
        lista_imagenes=list(pet.images or []), main_image_url=pet.image_url,
        valid_until=None, plan="ULTRA", fecha=when + timedelta(days=5),
    )
    if partner:
        m.plan_id = partner.id
        m.plan_price, m.plan_currency, m.plan_billing = 0, partner.currency or "USD", memorial_plans.BILLING_INCLUDED
    db.add(m)
    db.flush()
    for i, (who, msg) in enumerate(DEDICATIONS):
        db.add(models.Dedication(id_recuerdo=m.id, mensajero=who, mensaje=msg, estado=models.DedicationStatus.aprobado,
                                 fecha=when + timedelta(days=6 + i)))


def _when(now: datetime, stage: str, rnd: random.Random) -> datetime:
    """Fecha de ingreso según la etapa: entregadas repartidas en los últimos meses, el resto reciente."""
    if stage.startswith("delivered:"):
        months = int(stage.split(":")[1])
        base = now - timedelta(days=30 * months + 8)
        if months == 0:
            base = now - timedelta(days=rnd.randint(5, 9))
        return base.replace(hour=rnd.randint(9, 17), minute=rnd.choice([0, 15, 30, 45]), second=0, microsecond=0)
    if stage.startswith("step:"):
        return now - timedelta(days=int(stage.split(":")[1]), hours=rnd.randint(2, 6))
    return now - timedelta(hours=rnd.randint(1, 5))


def _token() -> str:
    import secrets
    return secrets.token_urlsafe(16)


def _slug(name: str) -> str:
    import unicodedata
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    parts = plain.split()
    return f"{parts[0]}.{parts[1]}" if len(parts) > 1 else parts[0]


def summary(db: Session, tenant: models.Tenant) -> dict:
    t = tenant.id
    count = lambda m: db.query(m).filter(m.tenant_id == t).count()  # noqa: E731
    return {"environment": tenant.environment, "customers": count(models.Customer), "pets": count(models.Pet),
            "orders": count(models.CremationOC), "submissions": count(models.FormSubmission),
            "plans": count(models.Plan), "products": count(models.Product)}


__all__ = ["DEMO_SLUG", "DemoError", "is_demo", "get_tenant", "mark_demo", "asset_urls", "reset", "seed", "summary"]
