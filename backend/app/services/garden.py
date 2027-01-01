"""Jardín Vinzer (jardin.vinzer.cl): qué memoriales aparecen y qué datos se le entregan.

El jardín es otra aplicación, sin base de datos: su servidor lee estos datos con la clave
`GARDEN_KEY` (cabecera X-Garden-Key). Sin clave configurada, toda la función está apagada.
Contrato y reglas: docs/JARDIN_VINZER.md.

Una mascota aparece si se cumple todo:
- la familia lo activó en la gestión de su memorial (solo ella lo activa o lo retira) y el
  SuperAdmin no lo ocultó (`hidden_at`; services/garden_care.py);
- el memorial no es privado y está activo (o vencido: se ve reducido);
- es de un crematorio de producción (no demo), o lo vendió Vinzer directo → jardín `general`.
Para SUMARSE, además, el crematorio debe participar: activo, con `configuracion:jardin` en su plan
(ULTRA) y habiendo aceptado. El lugar es perpetuo: si después deja de participar, sus mascotas siguen
y la familia conserva todo; se va su cartel y su jardín toma el nombre de un lago
(garden_lakes.py; docs/JARDIN_VISITAS.md, parte 2).
Nunca se entregan datos de la familia, PIN, precios ni etapas del servicio. Del crematorio, solo lo
de su cartel (`_space`, docs/JARDIN_CREMATORIO.md): nunca correo, RUT ni representante legal.
"""
from __future__ import annotations

import logging
import threading
from datetime import date, datetime

import httpx
from fastapi import HTTPException
from sqlalchemy import and_, event, false, func, inspect, or_, text
from sqlalchemy.orm import Session, joinedload

from app import models
from app.api.internal.memorials import models as mem
from app.core.config import settings
from app.core.tenant_context import apply_bypass_rls, clear_rls
from app.services import (garden_lakes, memorial_expiry, memorial_keepsakes, memorial_media, memorial_melodies,
                          memorial_plans, memorial_timeline)
from app.services.plan_features import tenant_has
from app.utils import tz
from app.utils.r2 import normalize_image_url
from app.utils.tenant_contact import public_whatsapp, social

logger = logging.getLogger(__name__)

FEATURE_KEY = "configuracion:jardin"
GENERAL = "general"
# «Claros de los Primeros»: la entrada del jardín, para los primeros memoriales de crematorios
# (docs/JARDIN_PRIMEROS.md). El jardín no dibuja un número mayor a FIRST_TOTAL.
FIRST = "primeros"
FIRST_TOTAL = 100
FIRST_PER_TENANT = 20
VISIBLE_STATUS = (mem.MemorialStatus.active, mem.MemorialStatus.expired)
ADVISORY_LOCK = 815010  # parcelas: evita que dos familias tomen el mismo número
# Árboles y flores: claves exactas del jardín (un valor distinto no se dibuja). Única regla por plan.
TREES = ("cerezo", "aromo", "arrayan", "jacaranda", "lenga", "magnolia")
FLOWERS = ("blancas", "rosadas", "amarillas", "celestes", "lilas")
PARTNER_TREES = TREES[:3]
LOOK_OPTION = {"tree": "trees", "flowers": "flowers"}
MONTHS = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")


def enabled() -> bool:
    return bool(settings.GARDEN_KEY)


def _status(row) -> str:
    return getattr(row.status, "value", row.status)


# --------------------------------------------------------------------------- crematorio
def direct_tenant_id(db: Session) -> int | None:
    """Tenant interno de los memoriales vendidos por Vinzer. Sin él, None: nunca se toma a un
    crematorio real por el interno (aparecería sin haber aceptado)."""
    from app.services.memorial_signup import MEMORIAL_TENANT_SLUG
    row = db.query(models.Tenant.id).filter(models.Tenant.slug == MEMORIAL_TENANT_SLUG).first()
    return row[0] if row else None


def tenant_can(tenant) -> bool:
    """Puede aceptar: activo, no demo y con la característica del plan."""
    return bool(tenant and _status(tenant) == "active" and tenant.environment == "production"
                and tenant_has(tenant, FEATURE_KEY))


def tenant_shown(tenant) -> bool:
    """Participa hoy: tiene cartel y sus familias pueden sumarse."""
    return bool(tenant_can(tenant) and tenant.garden_accepted_at)


def _tenant(db: Session, tenant_id: int):
    t = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not t:
        raise HTTPException(404, "Empresa no encontrada")
    return t


