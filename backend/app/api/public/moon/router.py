"""Moon (WhatsApp automático): clics en «Activar los avisos» y «No, gracias».
Lógica en services/whatsapp_families.py. Nunca muestran error a la familia.

- GET  /api/public/moon/r/{slug}/{code}?src=qr|email → cuenta y redirige (302) a WhatsApp
  con el mensaje del registro (mismo texto y código). Sin WhatsApp automático, al seguimiento.
- POST /api/public/moon/{slug}/{code}/click {source: screen} → 204 (botón de la pantalla final).
- POST /api/public/moon/{slug}/{code}/decline → 204 («No, gracias»).
"""
import logging

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app import models
from app.core.config import settings
from app.core.rate_limiter import limiter
from app.core.tenant_context import apply_tenant_rls
from app.database import get_db
from app.services import google_review, whatsapp_activation, whatsapp_families as wf

logger = logging.getLogger(__name__)
router = APIRouter()


def _load(db: Session, slug: str, code: str):
    tenant = db.query(models.Tenant).filter(models.Tenant.slug == slug).first()
    if not tenant:
        return None, None
    apply_tenant_rls(db, tenant.id)
    return tenant, wf.find_submission(db, tenant, code)


@router.api_route("/r/{slug}/{code}", methods=["GET", "HEAD"], include_in_schema=False)
@limiter.limit("30/minute")
def moon_redirect(request: Request, slug: str, code: str, src: str = "email", db: Session = Depends(get_db)):
    target = settings.FRONTEND_URL
    try:
        tenant, sub = _load(db, slug, code)
        if tenant and sub:
            off = whatsapp_activation.offer(db, tenant, sub, renew=True)
            if off:
                target = off["url"]
                ua = request.headers.get("user-agent")
                # El correo lo abren antes los antivirus (HEAD / robots): no cuentan
                if request.method == "GET" and not google_review.is_bot(ua):
                    wf.register_click(db, sub, src if src in ("qr", "email") else "email")
            else:
                target = whatsapp_activation._tracking_url(tenant, sub)
    except Exception:  # noqa: BLE001 - la familia siempre llega a algún lado
        db.rollback()
        logger.exception("No se pudo registrar el clic de Moon (%s)", slug)
    resp = RedirectResponse(target, status_code=302)
    resp.headers["Cache-Control"] = "no-store"
    resp.headers["X-Robots-Tag"] = "noindex"
    return resp


class ClickIn(BaseModel):
    source: str = Field("screen", max_length=10)


@router.post("/{slug}/{code}/click", status_code=204, include_in_schema=False)
@limiter.limit("30/minute")
def moon_click(request: Request, slug: str, code: str, data: ClickIn, db: Session = Depends(get_db)):
    try:
        _, sub = _load(db, slug, code)
        if sub:
            wf.register_click(db, sub, "screen")
    except Exception:  # noqa: BLE001
        db.rollback()
        logger.exception("No se pudo registrar el clic de Moon (%s)", slug)
    return Response(status_code=204)


@router.post("/{slug}/{code}/decline", status_code=204, include_in_schema=False)
@limiter.limit("10/minute")
def moon_decline(request: Request, slug: str, code: str, db: Session = Depends(get_db)):
    try:
        _, sub = _load(db, slug, code)
        if sub:
            wf.register_decline(db, sub)
    except Exception:  # noqa: BLE001
        db.rollback()
        logger.exception("No se pudo registrar «No, gracias» de Moon (%s)", slug)
    return Response(status_code=204)
