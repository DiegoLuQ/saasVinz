"""Qué pide el formulario público según el plan elegido (srv_plans.form_rules).

Algunos planes (ej. «Colectivo») no incluyen retiro ni entrega: la familia lleva a su mascota
al local y vuelve por las cenizas. Reglas, todas opcionales:
- pickup_at_local: no se pide el lugar de retiro.
- delivery_at_local: no se pide la dirección de entrega (la región y comuna quedan opcionales).
- hide_memories: el formulario se salta la fase Recuerdos.

El servidor decide con el plan guardado (lo que mande el navegador se ignora) y congela el
resultado en owner_data.atLocal, así el registro no cambia si después se edita el plan.
Espejo del frontend: lib/planFormRules.ts.
"""
from typing import Any, Iterable, Optional

from sqlalchemy.orm import Session

from app import models

KEYS = ("pickup_at_local", "delivery_at_local", "hide_memories")

# Texto que ven las pantallas de la orden en «Retiro» y «Entrega»
ORDER_PICKUP_TEXT = "En el local (la familia trae a su mascota)"
ORDER_DELIVERY_TEXT = "En el local (la familia retira las cenizas)"


def clean(raw: Any) -> Optional[dict]:
    """Solo las claves conocidas y activas; ninguna = None (formulario completo)."""
    if not isinstance(raw, dict):
        return None
    return {k: True for k in KEYS if raw.get(k) is True} or None


def rules_for(db: Session, tenant_id: int, item_ids: Iterable[Any]) -> dict:
    """Reglas de los planes elegidos. Con más de un plan vale solo lo que todos permiten omitir."""
    ids = {int(i[5:]) for i in item_ids if isinstance(i, str) and i.startswith("plan_") and i[5:].isdigit()}
    if not ids:
        return {}
    plans = db.query(models.Plan).filter(models.Plan.id.in_(ids), models.Plan.tenant_id == tenant_id).all()
    found = [clean(p.form_rules) or {} for p in plans]
    return {k: True for k in KEYS if found and all(r.get(k) for r in found)}


def local_address(tenant) -> Optional[str]:
    """«Av. Uno 123, Iquique» del crematorio; None si no la ha escrito."""
    street = (tenant.address or "").strip()
    if not street:
        return None
    city = (tenant.city or "").strip()
    return street if not city or city.lower() in street.lower() else f"{street}, {city}"


def apply_to_owner(owner: dict, rules: dict, tenant) -> None:
    """Quita las direcciones que el plan no usa y deja constancia en owner["atLocal"]."""
    owner.pop("atLocal", None)
    pickup, delivery = bool(rules.get("pickup_at_local")), bool(rules.get("delivery_at_local"))
    if not (pickup or delivery):
        return
    if pickup:
        for k in ("veterinary", "pickupRegion", "pickupCommune"):
            owner[k] = ""
    if delivery:
        owner["address"] = ""  # región y comuna se conservan (opcionales)
    owner["pickupSameAsOwner"] = False
    owner["atLocal"] = {"pickup": pickup, "delivery": delivery, "address": local_address(tenant)}


def at_local(owner: Any) -> dict:
    v = owner.get("atLocal") if isinstance(owner, dict) else None
    return v if isinstance(v, dict) else {}


def family_rows(owner: dict, pet_name: str) -> list[tuple[str, str]]:
    """Filas del correo de confirmación a la familia."""
    v = at_local(owner)
    where = f"nuestro local ({v['address']})" if v.get("address") else "nuestro local"
    rows = []
    if v.get("pickup"):
        rows.append(("Recepción", f"Debes traer a {pet_name} a {where}"))
    if v.get("delivery"):
        rows.append(("Entrega de cenizas", f"Debes retirarlas en {where}"))
    return rows


def tenant_rows(owner: dict) -> list[tuple[str, str]]:
    """Filas del correo al crematorio."""
    v = at_local(owner)
    return ([("Lugar de retiro", ORDER_PICKUP_TEXT)] if v.get("pickup") else []) + \
           ([("Dirección entrega", ORDER_DELIVERY_TEXT)] if v.get("delivery") else [])