def tenant_status(db: Session, tenant_id: int) -> dict:
    t = _tenant(db, tenant_id)
    direct = t.id == direct_tenant_id(db)
    shown = (db.query(func.count(mem.GardenPlace.id))
             .join(mem.Memorial, mem.Memorial.id == mem.GardenPlace.id_recuerdo)
             .filter(mem.Memorial.id_tenant == t.id, mem.GardenPlace.authorized.is_(True)).scalar())
    return {
        "enabled": enabled() and not direct,
        "in_plan": tenant_has(t, FEATURE_KEY),
        "available": tenant_can(t),
        "accepted": bool(t.garden_accepted_at),
        "accepted_at": t.garden_accepted_at,
        "families": int(shown or 0),
        "url": f"{settings.GARDEN_URL.rstrip('/')}/{t.slug}",
    }


def set_accepted(db: Session, tenant_id: int, accepted: bool) -> dict:
    t = _tenant(db, tenant_id)
    if accepted and not (enabled() and tenant_can(t)):
        raise HTTPException(403, "El Jardín Vinzer no está incluido en tu plan.")
    if accepted != bool(t.garden_accepted_at):
        t.garden_accepted_at = tz.get_now() if accepted else None
        db.commit()
        refresh_garden()
    return tenant_status(db, tenant_id)


# --------------------------------------------------------------------------- familia
def _keeps_place(m, direct_id: int | None) -> bool:
    """Un lugar ya creado vale aunque el crematorio se suspenda, baje de plan o retire su aceptación."""
    return bool(m.tenant and (m.id_tenant == direct_id or m.tenant.environment == "production"))


def _garden_key(db: Session, memorial, place) -> str | None:
    """Jardín que le toca, o None si no puede sumarse. Quien ya tiene lugar siempre puede volver a él."""
    direct_id = direct_tenant_id(db)
    if place is not None and _keeps_place(memorial, direct_id):
        return place.garden_key
    if memorial.id_tenant == direct_id:
        return GENERAL
    return f"t{memorial.id_tenant}" if tenant_shown(memorial.tenant) else None


def _place(db: Session, memorial):
    return db.query(mem.GardenPlace).filter(mem.GardenPlace.id_recuerdo == memorial.id).first()


def _publishable(memorial) -> bool:
    return not memorial.es_privado and memorial.status in VISIBLE_STATUS


def place_url(memorial) -> str:
    return f"{settings.GARDEN_URL.rstrip('/')}/?memorial={memorial.id_recuerdo}"


def visit_url(db: Session, memorial) -> str | None:
    """Enlace «Visitar en el Jardín Vinzer» del memorial público: solo si hoy se ve de verdad en el
    jardín (la familia lo activó y nadie lo ocultó)."""
    place = _place(db, memorial) if enabled() else None
    return place_url(memorial) if place and place_status(db, memorial, place) == "visible" else None


def family_status(db: Session, memorial) -> dict:
    from app.services import memorial_emails
    place = _place(db, memorial)
    key = _garden_key(db, memorial, place) if enabled() else None
    return {
        "available": key is not None,
        "authorized": bool(place and place.authorized),
        # Activado pero no visible: memorial privado o todavía pendiente
        "visible": bool(key and place and place.authorized and not place.hidden_at and _publishable(memorial)),
        "hidden": bool(place and place.hidden_at),
        "is_private": bool(memorial.es_privado),
        "pending": memorial.status == mem.MemorialStatus.pending,
        "digest": bool(place and place.digest),
        "digest_available": bool(key and memorial_emails.email_of(memorial) and memorial_emails.config(db)["digest"]["enabled"]),
        "url": place_url(memorial),
    }


def _last_plot(db: Session, key: str) -> int:
    """El mayor número y no la cantidad: el de un memorial borrado no se reutiliza."""
    return db.query(func.max(mem.GardenPlace.plot)).filter(mem.GardenPlace.garden_key == key).scalar() or 0


def _new_plot(db: Session, memorial, key: str) -> tuple[str, int]:
    """(espacio, número) de una parcela nueva. Requiere ADVISORY_LOCK. Un memorial de crematorio va a la
    entrada mientras quede sitio y su crematorio no llegue a su tope (cuentan retirados y ocultos)."""
    if key != GENERAL:
        last = _last_plot(db, FIRST)
        mine = (db.query(func.count(mem.GardenPlace.id))
                .join(mem.Memorial, mem.Memorial.id == mem.GardenPlace.id_recuerdo)
                .filter(mem.GardenPlace.garden_key == FIRST, mem.Memorial.id_tenant == memorial.id_tenant).scalar())
        if last < FIRST_TOTAL and mine < FIRST_PER_TENANT:
            return FIRST, last + 1
    return key, _last_plot(db, key) + 1


