"""Webhooks entrantes. POST /api/public/webhooks/evoapi (EvoAPI Gateway, contrato V2.9.1).

Respuestas (EvoAPI deja de reintentar ante cualquier 4xx salvo 429):
- 200: procesado, duplicado o cuenta desconocida (se registra y se ignora).
- 401: firma inválida o timestamp fuera de ±300 s.
- 503: secreto no configurado (que reintente) · 500: error interno (que reintente).
"""
import json
import logging

from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from app.services import evoapi, evoapi_webhooks

logger = logging.getLogger(__name__)
router = APIRouter()


def _process(envelope: dict) -> tuple[bool, str]:
    from app.core.tenant_context import apply_bypass_rls
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        result = evoapi_webhooks.handle_event(db, envelope, source="webhook")
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


@router.post("/evoapi")
async def evoapi_webhook(request: Request):
    if not await run_in_threadpool(evoapi.webhook_secret_configured):  # puede leer la base
        return JSONResponse({"success": False, "error": "webhook_secret_not_configured"}, status_code=503)
    raw = await request.body()
    reason = await run_in_threadpool(
        evoapi.verify_signature, request.headers.get("X-Evo-Timestamp"), raw,
        [request.headers.get("X-Evo-Signature"), request.headers.get("X-Evo-Signature-Fallback")],
    )
    if reason:
        logger.warning("Webhook EvoAPI rechazado: %s", reason)
        return JSONResponse({"success": False, "error": reason}, status_code=401)
    try:
        envelope = json.loads(raw.decode("utf-8") or "{}")
    except (ValueError, UnicodeDecodeError):
        return JSONResponse({"success": False, "error": "invalid_json"}, status_code=400)
    if not isinstance(envelope, dict):
        return JSONResponse({"success": False, "error": "invalid_json"}, status_code=400)
    try:
        new, result = await run_in_threadpool(_process, envelope)
    except Exception:  # noqa: BLE001 - 500 = EvoAPI reintenta
        logger.exception("Error procesando el webhook EvoAPI %s", envelope.get("event_id"))
        return JSONResponse({"success": False, "error": "internal_error"}, status_code=500)
    return {"success": True, "received_event": envelope.get("event_id"), "duplicate": not new, "result": result}
