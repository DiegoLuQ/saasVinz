"""Flujo Operativo de cada crematorio → EvoAPI (PUT /v1/accounts/{account_code}/workflow).

El PUT reemplaza el catálogo completo de etapas, así que siempre se manda todo el flujo:
- al crear / sincronizar la cuenta (creator/whatsapp: save_account, resync-accounts, reactivar);
- al guardar el Flujo Operativo (POST/PUT /steps): `schedule(tenant_id)` espera 3 s en un hilo
  para juntar los guardados seguidos (reordenar = varios PUT) y envía una sola vez;
- con el botón «Sincronizar flujo» de la ficha → WhatsApp;
- la tarea de recuperación (cada 10 min) reenvía si el flujo cambió y no quedó enviado
  (huella `evoapi_config.workflow.hash`) o si el último envío falló. Nunca bloquea el guardado.

Etapas = pasos activos en orden; `stage_code` = `vz_step_{id}` (estable aunque se renombre);
la última activa va con `is_final`. Estado en `evoapi_config.workflow`
{hash, synced_at, stages, error, attempted_at}.
"""
from __future__ import annotations

import hashlib
import json
import logging
import threading

from sqlalchemy.orm import Session

from app import models
from app.services import evoapi
from app.utils import tz

logger = logging.getLogger(__name__)

OPT_OUT_KEYWORD = "STOPNOT"
OPT_OUT_FOOTER = "_Si no quieres recibir más notificaciones escribe solamente '{opt_out_keyword}'_"
DEBOUNCE_SECONDS = 3.0

_timers: dict[int, threading.Timer] = {}
_lock = threading.Lock()


def stage_code(step_id: int) -> str:
    return f"vz_step_{step_id}"


def _message(tenant_name: str, step_name: str, final: bool) -> str:
    if final:
        return ("Hola {cliente}, te contamos con mucho cariño que el servicio de {mascota} llegó a su fase final "
                f"«{step_name}»: estamos preparando la entrega de sus cenizas. Con cariño, {tenant_name}. "
                "Orden N° {{numero_oc}} · Código de seguimiento: {{codigo}}")
    return ("Hola {cliente}, te contamos con mucho cariño que el servicio de {mascota} avanzó a la etapa "
            f"«{step_name}». Lo cuidamos con respeto en {tenant_name}. "
            "Orden N° {{numero_oc}} · Código de seguimiento: {{codigo}}")


def build_payload(db: Session, tenant: models.Tenant) -> dict:
    steps = (db.query(models.WorkflowStep)
             .filter(models.WorkflowStep.tenant_id == tenant.id, models.WorkflowStep.is_active.is_(True))
             .order_by(models.WorkflowStep.order_index, models.WorkflowStep.id).all())
    name = (tenant.name or "").strip() or "tu crematorio"
    stages = []
    for i, s in enumerate(steps, start=1):
        final = i == len(steps)
        stages.append({
            "stage_order": i,
            "stage_code": stage_code(s.id),
            "stage_name": s.name,
            "stage_description": "",
            "message_template": _message(name, s.name, final),
            "is_final": final,
        })
    return {"opt_out_keyword": OPT_OUT_KEYWORD, "opt_out_footer_template": OPT_OUT_FOOTER, "stages": stages}


def _hash(payload: dict) -> str:
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]


def state(tenant: models.Tenant) -> dict:
    cfg = tenant.evoapi_config if isinstance(tenant.evoapi_config, dict) else {}
    wf = cfg.get("workflow") if isinstance(cfg.get("workflow"), dict) else {}
    return {"synced_at": wf.get("synced_at"), "stages": wf.get("stages"), "error": wf.get("error"),
            "attempted_at": wf.get("attempted_at")}


def _store(tenant: models.Tenant, **wf) -> None:
    cfg = dict(tenant.evoapi_config or {})
    cfg["workflow"] = {**(cfg.get("workflow") or {}), **wf}
    tenant.evoapi_config = cfg


def sync(db: Session, tenant: models.Tenant) -> dict:
    """Envía el flujo completo. No lanza: el resultado queda en evoapi_config.workflow
    (lo guarda quien llama con su commit). Devuelve el estado."""
    if not tenant.evoapi_account_code or not evoapi.configured():
        return state(tenant)
    payload = build_payload(db, tenant)
    now = tz.get_now().isoformat()
    try:
        evoapi.sync_workflow(tenant.evoapi_account_code, payload)
    except evoapi.EvoApiError as e:
        logger.warning("EvoAPI: no se pudo sincronizar el flujo del crematorio %s: %s", tenant.id, e.message)
        _store(tenant, error=e.message[:300], attempted_at=now)
        return state(tenant)
    _store(tenant, hash=_hash(payload), synced_at=now, attempted_at=now, stages=len(payload["stages"]), error=None)
    return state(tenant)


def needs_sync(db: Session, tenant: models.Tenant) -> bool:
    cfg = tenant.evoapi_config if isinstance(tenant.evoapi_config, dict) else {}
    wf = cfg.get("workflow") if isinstance(cfg.get("workflow"), dict) else {}
    return bool(tenant.evoapi_account_code) and (bool(wf.get("error")) or wf.get("hash") != _hash(build_payload(db, tenant)))


def sync_pending(db: Session) -> int:
    """Recuperación: reenvía los flujos que cambiaron o fallaron. Devuelve cuántos se enviaron bien."""
    ok = 0
    tenants = db.query(models.Tenant).filter(models.Tenant.evoapi_account_code.isnot(None)).all()
    for t in tenants:
        try:
            if needs_sync(db, t):
                sync(db, t)
                db.commit()
                ok += 0 if state(t)["error"] else 1
        except Exception:  # noqa: BLE001 - un crematorio no detiene a los demás
            db.rollback()
            logger.exception("EvoAPI: error al sincronizar el flujo del crematorio %s", t.id)
    return ok


def _run(tenant_id: int) -> None:
    from app.core.tenant_context import apply_bypass_rls
    from app.database import SessionLocal

    with _lock:
        _timers.pop(tenant_id, None)
    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        t = db.query(models.Tenant).get(tenant_id)
        if t and t.evoapi_account_code:
            sync(db, t)
            db.commit()
    except Exception:  # noqa: BLE001 - la recuperación lo reintenta
        db.rollback()
        logger.exception("EvoAPI: error al sincronizar el flujo del crematorio %s", tenant_id)
    finally:
        db.close()


def schedule(tenant: models.Tenant | None) -> None:
    """Tras guardar el Flujo Operativo: envía en segundo plano (agrupa guardados seguidos)."""
    if tenant is None or not tenant.evoapi_account_code:
        return
    tid = tenant.id
    with _lock:
        old = _timers.pop(tid, None)
        if old:
            old.cancel()
        timer = threading.Timer(DEBOUNCE_SECONDS, _run, args=(tid,))
        timer.daemon = True
        _timers[tid] = timer
        timer.start()