def assign_place(db: Session, memorial, key: str) -> None:
    """Lugar autorizado del memorial (crea la parcela si no tiene). No hace commit."""
    place = _place(db, memorial)
    if place is None:
        # Se libera al terminar la transacción
        db.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": ADVISORY_LOCK})
        place = _place(db, memorial)
    if place is None:
        space, plot = _new_plot(db, memorial, key)
        place = mem.GardenPlace(id_recuerdo=memorial.id, garden_key=space, plot=plot)
        db.add(place)
    if not place.authorized:
        place.authorized_at = tz.get_now()
    place.authorized = True


def authorize_new(db: Session, memorial) -> None:
    """Memorial recién creado en Vinzer con la casilla del jardín marcada (viene marcada). Si espera
    el pago, se verá en el jardín al activarse. No hace commit."""
    key = _garden_key(db, memorial, _place(db, memorial)) if enabled() else None
    if key:
        assign_place(db, memorial, key)


def set_authorized(db: Session, memorial, authorized: bool) -> dict:
    if authorized:
        key = _garden_key(db, memorial, _place(db, memorial)) if enabled() else None
        if key is None:
            raise HTTPException(409, "El Jardín Vinzer no está disponible para este memorial.")
        # Con el pago pendiente ya se puede elegir: se verá al activarse el memorial
        if memorial.es_privado:
            raise HTTPException(409, "Para aparecer en el jardín, el memorial debe ser público.")
        assign_place(db, memorial, key)
    else:
        place = _place(db, memorial)
        if place is not None:
            place.authorized = False
    db.commit()
    refresh_garden()
    return family_status(db, memorial)


# --------------------------------------------------------------------------- aviso al jardín
def _post_refresh() -> None:
    try:
        r = httpx.post(f"{settings.GARDEN_URL.rstrip('/')}/api/actualizar",
                       headers={"X-Garden-Key": settings.GARDEN_KEY}, timeout=8)
        r.raise_for_status()
    except httpx.HTTPError as e:
        logger.warning("Jardín: no se pudo avisar el cambio (se verá al vencer su caché): %s", e)


def refresh_garden() -> None:
    """Pide al jardín olvidar lo guardado, para que retirarse sea inmediato. Nunca frena a quien guarda."""
    if enabled():
        threading.Thread(target=_post_refresh, daemon=True).start()


# Datos del cartel, y lo que decide si participa: al cambiarlos por cualquier camino se avisa.
SPACE_FIELDS = ("name", "logo_url", "city", "region", "address", "phone", "social_media",
                "slug", "status", "environment", "subscription_plan_id")
_CHANGED = "garden_space_changed"


def _before_flush(session, flush_context, instances) -> None:
    for t in session.dirty:
        if isinstance(t, models.Tenant) and t.garden_accepted_at:
            state = inspect(t)
            if any(state.attrs[k].history.has_changes() for k in SPACE_FIELDS):
                session.info[_CHANGED] = True


def _after_commit(session) -> None:
    if session.info.pop(_CHANGED, None):
        refresh_garden()


def register() -> None:
    from app.database import SessionLocal
    if event.contains(SessionLocal, "before_flush", _before_flush):
        return
    event.listen(SessionLocal, "before_flush", _before_flush)
    event.listen(SessionLocal, "after_commit", _after_commit)
    event.listen(SessionLocal, "after_rollback", lambda session: session.info.pop(_CHANGED, None))


def group_in_garden(db: Session, memorial) -> bool:
    """¿Él o alguna mascota de su contrato tiene un lugar autorizado? (pueden mostrarse como familia)."""
    root = memorial.principal_id or memorial.id
    return bool(enabled() and db.query(mem.GardenPlace.id).join(mem.Memorial, mem.Memorial.id == mem.GardenPlace.id_recuerdo).filter(
        or_(mem.Memorial.id == root, mem.Memorial.principal_id == root), mem.GardenPlace.authorized.is_(True)).first())


def notify(memorial) -> None:
    """Cambió un memorial: solo se avisa si él o su familia están en el jardín."""
    if not enabled():
        return
    from sqlalchemy.orm import object_session
    db = object_session(memorial)
    if db is not None and group_in_garden(db, memorial):
        refresh_garden()


