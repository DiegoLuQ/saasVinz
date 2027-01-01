"""Contrato de un memorial de Vinzer: qué se cobra, cupos fundadores, vigencia y renovación.

Única fuente de precios para la compra, la mejora y la renovación, venga el pago de Mercado Pago
(memorial_payments) o lo confirme el SuperAdmin (WhatsApp). Reglas (decisión 2026-12-31):

- La primera compra cubre 2 años; después se renueva cada 2 años al `renewal_price` congelado.
- Precio fundador para los primeros `limit` (100) memoriales PAGADOS, sin fecha de término. Al abrir el
  pago en línea el cupo se reserva 1 hora; se usa al confirmarse el pago y nunca se reabre.
- El fundador lo es para siempre: al mejorar paga la diferencia entre precios fundador. La renovación
  es igual para todos.
- Mejorar mantiene la fecha de renovación. Quien compró antes sin vencimiento lo conserva.
- Al vencer hay 90 días de gracia con todo visible; después queda la vista reducida (memorial_expiry).
  Nunca se borra nada. Renovar en la gracia suma desde la fecha original; después, desde hoy.
- Un contrato cubre `max_pets` mascotas: cada una tiene su memorial, unido al principal por
  `principal_id`. Plan y vigencia viven en el principal y se copian a los demás (`sync_group`).
"""
from __future__ import annotations

import re
import secrets
import string
import unicodedata
import uuid
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, or_, text
from sqlalchemy.orm import Session

from app.api.internal.memorials import models as mem
from app.services import memorial_plans as plans
from app.utils import tz
from app.utils.sanitize import sanitize_text

GRACE_DAYS = 90
RENEW_WINDOW_DAYS = 90  # se puede renovar desde 90 días antes
HOLD_MINUTES = 60       # validez del enlace de pago con precio fundador
HOLD_MARGIN_MINUTES = 15  # pago empezado en el último minuto
PENDING_HOLD_DAYS = 35  # pago «en proceso» en Mercado Pago
DEFAULT_LIMIT = 100
LOCK_ID = 815008


def _naive(dt: datetime | None) -> datetime | None:
    return dt.replace(tzinfo=None) if dt is not None and dt.tzinfo else dt


def _status(memorial) -> str:
    return getattr(memorial.status, "value", memorial.status)


# ----------------------------- cupos fundadores -----------------------------

def campaign(db: Session) -> dict:
    """{enabled, limit, used, held, remaining, available}. `held` = reservas de pagos abiertos."""
    from app.api.internal.admin.models import SaaSConfig
    row = db.query(SaaSConfig.memorial_founders).first()
    cfg = row[0] if row and isinstance(row[0], dict) else {}
    limit = int(cfg.get("limit", DEFAULT_LIMIT))
    enabled = bool(cfg.get("enabled", True))
    used, taken = _taken(db)
    return {"enabled": enabled, "limit": limit, "used": used, "held": taken - used,
            "remaining": max(0, limit - used), "available": enabled and taken < limit}


def _taken(db: Session) -> tuple[int, int]:
    """(usados, usados + reservas vigentes)."""
    S = mem.FounderSlot
    used, taken = db.query(func.count(S.used_at), func.count(S.id)).filter(
        or_(S.used_at.isnot(None), S.reserved_until > tz.get_now())).one()
    return int(used), int(taken)


def _slot(db: Session, memorial) -> mem.FounderSlot | None:
    return db.query(mem.FounderSlot).filter(mem.FounderSlot.id_recuerdo == memorial.id).first()


def _lock(db: Session, memorial) -> None:
    """De a uno: dos familias no pueden tomar el mismo último cupo. Se suelta con el commit.
    Siempre primero el memorial y después el candado de cupos (evita bloqueos cruzados)."""
    db.execute(text("SELECT id FROM rec_recuerdos WHERE id = :id FOR UPDATE"), {"id": memorial.id})
    db.execute(text("SELECT pg_advisory_xact_lock(:id)"), {"id": LOCK_ID})


def founder_open(db: Session, memorial=None) -> bool:
    """¿Se ofrece el precio fundador? Un memorial con su cupo reservado lo mantiene."""
    slot = _slot(db, memorial) if memorial is not None and memorial.id else None
    if slot is not None and (slot.used_at or (slot.reserved_until and slot.reserved_until > tz.get_now())):
        return True
    return campaign(db)["available"]


