"""
Backend FastAPI - SaaS Crematorio
Arquitectura modular v1
# Force reload - 2026-02-05 16:50
"""
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from app.middleware.audit_middleware import AuditMiddleware
from datetime import datetime, timedelta
from fastapi import BackgroundTasks

from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from app.core.rate_limiter import limiter
import logging

# Configurar logging (Fase: Estabilización de Logs)
# RotatingFileHandler: los logs de acceso/errores no pueden crecer sin límite
# dentro del contenedor (10 MB x 5 archivos por réplica).
from logging.handlers import RotatingFileHandler

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    handlers=[
        logging.StreamHandler(),
        RotatingFileHandler("backend_access.log", maxBytes=10 * 1024 * 1024, backupCount=5, encoding="utf-8"),
    ]
)
logger = logging.getLogger("saas_crematorio")

# Logger dedicado para tracebacks de errores 500 (antes: open() síncrono por error).
error_logger = logging.getLogger("saas_crematorio.errors")
_error_handler = RotatingFileHandler("error_debug.log", maxBytes=10 * 1024 * 1024, backupCount=3, encoding="utf-8")
_error_handler.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
error_logger.addHandler(_error_handler)
error_logger.setLevel(logging.ERROR)

from app.core.config import settings as app_settings
from app.core.sentry import init_sentry, capture_exception as sentry_capture

# Antes de crear la app: así la integración de Sentry instrumenta FastAPI.
init_sentry()

# Listeners de la sesión: historial de planes/estado de los crematorios y aviso
# de límite de órdenes (services/tenant_events.py, services/limit_alerts.py).
from app.services import tenant_events, limit_alerts  # noqa: E402
tenant_events.register()
limit_alerts.register()
from app.services import order_snapshot  # noqa: E402  copia de planes/servicios en cada orden
order_snapshot.register()
from app.services import garden  # noqa: E402  avisa al jardín cuando cambian los datos de un crematorio
garden.register()

app = FastAPI(
    title="SaaS Crematorio API",
    version="1.0.0",
    description="API para gestión de crematorios",
    redirect_slashes=False,  # Prevent 307 redirects that trigger adblockers
    # En producción no se expone la documentación del API interno.
    docs_url=None if app_settings.IS_PRODUCTION else "/docs",
    redoc_url=None if app_settings.IS_PRODUCTION else "/redoc",
    openapi_url=None if app_settings.IS_PRODUCTION else "/openapi.json",
)

# Registrar el Limiter en la app (Fase 31: Rate Limiting)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    logger.error(f"422 Validation Error on {request.method} {request.url.path}: {exc.errors()}")
    # jsonable_encoder: los errores de validadores propios traen la excepción en
    # ctx (ValueError) y json.dumps fallaba con 500 en vez de responder 422.
    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(exc.errors())},
    )


app.add_middleware(AuditMiddleware)

# Global Rate Limit Middleware (Fase 31)
from app.middleware.global_rate_limit import GlobalRateLimitMiddleware
app.add_middleware(GlobalRateLimitMiddleware)

class ErrorLoggingMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        try:
            await self.app(scope, receive, send)
        except Exception as e:
            import uuid
            correlation_id = uuid.uuid4().hex[:12]
            error_logger.exception(
                f"[cid={correlation_id}] ERROR on {scope['method']} {scope['path']}"
            )
            # Este middleware responde el 500 y la excepción no sigue subiendo:
            # se envía a Sentry aquí, con el mismo id que ve el usuario.
            sentry_capture(e, correlation_id=correlation_id)

            response = JSONResponse(
                status_code=500,
                content={
                    "detail": "Ocurrió un error interno. Si persiste, contacta a soporte.",
                    "correlation_id": correlation_id,
                }
            )
            await response(scope, receive, send)

app.add_middleware(ErrorLoggingMiddleware)


# Backups automáticos: tarea de fondo con advisory lock (una sola réplica
# ejecuta el backup). Reemplaza al antiguo BackupSchedulerMiddleware, que
# dependía del tráfico HTTP y tenía una race entre réplicas.
@app.on_event("startup")
async def _start_backup_scheduler():
    import asyncio
    from app.services.backup_scheduler import backup_scheduler_loop
    asyncio.create_task(backup_scheduler_loop())