# --------------------------------------------------------------------------- aspecto según el plan
def _is_vinzer(plan) -> bool:
    return bool(plan and plan.kind == memorial_plans.KIND_VINZER)


def plan_key(plan) -> str:
    return plan.name_db if _is_vinzer(plan) else "partner"


def look_options(plan) -> dict:
    vinzer = _is_vinzer(plan)
    return {"trees": list(TREES if vinzer else PARTNER_TREES), "flowers": list(FLOWERS if vinzer else ())}


def allowed_look(plan, look: dict | None) -> dict:
    """Lo elegido que el plan actual incluye (si el plan bajó, el resto queda guardado sin verse)."""
    options = look_options(plan)
    return {k: v for k, v in (look or {}).items() if k in LOOK_OPTION and v in options[LOOK_OPTION[k]]}


# --------------------------------------------------------------------------- lectura del jardín
def iso(value: datetime | None) -> str | None:
    return tz.to_santiago(value).isoformat(timespec="seconds") if value else None


def date_label(value: date | datetime | None, precision: str | None) -> str | None:
    """«2015», «mar 2015» o «12 mar 2015» según lo que se sabe de la fecha."""
    if not value:
        return None
    if precision == "year":
        return str(value.year)
    label = f"{MONTHS[value.month - 1]} {value.year}"
    return label if precision == "month" else f"{value.day} {label}"


def _photos(db: Session, m) -> list[str]:
    """Foto principal primero (retrato IA si la familia lo eligió), sin repetir."""
    pet = m.pet
    first = memorial_keepsakes.ai_portrait(db, m) if memorial_keepsakes.portrait_is_main(m) else None
    own = [m.main_image_url, *(m.lista_imagenes or [])]
    if not any(own) and pet:
        own = [pet.image_url]
    urls = [normalize_image_url(u) for u in [first, *own] if isinstance(u, str) and u]
    return [u for u in dict.fromkeys(urls) if u and u.startswith("https://")]


def identity(m, place, plan) -> dict:
    """Quién es y dónde está. `origin_id` = su crematorio, solo en la entrada (en su jardín ya se sabe)."""
    pet, key = m.pet, place.garden_key
    return {
        "id": str(m.id_recuerdo), "pet_name": pet.name,
        "birth_label": date_label(pet.birth_date, pet.birth_date_precision),
        "death_label": date_label(pet.death_date, pet.death_date_precision),
        "plan": plan_key(plan),
        "plot": {"space_id": key if key in (GENERAL, FIRST) else m.tenant.slug, "number": place.plot,
                 "origin_id": m.tenant.slug if key == FIRST else None},
    }


def _families(db: Session, rows: list) -> dict[int, dict]:
    """{memorial: {name, members, claro}} de las mascotas del mismo contrato que se ven hoy. `rows` = las
    visibles; la principal va primero, y si no se ve no se menciona. Varias a la vista: solo si la familia las
    enlazó. Una sola: el nombre si la familia confirmó que se vea, y el código del claro si están enlazadas
    (el enlace que compartió lleva a ella)."""
    from app.services import memorial_contracts
    groups: dict[int, list] = {}
    for m, _ in rows:
        groups.setdefault(m.principal_id or m.id, []).append(m)
    groups = {root: sorted(pets, key=lambda m: (m.id != root, m.id)) for root, pets in groups.items()}
    heads = {pets[0].id: pets[0] for root, pets in groups.items() if pets[0].id == root}
    missing = groups.keys() - heads.keys()
    if missing:
        heads.update({p.id: p for p in db.query(mem.Memorial).options(joinedload(mem.Memorial.memorial_plan))
                      .filter(mem.Memorial.id.in_(missing))})
    out = {}
    for root, pets in groups.items():
        head = heads[root]
        linked, alone = memorial_contracts.is_linked(head), len(pets) == 1
        code = memorial_contracts.family_code(head) if linked else None
        name = memorial_contracts.garden_family_name(head, alone)
        if (code or name) if alone else linked:
            family = {"name": name,
                      "members": [str(m.id_recuerdo) for m in pets], "claro": code}
            out.update({m.id: family for m in pets})
    return out


def _family_of(db: Session, m) -> dict | None:
    from app.services import memorial_contracts
    if not m.principal_id and not memorial_contracts.is_linked(m) and not memorial_contracts.family_name(m):
        return None
    root = m.principal_id or m.id
    direct_id = direct_tenant_id(db)
    rows = _query(db).filter(or_(mem.Memorial.id == root, mem.Memorial.principal_id == root)).all()
    return _families(db, [(x, place) for x, place in rows if _shown(x, direct_id)]).get(m.id)


