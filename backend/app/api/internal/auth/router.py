import hashlib
import logging
from urllib.parse import urlparse

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status, Request, Response
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import func, text, or_
from app.database import get_db
from app import models
from app import schemas
from app import auth
from datetime import datetime, timedelta
from pydantic import BaseModel, EmailStr
from typing import Optional, List
from app.utils import tz
from app.api.internal.common.dashboard import services as dashboard_services
from app.api.internal.common.notifications import audience as notif_audience
from app.api.deps_features import check_feature

router = APIRouter()

from fastapi.security import OAuth2PasswordRequestForm

from app.core.rate_limiter import limiter
from app.core.config import settings

LAST_SEEN_EVERY = timedelta(minutes=10)


def touch_last_seen(db: Session, user, force: bool = False) -> None:
    """Marca el último uso del panel (como mucho cada 10 min, para no escribir en
    cada carga). Lo usan las métricas del SuperAdmin («En riesgo»)."""
    now = tz.get_now()
    last = user.last_seen_at
    if not force and last is not None and now - (last if last.tzinfo else last.replace(tzinfo=now.tzinfo)) < LAST_SEEN_EVERY:
        return
    try:
        user.last_seen_at = now
        db.commit()
    except Exception:  # noqa: BLE001 - nunca debe impedir entrar al panel
        db.rollback()


@router.post("/login", response_model=schemas.Token)
@limiter.limit(settings.RATE_LIMIT_LOGIN)
def login_for_access_token(
    request: Request, # Request object is required for SlowAPI
    response: Response,
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db)
):
    # En OAuth2PasswordRequestForm, 'username' es el campo para el email
    user = db.query(models.User).filter(
        models.User.email == form_data.username
    ).first()

    if not user:
        # Hash dummy para igualar el tiempo de respuesta cuando el email no
        # existe: sin esto, la diferencia de timing (pbkdf2 solo se ejecuta si
        # hay usuario) permite enumerar emails registrados.
        auth.pwd_context.dummy_verify()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Credenciales incorrectas",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not auth.verify_password(form_data.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Credenciales incorrectas",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    touch_last_seen(db, user, force=True)
    access_token_expires = timedelta(minutes=auth.ACCESS_TOKEN_EXPIRE_MINUTES)
    token_data = {
        "sub": str(user.id),
        "tenant_id": str(user.tenant_id) if user.tenant_id is not None else None,
        "role": user.role,
        "ver": user.token_version,
    }
    access_token = auth.create_access_token(
        data=token_data,
        expires_delta=access_token_expires
    )
    # S-01/S-02: la sesión vive en cookies httpOnly (viajan por el proxy de
    # Next). El body mantiene el token por compatibilidad (scripts, OAuth2
    # password flow de /docs).
    refresh_token = auth.create_refresh_token(db, user, request)
    auth.set_auth_cookies(response, access_token, refresh_token)
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": user
    }


@router.post("/refresh", response_model=schemas.Token)
@limiter.limit("20/minute")
def refresh_session(
    request: Request, # Request object is required for SlowAPI
    response: Response,
    db: Session = Depends(get_db)
):
    """
    Rota el refresh token (cookie saasc_refresh) y emite un access token
    nuevo. El frontend lo invoca automáticamente ante un 401.
    """
    raw_refresh = request.cookies.get(auth.REFRESH_COOKIE_NAME)
    if not raw_refresh:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesión expirada o token inválido.",
        )
    user, new_refresh = auth.rotate_refresh_token(db, raw_refresh, request)
    touch_last_seen(db, user)

    access_token = auth.create_access_token(
        data={
            "sub": str(user.id),
            "tenant_id": str(user.tenant_id) if user.tenant_id is not None else None,
            "role": user.role,
            "ver": user.token_version,
        },
        expires_delta=timedelta(minutes=auth.ACCESS_TOKEN_EXPIRE_MINUTES),
    )
    auth.set_auth_cookies(response, access_token, new_refresh)
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": user,
    }


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db)
):
    """
    Revoca el refresh token activo y limpia las cookies de sesión.
    No exige access token válido: un logout siempre debe poder completarse.
    """
    raw_refresh = request.cookies.get(auth.REFRESH_COOKIE_NAME)
    if raw_refresh:
        db_token = db.query(models.RefreshToken).filter(
            models.RefreshToken.token_hash == auth._hash_refresh_token(raw_refresh),
            models.RefreshToken.revoked_at.is_(None),
        ).first()
        if db_token:
            db_token.revoked_at = tz.get_now()
            db.commit()
    auth.clear_auth_cookies(response)
    return {"detail": "Sesión cerrada"}

