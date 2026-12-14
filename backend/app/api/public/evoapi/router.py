"""Consultas que EvoAPI hace a Vinzer (PULL). Hoy: resumen de órdenes abiertas.

GET /api/public/evoapi/accounts/{account_code}/open-orders
Firma: X-Evo-Timestamp (epoch, ±300 s) + X-Evo-Signature =
sha256=HMAC_SHA256(webhook_secret, "{timestamp}.GET.{path}") (también acepta el secreto
anterior y X-Evo-Signature-Fallback, como los webhooks). El path es el de la URL, sin query.

Respuestas: 200 = cuerpo de `whatsapp_group_alerts.open_orders_response` (EvoAPI no publica
con `enabled: false` o `total: 0`) · 401 firma inválida · 404 cuenta desconocida ·
503 secreto no configurado.
"""
import logging

from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from app.services import evoapi

logger = logging.getLogger(__name__)
router = APIRouter()


def _open_orders(account_code: str) -> dict | None:
    from app.core.tenant_context import apply_bypass_rls
    from app.database import SessionLocal
    from app.services import whatsapp_group_alerts as ga

    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        tenant = ga.tenant_by_account(db, account_code)
        return ga.open_orders_response(db, tenant) if tenant is not None else None
    finally:
        db.rollback()  # solo lectura
        db.close()


@router.get("/accounts/{account_code}/open-orders")
async def open_orders(account_code: str, request: Request):
    if not await run_in_threadpool(evoapi.webhook_secret_configured):
        return JSONResponse({"success": False, "error": "webhook_secret_not_configured"}, status_code=503)
    signed = f"GET.{request.url.path}".encode("utf-8")
    reason = await run_in_threadpool(
        evoapi.verify_signature, request.headers.get("X-Evo-Timestamp"), signed,
        [request.headers.get("X-Evo-Signature"), request.headers.get("X-Evo-Signature-Fallback")],
    )
    if reason:
        logger.warning("Consulta de EvoAPI rechazada (%s): %s", account_code, reason)
        return JSONResponse({"success": False, "error": reason}, status_code=401)
    body = await run_in_threadpool(_open_orders, account_code)
    if body is None:
        return JSONResponse({"success": False, "error": "account_not_found"}, status_code=404)
    return body