def family_garden_url(db: Session, group: list) -> str | None:
    """Enlace al claro familiar; None si no hay o si se ven menos de dos. `group` = el contrato, el
    principal primero. Requiere bypass de RLS."""
    from app.services import memorial_contracts
    code = memorial_contracts.family_code(group[0])
    if not (enabled() and code and memorial_contracts.is_linked(group[0])):
        return None
    direct_id = direct_tenant_id(db)
    rows = _query(db).filter(mem.Memorial.id.in_([m.id for m in group])).all()
    seen = sum(_shown(m, direct_id) for m, _ in rows)
    return f"{settings.GARDEN_URL.rstrip('/')}/familia/{code}" if seen > 1 else None


def _base(db: Session, m, place, plan, gifts: dict | None, candles: dict | None, family: dict | None) -> dict:
    from app.services import garden_candles
    from app.services.memorial_notifications import slugify
    features = memorial_plans.features_of(plan)
    melody = memorial_melodies.resolve(db, m.diseno) if _is_vinzer(plan) else None
    pet, tenant = m.pet, m.tenant
    photos = _photos(db, m)
    return {
        **identity(m, place, plan),
        "species": pet.species,
        "message": m.msg_despedida,
        "photo_url": photos[0] if photos else None,
        "memorial_path": f"/{tenant.slug}/{slugify(pet.name)}-{m.short_code}",
        # Lo editable en Admin → Memoriales → Planes y precios manda sobre lo que el jardín asuma del plan
        "services": {"timeline": bool(features["timeline"]),
                     "media": bool(features["max_videos"] or features["max_voice"])},
        "look": allowed_look(plan, place.look),
        "melody_url": melody["url"] if melody and melody["activa"] else None,
        **(gifts or {"gift_total": 0, "gifts": []}),
        "candles": candles or garden_candles.NONE,
        "family": family,
    }


def _shown(m, direct_id: int | None) -> bool:
    return bool(m.pet and _publishable(m) and _keeps_place(m, direct_id))


def in_space(db: Session, space: str):
    """Condición (lugar + memorial) para «general», «primeros» o el slug de un crematorio: en este
    caso, su jardín más los suyos que están en la entrada."""
    if space in (GENERAL, FIRST):
        return mem.GardenPlace.garden_key == space
    row = db.query(models.Tenant.id).filter(models.Tenant.slug == space).first()
    if not row:
        return false()
    return or_(mem.GardenPlace.garden_key == f"t{row[0]}",
               and_(mem.GardenPlace.garden_key == FIRST, mem.Memorial.id_tenant == row[0]))


def place_status(db: Session, m, place) -> str:
    if not place.authorized:
        return "withdrawn"
    if not _shown(m, direct_tenant_id(db)):
        return "unavailable"
    return "hidden" if place.hidden_at else "visible"


def places(db: Session):
    """Todos los lugares con su memorial, se vean o no. Requiere bypass de RLS."""
    return (db.query(mem.Memorial, mem.GardenPlace)
            .join(mem.GardenPlace, mem.GardenPlace.id_recuerdo == mem.Memorial.id)
            .options(joinedload(mem.Memorial.pet), joinedload(mem.Memorial.memorial_plan),
                     joinedload(mem.Memorial.tenant).joinedload(models.Tenant.subscription_plan)))


def _query(db: Session):
    return places(db).filter(mem.GardenPlace.authorized.is_(True), mem.GardenPlace.hidden_at.is_(None),
                             mem.Memorial.es_privado.isnot(True), mem.Memorial.status.in_(VISIBLE_STATUS))


def _space(t, lake: str | None) -> dict:
    """Jardín de un crematorio y los datos de su cartel. Lo que falta va en None y no se muestra.
    `lake` = ya no participa: solo ubica a sus mascotas, con el nombre de un lago y sin decir quién era.
    `weather_city` es para el clima y la zona del paseo; nunca se muestra."""
    base = {"id": t.slug, "slug": t.slug, "participating": lake is None, "weather_city": t.city}
    if lake:
        return {**base, "name": garden_lakes.display_name(lake),
                **dict.fromkeys(("city", "logo_url", "region", "address", "whatsapp", "instagram", "website"))}
    return {**base, "name": t.name, "city": t.city, "logo_url": normalize_image_url(t.logo_url) if t.logo_url else None,
            "region": (t.region or "").strip() or None, "address": (t.address or "").strip() or None,
            "whatsapp": public_whatsapp(t),
            "instagram": social(t, "instagram"), "website": social(t, "website")}