# --- Recuperación de contraseña (usuarios de los crematorios) ---
# Mismo esquema que el portal veterinario: enlace firmado de 30 min que deja de
# valer apenas cambia la contraseña (uso único). El SuperAdmin queda fuera a
# propósito: su cuenta no se recupera por correo.

logger = logging.getLogger(__name__)

RESET_TOKEN_MINUTES = 30
RESET_ROLE = "tenant_password_reset"  # no sirve como sesión: ningún rol real se llama así
MIN_PASSWORD_LENGTH = 8
_GENERIC_FORGOT_MSG = "Si el correo está registrado, te enviamos un enlace para restablecer tu contraseña."


def _password_fingerprint(password_hash: str) -> str:
    return hashlib.sha256((password_hash or "").encode()).hexdigest()[:16]


def _tenant_app_url() -> str:
    if settings.TENANT_APP_URL:
        return settings.TENANT_APP_URL.rstrip("/")
    parsed = urlparse(settings.FRONTEND_URL)
    host = parsed.netloc
    if host.startswith("www."):
        host = host[4:]
    return f"{parsed.scheme or 'https'}://app.{host}"


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str


async def _send_reset_email(to_email: str, name: str, url: str) -> None:
    from app.services.email import send_password_reset_email
    try:
        await send_password_reset_email(
            to_email, name, url,
            portal="Panel del crematorio", subject="Restablece tu contraseña de Vinzer",
        )
    except Exception:  # noqa: BLE001 - el endpoint responde igual; se registra el fallo
        logger.exception("No se pudo enviar el correo de restablecimiento de contraseña")


def _resettable_user(db: Session, **filters):
    return db.query(models.User).filter(
        models.User.is_active == True,  # noqa: E712
        models.User.role != models.UserRole.creator,
        *[getattr(models.User, k) == v for k, v in filters.items()],
    )


@router.post("/forgot-password")
@limiter.limit("3/minute")
def forgot_password(
    request: Request,
    data: ForgotPasswordRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """Envía un enlace para restablecer la contraseña. Responde lo mismo exista o
    no el correo, para no revelar qué cuentas están registradas."""
    user = _resettable_user(db).filter(
        func.lower(models.User.email) == data.email.strip().lower()
    ).first()
    if user:
        token = auth.create_access_token(
            data={"sub": str(user.id), "role": RESET_ROLE, "pwh": _password_fingerprint(user.password_hash)},
            expires_delta=timedelta(minutes=RESET_TOKEN_MINUTES),
        )
        url = f"{_tenant_app_url()}/restablecer?token={token}"
        background_tasks.add_task(_send_reset_email, user.email, user.name, url)
    return {"detail": _GENERIC_FORGOT_MSG}


@router.post("/reset-password")
@limiter.limit("10/minute")
def reset_password(
    request: Request,
    data: ResetPasswordRequest,
    db: Session = Depends(get_db),
):
    """Define una nueva contraseña con el enlace del correo (30 min, uso único)
    y cierra todas las sesiones abiertas de esa cuenta."""
    invalid = HTTPException(status_code=400, detail="El enlace no es válido o ya venció.")
    payload = auth.decode_access_token(data.token)
    if not payload or payload.get("role") != RESET_ROLE or not str(payload.get("sub") or "").isdigit():
        raise invalid
    if len(data.new_password or "") < MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=422, detail=f"La contraseña debe tener al menos {MIN_PASSWORD_LENGTH} caracteres.")

    user = _resettable_user(db, id=int(payload["sub"])).first()
    if not user or payload.get("pwh") != _password_fingerprint(user.password_hash):
        raise invalid

    user.password_hash = auth.get_password_hash(data.new_password)
    user.token_version = (user.token_version or 0) + 1  # invalida los access tokens vigentes
    db.commit()
    auth.revoke_user_refresh_tokens(db, user.id)
    return {"detail": "Contraseña actualizada. Ya puedes ingresar con tu nueva contraseña."}


class AdminCredentials(BaseModel):
    admin_name: str
    admin_password: str