# Aviso de saldo bajo en OpenRouter (cada 6 h; ver services/ai_balance.py).
@app.on_event("startup")
async def _start_ai_balance_monitor():
    import asyncio
    from app.services.ai_balance import ai_balance_monitor_loop
    asyncio.create_task(ai_balance_monitor_loop())


# Recordatorios de aniversario luctuoso de memoriales (ver services/memorial_notifications.py).
@app.on_event("startup")
async def _start_memorial_anniversary_scheduler():
    import asyncio
    from app.services.memorial_notifications import memorial_anniversary_scheduler_loop
    asyncio.create_task(memorial_anniversary_scheduler_loop())

# Resumen diario del Jardín Vinzer a las familias (ver services/memorial_emails.py).
@app.on_event("startup")
async def _start_memorial_emails():
    import asyncio
    from app.services.memorial_emails import scheduler_loop
    asyncio.create_task(scheduler_loop())

# Invitación a reseña de Google 1-2 días después de entregar (ver services/google_review.py).
@app.on_event("startup")
async def _start_google_review_scheduler():
    import asyncio
    from app.services.google_review import google_review_scheduler_loop
    asyncio.create_task(google_review_scheduler_loop())

# WhatsApp EvoAPI: recupera cada 10 min los eventos que no llegaron por webhook (services/evoapi_webhooks.py).
@app.on_event("startup")
async def _start_evoapi_recovery():
    import asyncio
    from app.services.evoapi_webhooks import recovery_loop
    asyncio.create_task(recovery_loop())

# Mercado Pago: cada 15 min revisa los pagos de memoriales cuyo aviso no llegó (services/memorial_payments.py).
@app.on_event("startup")
async def _start_memorial_payments_recovery():
    import asyncio
    from app.services.memorial_payments import recovery_loop
    asyncio.create_task(recovery_loop())

# WhatsApp EvoAPI: cada 5 min revisa si el gateway responde y avisa al SuperAdmin si se cae (services/evoapi_health.py).
@app.on_event("startup")
async def _start_evoapi_health_watch():
    import asyncio
    from app.services.evoapi_health import health_watch_loop
    asyncio.create_task(health_watch_loop())

# Startup tasks removed. DDL migrations are handled by deployment scripts.

# CORS Configuration - DEBE IR AL FINAL para que se ejecute PRIMERO en el request
# Orígenes configurables por entorno vía CORS_ORIGINS (separados por coma);
# sin la variable se usan los defaults de app/core/config.py.
from app.core.config import settings
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    # Solo lo que el frontend realmente lee (descarga de backups).
    expose_headers=["Content-Disposition"],
)


# Static Files
# Static Files - Use absolute paths
# Reloading backend to apply model standardizations
import os
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
static_dir = os.path.join(BASE_DIR, "static")
storage_dir = os.path.join(BASE_DIR, "static", "storage")

app.mount("/static", StaticFiles(directory=static_dir), name="static")
app.mount("/storage", StaticFiles(directory=storage_dir), name="storage")

# ===== API v1 - Internal Endpoints =====

# Auth Module
from app.api.internal.auth.router import router as auth_router
app.include_router(auth_router, prefix="/api/internal/auth", tags=["Autenticación"])

# CRM Module
from app.api.internal.crm.customers.router import router as customers_router
from app.api.internal.crm.pets.router import router as pets_router
app.include_router(customers_router, prefix="/api/internal/customers", tags=["CRM - Clientes"])
app.include_router(pets_router, prefix="/api/internal/pets", tags=["CRM - Mascotas"])

# Operations Module
from app.api.internal.operations.cremations.router import router as cremations_router
from app.api.internal.operations.documents.router import router as documents_router
from app.api.internal.operations.operations.router import router as operations_router
app.include_router(cremations_router, prefix="/api/internal/cremations", tags=["Operaciones - Cremaciones"])
app.include_router(documents_router, prefix="/api/internal/ops-records", tags=["Operaciones - Documentos"])
app.include_router(operations_router, prefix="/api/internal/operations", tags=["Operaciones"])
from app.api.internal.operations.family.router import router as family_notices_router
app.include_router(family_notices_router, prefix="/api/internal/operations", tags=["Operaciones - Avisos a la familia"])

