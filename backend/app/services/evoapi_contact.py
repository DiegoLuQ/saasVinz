"""Teléfono de atención del crematorio en EvoAPI (`tenant_phone`).

Es el WhatsApp / teléfono oficial del propio crematorio (`sys_tenants.phone`, lo edita el
crematorio en Configuración → General), NO un número de EvoAPI: Moon lo usa en «Para hablar
directamente con nosotros, escríbenos al …» (PRO) y para derivar a una persona (ULTRA).

- `contact_phone(tenant)`: el teléfono normalizado `569XXXXXXXX` o None (vacío / inválido:
  EvoAPI omite la frase).
- Se envía al crear / resincronizar la cuenta (creator/whatsapp/router.py) y, cuando el
  crematorio cambia su teléfono, con `PATCH /v1/accounts/{code}` en segundo plano
  (`schedule`). La recuperación cada 10 min (`sync_pending`) reintenta lo que no llegó.
- Lo enviado queda en `evoapi_config.tenant_phone`; distinto del actual = pendiente.
"""
from __future__ import annotations

import logging
import threading

from sqlalchemy.orm import Session

from app import models
from app.services import evoapi

logger = logging.getLogger(__name__)
_UNSET = object()


def contact_phone(tenant) -> str | None:
    return evoapi.normalize_phone(getattr(tenant, "phone", None)) if tenant is not None else None


def needs_sync(tenant) -> bool:
    if tenant is None or not tenant.evoapi_account_code:
        return False
    cfg = tenant.evoapi_config if isinstance(tenant.evoapi_config, dict) else {}
    return cfg.get("tenant_phone", _UNSET) != contact_phone(tenant)


def sync(tenant) -> bool:
    """PATCH del teléfono (null = sin teléfono). True si EvoAPI lo aceptó; no lanza."""
    if tenant is None or not tenant.evoapi_account_code:
        return False
    phone = contact_phone(tenant)
    try:
        evoapi._request("PATCH", f"/v1/accounts/{tenant.evoapi_account_code}", admin=True,
                        json={"tenant_phone": phone})
    except evoapi.EvoApiError as e:
        logger.warning("EvoAPI: no se pudo actualizar el teléfono del crematorio %s: %s", tenant.id, e.message)
        return False
    tenant.evoapi_config = {**(tenant.evoapi_config or {}), "tenant_phone": phone}
    return True


def sync_pending(db: Session) -> int:
    ok = 0
    for t in db.query(models.Tenant).filter(models.Tenant.evoapi_account_code.isnot(None)).all():
        try:
            if needs_sync(t) and sync(t):
                db.commit()
                ok += 1
        except Exception:  # noqa: BLE001 - un crematorio no detiene a los demás
            db.rollback()
            logger.exception("EvoAPI: error al sincronizar el teléfono del crematorio %s", t.id)
    return ok


def _run(tenant_id: int) -> None:
    from app.core.tenant_context import apply_bypass_rls
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        t = db.query(models.Tenant).get(tenant_id)
        if needs_sync(t) and sync(t):
            db.commit()
    except Exception:  # noqa: BLE001 - la recuperación lo reintenta
        db.rollback()
        logger.exception("EvoAPI: error al sincronizar el teléfono del crematorio %s", tenant_id)
    finally:
        db.close()


def schedule(tenant) -> None:
    """Tras guardar el perfil del crematorio: si cambió el teléfono, avisa a EvoAPI sin bloquear."""
    if needs_sync(tenant):
        threading.Thread(target=_run, args=(tenant.id,), daemon=True).start()