def reserve(db: Session, memorial, plan_key: str) -> datetime | None:
    """Aparta el cupo mientras la familia paga. None = ya no quedan. Hace commit."""
    _lock(db, memorial)
    if not founder_open(db, memorial):
        db.commit()
        return None
    until = tz.get_now() + timedelta(minutes=HOLD_MINUTES + HOLD_MARGIN_MINUTES)
    slot = _slot(db, memorial)
    if slot is None:
        slot = mem.FounderSlot(id_recuerdo=memorial.id, plan_key=plan_key)
        db.add(slot)
    slot.plan_key = plan_key
    # No acortar la reserva de un pago que Mercado Pago todavía está confirmando
    slot.reserved_until = max(until, slot.reserved_until) if slot.reserved_until else until
    db.commit()
    return until


def hold_pending(db: Session, memorial_id: int | None) -> None:
    """El pago quedó «en proceso»: el cupo espera la respuesta."""
    _set_hold(db, memorial_id, tz.get_now() + timedelta(days=PENDING_HOLD_DAYS))


def hold_link(db: Session, memorial_id: int | None, created_at: datetime) -> None:
    """Pago rechazado: el cupo dura lo que le queda al enlace, para reintentar."""
    _set_hold(db, memorial_id, created_at + timedelta(minutes=HOLD_MINUTES + HOLD_MARGIN_MINUTES))


def _set_hold(db: Session, memorial_id: int | None, until: datetime) -> None:
    if memorial_id:
        db.query(mem.FounderSlot).filter(
            mem.FounderSlot.id_recuerdo == memorial_id, mem.FounderSlot.used_at.is_(None),
        ).update({"reserved_until": until}, synchronize_session=False)


def _claim(db: Session, memorial, plan_key: str) -> bool:
    """Usa un cupo para un memorial pagado. False = no quedan."""
    _lock(db, memorial)
    slot = _slot(db, memorial)
    if slot is not None and slot.used_at is not None:
        return True
    if not founder_open(db, memorial):
        return False
    if slot is None:
        slot = mem.FounderSlot(id_recuerdo=memorial.id, plan_key=plan_key)
        db.add(slot)
    slot.plan_key, slot.used_at, slot.reserved_until = plan_key, tz.get_now(), None
    db.flush()
    return True


# ----------------------------- grupo de mascotas -----------------------------

def principal_of(db: Session, memorial):
    """El memorial que tiene el contrato (él mismo si no está unido a otro)."""
    return (db.get(mem.Memorial, memorial.principal_id) if memorial.principal_id else None) or memorial


def companions(db: Session, principal) -> list:
    return db.query(mem.Memorial).filter(mem.Memorial.principal_id == principal.id).order_by(mem.Memorial.id).all()


SHOW_GROUP_KEY = "mostrar_companeros"  # diseno del principal: enlazar las mascotas en sus páginas públicas
FAMILY_NAME_KEY = "nombre_familia"     # diseno del principal: «Gómez» (se muestra «Familia Gómez»)
# diseno del principal: la familia aceptó (True) o no (False) que su nombre se vea en el jardín aunque haya una
# sola mascota. Sin la clave = lo escribió con el texto anterior, que no lo decía: se le pregunta.
FAMILY_PUBLIC_KEY = "nombre_familia_publico"
FAMILY_CODE_KEY = "codigo_familia"     # diseno del principal: enlace de su claro en el jardín; no cambia nunca
GROUP_KEYS = (SHOW_GROUP_KEY, FAMILY_NAME_KEY, FAMILY_PUBLIC_KEY, FAMILY_CODE_KEY)  # solo se guardan con update_group, nunca con el resto del diseño
MAX_FAMILY_NAME = 40
_FAMILY_PREFIX = re.compile(r"^(?:(?:familia|family)(?:[\s:–-]+|$))+", re.IGNORECASE)


def group_of(db: Session, memorial) -> list:
    """Todos los memoriales del contrato, el principal primero."""
    p = principal_of(db, memorial)
    return [p, *companions(db, p)]


def _as_group(db: Session, memorial, build):
    """Lee el grupo completo: el principal puede ser de un crematorio y las demás mascotas de Vinzer (RLS)."""
    from app.core.tenant_context import apply_bypass_rls, apply_tenant_rls
    apply_bypass_rls(db)
    try:
        return build(group_of(db, memorial))
    finally:
        apply_tenant_rls(db, memorial.id_tenant)