@router.post("/register-tenant", response_model=schemas.TenantInDB)
def register_tenant(
    tenant_in: schemas.TenantCreate,
    credentials: AdminCredentials,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_creator)
):
    """
    Crea un tenant + su usuario admin inicial.

    Restringido a SuperAdmin (creator). Las credenciales del admin viajan en el
    body (nunca como query param, para no filtrarlas a los logs de acceso).
    """
    # Validar unicidad de email antes de crear (evita 500 por constraint y duplicados)
    if tenant_in.email:
        existing = db.query(models.User).filter(models.User.email == tenant_in.email).first()
        if existing:
            raise HTTPException(status_code=400, detail="El email ya está registrado.")

    # 1. Create Tenant
    db_tenant = models.Tenant(
        name=tenant_in.name,
        rut=tenant_in.rut,
        email=tenant_in.email,
        phone=tenant_in.phone
    )
    db.add(db_tenant)
    db.commit()
    db.refresh(db_tenant)

    # 2. Create Admin User for this Tenant
    hashed_password = auth.get_password_hash(credentials.admin_password)
    db_user = models.User(
        tenant_id=db_tenant.id,
        name=credentials.admin_name,
        email=tenant_in.email, # Using tenant email as admin email for simplicity initially
        password_hash=hashed_password,
        role=models.UserRole.admin
    )
    db.add(db_user)
    db.commit()

    return db_tenant
@router.get("/me", response_model=schemas.UserInDB)
def read_users_me(current_user: models.User = Depends(auth.get_current_user)):
    return current_user

