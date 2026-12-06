"""
Gestión de API keys / Widget Embebible por tenant — SOLO SuperAdmin (creator).

El SuperAdmin aprovisiona y administra las claves públicas del widget para cada
crematorio desde la plataforma admin. Las consultas corren bajo bypass RLS
(get_current_creator) y se filtran explícitamente por tenant_id vía ApiKeyService.
"""
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.database import get_db
from app import models
from app.auth import get_current_creator
from app.api.internal.integrations import schemas, services
from app.api.internal.integrations.services import ApiKeyService
from app.api.public.widget.router import _serialize_catalog, _serialize_recent_pets, tracking_payload

router = APIRouter()


def _resolve_tenant(identifier: str, db: Session) -> models.Tenant:
    if identifier and identifier.isdigit():
        tenant = db.query(models.Tenant).filter(models.Tenant.id == int(identifier)).first()
    else:
        tenant = db.query(models.Tenant).filter(models.Tenant.slug == identifier).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Tenant no encontrado.")
    return tenant


def get_api_key_service(db: Session = Depends(get_db)) -> ApiKeyService:
    return ApiKeyService(db)


@router.get("/tenants/{identifier}/widget-info")
def get_widget_info(
    identifier: str,
    creator: models.User = Depends(get_current_creator),
    db: Session = Depends(get_db),
):
    """Plan del tenant + si el plan habilita el widget (informativo para la UI)."""
    from app.services.plan_features import plan_has

    tenant = _resolve_tenant(identifier, db)
    plan = tenant.effective_plan
    # Planes que hoy tienen la casilla activa (admin → Configurar Características)
    active_plans = db.query(models.SubscriptionPlan).filter(models.SubscriptionPlan.is_active == True).all()  # noqa: E712
    return {
        "tenant": {"id": tenant.id, "name": tenant.name, "slug": tenant.slug},
        "can_use": services.tenant_can_use_widget(tenant),
        "plan_name": plan.name if plan else None,
        "allowed_plans": sorted(p.name for p in active_plans if plan_has(p, "integraciones:widget")),
        "can_use_form_embed": services.tenant_can_use_form_embed(tenant),
        "form_embed_allowed_plans": sorted(p.name for p in active_plans if plan_has(p, "integraciones:formulario_incrustable")),
    }


@router.get("/tenants/{identifier}/preview")
def get_widget_preview(
    identifier: str,
    request: Request,
    creator: models.User = Depends(get_current_creator),
    db: Session = Depends(get_db),
):
    """Vista previa en vivo de los widgets del tenant (Catálogo + Últimas Mascotas)."""
    tenant = _resolve_tenant(identifier, db)
    catalog = _serialize_catalog(db, tenant.id, request)
    recent_pets = _serialize_recent_pets(db, tenant.id, 24, request)
    # Ejemplo de seguimiento: la orden más reciente que no esté cancelada.
    tracking = None
    last = (
        db.query(models.Cremation)
        .filter(models.Cremation.tenant_id == tenant.id,
                models.Cremation.verification_code.isnot(None),
                models.Cremation.status.notin_(["cancelado", "cancelled"]))
        .order_by(models.Cremation.created_at.desc())
        .first()
    )
    if last:
        tracking = tracking_payload(db, tenant.id, last.verification_code, request)
    return {
        "catalog": catalog,
        "recent_pets": recent_pets,
        "tracking": tracking,
    }


@router.get("/tenants/{identifier}/api-keys", response_model=List[schemas.ApiKeyInDB])
def list_api_keys(
    identifier: str,
    creator: models.User = Depends(get_current_creator),
    db: Session = Depends(get_db),
    service: ApiKeyService = Depends(get_api_key_service),
):
    tenant = _resolve_tenant(identifier, db)
    return service.list(tenant.id)


@router.post("/tenants/{identifier}/api-keys", response_model=schemas.ApiKeyInDB)
def create_api_key(
    identifier: str,
    data: schemas.ApiKeyCreate,
    creator: models.User = Depends(get_current_creator),
    db: Session = Depends(get_db),
    service: ApiKeyService = Depends(get_api_key_service),
):
    # Se puede aprovisionar para cualquier tenant, pero el endpoint público exige plan PRO/ULTRA (o demo).
    tenant = _resolve_tenant(identifier, db)
    return service.create(tenant.id, data)


@router.patch("/tenants/{identifier}/api-keys/{key_id}", response_model=schemas.ApiKeyInDB)
def update_api_key(
    identifier: str,
    key_id: int,
    data: schemas.ApiKeyUpdate,
    creator: models.User = Depends(get_current_creator),
    db: Session = Depends(get_db),
    service: ApiKeyService = Depends(get_api_key_service),
):
    tenant = _resolve_tenant(identifier, db)
    return service.update(tenant.id, key_id, data)


@router.post("/tenants/{identifier}/api-keys/{key_id}/rotate", response_model=schemas.ApiKeyInDB)
def rotate_api_key(
    identifier: str,
    key_id: int,
    creator: models.User = Depends(get_current_creator),
    db: Session = Depends(get_db),
    service: ApiKeyService = Depends(get_api_key_service),
):
    tenant = _resolve_tenant(identifier, db)
    return service.rotate(tenant.id, key_id)


@router.delete("/tenants/{identifier}/api-keys/{key_id}")
def delete_api_key(
    identifier: str,
    key_id: int,
    creator: models.User = Depends(get_current_creator),
    db: Session = Depends(get_db),
    service: ApiKeyService = Depends(get_api_key_service),
):
    tenant = _resolve_tenant(identifier, db)
    service.delete(tenant.id, key_id)
    return {"detail": "API key eliminada."}