# Catalog Module
from app.api.internal.catalog.services.router import router as services_router
from app.api.internal.catalog.plans.router import router as plans_router
from app.api.internal.catalog.products.router import router as products_router
app.include_router(services_router, prefix="/api/internal/services", tags=["Catálogo - Servicios"])
app.include_router(plans_router, prefix="/api/internal/plans", tags=["Catálogo - Planes"])

# Memorials Module
from app.api.internal.memorials.router import router as memorials_router
app.include_router(memorials_router, prefix="/api/internal/memorials", tags=["Memoriales"])

# Payments Module

app.include_router(products_router, prefix="/api/internal/products", tags=["Catálogo - Productos"])

# Admin Module
from app.api.internal.admin.tenants.router import router as tenants_router
from app.api.internal.admin.rbac.router import router as rbac_router
from app.api.internal.admin.roles.router import router as roles_router
from app.api.internal.admin.audit.router import router as audit_router
from app.api.internal.admin.maintenance.router import router as maintenance_router
from app.api.internal.admin.billing.router import router as billing_router # New
app.include_router(tenants_router, prefix="/api/internal/tenants", tags=["Admin - Tenants"])
app.include_router(rbac_router, prefix="/api/internal/rbac", tags=["Admin - RBAC"])
app.include_router(roles_router, prefix="/api/internal/admin/roles", tags=["Admin - Roles"])
app.include_router(audit_router, prefix="/api/internal/audit-logs", tags=["Admin - Auditoría"])
app.include_router(maintenance_router, prefix="/api/internal/maintenance", tags=["Admin - Mantenimiento"])
app.include_router(billing_router, prefix="/api/internal/billing", tags=["Admin - Facturación"]) # New


# Creator Module (SuperAdmin)
from app.api.internal.creator.dashboard.router import router as creator_dashboard_router
from app.api.internal.creator.announcements.router import router as creator_announcements_router
from app.api.internal.creator.plans.router import router as creator_plans_router
from app.api.internal.creator.subscriptions.router import router as creator_subscriptions_router
from app.api.internal.creator.notifications.router import router as creator_notifications_router
from app.api.internal.creator.config.router import router as creator_config_router
from app.api.internal.creator.templates.router import router as creator_templates_router
from app.api.internal.creator.receipts.router import router as creator_receipts_router
from app.api.internal.creator.farewell.router import router as creator_farewell_router
from app.api.internal.admin.image_templates.router import router as creator_image_templates_router
app.include_router(creator_dashboard_router, prefix="/api/internal/creator", tags=["Creator - Dashboard"])
app.include_router(creator_announcements_router, prefix="/api/internal/creator/announcements", tags=["Creator - Anuncios"])
from app.api.internal.creator.business.router import router as creator_business_router
app.include_router(creator_business_router, prefix="/api/internal/creator/business", tags=["Creator - Métricas del negocio"])
from app.api.internal.creator.catalog_funnel.router import router as creator_catalog_funnel_router
app.include_router(creator_catalog_funnel_router, prefix="/api/internal/creator/catalog-funnel", tags=["Creator - KPIs del catálogo"])
from app.api.internal.creator.diagnostics.router import router as creator_diagnostics_router
app.include_router(creator_diagnostics_router, prefix="/api/internal/creator/diagnostics", tags=["Creator - Diagnóstico 360"])
from app.api.internal.creator.market.router import router as creator_market_router
app.include_router(creator_market_router, prefix="/api/internal/creator/market", tags=["Creator - Estudio de mercado"])
from app.api.internal.creator.expenses.router import router as creator_expenses_router
app.include_router(creator_expenses_router, prefix="/api/internal/creator/expenses", tags=["Creator - Centro de costos"])
from app.api.internal.creator.purchases.router import router as creator_purchases_router
app.include_router(creator_purchases_router, prefix="/api/internal/creator/purchases", tags=["Creator - Compras"])
app.include_router(creator_plans_router, prefix="/api/internal/creator/subscription-plans", tags=["Creator - Planes"])
app.include_router(creator_subscriptions_router, prefix="/api/internal/creator", tags=["Creator - Subscriptions"])
app.include_router(creator_notifications_router, prefix="/api/internal/creator/notifications", tags=["Creator - Notificaciones"])
app.include_router(creator_config_router, prefix="/api/internal/creator/config", tags=["Creator - Configuración Global"])
from app.api.internal.creator.ai_providers.router import router as creator_ai_providers_router
app.include_router(creator_ai_providers_router, prefix="/api/internal/creator/ai-providers", tags=["Creator - Plataformas IA"])
from app.api.internal.creator.ai_credits.router import router as creator_ai_credits_router
app.include_router(creator_ai_credits_router, prefix="/api/internal/creator/ai-credits", tags=["Creator - Créditos IA"])
from app.api.internal.creator.videos.router import router as creator_videos_router
app.include_router(creator_videos_router, prefix="/api/internal/creator/videos", tags=["Creator - Videos de homenaje"])
app.include_router(creator_templates_router, prefix="/api/internal/creator/document-templates", tags=["Creator - Plantillas de Documentos"])
app.include_router(creator_receipts_router, prefix="/api/internal/creator", tags=["Creator - Recibos"])
app.include_router(creator_farewell_router, prefix="/api/internal/creator/farewell-templates", tags=["Creator - Plantillas de Despedida"])
from app.api.internal.creator.farewell_messages.router import router as creator_farewell_messages_router
app.include_router(creator_farewell_messages_router, prefix="/api/internal/creator/farewell-messages", tags=["Creator - Mensajes de Despedida"])
app.include_router(creator_image_templates_router, prefix="/api/internal/creator/image-templates", tags=["Creator - Plantillas de Imagen"])

