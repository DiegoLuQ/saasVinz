"""PIN de la familia (`rec_recuerdos.access_key`): crear, comparar y frenar a quien intenta adivinarlo.

- Los nuevos son 6 letras y números, sin los que se confunden (0/O, 1/I/L). Los antiguos de
  6 números siguen valiendo hasta que el SuperAdmin los cambie (Admin → Memoriales → Editar).
- Mayúsculas y minúsculas dan lo mismo.
- Toda entrada con PIN pasa por `verify`: 10 errores por IP + memorial, o 60 por memorial, cada
  15 minutos. Quien ya entró bien a ese memorial no queda fuera porque otros se equivoquen.
- Contadores en memoria: producción corre una sola instancia del backend.
"""
from __future__ import annotations

import secrets
import time

from fastapi import HTTPException, Request

ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
LENGTH = 6
WINDOW_SECONDS = 15 * 60
MAX_PER_VISITOR = 10
MAX_PER_MEMORIAL = 60
TRUST_SECONDS = 30 * 24 * 3600
MAX_KEYS = 5000

_failures: dict[str, list[float]] = {}
_trusted: dict[str, float] = {}


def new_pin() -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(LENGTH))


def clean(value: str | None) -> str:
    return (value or "").strip().upper()


def matches(stored: str | None, entered: str | None) -> bool:
    a, b = clean(stored), clean(entered)
    return bool(a) and secrets.compare_digest(a.encode(), b.encode())


def set_pin(memorial, value: str) -> None:
    """Cambio hecho por el SuperAdmin: 6 letras o números. Reiniciar el PIN limpia los bloqueos."""
    pin = clean(value)
    if pin == clean(memorial.access_key):
        return  # sin cambio (los antiguos pueden tener otro largo)
    if len(pin) != LENGTH or not (pin.isascii() and pin.isalnum()):
        raise HTTPException(400, f"El PIN debe tener {LENGTH} letras o números.")
    memorial.access_key = pin
    prefix = f"{memorial.id}"
    for store in (_failures, _trusted):
        for k in [k for k in store if k == prefix or k.startswith(prefix + ":")]:
            store.pop(k, None)


def _recent(key: str, now: float) -> list[float]:
    hits = [t for t in _failures.get(key, []) if now - t < WINDOW_SECONDS]
    if hits:
        _failures[key] = hits
    else:
        _failures.pop(key, None)
    return hits


def _prune(now: float) -> None:
    if len(_failures) > MAX_KEYS:
        for k in list(_failures):
            _recent(k, now)
    if len(_trusted) > MAX_KEYS:
        for k in [k for k, t in list(_trusted.items()) if now - t > TRUST_SECONDS]:
            _trusted.pop(k, None)


def verify(request: Request, memorial, entered: str | None, detail: str = "No autorizado.") -> None:
    """401 si el PIN no corresponde, 429 si hay demasiados errores (aunque ese intento sea correcto)."""
    from app.core.client_ip import get_client_ip
    if not clean(entered):
        raise HTTPException(401, detail)  # sin PIN no es un intento de adivinar
    now = time.time()
    whole = f"{memorial.id}"
    visitor = f"{whole}:{get_client_ip(request)}"
    trusted = now - _trusted.get(visitor, 0) < TRUST_SECONDS
    if len(_recent(visitor, now)) >= MAX_PER_VISITOR or (
            not trusted and len(_recent(whole, now)) >= MAX_PER_MEMORIAL):
        raise HTTPException(429, "Demasiados intentos con un PIN incorrecto. Espera 15 minutos y vuelve a probar.")
    if matches(memorial.access_key, entered):
        _trusted[visitor] = now
        return
    for key in (visitor, whole):
        _failures.setdefault(key, []).append(now)
    _prune(now)
    raise HTTPException(401, detail)


def reset_attempts() -> None:
    """Para las pruebas."""
    _failures.clear()
    _trusted.clear()
