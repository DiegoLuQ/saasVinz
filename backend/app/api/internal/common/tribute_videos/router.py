"""
Videos de homenaje — lado del crematorio (services/tribute_videos.py).

El video se arma en el navegador; aquí solo se entregan las fotos autorizadas, el precio
y el cobro en créditos. Toda ruta exige la característica `certificados:video_homenaje`
(PRO y ULTRA por defecto), revisada en cada llamada (también al cobrar).
"""
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app import models
from app.api.deps import get_tenant_id
from app.api.internal.admin.rbac.router import check_permission
from app.auth import get_current_user
from app.database import get_db
from app.services import ai_credits, collage, tribute_videos as tv

router = APIRouter()


class VideoRequest(BaseModel):
    kind: Literal["photos", "layouts"]
    template_id: Optional[int] = None
    pet_ids: List[int] = Field(..., min_length=1, max_length=tv.MAX_PHOTOS)
    label: Optional[str] = Field(None, max_length=120)


def _tenant(db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id)) -> models.Tenant:
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if tenant is None:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")
    if not tv.allowed(tenant):
        raise tv.not_in_plan()
    return tenant


VIEW = check_permission("mascotas", "view")


@router.get("/config", dependencies=[Depends(VIEW)])
def config(db: Session = Depends(get_db), tenant: models.Tenant = Depends(_tenant)):
    return {
        "costs": tv.costs(db),
        "max_photos": tv.MAX_PHOTOS,
        "tenant": {"name": tenant.name, "logo_url": tenant.logo_url},
        "credits": ai_credits.summary(db, tenant),
    }


@router.get("/photos", dependencies=[Depends(VIEW)])
def photos(month: Optional[str] = None, last: Optional[int] = None, offset: int = 0, unused: bool = False,
           db: Session = Depends(get_db), tenant: models.Tenant = Depends(_tenant)):
    try:
        return collage.delivered_photos(db, tenant, month=month, last=last, offset=offset, cap=tv.MAX_PHOTOS, unused=unused)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/quote", dependencies=[Depends(VIEW)])
def quote(payload: VideoRequest, db: Session = Depends(get_db), tenant: models.Tenant = Depends(_tenant)):
    return tv.quote(db, tenant, payload.kind, payload.template_id, payload.pet_ids)


@router.post("/charge", dependencies=[Depends(VIEW)])
def charge(payload: VideoRequest, db: Session = Depends(get_db), tenant: models.Tenant = Depends(_tenant),
           current_user: models.User = Depends(get_current_user)):
    return tv.charge(db, tenant, kind=payload.kind, template_id=payload.template_id, pet_ids=payload.pet_ids,
                     label=payload.label, user_id=current_user.id)


@router.get("/history", dependencies=[Depends(VIEW)])
def history(db: Session = Depends(get_db), tenant: models.Tenant = Depends(_tenant)):
    return {"items": tv.history(db, tenant.id)}