def _image(m) -> str | None:
    from app.utils.r2 import normalize_image_url
    return normalize_image_url(m.main_image_url or (m.pet.image_url if m.pet else None))


def pets_of(db: Session, memorial) -> list[dict]:
    """Mascotas del contrato para cambiar de una a otra en la gestión."""
    return _as_group(db, memorial, lambda group: [
        {"uuid": str(m.id_recuerdo), "name": m.pet.name if m.pet else "—", "image": _image(m), "current": m.id == memorial.id}
        for m in group])


def public_family(db: Session, memorial) -> tuple[list[dict], str | None]:
    """(compañeros, «Familia Gómez») para la página pública, si la familia lo eligió. Sin contrato
    compartido no consulta nada."""
    from app.services.memorial_notifications import build_memorial_urls
    if not memorial.principal_id and not (memorial.diseno or {}).get(SHOW_GROUP_KEY):
        return [], None

    def build(group):
        if not is_linked(group[0]):
            return [], None
        others = [{"name": m.pet.name, "image": _image(m), "url": build_memorial_urls(m, m.tenant)["public_url"]}
                for m in group if m.id != memorial.id and m.pet and m.tenant and not m.es_privado
                and _status(m) in ("active", "expired")]
        return others, family_name(group[0]) if others else None
    return _as_group(db, memorial, build)


def is_linked(principal) -> bool:
    return bool((principal.diseno or {}).get(SHOW_GROUP_KEY))


def family_name(principal) -> str | None:
    """«Familia Gómez», si la familia lo escribió (en cualquier plan)."""
    name = (principal.diseno or {}).get(FAMILY_NAME_KEY)
    return f"Familia {name}" if name else None


def family_name_public(principal) -> bool | None:
    """True aceptó, False no quiso, None falta preguntarle (o no hay nombre)."""
    diseno = principal.diseno or {}
    value = diseno.get(FAMILY_PUBLIC_KEY)
    return value if diseno.get(FAMILY_NAME_KEY) and isinstance(value, bool) else None


def garden_family_name(principal, alone: bool) -> str | None:
    """Nombre para el jardín. Con una sola a la vista exige su confirmación; con varias enlazadas basta
    con que no lo haya rechazado (el texto de siempre ya lo decía)."""
    public = family_name_public(principal)
    return family_name(principal) if public or (public is None and not alone) else None


def clean_family_name(value) -> str:
    """Lo que va después de «Familia», en una línea. Es público: lo escribe la familia para eso y nunca
    se toma del nombre del cliente."""
    text_ = unicodedata.normalize("NFC", value) if isinstance(value, str) else ""
    text_ = " ".join(sanitize_text(text_, max_length=1000).split())
    text_ = "".join(c for c in text_ if c.isprintable())  # sin caracteres invisibles
    text_ = _FAMILY_PREFIX.sub("", text_).strip()
    if len(text_) > MAX_FAMILY_NAME:
        raise HTTPException(400, f"Nombre de la familia: máximo {MAX_FAMILY_NAME} caracteres.")
    return text_


def family_code(principal) -> str | None:
    """Código del claro familiar. Lo conserva aunque venza, baje de plan o deje de enlazar."""
    return (principal.diseno or {}).get(FAMILY_CODE_KEY)


def lock_design(db: Session, principal) -> None:
    """Lee el diseño recién guardado y lo bloquea hasta el commit: dos cambios a la vez no se pisan."""
    db.flush()
    db.refresh(principal, attribute_names=["diseno"], with_for_update=True)


def ensure_family_code(db: Session, principal) -> bool:
    """Crea el código del claro, una sola vez, si su plan lo incluye y hay dos o más mascotas enlazadas.
    True = se creó. No hace commit."""
    if family_code(principal) or not is_linked(principal):
        return False
    if not plans.has_family_garden(plans.plan_of(db, principal)) or not companions(db, principal):
        return False
    lock_design(db, principal)
    if family_code(principal) or not is_linked(principal):
        return False
    code = "".join(secrets.choice(string.ascii_lowercase + string.digits) for _ in range(10))
    principal.diseno = {**principal.diseno, FAMILY_CODE_KEY: code}
    db.flush()
    return True


