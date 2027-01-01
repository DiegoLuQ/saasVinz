"""Enlace «No recibir más…» de los correos de memoriales (services/memorial_emails.py)."""
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, StrictBool
from sqlalchemy.orm import Session

from app.core.rate_limiter import limiter
from app.core.tenant_context import apply_bypass_rls, clear_rls
from app.database import get_db
from app.services import memorial_emails

router = APIRouter()


class Subscription(BaseModel):
    subscribed: StrictBool


def _run(db: Session, token: str, subscribed: bool | None = None) -> dict:
    apply_bypass_rls(db)
    try:
        return memorial_emails.subscription(db, token, subscribed)
    finally:
        clear_rls(db)


@router.get("/{token}")
@limiter.limit("30/minute")
def read_subscription(request: Request, token: str, db: Session = Depends(get_db)):
    """Solo lee: abrir el enlace no da de baja."""
    return _run(db, token)


@router.put("/{token}")
@limiter.limit("30/minute")
def set_subscription(request: Request, token: str, data: Subscription, db: Session = Depends(get_db)):
    return _run(db, token, data.subscribed)