from app.api.internal.creator.veterinaries.router import router as creator_vets_router
app.include_router(creator_vets_router)

from app.api.internal.creator.memorials.router import router as creator_memorials_router
app.include_router(creator_memorials_router, prefix="/api/internal/creator/memorials", tags=["Creator - Memorials"])

from app.api.internal.creator.tracking_templates.router import router as creator_tracking_templates_router
app.include_router(creator_tracking_templates_router, prefix="/api/internal/creator/tracking-templates", tags=["Creator - Plantillas de Tracking"])

# Common Module

from app.api.internal.common.notifications.router import router as notifications_router
from app.api.internal.common.uploads.router import router as uploads_router
from app.api.internal.common.theme.router import router as theme_router
from app.api.internal.common.dashboard.router import router as dashboard_router
from app.api.internal.common.submissions.router import router as internal_submissions_router
from app.api.internal.common.onboarding.router import router as onboarding_router
from app.api.internal.common.landing.router import router as landing_router
from app.api.internal.common.farewell.router import router as farewell_router
from app.api.internal.common.form_tokens.router import router as form_tokens_router
from app.api.internal.common.health.router import router as health_router
from app.api.internal.common.media_router import router as media_router

app.include_router(notifications_router, prefix="/api/internal/notifications", tags=["Notificaciones"])
app.include_router(uploads_router, prefix="/api/internal/upload", tags=["Uploads"])
app.include_router(theme_router, prefix="/api/internal/theme", tags=["Tema"])
app.include_router(dashboard_router, prefix="/api/internal/dashboard", tags=["Dashboard"])
app.include_router(internal_submissions_router, prefix="/api/internal/submissions", tags=["Formularios Internos"])
app.include_router(onboarding_router, prefix="/api/internal/onboarding", tags=["Onboarding"])

