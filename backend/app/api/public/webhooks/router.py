"""Webhooks entrantes. POST /api/public/webhooks/evoapi (EvoAPI Gateway, contrato V2.9.1).

Respuestas (EvoAPI deja de reintentar ante cualquier 4xx salvo 429):
- 200: procesado, duplicado o cuenta desconocida (se registra y se ignora).
- 401: firma inválida o timestamp fuera de ±300 s.
- 503: secreto no configurado (que reintente) · 500: error interno (que reintente).
"""
import json
import logging

from fastapi import APIRouter, BackgroundTasks, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from app.services import evoapi, evoapi_webhooks, memorial_payments, mercadopago, plan_payments

logger = logging.getLogger(__name__)
router = APIRouter()
MP_SUBSCRIPTION_TOPICS = ("subscription_preapproval", "subscription_authorized_payment")  # cobro automático de planes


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


@router.post("/mercadopago")
async def mercadopago_webhook(request: Request, background_tasks: BackgroundTasks):
    """Aviso de Mercado Pago (memoriales, créditos y planes). Solo se usa el id del pago o de la suscripción: los datos se leen de su API.
    200 procesado o ajeno · 401 firma inválida · 503 sin secreto · 500 para que reintente (cada 15 min)."""
    if not mercadopago.webhook_secret_configured() or not mercadopago.enabled():
        return JSONResponse({"error": "not_configured"}, status_code=503)
    q = request.query_params
    topic = q.get("type") or q.get("topic")
    if topic not in ("payment", *MP_SUBSCRIPTION_TOPICS):
        return {"result": "ignored"}
    data_id = (q.get("data.id") or "").lower()  # Mercado Pago firma el id en minúsculas
    if not mercadopago.valid_signature(request.headers.get("x-signature"), request.headers.get("x-request-id"), data_id):
        logger.warning("Webhook de Mercado Pago con firma inválida")
        return JSONResponse({"error": "invalid_signature"}, status_code=401)
    try:
        if topic == "payment":
            tasks = await run_in_threadpool(memorial_payments.process_payment_id, data_id)
        else:
            tasks = await run_in_threadpool(plan_payments.process_notice, topic, data_id)
    except Exception:  # noqa: BLE001
        logger.exception("Error procesando el aviso de Mercado Pago")
        return JSONResponse({"error": "internal_error"}, status_code=500)
    background_tasks.add_task(memorial_payments.run_tasks, tasks)
    return {"result": "ok"}
