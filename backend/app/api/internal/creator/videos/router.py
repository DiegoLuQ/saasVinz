"""
SuperAdmin: videos de homenaje. Créditos que cuesta cada video (editable), resumen de
uso y creación de videos para cualquier crematorio cuyo plan los incluya, sin costo.
"""
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app import models
from app.auth import get_current_creator
from app.core.tenant_context import apply_bypass_rls
from app.database import get_db
from app.services import collage, tribute_videos as tv

router = APIRouter()


def _db(db: Session = Depends(get_db), _creator=Depends(get_current_creator)) -> Session:
    apply_bypass_rls(db)
    return db


class PriceRule(BaseModel):
    base: int = Field(..., ge=0, le=100)
    included: int = Field(..., ge=1, le=90)
    step: int = Field(..., ge=1, le=90)
    step_cost: int = Field(..., ge=0, le=100)


class CostSettings(BaseModel):
    photos: PriceRule
    layouts: PriceRule


class VideoRequest(BaseModel):
    kind: Literal["photos", "layouts"]
    template_id: Optional[int] = None
    pet_ids: List[int] = Field(..., min_length=1, max_length=tv.MAX_PHOTOS)
    label: Optional[str] = Field(None, max_length=120)


def _tenant(db: Session, tenant_id: int) -> models.Tenant:
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if tenant is None:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")
    if not tv.allowed(tenant):
        raise HTTPException(status_code=400, detail="Este crematorio no tiene videos de homenaje en su plan.")
    return tenant


@router.get("/settings", response_model=CostSettings)
def get_settings(db: Session = Depends(_db)):
    return CostSettings(**tv.costs(db))


@router.put("/settings", response_model=CostSettings)
def put_settings(payload: CostSettings, db: Session = Depends(_db)):
    return CostSettings(**tv.save_costs(db, payload.model_dump()))


@router.get("/report")
def report(months: int = 6, db: Session = Depends(_db)):
    return tv.report(db, max(1, min(months, 24)))


@router.get("/tenants")
def tenants(db: Session = Depends(_db)):
    """Crematorios activos cuyo plan incluye los videos."""
    rows = (db.query(models.Tenant).filter(models.Tenant.status == models.TenantStatus.active)
            .order_by(models.Tenant.name).all())
    return {"items": [{"id": t.id, "name": t.name, "slug": t.slug, "logo_url": t.logo_url}
                      for t in rows if tv.allowed(t)]}


@router.get("/tenants/{tenant_id}/photos")
def tenant_photos(tenant_id: int, month: Optional[str] = None, last: Optional[int] = None, offset: int = 0, unused: bool = False,
                  db: Session = Depends(_db)):
    tenant = _tenant(db, tenant_id)
    try:
        return collage.delivered_photos(db, tenant, month=month, last=last, offset=offset, cap=tv.MAX_PHOTOS, unused=unused)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/tenants/{tenant_id}/charge")
def tenant_charge(tenant_id: int, payload: VideoRequest, db: Session = Depends(_db),
                  creator: models.User = Depends(get_current_creator)):
    tenant = _tenant(db, tenant_id)
    return tv.charge(db, tenant, kind=payload.kind, template_id=payload.template_id, pet_ids=payload.pet_ids,
                     label=payload.label, user_id=creator.id, free=True)


@router.get("/tenants/{tenant_id}/history")
def tenant_history(tenant_id: int, db: Session = Depends(_db)):
    return {"items": tv.history(db, tenant_id)}


@router.get("/tenants/{tenant_id}/config")
def tenant_config(tenant_id: int, db: Session = Depends(_db)):
    """Nombre, logo y datos del crematorio para el video (logo en la esquina y textos de la plantilla)."""
    from app.services import image_template_ai as ai
    tenant = _tenant(db, tenant_id)
    return {
        "tenant": {"id": tenant.id, "name": tenant.name, "logo_url": tenant.logo_url},
        "bindings": ai.template_bindings(None, None, tenant),
        "max_photos": tv.MAX_PHOTOS,
    }