def update_group(db: Session, memorial, *, show: bool | None = None, name: str | None = None,
                 name_public: bool | None = None) -> None:
    """Enlace y nombre de la familia; solo cambia lo que venga. Siempre se guarda en el principal.
    Un nombre nuevo sin `name_public` (página abierta desde antes) queda por confirmar."""
    p = principal_of(db, memorial)
    lock_design(db, p)
    diseno = dict(p.diseno or {})
    if show is not None:
        diseno[SHOW_GROUP_KEY] = show
    if name is not None:
        name = clean_family_name(name)
        diseno.pop(FAMILY_NAME_KEY, None)
        diseno.pop(FAMILY_PUBLIC_KEY, None)
        if name:
            diseno[FAMILY_NAME_KEY] = name
    if name_public is not None and diseno.get(FAMILY_NAME_KEY):
        diseno[FAMILY_PUBLIC_KEY] = name_public
    p.diseno = diseno
    ensure_family_code(db, p)
    db.commit()


def _max_pets(db: Session, principal) -> int:
    return plans.features_of(plans.plan_of(db, principal))["max_pets"]


def pets_left(db: Session, principal) -> int:
    return max(0, _max_pets(db, principal) - 1 - len(companions(db, principal)))


def can_add_pet(db: Session, principal) -> bool:
    until = _naive(principal.valid_until)
    return (_is_paid(principal) and _status(principal) == "active" and (until is None or until > datetime.now())
            and pets_left(db, principal) > 0)


def check_can_add_pet(db: Session, principal, *, lock: bool = False) -> None:
    if lock:  # dos envíos a la vez no pueden pasar el máximo
        _lock(db, principal)
        db.refresh(principal)
    if can_add_pet(db, principal):
        return
    n = _max_pets(db, principal)
    if _is_paid(principal) and 1 + len(companions(db, principal)) >= n:
        raise HTTPException(409, f"Tu plan incluye {n} mascota{'s' if n > 1 else ''} y ya las tiene.")
    raise HTTPException(409, "Para agregar otra mascota, el memorial debe estar pagado y vigente.")


def join(db: Session, companion, principal) -> None:
    """Une un memorial recién creado al contrato: mismo plan, vigencia y PIN. No hace commit."""
    companion.principal_id = principal.id
    companion.access_key = principal.access_key
    companion.status = mem.MemorialStatus.active
    db.flush()
    sync_group(db, principal)


def promote_before_delete(db: Session, memorial) -> None:
    """Se va a borrar el principal: otra mascota del contrato toma su lugar (precio, vigencia y cupo)."""
    others = companions(db, memorial) if not memorial.principal_id else []
    if not others:
        return
    heir = others[0]
    for k in ("plan_id", "plan", "plan_price", "plan_currency", "plan_billing", "renewal_price", "is_founder",
              "valid_until", "expiry_notice_for"):
        setattr(heir, k, getattr(memorial, k))
    heir.principal_id = None
    heir.diseno = {**(heir.diseno or {}), **{k: v for k, v in (memorial.diseno or {}).items() if k in GROUP_KEYS}}
    for m in others[1:]:
        m.principal_id = heir.id
    db.query(mem.FounderSlot).filter(mem.FounderSlot.id_recuerdo == memorial.id).update(
        {"id_recuerdo": heir.id}, synchronize_session=False)
    db.flush()


def sync_group(db: Session, principal) -> None:
    """Copia plan y vigencia del principal a las demás mascotas del contrato. No hace commit."""
    status = _status(principal)
    for m in companions(db, principal):
        m.plan_id, m.memorial_plan, m.plan = principal.plan_id, principal.memorial_plan, principal.plan
        m.plan_currency, m.plan_billing = principal.plan_currency, principal.plan_billing
        m.plan_price, m.renewal_price, m.is_founder = 0, None, False  # lo paga el principal
        m.valid_until = principal.valid_until
        if status == "active" and _status(m) in ("pending", "expired"):
            m.status = mem.MemorialStatus.active
    ensure_family_code(db, principal)  # agregó una mascota o subió de plan con las suyas ya enlazadas


# ----------------------------- precios -----------------------------

def _is_paid(memorial) -> bool:
    return memorial.plan_billing in plans.PAID_BILLINGS and _status(memorial) != "pending"


