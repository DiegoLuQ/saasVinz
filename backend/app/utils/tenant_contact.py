"""Datos de contacto que el crematorio muestra al público (catálogo y Jardín Vinzer)."""
from __future__ import annotations


def social(tenant, key: str) -> str | None:
    """Una red de `social_media`, tal como la escribió el crematorio; None si falta."""
    data = tenant.social_media if isinstance(tenant.social_media, dict) else {}
    value = data.get(key)
    return (value.strip() or None) if isinstance(value, str) else None


def public_whatsapp(tenant) -> str | None:
    """WhatsApp de sus redes o, si falta, el teléfono: solo dígitos, listo para wa.me."""
    for raw in (social(tenant, "whatsapp"), tenant.phone):
        digits = "".join(ch for ch in (raw or "") if ch.isdigit())
        if digits:
            # Celular chileno sin código de país (9 1234 5678): wa.me exige el 56 delante
            return f"56{digits}" if len(digits) == 9 and digits.startswith("9") else digits
    return None