def public_garden(db: Session) -> dict:
    """Mascotas visibles, y los crematorios que participan o que ya no, pero tienen mascotas a la vista. Cruza crematorios: bypass solo durante la lectura."""
    from app.services import garden_candles, garden_gifts
    apply_bypass_rls(db)
    try:
        direct_id = direct_tenant_id(db)
        tenants = (db.query(models.Tenant).options(joinedload(models.Tenant.subscription_plan))
                   .filter(models.Tenant.garden_accepted_at.isnot(None), models.Tenant.id != direct_id)
                   .order_by(models.Tenant.id).all())
        rows = _query(db).order_by(mem.GardenPlace.garden_key, mem.GardenPlace.plot).all()
        rows = [(m, place) for m, place in rows if _shown(m, direct_id)]
        listed = {t.id: t for t in tenants if tenant_shown(t)}
        listed.update({m.id_tenant: m.tenant for m, _ in rows if m.id_tenant != direct_id})
        gone = [t for t in listed.values() if not tenant_shown(t)]
        lakes = {t.id: t.garden_lake for t in gone}
        if not all(lakes.values()):
            lakes = garden_lakes.assign(list(lakes))
        spaces = [_space(t, lakes.get(tid)) for tid, t in sorted(listed.items())]
        ids = [m.id for m, _ in rows]
        gifts, candles = garden_gifts.recent_by_memorial(db, ids), garden_candles.by_memorial(db, ids)
        families = _families(db, rows)
        memorials = [_base(db, m, place, memorial_plans.plan_of(db, m), gifts.get(m.id), candles.get(m.id), families.get(m.id))
                     for m, place in rows]
        return {"spaces": spaces, "memorials": memorials}
    finally:
        clear_rls(db)


def visible_or_404(db: Session, recuerdo_uuid):
    """(memorial, lugar) si aparece en el jardín; si no, 404 sin decir por qué. Requiere bypass de RLS."""
    row = _query(db).filter(mem.Memorial.id_recuerdo == recuerdo_uuid).first()
    if not row or not _shown(row[0], direct_tenant_id(db)):
        raise HTTPException(404, "Memorial no disponible")
    return row[0], row[1]


def public_memorial(db: Session, recuerdo_uuid) -> dict:
    """Ficha completa; 404 si no debe aparecer."""
    from app.services import garden_candles, garden_gifts
    apply_bypass_rls(db)
    try:
        m, place = visible_or_404(db, recuerdo_uuid)
        plan = memorial_plans.plan_of(db, m)
        f = memorial_plans.features_of(plan)
        photos = _photos(db, m)[:max(1, f["max_images"])]
        tributes = (db.query(mem.Dedication)
                    .filter(mem.Dedication.id_recuerdo == m.id, mem.Dedication.estado == mem.DedicationStatus.aprobado)
                    .order_by(mem.Dedication.fecha.desc(), mem.Dedication.id_dedicatoria.desc())
                    .limit(f["max_dedications"]).all())
        timeline = memorial_timeline.public_list(db, m)
        videos, voices = memorial_media.public_lists(db, m)
        if memorial_expiry.is_expired(m):  # mismo recorte que la página del memorial
            photos = photos[:f["expired_images"]]
            tributes = tributes[:f["expired_dedications"]]
            timeline = timeline[:memorial_timeline.EXPIRED_MOMENTS]
            videos, voices = [], []
        return {
            **_base(db, m, place, plan, garden_gifts.recent_by_memorial(db, [m.id], limit=None).get(m.id),
                    garden_candles.by_memorial(db, [m.id]).get(m.id), _family_of(db, m)),
            "gift_texts_open": garden_gifts.auto_publish(m),
            "photos": photos,
            "tributes": [{"author": d.mensajero, "text": d.mensaje} for d in tributes],
            "timeline": [{"date": date_label(date.fromisoformat(t["fecha"]), "day") if t["fecha"] else None,
                          "title": t["titulo"], "text": t["texto"], "image_url": t["image_url"]} for t in timeline],
            "video_url": videos[0]["url"] if videos else None,
            "voice_url": voices[0]["url"] if voices else None,
        }
    finally:
        clear_rls(db)