@router.get("/bootstrap", response_model=schemas.BootstrapResponse)
def get_bootstrap(
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(get_db)
):
    """
    Consolidated bootstrap endpoint that returns all initialization data in a single request.
    Replaces multiple calls to /me, /tenants/me, /rbac/modules, /notifications.
    
    Performance: ~60% reduction in latency, 75% fewer database queries.
    """
    from sqlalchemy.orm import selectinload
    
    # Optimized query with eager loading
    user = db.query(models.User).options(
        selectinload(models.User.tenant).options(
            selectinload(models.Tenant.subscription_plan),
            selectinload(models.Tenant.billing_info)
        )
    ).filter(models.User.id == current_user.id).first()
    
    if not user:
        raise HTTPException(
            status_code=404,
            detail=f"Usuario (ID: {current_user.id}) no encontrado en la base de datos actual."
        )
    touch_last_seen(db, user)

    if not user.tenant:
        raise HTTPException(
            status_code=404,
            detail=f"Empresa (Tenant ID: {user.tenant_id}) no encontrada para el usuario {user.email}."
        )

    # Set RLS context so INSERTs (ThemeConfig, permissions) are allowed
    from app.core.tenant_context import apply_tenant_rls
    apply_tenant_rls(db, user.tenant_id)

    # Get RBAC permissions
    permissions = db.query(models.UserModulePermission).filter(
        models.UserModulePermission.user_id == user.id
    ).all()
    
    # If no permissions exist, initialize them
    if not permissions:
        tenant_configs = db.query(models.TenantModuleConfig).filter(
            models.TenantModuleConfig.tenant_id == user.tenant_id,
            models.TenantModuleConfig.role == user.role,
            models.TenantModuleConfig.is_active == True
        ).all()
        
        # --- Lógica de Auto-recuperación (Self-healing) ---
        if not tenant_configs:
            # 1. Identificar módulos permitidos por plan (respetando tiempos de vida)
            from app.services.plan_features import effective_allowed_modules
            base_modules = ["dashboard", "perfil", "configuracion"]
            allowed_modules = list(base_modules)
            _eff_plan = user.tenant.effective_plan
            if _eff_plan and _eff_plan.allowed_modules:
                allowed_modules.extend(effective_allowed_modules(_eff_plan, tenant=user.tenant))
            
            # 2. Crear configuración por defecto para el tenant (solo si es Admin, los otros roles vendrán después o se heredarán)
            all_modules = db.query(models.Module).all()
            for m in all_modules:
                is_active = m.key in allowed_modules
                new_cfg = models.TenantModuleConfig(
                    tenant_id=user.tenant_id,
                    role=user.role,
                    module_key=m.key,
                    is_active=is_active
                )
                db.add(new_cfg)
            db.commit()
            
            # 3. Recargar configs recién creadas
            tenant_configs = db.query(models.TenantModuleConfig).filter(
                models.TenantModuleConfig.tenant_id == user.tenant_id,
                models.TenantModuleConfig.role == user.role,
                models.TenantModuleConfig.is_active == True
            ).all()

        for cfg in tenant_configs:
            is_admin = user.role == models.UserRole.admin
            key = cfg.module_key
            if key == "pets": key = "mascotas"
            if key == "customers": key = "clientes"
            
            new_perm = models.UserModulePermission(
                user_id=user.id,
                module_key=key,
                is_active=True,
                actions={"view": True, "create": True, "edit": True, "delete": is_admin}
            )
            db.add(new_perm)
        
        db.commit()
        permissions = db.query(models.UserModulePermission).filter(
            models.UserModulePermission.user_id == user.id
        ).all()
    
    # 4. Get Theme Config
    theme_config = db.query(models.ThemeConfig).filter(
        models.ThemeConfig.tenant_id == user.tenant_id
    ).first()
    
    if not theme_config:
        theme_config = models.ThemeConfig(
            tenant_id=user.tenant_id,
            theme_mode="auto",
            auto_light_start="06:00",
            auto_light_end="18:00"
        )
        db.add(theme_config)
        db.flush()  # Persist to DB without ending transaction (avoids RLS refresh issue)
    
    # 5. Get Active Announcements
    announcements_query = db.query(models.TenantAnnouncement).filter(
        models.TenantAnnouncement.is_active == True,
        (models.TenantAnnouncement.tenant_id == user.tenant_id) | (models.TenantAnnouncement.tenant_id == None)
    )
    all_announcements = announcements_query.all()
    
    viewed_ids = [v.announcement_id for v in db.query(models.UserAnnouncementView).filter(
        models.UserAnnouncementView.user_id == user.id
    ).all()]
    
    active_announcements = [
        a for a in all_announcements 
        if not a.show_once or a.id not in viewed_ids
    ]
    active_announcements.sort(key=lambda x: x.priority, reverse=True)
    
    # 6. Notificaciones: se filtran por rol más abajo, una vez resuelto el RBAC

    # 7. Get Pending Submissions (Latest 10)
    submissions = db.query(models.FormSubmission).filter(
        models.FormSubmission.tenant_id == user.tenant_id,
        models.FormSubmission.status.notin_(("processed", "deleted")),  # con orden / en la papelera
    ).order_by(models.FormSubmission.created_at.desc()).limit(10).all()

    formatted_submissions = []
    for s in submissions:
        formatted_submissions.append(schemas.SubmissionListItem(
            id=s.id,
            owner_name=s.owner_data.get("fullName", "N/A") if s.owner_data else "N/A",
            pet_name=s.pet_data.get("name", "N/A") if s.pet_data else "N/A",
            pet_type=s.pet_data.get("type", "N/A") if s.pet_data else "N/A",
            region=s.owner_data.get("region") if s.owner_data else None,
            city=(s.owner_data.get("commune") or s.owner_data.get("city") or s.owner_data.get("Ciudad")) if s.owner_data else None,
            status=s.status,
            created_at=s.created_at
        ))

    # 8. Dashboard Summary (sin listas de órdenes: el dashboard las pide a /dashboard/summary)
    dashboard_summary = dashboard_services.build_dashboard_summary(db, user.tenant, include_lists=False, current_user=user)

    # 9. Get Templates
    # Incluye las plantillas propias del tenant + las GLOBALES del sistema
    # (tenant_id IS NULL, creadas desde el admin). RLS lo permite vía la política
    # farewell_global_read_policy (migración 010).
    farewell_templates = db.query(models.FarewellTemplate).filter(
        or_(
            models.FarewellTemplate.tenant_id == user.tenant_id,
            models.FarewellTemplate.tenant_id.is_(None),
        )
    ).all()
    
    document_templates = db.query(models.CertificateTemplate).filter(
        or_(
            models.CertificateTemplate.tenant_id == user.tenant_id,
            models.CertificateTemplate.tenant_id.is_(None),
        ),
        # Solo plantillas de certificado: el recibo de suscripción no se emite desde aquí
        or_(
            models.CertificateTemplate.category.is_(None),
            models.CertificateTemplate.category != "recibo_suscripcion",
        ),
    ).all()

    # 10. Get Catalog (Services & Plans)
    from sqlalchemy.orm import selectinload
    services_list = db.query(models.Service).filter(
        models.Service.tenant_id == user.tenant_id,
        models.Service.is_active == True
    ).all()
    
    plans_list = db.query(models.Plan).options(
        selectinload(models.Plan.services)
    ).filter(
        models.Plan.tenant_id == user.tenant_id,
        models.Plan.is_active == True
    ).all()

    # 11. Get Inventory Catalogs (Categories & Providers)
    product_categories = db.query(models.Category).filter(
        models.Category.tenant_id == user.tenant_id
    ).all()
    
    product_providers = db.query(models.Provider).filter(
        models.Provider.tenant_id == user.tenant_id
    ).all()

    # 12. Get Operations Workflow Steps
    operation_steps = db.query(models.WorkflowStep).filter(
        models.WorkflowStep.tenant_id == user.tenant_id,
        models.WorkflowStep.is_active == True
    ).order_by(models.WorkflowStep.order_index).all()

    # --- Dynamic Plan-to-Permission Sync (capa de plan + capa de rol/blueprint) ---
    # 1. Universo de módulos del plan efectivo (techo del tenant, respetando trials)
    from app.services.plan_features import (
        PLAN_EXEMPT_MODULES,
        effective_allowed_modules,
        build_tenant_effective_features,
    )
    allowed_plan_modules = effective_allowed_modules(user.tenant.effective_plan, tenant=user.tenant) if user.tenant.effective_plan else []
    base_required = list(PLAN_EXEMPT_MODULES)
    master_keys = list(set(allowed_plan_modules + base_required))

    # 2. Capa de ROL (blueprint global). Si el rol TIENE blueprint definido es
    #    autoritativo: los módulos fuera de él quedan sin acceso para ese rol,
    #    aunque el plan los permita o existan permisos por-usuario obsoletos.
    #    Admin y creator quedan exentos (mantienen todo lo que el plan permita).
    role_is_privileged = user.role in (models.UserRole.admin, models.UserRole.creator)
    role_blueprint = (
        [] if role_is_privileged
        else db.query(models.RoleModuleBlueprint).filter(
            models.RoleModuleBlueprint.role == user.role
        ).all()
    )
    role_allowed_keys = None  # None => sin restricción de rol (comportamiento previo)
    mandatory_keys = set()
    if role_blueprint:
        mandatory_keys = {b.module_key for b in role_blueprint if b.is_mandatory}
        # Solo 'perfil' es base siempre-permitido; 'dashboard' es controlable por
        # rol (debe estar en el blueprint del rol para quedar habilitado).
        role_allowed_keys = {b.module_key for b in role_blueprint} | {"perfil"}

    # 3. Capa de TENANT: el admin del tenant puede apagar opcionales (no los
    #    mandatorios). Un opcional sin configuración del tenant queda VISIBLE
    #    por defecto. Solo aplica cuando el rol tiene blueprint autoritativo.
    tenant_disabled = set()
    if role_allowed_keys is not None:
        for c in db.query(models.TenantModuleConfig).filter(
            models.TenantModuleConfig.tenant_id == user.tenant_id,
            models.TenantModuleConfig.role == user.role,
        ).all():
            if not c.is_active and c.module_key not in mandatory_keys:
                tenant_disabled.add(c.module_key)

    # 4. Map de permisos por-usuario para overrides granulares
    existing_perms_map = {p.module_key: p for p in permissions}

    # 5. Construir lista final de permisos efectivos
    final_rbac_permissions = []
    for m_key in master_keys:
        role_denies = role_allowed_keys is not None and m_key not in role_allowed_keys

        if role_denies:
            # Sin acceso por rol: forzar inactivo (ignora cualquier permiso
            # por-usuario heredado/obsoleto que otorgara el módulo).
            actions = (
                existing_perms_map[m_key].actions
                if m_key in existing_perms_map
                else {"view": True, "create": True, "edit": True, "delete": True}
            )
            final_rbac_permissions.append(
                models.UserModulePermission(
                    user_id=user.id, module_key=m_key, is_active=False, actions=actions
                )
            )
        elif m_key in existing_perms_map:
            # Permiso por-usuario explícito manda DENTRO de lo permitido por el rol
            final_rbac_permissions.append(existing_perms_map[m_key])
        else:
            # Self-healing: activo por defecto, salvo opcional apagado por el tenant
            is_active = m_key not in tenant_disabled
            final_rbac_permissions.append(
                models.UserModulePermission(
                    user_id=user.id,
                    module_key=m_key,
                    is_active=is_active,
                    actions={"view": True, "create": True, "edit": True, "delete": True}
                )
            )

    # --- Lo que llega a cada rol (el bootstrap lo recibe todo el equipo) ---
    active_keys = {p.module_key for p in final_rbac_permissions if p.is_active}
    owner = notif_audience.is_owner(user)

    # Montos del negocio solo para quien tiene acceso a Dashboard o Pagos
    if not role_is_privileged and not active_keys & {"dashboard", "pagos"}:
        dashboard_summary.stats.monthly_revenue = 0.0
        dashboard_summary.stats.pending_revenue = 0.0
        dashboard_summary.stats.previous_month_revenue = 0.0
        dashboard_summary.stats.previous_month_revenue_total = 0.0

    # Notificaciones según audiencia (dueño / órdenes / todos) y estado por usuario
    audiences = notif_audience.user_audiences(db, user, active_modules=None if owner else active_keys)
    visible_notifs = notif_audience.visible_notifications(db, user, audiences)
    unread_count = visible_notifs.count()
    notifications = visible_notifs.order_by(models.Notification.created_at.desc()).limit(20).all()

    if not owner:
        # Anuncios comerciales (promos/upsell) solo para el dueño
        active_announcements = [
            a for a in active_announcements if a.type not in notif_audience.OWNER_ONLY_ANNOUNCEMENT_TYPES
        ]
        # Solicitudes web (datos personales de clientes) solo para roles de órdenes
        if "ordenes" not in active_keys:
            formatted_submissions = []

    # Prepare tenant data with renewal date and cycle
    tenant_resp = schemas.BootstrapTenantData.model_validate(user.tenant)
    from app.services.public_form_config import normalize_form_config
    from app.services.official_links import official_form_preset
    tenant_resp.form_config = {
        "custom_forms": normalize_form_config(user.tenant.form_config).get("custom_forms", []),
        # Formulario oficial (Enlaces oficiales): «Compartir formulario» lo usa en el enlace permanente
        "official_form": official_form_preset(user.tenant),
    }

    from app.services import billing_exempt
    # Use consolidated fields from Tenant model
    tenant_resp.next_billing_date = user.tenant.billing_end_date
    tenant_resp.billing_cycle = user.tenant.billing_cycle

    # --- Acceso de demostración ---
    # Si hay demo vigente, el plan efectivo (demo) se refleja en subscription_plan
    # para que el frontend desbloquee las funciones; el banner usa los campos demo_*.
    tenant_resp.contracted_plan_name = (
        user.tenant.subscription_plan.name if user.tenant.subscription_plan else (user.tenant.plan or "FREE")
    )
    if user.tenant.demo_active and user.tenant.demo_plan:
        tenant_resp.subscription_plan = schemas.SubscriptionPlanInDB.model_validate(user.tenant.demo_plan)
        tenant_resp.demo_active = True
        tenant_resp.demo_plan_name = user.tenant.demo_plan.name
        tenant_resp.demo_expires_at = user.tenant.demo_expires_at

    # Aplicar tiempos de vida (trials) efectivos al plan serializado para el tenant
    if tenant_resp.subscription_plan and user.tenant.effective_plan:
        tenant_resp.subscription_plan.allowed_modules = allowed_plan_modules
        tenant_resp.subscription_plan.features = build_tenant_effective_features(
            user.tenant.effective_plan, user.tenant
        )
        
    # Fallback: Check most recent active subscription if Tenant dates are missing
    exempt_now = billing_exempt.is_exempt(user.tenant)
    tenant_resp.billing_exempt = billing_exempt.public(user.tenant)
    if exempt_now and not user.tenant.billing_exempt.get("until"):
        tenant_resp.next_billing_date = None  # gratis para siempre: nada vence
    elif not tenant_resp.next_billing_date:
        latest_sub = db.query(models.TenantSubscription).filter(
            models.TenantSubscription.tenant_id == user.tenant.id,
            models.TenantSubscription.status == "active"
        ).order_by(models.TenantSubscription.end_date.desc()).first()
        
        if latest_sub:
            tenant_resp.next_billing_date = latest_sub.end_date
            if not tenant_resp.billing_cycle:
                tenant_resp.billing_cycle = latest_sub.billing_cycle

    # Telemetría de módulos (sidebar tracking on/off)
    saas_cfg = db.query(models.SaaSConfig.module_tracking_enabled).first()
    tracking_enabled = bool(saas_cfg[0]) if saas_cfg else False

    # Build response
    return schemas.BootstrapResponse(
        user=schemas.BootstrapUserData.model_validate(user),
        tenant=tenant_resp,
        rbac=schemas.BootstrapRBACData(
            modules=[schemas.BootstrapModulePermission.model_validate(p) for p in final_rbac_permissions],
            role=user.role
        ),
        theme=schemas.ThemeConfigInDB.model_validate(theme_config),
        announcements=[schemas.AnnouncementInDB.model_validate(a) for a in active_announcements],
        dashboard=dashboard_summary,
        notifications=[schemas.NotificationInDB.model_validate(n) for n in notifications],
        submissions=formatted_submissions,
        farewell_templates=[schemas.FarewellTemplate.model_validate(t) for t in farewell_templates],
        document_templates=[schemas.CertificateTemplateInDB.model_validate(t) for t in document_templates],
        services=[schemas.ServiceInDB.model_validate(s) for s in services_list],
        plans=[schemas.PlanInDB.model_validate(p) for p in plans_list],
        product_categories=[schemas.CategoryInDB.model_validate(c) for c in product_categories],
        product_providers=[schemas.ProviderInDB.model_validate(p) for p in product_providers],
        operation_steps=[schemas.WorkflowStepInDB.model_validate(s) for s in operation_steps],
        metadata=schemas.BootstrapMetadata(
            unread_notifications=unread_count,
            pending_submissions=len([s for s in formatted_submissions if s.status == "pending"]),
            pending_product_requests=_pending_product_requests(db, current_user),
            ops_in_progress=_ops_in_progress(db, current_user),
            module_tracking_enabled=tracking_enabled,
        )
    )

