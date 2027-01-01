"""
Créditos IA — lado del tenant: saldo, datos de pago de Vinzer y solicitudes de
compra: en línea con Mercado Pago (services/credit_payments.py, se suman solas) o por
transferencia u otro medio (las aprueba el SuperAdmin en Créditos).
Solo el administrador del crematorio puede comprar.
"""
import logging
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app import models
from app.api.deps import get_tenant_id
from app.auth import get_current_user
from app.database import get_db
from app.core.rate_limiter import limiter
from app.services import ai_credits, credit_payments, memorial_payments, mercadopago
from app.api.deps_features import check_feature

logger = logging.getLogger(__name__)
router = APIRouter()

# Configuración → "Compra de créditos" es una característica del plan (sin flag = permitido).
CREDITS_FEATURE = check_feature("configuracion:creditos_ia", default=True)


class PurchaseRequest(BaseModel):
    quantity: int = Field(..., ge=ai_credits.MIN_PURCHASE, le=ai_credits.MAX_PURCHASE)
    method: Literal["transfer", "other"]
    reference: Optional[str] = Field(None, max_length=120)
    note: Optional[str] = Field(None, max_length=500)


class CheckoutRequest(BaseModel):
    quantity: int
    amount: int  # el total que vio en pantalla: si cambió, se avisa en vez de cobrar otro


def _require_owner(user: models.User) -> None:
    role = getattr(user.role, "value", user.role)
    if role not in ("admin", "creator"):
        raise HTTPException(status_code=403, detail="Solo el administrador del crematorio puede comprar créditos.")


def _tenant(db: Session, tenant_id: int) -> models.Tenant:
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if tenant is None:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")
    return tenant


@router.get("/store")
def credits_store(db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id)):
    """Saldo + datos de pago de Vinzer + solicitudes recientes del crematorio."""
    pay = ai_credits.payment_settings(db)
    tenant = _tenant(db, tenant_id)
    purchases = (db.query(models.AiCreditPurchase)
                 .filter(models.AiCreditPurchase.tenant_id == tenant_id, models.AiCreditPurchase.status != "created")
                 .order_by(models.AiCreditPurchase.created_at.desc()).limit(20).all())
    return {
        "credits": ai_credits.summary(db, tenant),
        "payment": {
            "bank": pay["bank"] if pay["bank"]["account_number"] else None,
            "other_instructions": pay["other_instructions"] or None,
        },
        # Precio del crédito extra según el plan (+ precio base para mostrarlo tachado).
        "prices": ai_credits.credit_prices(db, tenant),
        "packs": ai_credits.PURCHASE_PACKS,
        "min_purchase": ai_credits.MIN_PURCHASE,
        "max_purchase": ai_credits.MAX_PURCHASE,
        "refund_days": ai_credits.REFUND_DAYS,
        "online_payment": mercadopago.enabled(),
        "purchases": [ai_credits.purchase_info(p) for p in purchases],
    }


@router.post("/purchases")
def create_purchase(payload: PurchaseRequest, db: Session = Depends(get_db),
                    tenant_id: int = Depends(get_tenant_id), current_user: models.User = Depends(get_current_user),
                    _f: bool = Depends(CREDITS_FEATURE)):
    _require_owner(current_user)
    p = ai_credits.create_purchase(db, _tenant(db, tenant_id), quantity=payload.quantity, method=payload.method,
                                   reference=payload.reference, note=payload.note, user_id=current_user.id)
    return ai_credits.purchase_info(p)


@router.post("/purchases/{purchase_id}/cancel")
def cancel_purchase(purchase_id: int, db: Session = Depends(get_db),
                    tenant_id: int = Depends(get_tenant_id), current_user: models.User = Depends(get_current_user),
                    _f: bool = Depends(CREDITS_FEATURE)):
    _require_owner(current_user)
    return ai_credits.purchase_info(ai_credits.cancel_purchase(db, tenant_id, purchase_id))


@router.post("/checkout")
@limiter.limit("10/minute")
def checkout(payload: CheckoutRequest, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db),
             tenant_id: int = Depends(get_tenant_id), current_user: models.User = Depends(get_current_user),
             _f: bool = Depends(CREDITS_FEATURE)):
    """Abre el pago en Mercado Pago. `credited` > 0 = un pago anterior ya estaba aprobado y se sumó: no se cobra otro."""
    _require_owner(current_user)
    row, tasks, credited = credit_payments.start_checkout(
        db, _tenant(db, tenant_id), quantity=payload.quantity, expected=payload.amount, user_id=current_user.id)
    background_tasks.add_task(memorial_payments.run_tasks, tasks)
    return {"url": row.checkout_url if row else None, "ref": str(row.payment_ref) if row else None, "credited": credited}


@router.get("/payments/{payment_ref}")
@limiter.limit("60/minute")
def payment_status(payment_ref: UUID, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db),
                   tenant_id: int = Depends(get_tenant_id), _u: models.User = Depends(get_current_user)):
    """Estado del cobro al volver de Mercado Pago (la pantalla pregunta cada pocos segundos)."""
    p = (db.query(models.AiCreditPurchase)
         .filter(models.AiCreditPurchase.payment_ref == payment_ref, models.AiCreditPurchase.tenant_id == tenant_id).first())
    if p is None:
        raise HTTPException(status_code=404, detail="No encontramos este pago.")
    if credit_payments.needs_check(p):
        try:
            background_tasks.add_task(memorial_payments.run_tasks, credit_payments.refresh(p))
        except Exception as e:  # noqa: BLE001 - la pantalla vuelve a preguntar y el aviso sigue
            logger.warning("No se pudo consultar la compra de créditos %s: %s", p.id, e)
        db.refresh(p)
    return credit_payments.status_of(p)