app.include_router(landing_router, prefix="/api/internal/landing", tags=["Landing Config"])
app.include_router(farewell_router, prefix="/api/internal/farewell-templates", tags=["Plantillas Despedida"])
from app.api.internal.common.image_templates.router import router as image_templates_router
app.include_router(image_templates_router, prefix="/api/internal/image-templates", tags=["Plantillas de Imagen (Redes)"])
from app.api.internal.common.ai_credits.router import router as ai_credits_router
app.include_router(ai_credits_router, prefix="/api/internal/ai-credits", tags=["Créditos IA"])
from app.api.internal.common.tribute_videos.router import router as tribute_videos_router
app.include_router(tribute_videos_router, prefix="/api/internal/videos", tags=["Videos de homenaje"])
from app.api.internal.common.auto_documents.router import router as auto_documents_router
app.include_router(auto_documents_router, prefix="/api/internal/auto-documents", tags=["Documentos automáticos"])
from app.api.internal.common.official_links.router import router as official_links_router
app.include_router(official_links_router, prefix="/api/internal/official-links", tags=["Enlaces oficiales"])
from app.api.internal.catalog.product_requests.router import router as product_requests_router
app.include_router(product_requests_router, prefix="/api/internal/product-requests", tags=["Solicitudes de productos"])
from app.api.internal.common.kpis.router import router as kpis_router
app.include_router(kpis_router, prefix="/api/internal/kpis", tags=["Indicadores"])
from app.api.internal.common.price_simulator.router import router as price_simulator_router
app.include_router(price_simulator_router, prefix="/api/internal/price-simulator", tags=["Simulador de precios"])
app.include_router(form_tokens_router, prefix="/api/internal/form-tokens", tags=["Form Tokens"])
app.include_router(health_router, prefix="/api/internal", tags=["Health"])
app.include_router(media_router, prefix="/api/internal", tags=["Biblioteca de Medios"])

# Announcements Module
from app.api.internal.common.announcements.router import router as announcements_router
app.include_router(announcements_router, prefix="/api/internal/announcements", tags=["Anuncios"])

# Partners Module (Veterinarios)
from app.api.internal.partners.router import router as partners_router
app.include_router(partners_router)

# Convenios con empresas (descuentos para sus clientes; distinto de veterinarias)
from app.api.internal.agreements.router import router as agreements_router
app.include_router(agreements_router)
from app.api.internal.catalog.price_lists.router import router as price_lists_router
app.include_router(price_lists_router)

# Integrations Module (Widget embebible / API keys públicas) — gestionado por SuperAdmin
from app.api.internal.creator.widgets.router import router as creator_widgets_router
app.include_router(creator_widgets_router, prefix="/api/internal/creator/widgets", tags=["Creator - Widgets"])
from app.api.internal.creator.whatsapp.router import router as creator_whatsapp_router
app.include_router(creator_whatsapp_router, prefix="/api/internal/creator/whatsapp", tags=["Creator - WhatsApp EvoAPI"])

# Carga masiva de catálogo (servicios + productos) desde Excel — SuperAdmin
from app.api.internal.creator.catalog_import.router import router as creator_catalog_import_router
app.include_router(creator_catalog_import_router, prefix="/api/internal/creator", tags=["Creator - Carga masiva de catálogo"])

from app.api.internal.creator.telemetry.router import router as creator_telemetry_router
app.include_router(creator_telemetry_router, prefix="/api/internal/creator/telemetry", tags=["Creator - Telemetría"])

from app.api.internal.telemetry.router import router as telemetry_router
app.include_router(telemetry_router, prefix="/api/internal/telemetry", tags=["Telemetría"])

# ===== API v1 - Public Endpoints =====

from app.api.public.forms.router import router as public_forms_router
from app.api.public.tenants.router import router as public_tenants_router
from app.api.public.qr.router import router as qr_router
from app.api.public.partners.router import router as public_partners_router
from app.api.public.contact.router import router as public_contact_router
from app.api.public.plans.router import router as public_plans_router
from app.api.public.leads.router import router as public_leads_router
from app.api.public.signup.router import router as public_signup_router
app.include_router(public_forms_router, prefix="/api/public", tags=["Público - Formularios"])
app.include_router(public_tenants_router, prefix="/api/public", tags=["Público - Tenants"])
app.include_router(qr_router, prefix="/api/public", tags=["Público - QR"])
app.include_router(public_partners_router, prefix="/api/public", tags=["Público - Partners"])
app.include_router(landing_router, prefix="/api/public", tags=["Público - Landing"])
app.include_router(public_contact_router, prefix="/api/public", tags=["Público - Contacto"])
app.include_router(public_plans_router, prefix="/api/public", tags=["Público - Planes"])
app.include_router(public_leads_router, prefix="/api/public", tags=["Público - Leads"])
app.include_router(public_signup_router, prefix="/api/public", tags=["Público - Registro"])