def keeps_forever(memorial) -> bool:
    """Contratado sin vencimiento antes de las renovaciones."""
    return memorial.plan_billing == plans.BILLING_ONE_TIME


def _ordered(memorial, target) -> bool:
    return _status(memorial) == "pending" and memorial.plan == target.name_db and memorial.plan_price is not None


def price_for(db: Session, memorial, target) -> dict:
    """Lo que paga hoy esta familia por `target`: {amount, normal, credit, founder}. `memorial` = el principal."""
    normal = plans.effective_price(target)
    if _ordered(memorial, target):  # pendiente: el precio normal queda congelado al pedirlo
        normal = float(memorial.plan_price)
        if keeps_forever(memorial):  # pedido antes de las renovaciones: se respeta lo ofrecido
            return {"amount": normal, "normal": normal, "credit": 0.0, "founder": False}
    credit = plans.paid_credit(memorial, target.currency)
    founder = bool(memorial.is_founder) if _is_paid(memorial) else founder_open(db, memorial)
    founder = founder and target.founder_price is not None
    price = float(target.founder_price) if founder else normal
    return {"amount": max(0.0, price - credit), "normal": normal, "credit": credit, "founder": founder}


def public_price(plan: dict, camp: dict) -> dict:
    """Aplica la campaña a un plan ya serializado (portada y formulario): normal tachado y fundador."""
    founder = plan.get("founder_price")
    price = plan["normal_price"] = plan["final_price"]
    if camp["available"] and founder is not None and founder < plan["price"]:
        plan["original_price"], price = plan["price"], founder
        plan["discount_percent"] = round((1 - founder / plan["price"]) * 100)
        plan["discount_label"] = "Precio fundador"
    plan["price"] = plan["final_price"] = price
    plan["founder"] = {k: camp[k] for k in ("available", "remaining", "limit")}
    return plan


# ----------------------------- compra y mejora -----------------------------

def confirm_purchase(db: Session, memorial, target, *, amount: float | None = None,
                     founder: bool | None = None) -> dict | None:
    """Pago confirmado de una compra o mejora: cupo, plan, precio y vigencia. No hace commit.
    `amount` 0 = regalo del SuperAdmin: conserva lo pagado, la vigencia y el precio de renovación.
    `founder`: True exige cupo (None si ya no quedan), False no lo usa, None = el que corresponda.
    Devuelve {charge, founder}."""
    forever, ordered = keeps_forever(memorial), _ordered(memorial, target)
    paid_before = _is_paid(memorial)
    quote = price_for(db, memorial, target)
    wants = quote["founder"] if founder is None else founder
    if wants and not paid_before:
        if not _claim(db, memorial, target.name_db):
            if founder:
                return None
            wants, quote = False, {**quote, "amount": quote["normal"], "founder": False}
    charge = quote["amount"] if amount is None else float(amount)
    until, renewal = memorial.valid_until, memorial.renewal_price
    plans.assign(memorial, target, start_period=True)
    memorial.plan_price = quote["credit"] + charge  # lo realmente pagado
    gift = paid_before and charge == 0 and renewal is not None
    if ordered or gift:  # la que se le informó al pedirlo; una mejora regalada tampoco la sube
        memorial.renewal_price = renewal
    memorial.is_founder = bool(memorial.is_founder or wants)
    if forever and (paid_before or ordered):
        memorial.plan_billing, memorial.renewal_price, memorial.valid_until = plans.BILLING_ONE_TIME, None, None
    elif paid_before and until is not None:
        memorial.valid_until = until  # mejorar no mueve la fecha de renovación
    memorial.status = mem.MemorialStatus.active
    memorial.expiry_notice_for = None if memorial.valid_until != until else memorial.expiry_notice_for
    sync_group(db, memorial)
    return {"charge": charge, "founder": wants}


# ----------------------------- renovación -----------------------------

def grace_until(memorial) -> datetime | None:
    if memorial.plan_billing != plans.BILLING_BIENNIAL or memorial.valid_until is None:
        return None
    return _naive(memorial.valid_until) + timedelta(days=GRACE_DAYS)


