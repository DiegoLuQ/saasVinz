import hmac
import secrets
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status, Request, Header
from sqlalchemy.orm import Session
from app.database import get_db
from app import models, auth, schemas
from pydantic import BaseModel, EmailStr, Field, field_validator
from app.core.config import settings
from app.core.rate_limiter import limiter

router = APIRouter()

class FreeOnboardingRequest(BaseModel):
    business_name: str
    slug: str
    admin_email: EmailStr
    admin_name: str
    phone: str | None = None

def _require_onboarding_key(x_onboarding_key: str | None = Header(default=None)):
    """Endpoint servidor-a-servidor: exige la clave compartida ONBOARDING_API_KEY.
    Sin la variable configurada queda deshabilitado (antes era público y creaba
    cuentas con la contraseña fija "123456")."""
    expected = settings.ONBOARDING_API_KEY
    if not expected:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")
    if not x_onboarding_key or not hmac.compare_digest(x_onboarding_key, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No autorizado")


@router.post("/free")
@limiter.limit("5/minute")
def create_free_account(
    request: Request,
    data: FreeOnboardingRequest,
    db: Session = Depends(get_db),
    _key: None = Depends(_require_onboarding_key),
):
    """
    Crea una cuenta FREE de forma automatizada.
    Usado por el flujo de WhatsApp (requiere el header X-Onboarding-Key).
    """
    temp_password = secrets.token_urlsafe(9)
    # Sin sesión no hay contexto de tenant: las tablas con RLS rechazarían los inserts.
    from app.core.tenant_context import apply_bypass_rls
    apply_bypass_rls(db)
    # 1. Verificar si el slug ya existe
    existing_tenant = db.query(models.Tenant).filter(models.Tenant.slug == data.slug).first()
    if existing_tenant:
        raise HTTPException(status_code=400, detail="El identificador (slug) ya está en uso. Prueba con otro.")

    # 2. Verificar si el email ya existe
    existing_user = db.query(models.User).filter(models.User.email == data.admin_email).first()
    if existing_user:
        raise HTTPException(status_code=400, detail="El correo electrónico ya está registrado.")

    # 3. Buscar el Plan FREE
    free_plan = db.query(models.SubscriptionPlan).filter(models.SubscriptionPlan.code == "FREE").first()         or db.query(models.SubscriptionPlan).filter(models.SubscriptionPlan.name == "FREE").first()
    if not free_plan:
        raise HTTPException(status_code=500, detail="Error de configuración: Plan FREE no encontrado en el sistema.")

    try:
        # 4. Tenant + admin + módulos + permisos (mismo camino que el admin y el
        # registro autoservicio). Antes creaba el usuario con un campo inexistente.
        from app.services.tenant_provisioning import provision_tenant
        new_tenant, new_user = provision_tenant(
            db,
            subscription_plan=free_plan,
            admin_name=data.admin_name,
            admin_password_hash=auth.get_password_hash(temp_password),  # temporal, única por cuenta
            seed_workflow=True,
            name=data.business_name,
            slug=data.slug,
            email=data.admin_email,
            phone=data.phone,
        )
        db.commit()
        db.refresh(new_tenant)
        db.refresh(new_user)

        return {
            "status": "success",
            "message": "Cuenta FREE creada exitosamente",
            "access_url": f"/login?slug={new_tenant.slug}",
            "credentials": {
                "email": new_user.email,
                "password": f"{temp_password} (Cámbiala al ingresar)"
            }
        }

    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Error al crear la cuenta: {str(e)}")


# ---------------------------------------------------------------------------
# Puesta en marcha (services/setup_guide.py): guía de Configuración y aviso del inicio
# ---------------------------------------------------------------------------
from app.auth import get_current_user
from app.api.deps_features import check_feature
from app.api.internal.admin.rbac.router import check_permission
from app.api.internal.catalog.schemas import WeightPricingCreate
from app.services import quick_start, setup_guide
from app.utils import tz
from app.utils.sanitize import sanitize_text


@router.get("/progress")
def onboarding_progress(db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    """`show` = aviso del inicio: queda algo necesario y no lo cerraron. La guía de Configuración
    está siempre disponible para el administrador (`available`), sin vencimiento."""
    tenant = db.query(models.Tenant).filter(models.Tenant.id == current_user.tenant_id).first()
    if not tenant or current_user.role not in (models.UserRole.admin, models.UserRole.creator):
        return {"available": False, "show": False, "steps": [], "stages": [], "done": 0, "total": 0, "complete": False}
    data = setup_guide.progress_for(db, [tenant])[tenant.id]
    return {**data, "available": True, "show": not data["complete"] and tenant.onboarding_dismissed_at is None}


def _admin_tenant(db: Session, user: models.User) -> models.Tenant:
    if user.role not in (models.UserRole.admin, models.UserRole.creator):
        raise HTTPException(status_code=403, detail="Solo el administrador puede configurar el crematorio")
    tenant = db.query(models.Tenant).filter(models.Tenant.id == user.tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")
    return tenant


class QuickPlan(BaseModel):
    key: Literal["colectivo", "individual", "homenaje"]
    name: str = Field(min_length=2, max_length=60)
    price: float = Field(gt=0, le=100_000_000)
    extras: list[Literal["retiro", "entrega", "certificado", "huella"]] = []

    @field_validator("name", mode="before")
    @classmethod
    def _clean(cls, v):
        return " ".join(sanitize_text(v).split()) if isinstance(v, str) else v


class QuickStartIn(BaseModel):
    plans: list[QuickPlan] = Field(default=[], max_length=3)
    tiers: list[WeightPricingCreate] = Field(default=[], max_length=20)


@router.get("/quick-start")
def quick_start_options(db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    """Planes y rangos de ejemplo de la guía (services/quick_start.py)."""
    return quick_start.options(db, _admin_tenant(db, current_user))


@router.post("/quick-start")
def quick_start_create(data: QuickStartIn, db: Session = Depends(get_db),
                       current_user: models.User = Depends(get_current_user)):
    tenant = _admin_tenant(db, current_user)
    if data.plans:
        check_permission("servicios", "create")(db=db, current_user=current_user)
    if data.tiers:
        check_permission("configuracion", "edit")(db=db, current_user=current_user)
        check_feature("configuracion:formulario", default=True)(current_user=current_user)
    return quick_start.create(db, tenant, data.plans, data.tiers)


@router.post("/official-links")
def quick_official_links(db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    """Crea y elige los enlaces oficiales que faltan."""
    tenant = _admin_tenant(db, current_user)
    check_feature("configuracion:enlaces_oficiales", default=True)(current_user=current_user)
    return quick_start.complete_official_links(db, tenant, current_user.id)


@router.post("/dismiss")
def dismiss_onboarding(db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    if current_user.role != models.UserRole.admin:
        raise HTTPException(status_code=403, detail="Solo el administrador puede ocultar esta guía")
    tenant = db.query(models.Tenant).filter(models.Tenant.id == current_user.tenant_id).first()
    tenant.onboarding_dismissed_at = tz.get_now()
    db.commit()
    return {"ok": True}