from app.api.public.widget.router import router as public_widget_router
app.include_router(public_widget_router, prefix="/api/public/widget", tags=["Público - Widget"])


# ===== API v1 - Veterinary Portal =====
from app.api.veterinary.auth.router import router as veterinary_auth_router
from app.api.veterinary.dashboard.router import router as veterinary_dashboard_router
from app.api.internal.veterinary.notifications.router import router as veterinary_notifications_router
app.include_router(veterinary_auth_router, prefix="/api/veterinary", tags=["Veterinary - Auth"])
app.include_router(veterinary_dashboard_router, tags=["Veterinary - Dashboard"])
app.include_router(veterinary_notifications_router, prefix="/api/veterinary/notifications", tags=["Veterinary - Notifications"])

from app.api.internal.catalog.links.router import router as catalog_links_router
app.include_router(catalog_links_router, prefix="/api/internal/catalog/links", tags=["Catálogo - Links"])

from app.api.public.tracking.router import router as tracking_router
app.include_router(tracking_router, prefix="/api/public/tracking", tags=["Público - Seguimiento"])
from app.api.public.review.router import router as public_review_router
app.include_router(public_review_router, prefix="/api/public/review", tags=["Público - Reseña Google"])
from app.api.public.moon.router import router as public_moon_router
app.include_router(public_moon_router, prefix="/api/public/moon", tags=["Público - Moon WhatsApp"])

from app.api.public.catalog.router import router as public_catalog_router
app.include_router(public_catalog_router, prefix="/api/public/catalog", tags=["Público - Catálogo"])
from app.api.public.diagnostic.router import router as public_diagnostic_router
app.include_router(public_diagnostic_router, prefix="/api/public/diagnostic", tags=["Público - Diagnóstico 360"])
from app.api.public.memorial_signup.router import router as public_memorial_signup_router
app.include_router(public_memorial_signup_router, prefix="/api/public", tags=["Público - Crear memorial"])
from app.api.public.memorial_payments.router import router as public_memorial_payments_router
app.include_router(public_memorial_payments_router, prefix="/api/public/memorial-payments", tags=["Público - Pago de memorial"])
from app.api.public.memorial_notices.router import router as public_memorial_notices_router
app.include_router(public_memorial_notices_router, prefix="/api/public/memorial-notices", tags=["Público - Avisos de memoriales"])
from app.api.public.garden.router import router as public_garden_router
app.include_router(public_garden_router, prefix="/api/public/garden", tags=["Público - Jardín Vinzer"])
from app.api.public.webhooks.router import router as public_webhooks_router
app.include_router(public_webhooks_router, prefix="/api/public/webhooks", tags=["Público - Webhooks"])
from app.api.public.evoapi.router import router as public_evoapi_router
app.include_router(public_evoapi_router, prefix="/api/public/evoapi", tags=["Público - EvoAPI (consultas)"])

@app.get("/")
def read_root():
    return {"message": "SaaS Crematorio API v1.0 - Arquitectura Modular"}

@app.get("/health")
def health_check():
    return {"status": "healthy", "version": "1.0.0"} # reloaded

# Logger Middleware (DEBE SER EL ÚLTIMO add_middleware para ejecutarse primero)
class RequestLoggerMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        method = scope["method"]
        path = scope["path"]
        t0 = datetime.now()

        response_status = [500]

        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                response_status[0] = message["status"]
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
            elapsed_ms = (datetime.now() - t0).total_seconds() * 1000
            status_code = response_status[0]
            is_noisy = path in ("/health", "/favicon.ico") or path.startswith(("/static/", "/storage/"))
            if status_code >= 400:
                logger.warning(f"{method} {path} -> {status_code} ({elapsed_ms:.1f}ms)")
            elif not is_noisy:
                logger.info(f"{method} {path} -> {status_code} ({elapsed_ms:.1f}ms)")
        except Exception as e:
            logger.error(f"[ERROR]: {str(e)} in {path}")
            raise e

app.add_middleware(RequestLoggerMiddleware)
