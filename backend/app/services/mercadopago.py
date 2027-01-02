"""Cliente mínimo de Mercado Pago (Checkout Pro). Las claves solo viven en el .env del servidor.

La familia paga en la página de Mercado Pago: Vinzer nunca ve datos de tarjetas. El aviso (webhook)
solo dice «algo cambió»; lo que vale es lo que responde la API (`get_payment`).
Firma según el SDK oficial (mercadopago/webhook/validator.py).
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import re

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)
API = "https://api.mercadopago.com"
TIMEOUT = 12.0


class MercadoPagoError(Exception):
    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.status = status


def enabled() -> bool:
    return bool(settings.MERCADOPAGO_ACCESS_TOKEN.strip())


def webhook_secret_configured() -> bool:
    return bool(settings.MERCADOPAGO_WEBHOOK_SECRET.strip())


def _request(method: str, path: str, *, idempotency_key: str | None = None, **kwargs) -> dict:
    headers = {"Authorization": f"Bearer {settings.MERCADOPAGO_ACCESS_TOKEN.strip()}"}
    if idempotency_key:
        headers["X-Idempotency-Key"] = idempotency_key
    try:
        r = httpx.request(method, f"{API}{path}", headers=headers, timeout=TIMEOUT, **kwargs)
    except httpx.HTTPError as e:
        raise MercadoPagoError(f"sin respuesta ({type(e).__name__})") from e
    if r.status_code >= 400:
        try:
            detail = str(r.json().get("message") or "")[:200]
        except (ValueError, AttributeError):
            detail = ""
        raise MercadoPagoError(f"HTTP {r.status_code} {detail}".strip(), r.status_code)
    try:
        data = r.json()
    except ValueError as e:
        raise MercadoPagoError("respuesta inválida") from e
    if not isinstance(data, dict):
        raise MercadoPagoError("respuesta inválida")
    return data


def create_preference(body: dict, idempotency_key: str) -> dict:
    return _request("POST", "/checkout/preferences", json=body, idempotency_key=idempotency_key)


def checkout_url(preference: dict) -> str | None:
    """Las claves de prueba antiguas (TEST-…) pagan en la página de pruebas; las demás, en la normal."""
    if settings.MERCADOPAGO_ACCESS_TOKEN.strip().startswith("TEST-"):
        return preference.get("sandbox_init_point") or preference.get("init_point")
    return preference.get("init_point")


def get_payment(payment_id: str) -> dict | None:
    if not re.fullmatch(r"\d{1,30}", str(payment_id)):
        return None
    try:
        return _request("GET", f"/v1/payments/{payment_id}")
    except MercadoPagoError as e:
        if e.status == 404:
            return None
        raise


def search_payments(external_reference: str) -> list[dict]:
    data = _request("GET", "/v1/payments/search", params={
        "external_reference": external_reference, "sort": "date_created", "criteria": "asc", "limit": 30,
    })
    return [p for p in (data.get("results") or []) if isinstance(p, dict)]


def valid_signature(x_signature: str | None, x_request_id: str | None, data_id: str | None) -> bool:
    secret = settings.MERCADOPAGO_WEBHOOK_SECRET.strip()
    if not secret or not x_signature:
        return False
    parts = {}
    for part in x_signature.split(","):
        key, _, value = part.partition("=")
        parts[key.strip().lower()] = value.strip()
    ts, received = parts.get("ts", ""), parts.get("v1", "")
    if not ts.isdigit() or not received:
        return False
    manifest = "".join(f"{k}:{v};" for k, v in (
        ("id", (data_id or "").strip()), ("request-id", (x_request_id or "").strip()), ("ts", ts)) if v)
    expected = hmac.new(secret.encode(), manifest.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode(), received.encode())


# ----------------------------- cobro automático (suscripciones) -----------------------------

def _clean_id(value: str) -> str | None:
    return str(value) if re.fullmatch(r"[A-Za-z0-9]{1,60}", str(value or "")) else None


def _get(path: str) -> dict | None:
    try:
        return _request("GET", path)
    except MercadoPagoError as e:
        if e.status == 404:
            return None
        raise


def create_preapproval(body: dict, idempotency_key: str) -> dict:
    """Queda `pending`: el crematorio pone su tarjeta en `init_point`, en la página de Mercado Pago."""
    return _request("POST", "/preapproval", json=body, idempotency_key=idempotency_key)


def get_preapproval(preapproval_id: str) -> dict | None:
    clean = _clean_id(preapproval_id)
    return _get(f"/preapproval/{clean}") if clean else None


def update_preapproval(preapproval_id: str, body: dict) -> dict:
    return _request("PUT", f"/preapproval/{_clean_id(preapproval_id)}", json=body)


def get_authorized_payment(charge_id: str) -> dict | None:
    """Un cargo programado de una suscripción: trae `preapproval_id` y el pago (`payment.id`)."""
    clean = _clean_id(charge_id)
    return _get(f"/authorized_payments/{clean}") if clean else None


def authorized_payments(preapproval_id: str) -> list[dict]:
    data = _request("GET", "/authorized_payments/search", params={"preapproval_id": _clean_id(preapproval_id)})
    return [p for p in (data.get("results") or []) if isinstance(p, dict)]
