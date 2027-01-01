"""Pago en línea de un memorial (memorial.<dominio>/memorials/pagar/<uuid> y /memorials/pago/<id>).

El uuid del memorial pendiente (llega por correo) y el id del cobro son la llave: solo muestran
mascota, plan y monto. Mejorar el plan de un memorial activo exige el PIN y vive en memorials/router.py.
"""
import logging
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.internal.memorials import models as mem_models
from app.core.rate_limiter import limiter
from app.core.tenant_context import apply_bypass_rls
from app.database import get_db
from app.services import memorial_payments as svc

logger = logging.getLogger(__name__)
router = APIRouter()


class CheckoutIn(BaseModel):
    amount: Optional[int] = None  # el precio que vio la familia


def _memorial(db: Session, memorial_uuid: UUID) -> mem_models.Memorial:
    apply_bypass_rls(db)
    m = db.query(mem_models.Memorial).filter(mem_models.Memorial.id_recuerdo == memorial_uuid).first()
    if not m:
        raise HTTPException(404, "No encontramos este memorial.")
    return m


@router.get("/memorial/{memorial_uuid}")
@limiter.limit("30/minute")
def pending_charge(memorial_uuid: UUID, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    m = _memorial(db, memorial_uuid)
    background_tasks.add_task(svc.run_tasks, svc.sync_open(db, m))
    out = {"pet_name": m.pet.name if m.pet else "", "pending": svc._status(m) == "pending", "online": svc.enabled()}
    if out["pending"]:
        q = svc.quote(db, m)
        out.update(plan=q["plan"].name, amount=q["amount"], currency="CLP", founder=q["founder"],
                   normal_price=int(m.plan_price or q["amount"]), renewal_price=m.renewal_price)
        waiting = svc.in_process(db, m)
        out["in_process"] = str(waiting.id) if waiting else None
    return out


@router.post("/memorial/{memorial_uuid}/checkout")
@limiter.limit("10/minute")
def checkout(memorial_uuid: UUID, request: Request, background_tasks: BackgroundTasks, body: Optional[CheckoutIn] = None,
             db: Session = Depends(get_db)):
    m = _memorial(db, memorial_uuid)
    return svc.checkout_response(db, m, background_tasks, expected=body.amount if body else None, only_pending=True)


@router.get("/{payment_id}")
@limiter.limit("60/minute")
def status(payment_id: UUID, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    apply_bypass_rls(db)
    row = db.get(svc.Payment, payment_id)
    if not row:
        raise HTTPException(404, "No encontramos este pago.")
    if svc.needs_check(row):
        try:
            background_tasks.add_task(svc.run_tasks, svc.refresh(row))
        except Exception as e:  # noqa: BLE001 - la página vuelve a preguntar y el webhook sigue
            logger.warning("No se pudo consultar el pago %s: %s", payment_id, e)
        db.rollback()
        apply_bypass_rls(db)
        row.checked_at = svc.tz.get_now()
        db.commit()
        apply_bypass_rls(db)
        db.refresh(row)
    return svc.public_status(db, row)
