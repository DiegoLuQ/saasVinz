"""Todas las compras (memoriales, créditos y planes de crematorios), solo SuperAdmin. Lógica en services/purchases.py."""
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth import get_current_creator
from app.core.tenant_context import apply_bypass_rls
from app.database import get_db
from app.services import purchases as svc

router = APIRouter()


@router.get("")
def list_purchases(
    category: Optional[Literal["memorial", "credits", "plan"]] = None,
    status: Optional[Literal["paid", "pending", "review", "refunded", "failed"]] = None,
    q: Optional[str] = Query(None, max_length=80),
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    _creator=Depends(get_current_creator),
):
    apply_bypass_rls(db)
    return svc.listing(db, category=category, status=status, q=q, date_from=date_from, date_to=date_to,
                       page=page, page_size=page_size)