def _ops_in_progress(db, user) -> int:
    """Órdenes en proceso (badge «Panel de Trabajo»); solo para roles que ven el panel."""
    if not getattr(user, "tenant_id", None):
        return 0
    try:
        from app.api.internal.operations.operations import board
        if user.role not in board.OPS_ROLES:
            return 0
        return board.in_progress_count(db, user.tenant_id)
    except Exception:  # noqa: BLE001 - el bootstrap nunca debe fallar por el contador
        return 0


def _pending_product_requests(db, user) -> int:
    """Solicitudes de productos pendientes del crematorio (badge celeste del Sidebar)."""
    if not getattr(user, "tenant_id", None):
        return 0
    try:
        from app.api.internal.catalog.models import ProductRequest
        return db.query(ProductRequest).filter(ProductRequest.tenant_id == user.tenant_id,
                                               ProductRequest.status == "pending").count()
    except Exception:  # noqa: BLE001 - el bootstrap nunca debe fallar por el contador
        return 0


class UserUpdateMe(BaseModel):
    name: Optional[str] = None
    email: Optional[EmailStr] = None

@router.patch("/me", response_model=schemas.UserInDB)
def update_user_me(
    user_in: UserUpdateMe,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    if user_in.name:
        current_user.name = user_in.name
    if user_in.email:
        # Verificar si el email ya existe en otro usuario
        existing_user = db.query(models.User).filter(models.User.email == user_in.email, models.User.id != current_user.id).first()
        if existing_user:
            raise HTTPException(status_code=400, detail="El email ya está registrado")
        current_user.email = user_in.email
    
    db.add(current_user)
    db.commit()
    db.refresh(current_user)
    return current_user

class PasswordChange(BaseModel):
    old_password: str
    new_password: str

@router.post("/change-password")
def change_password(
    password_data: PasswordChange,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    if not auth.verify_password(password_data.old_password, current_user.password_hash):
        raise HTTPException(status_code=400, detail="Contraseña anterior incorrecta")

    current_user.password_hash = auth.get_password_hash(password_data.new_password)
    # Invalida cualquier otra sesión activa con la contraseña anterior.
    current_user.token_version = (current_user.token_version or 0) + 1
    db.add(current_user)
    db.commit()
    # Revoca los refresh tokens de las demás sesiones (la actual recibe uno nuevo).
    auth.revoke_user_refresh_tokens(db, current_user.id)

    # Devolvemos un token nuevo (con el ver actualizado) para que la sesión que
    # acaba de cambiar la contraseña NO se desloguee, y renovamos las cookies.
    new_token = auth.create_access_token(
        data={
            "sub": str(current_user.id),
            "tenant_id": str(current_user.tenant_id) if current_user.tenant_id is not None else None,
            "role": current_user.role,
            "ver": current_user.token_version,
        },
        expires_delta=timedelta(minutes=auth.ACCESS_TOKEN_EXPIRE_MINUTES),
    )
    new_refresh = auth.create_refresh_token(db, current_user, request)
    auth.set_auth_cookies(response, new_token, new_refresh)
    return {
        "detail": "Contraseña actualizada exitosamente",
        "access_token": new_token,
        "token_type": "bearer",
    }

@router.get("/users", response_model=List[schemas.UserInDB])
def get_tenant_users(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user)
):
    """Lista todos los usuarios del tenant (solo para admins)."""
    if current_user.role not in (models.UserRole.admin, models.UserRole.creator):
        raise HTTPException(status_code=403, detail="No tienes permisos para ver usuarios")
    
    users = db.query(models.User).filter(models.User.tenant_id == current_user.tenant_id).all()
    return users

class UserStatusToggle(BaseModel):
    is_active: bool

@router.patch("/users/{user_id}/toggle", response_model=schemas.UserInDB)
def toggle_user_status(
    user_id: int,
    status_data: UserStatusToggle,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
    _f: bool = Depends(check_feature("configuracion:usuarios", default=True))
):
    """Activa o desactiva un usuario del tenant (solo para admins)."""
    if current_user.role not in (models.UserRole.admin, models.UserRole.creator):
        raise HTTPException(status_code=403, detail="No tienes permisos para modificar usuarios")
    
    user = db.query(models.User).filter(
        models.User.id == user_id, 
        models.User.tenant_id == current_user.tenant_id
    ).first()
    
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    
    if user.id == current_user.id:
        raise HTTPException(status_code=400, detail="No puedes desactivar tu propia cuenta")
    
    user.is_active = status_data.is_active
    db.commit()
    db.refresh(user)
    return user

@router.patch("/users/{user_id}", response_model=schemas.UserInDB)
def update_user_info(
    user_id: int,
    user_in: schemas.UserUpdateMe, # Reusing this schema for basic info
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
    _f: bool = Depends(check_feature("configuracion:usuarios", default=True))
):
    """Actualiza la información básica de un usuario (solo admin)."""
    if current_user.role not in (models.UserRole.admin, models.UserRole.creator):
        raise HTTPException(status_code=403, detail="No tienes permisos")
    
    user = db.query(models.User).filter(
        models.User.id == user_id, 
        models.User.tenant_id == current_user.tenant_id
    ).first()
    
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    
    if user_in.name:
        user.name = user_in.name
    if user_in.email:
        user.email = user_in.email
    if user_in.password:
        user.password_hash = auth.get_password_hash(user_in.password)
        # Resetear la contraseña invalida las sesiones activas de ese usuario.
        user.token_version = (user.token_version or 0) + 1
        auth.revoke_user_refresh_tokens(db, user.id)

    db.commit()
    db.refresh(user)
    return user

@router.get("/users/{user_id}/permissions", response_model=List[schemas.UserPermissionBase])
def get_user_permissions(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
    _f: bool = Depends(check_feature("configuracion:roles", default=True))
):
    """Obtiene los permisos granulares de un usuario."""
    if current_user.role not in (models.UserRole.admin, models.UserRole.creator):
        raise HTTPException(status_code=403, detail="No tienes permisos")

    user = db.query(models.User).filter(
        models.User.id == user_id,
        models.User.tenant_id == current_user.tenant_id
    ).first()
    
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    # Get all modules available for the tenant/role
    # For now, we'll just return what's in UserModulePermission
    # and initialize if empty
    perms = db.query(models.UserModulePermission).filter(models.UserModulePermission.user_id == user_id).all()
    
    if not perms:
        # Check tenant/role config to initialize
        tenant_configs = db.query(models.TenantModuleConfig).filter(
            models.TenantModuleConfig.tenant_id == user.tenant_id,
            models.TenantModuleConfig.role == user.role,
            models.TenantModuleConfig.is_active == True
        ).all()
        
        for cfg in tenant_configs:
            is_admin = user.role == models.UserRole.admin
            key = cfg.module_key
            if key == "pets": key = "mascotas"
            if key == "customers": key = "clientes"
            
            new_perm = models.UserModulePermission(
                user_id=user_id,
                module_key=key,
                is_active=True,
                actions={
                    "view": True, 
                    "create": True,
                    "edit": True,
                    "delete": is_admin
                }
            )
            # Re-thinking the logic: 
            # If we want non-admins to have view/create/edit by default:
            # actions={"view": True, "create": True, "edit": True, "delete": is_admin}
            new_perm.actions = {"view": True, "create": True, "edit": True, "delete": is_admin}
            
            db.add(new_perm)
        db.commit()
        perms = db.query(models.UserModulePermission).filter(models.UserModulePermission.user_id == user_id).all()

    return perms

@router.put("/users/{user_id}/permissions")
def update_user_permissions(
    user_id: int,
    permissions_in: List[schemas.UserPermissionBase],
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.get_current_user),
    _f: bool = Depends(check_feature("configuracion:roles", default=True))
):
    """Actualiza todos los permisos granulares de un usuario."""
    if current_user.role not in (models.UserRole.admin, models.UserRole.creator):
        raise HTTPException(status_code=403, detail="No tienes permisos")

    user = db.query(models.User).filter(
        models.User.id == user_id,
        models.User.tenant_id == current_user.tenant_id
    ).first()
    
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    # Delete existing and recreate for simplicity or update
    db.query(models.UserModulePermission).filter(models.UserModulePermission.user_id == user_id).delete()
    
    for p in permissions_in:
        new_perm = models.UserModulePermission(
            user_id=user_id,
            module_key=p.module_key,
            is_active=p.is_active,
            actions=p.actions.model_dump()
        )
        db.add(new_perm)
    
    db.commit()
    return {"detail": "Permisos actualizados"}