def renewal_open(memorial, now: datetime | None = None) -> bool:
    """Se renueva desde 90 días antes del vencimiento y en cualquier momento después."""
    until = _naive(memorial.valid_until)
    return (memorial.plan_billing == plans.BILLING_BIENNIAL and until is not None and not memorial.principal_id
            and _status(memorial) in ("active", "expired")
            and until - timedelta(days=RENEW_WINDOW_DAYS) <= (now or datetime.now()))


def renew(db: Session, memorial) -> datetime:
    """+2 años: desde la fecha original si está vigente o en gracia; si no, desde hoy. No hace commit."""
    now = datetime.now()
    grace = grace_until(memorial)
    base = _naive(memorial.valid_until) if grace and now <= grace else now
    memorial.valid_until = plans.add_years(base, plans.BIENNIAL_YEARS)
    memorial.status = mem.MemorialStatus.active
    memorial.expiry_notice_for = None
    sync_group(db, memorial)
    return memorial.valid_until


# ----------------------------- historial -----------------------------

def record_manual(db: Session, memorial, *, kind: str, amount: float, founder: bool = False,
                  from_plan: str | None = None, method: str = "manual") -> mem.MemorialPayment | None:
    """Pago confirmado a mano por el SuperAdmin (WhatsApp, transferencia): queda en el mismo historial."""
    amount = int(round(amount or 0))
    if amount <= 0:
        return None
    plan, now = plans.plan_of(db, memorial), tz.get_now()
    row = mem.MemorialPayment(
        id=uuid.uuid4(), id_recuerdo=memorial.id, kind=kind, plan_key=memorial.plan or "",
        plan_name=plan.name if plan else (memorial.plan or "—"), from_plan=from_plan,
        pet_name=memorial.pet.name if memorial.pet else "—", amount=amount, currency=memorial.plan_currency or "CLP",
        status="approved", method=method, founder=founder, valid_until=memorial.valid_until,
        created_at=now, paid_at=now, applied_at=now,
    )
    db.add(row)
    return row


def next_pet_offer(db: Session, principal, better: list) -> dict | None:
    """Sin espacio para otra mascota: el plan más cercano que la incluye y lo que pagaría hoy la familia.
    El tope es el de cada plan (Recuerdo 1, Eterno 2, Infinito 3); no se venden mascotas sueltas."""
    until = grace_until(principal)
    if _status(principal) == "pending" or pets_left(db, principal) > 0 or (until and until < datetime.now()):
        return None
    n = 1 + len(companions(db, principal))
    plan = next((x for x in better if plans.features_of(x)["max_pets"] > n), None)
    if plan is None:
        return None
    return {"plan": plan.name_db, "name": plan.name, "max_pets": plans.features_of(plan)["max_pets"],
            "amount": price_for(db, principal, plan)["amount"], "currency": plan.currency}


def family_info(db: Session, memorial) -> dict:
    """Contrato para la gestión de la familia: vigencia, renovación y precio de cada mejora."""
    from app.services import garden
    p = principal_of(db, memorial)
    until, grace = _naive(p.valid_until), grace_until(p)
    current = plans.plan_of(db, p)
    rows = plans.vinzer_plans(db)
    rank = next((i for i, x in enumerate(rows) if current is not None and x.id == current.id), -1)
    return {
        "is_companion": bool(memorial.principal_id), "is_founder": bool(p.is_founder),
        "forever": keeps_forever(p) or until is None, "renewal_price": p.renewal_price,
        "valid_until": until, "grace_until": grace,
        "in_grace": bool(until and grace and until < datetime.now() <= grace),
        "can_renew": renewal_open(p),
        "max_pets": plans.features_of(current)["max_pets"], "pets": pets_of(db, memorial),
        "can_add_pet": can_add_pet(db, p), "next_pet": next_pet_offer(db, p, rows[rank + 1:]),
        "show_group": is_linked(p),
        "family_name": (p.diseno or {}).get(FAMILY_NAME_KEY) or "",
        "family_name_public": family_name_public(p),  # null con nombre = falta su confirmación
        # El nombre se puede buscar en el jardín (también si bajó de plan: conserva su claro)
        "family_searchable": bool(family_code(p)) or plans.has_family_garden(current),
        "family_garden_url": _as_group(db, memorial, lambda group: garden.family_garden_url(db, group)),
        "offers": {x.name_db: {**price_for(db, p, x), "renewal_price": None if keeps_forever(p) and _is_paid(p) else x.renewal_price}
                   for x in rows[rank + 1:]},
    }
