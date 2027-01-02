from sqlalchemy import Column, Integer, String, ForeignKey, DateTime, Boolean, Float, Enum, JSON, Text, Numeric, Date, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import relationship
from app.database import Base
from datetime import datetime
from app.utils import tz
import enum
import secrets
# Import UserRole for reference in some contexts if needed, usually passed as string in DB but Enum in SA
# Actually UserRole is in auth.models now. 
# We don't import it here to avoid circular imports if unneeded, but TenantStatus is local.

class TenantStatus(str, enum.Enum):
    active = "active"
    suspended = "suspended"
    pending = "pending"
    inactive = "inactive"

class SubscriptionPlan(Base):
    __tablename__ = "sys_subscription_plans"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, index=True) # FREE, NORMAL, PRO, PRO+
    # Código interno fijo (FREE, TRACK, NORMAL, PRO, ULTRA): la lógica usa el código, no el
    # nombre, para poder renombrar el plan (migración e7b9d1f3a250, plan_features.plan_code)
    code = Column(String(20), unique=True, nullable=True)
    max_pets = Column(Integer, default=10)
    max_services = Column(Integer, default=10)
    max_plans = Column(Integer, default=4)
    max_products = Column(Integer, default=10)
    max_orders = Column(Integer, default=10)
    max_customers = Column(Integer, default=10) # Added: Monthly limit for customers
    max_users = Column(Integer, default=3) # Maximum number of users allowed
    max_partners = Column(Integer, default=5) # Maximum number of partners allowed
    allowed_modules = Column(JSON, default=[]) # List of module keys
    can_delete = Column(Boolean, default=False)
    can_export = Column(Boolean, default=False)
    price = Column(Float, default=0.0)  # Monthly price (legacy field, use for compatibility)
    annual_price = Column(Float, default=None, nullable=True)  # Annual price with discount
    
    # Enhanced fields for better plan management
    description = Column(String, nullable=True)  # Plan description 
    features = Column(JSON, default=list)  # List of feature descriptions [{"name": "...", "included": true}]
    is_active = Column(Boolean, default=True)  # Whether plan is available for selection
    display_order = Column(Integer, default=0)  # Order for UI display (lower = first)
    stripe_price_id = Column(String, nullable=True)  # Stripe Price ID for future integration
    polar_product_id = Column(String, nullable=True) # Polar.sh Product ID
    polar_price_id = Column(String, nullable=True)   # Polar.sh Price ID
    # Créditos IA que el plan entrega cada mes (1 crédito = 1 diseño con N intentos).
    ai_monthly_credits = Column(Integer, nullable=False, default=0)
    # Precio de 1 crédito IA extra para los tenants de este plan (NULL = precio de referencia global).
    ai_extra_credit_price_usd = Column(Numeric(10, 2), nullable=True)
    
    created_at = Column(DateTime(timezone=True), default=tz.get_now)
    updated_at = Column(DateTime(timezone=True), default=tz.get_now, onupdate=tz.get_now)

    tenants = relationship("Tenant", back_populates="subscription_plan", foreign_keys="Tenant.subscription_plan_id")

    @property
    def monthly_price(self):
        return self.price

class TenantEvent(Base):
    """Historial de altas, cambios de plan y de estado de un crematorio.
    Lo escribe solo services/tenant_events.py (listener de SQLAlchemy)."""
    __tablename__ = "sys_tenant_events"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String(30), nullable=False)  # created | plan_change | status_change
    from_value = Column(String(60), nullable=True)
    to_value = Column(String(60), nullable=True)
    from_mrr = Column(Float, nullable=True)
    to_mrr = Column(Float, nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)


class Tenant(Base):
    __tablename__ = "sys_tenants"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    short_name = Column(String(18))
    slug = Column(String, unique=True, index=True)
    # 'production' | 'demo' (crematorio de demostración: scripts/demo/demo_tenant.py; fuera de métricas)
    environment = Column(String(12), nullable=False, default="production", server_default="production")
    rut = Column(String, unique=True, index=True)
    pending_reason = Column(String, nullable=True)
    email = Column(String)
    phone = Column(String)
    address = Column(String)
    region = Column(String)
    city = Column(String)
    country = Column(String, default="Chile")
    logo_url = Column(String)
    social_media = Column(JSON) # {tiktok, instagram, facebook, youtube, website}
    # Catálogo público de planes: lema e introducción (opcionales)
    catalog_tagline = Column(String(120), nullable=True)
    catalog_intro = Column(Text, nullable=True)
    # Catálogo público: video de bienvenida ({source, url, duration, button_text})
    catalog_video = Column(JSON, nullable=True)
    # Catálogo de planes (PRO / ULTRA, services/catalog_themes.py): tema que asigna el SuperAdmin
    # (NULL = diseño de siempre) y textos que edita el crematorio (NULL = por defecto)
    catalog_theme_id = Column(String(40), nullable=True)
    catalog_hero = Column(JSON, nullable=True)
    # Formulario público: campos visibles/obligatorios y precio de tramos.
    # NULL = valores por defecto (app/services/public_form_config.py).
    form_config = Column(JSON, nullable=True)
    legal_rep_name = Column(String)
    legal_rep_rut = Column(String)
    timezone = Column(String, default="America/Santiago")
    status = Column(Enum(TenantStatus, native_enum=False), default=TenantStatus.active)
    
    # Nuevo sistema de planes
    subscription_plan_id = Column(Integer, ForeignKey("sys_subscription_plans.id"), nullable=True)
    subscription_plan = relationship("SubscriptionPlan", back_populates="tenants", foreign_keys=[subscription_plan_id])

    # --- Acceso de demostración ---
    # Permite dar acceso temporal a un plan superior SIN cambiar el plan pactado
    # ni la facturación (MRR/ingresos). Se revierte solo al vencer demo_expires_at.
    demo_plan_id = Column(Integer, ForeignKey("sys_subscription_plans.id"), nullable=True)
    demo_expires_at = Column(DateTime, nullable=True)
    demo_plan = relationship("SubscriptionPlan", foreign_keys=[demo_plan_id])

    plan = Column(String, default="FREE")  # Deprecated in favor of subscription_plan_id
    # Credencial del enlace permanente del formulario público (?token=...).
    # Se genera en cualquier vía de creación del tenant.
    public_token = Column(String, unique=True, index=True, default=lambda: secrets.token_urlsafe(12))
    default_certificate_template_id = Column(Integer, nullable=True)
    # Textos con código de los certificados con imagen: {código: texto} que el
    # crematorio guardó (NULL / clave ausente = texto por defecto del diseño).
    cert_text_values = Column(JSON, nullable=True)
    # Próximo folio correlativo del certificado (services/cert_folio.py); NULL = 1
    cert_folio_next = Column(Integer, nullable=True)
    # Tarjeta de homenaje del formulario público (NULL = global predeterminada)
    form_farewell_template_id = Column(Integer, ForeignKey("ops_farewell_templates.id", ondelete="SET NULL"), nullable=True)
    # "Generar todo" del registro: documentos y plantillas a usar (ver common/auto_documents).
    auto_documents = Column(JSON, nullable=True)
    
    # --- Facturación ---
    billing_cycle = Column(String, default="monthly") 
    billing_status = Column(String, default="active") 
    billing_end_date = Column(DateTime, nullable=True) 
    last_payment_date = Column(DateTime, nullable=True)
    last_payment_method = Column(String, nullable=True)
    billing_notify_days = Column(Integer, default=30)
    billing_notify_channels = Column(String, default="email")
    billing_discount = Column(Integer, default=0)
    # Monto por ciclo congelado al contratar (no cambia si después cambia el precio
    # o el descuento anual de los planes). NULL = se usa el precio de lista.
    contracted_price = Column(Float, nullable=True)
    # Temporada de precios con la que contrató (services/price_seasons.py); su precio es para siempre
    contracted_season = Column(String(60), nullable=True)
    # Plan gratis: {label, until (ISO | null = para siempre), note, by, at, prev_end}. Solo el SuperAdmin (services/billing_exempt.py)
    billing_exempt = Column(JSONB(none_as_null=True), nullable=True)
    # Plan menor ya elegido que parte al terminar lo pagado: {plan_id, cycle, at, amount, paid} (services/plan_payments.py)
    scheduled_plan = Column(JSONB(none_as_null=True), nullable=True)
    billing_notice = Column(String(40), nullable=True)  # último aviso de vencimiento enviado

    # --- Registro autoservicio (vinzer.cl/crear-cuenta) y primeros pasos ---
    signup_source = Column(String(20), nullable=True)  # 'self' | NULL = creado por el admin
    terms_accepted_at = Column(DateTime(timezone=True), nullable=True)
    terms_version = Column(String(20), nullable=True)
    onboarding_dismissed_at = Column(DateTime(timezone=True), nullable=True)
    # Avisos a la familia: {"on_finish": bool} (correo de agradecimiento + encuesta
    # al concluir). NULL = apagado. Ver services/family_notices.py.
    family_notices = Column(JSON, nullable=True)
    # Enlaces oficiales: {"form", "plans_token_id", "products_token_id"} (services/official_links.py).
    official_links = Column(JSON, nullable=True)
    # Cobro de traslado por comuna (zonas con precio). app/services/transport.py
    transport_config = Column(JSON, nullable=True)
    # Plantilla visual de la página pública de seguimiento (classic | warm | modern).
    # NULL = hereda sys_saas_config.default_tracking_template.
    tracking_template = Column(String(50), nullable=True)
    # WhatsApp automático (EvoAPI, services/evoapi.py). Lo configura solo el SuperAdmin.
    # account_code = cuenta en EvoAPI (NULL = sin cuenta: avisos por wa.me manual).
    # config = {mode, status, fallback_to_shared, channel_name, tenant_phone, channel}.
    evoapi_account_code = Column(String(64), nullable=True)
    # Cuándo aceptó aparecer en el Jardín Vinzer (services/garden.py); NULL = no aparece
    garden_accepted_at = Column(DateTime(timezone=True), nullable=True)
    # Lago que da nombre a su jardín cuando deja de participar (services/garden_lakes.py); fijo desde entonces
    garden_lake = Column(String(40), nullable=True)
    evoapi_config = Column(JSON, nullable=True)

    # --- Columnas heredadas de Polar.sh (retirado 2026-12-09; vacías, sin uso salvo polar_cancel_at_period_end = renovación cancelada) ---
    polar_customer_id = Column(String, nullable=True)
    polar_subscription_id = Column(String, nullable=True)
    subscription_status = Column(String, nullable=True) # active, past_due, canceled, incomplete
    current_period_end = Column(DateTime, nullable=True)
    polar_cancel_at_period_end = Column(Boolean, default=False)

    @property
    def is_premium(self):
        if self.subscription_status == "active":
            return True
        if self.subscription_status == "canceled" and self.current_period_end:
            # Periodo de gracia
            if isinstance(self.current_period_end, str):
                try:
                    end_dt = datetime.fromisoformat(self.current_period_end.replace('Z', '+00:00'))
                except:
                    return False
            else:
                end_dt = self.current_period_end
            return end_dt > datetime.utcnow()
        return False

    @property
    def demo_active(self) -> bool:
        """True si hay un acceso de demostración vigente."""
        if self.demo_plan_id and self.demo_expires_at:
            exp = self.demo_expires_at
            if isinstance(exp, str):
                try:
                    exp = datetime.fromisoformat(exp.replace('Z', '+00:00'))
                except Exception:
                    return False
            return exp > datetime.utcnow()
        return False

    @property
    def effective_plan(self):
        """Plan usado SOLO para control de acceso (módulos / límites / permisos):
        el plan demo si está vigente, si no el plan contratado.
        La facturación (MRR, precio mensual) SIEMPRE usa subscription_plan."""
        if self.demo_active:
            return self.demo_plan
        return self.subscription_plan

    created_at = Column(DateTime(timezone=True), default=tz.get_now)

    # Use class names for resolution
    users = relationship("User", back_populates="tenant")
    partner_links = relationship(
        "PartnerLinkV2",
        back_populates="tenant",
        cascade="all, delete-orphan"
    )
    billing_info = relationship("TenantBillingInfo", uselist=False, back_populates="tenant", cascade="all, delete-orphan")
    subscriptions = relationship("TenantSubscription", back_populates="tenant", cascade="all, delete-orphan")

class TenantBillingInfo(Base):
    """
    Extension of tenant billing information for specific overrides.
    Main billing status and dates are managed on the Tenant model.
    """
    __tablename__ = "sys_tenant_billing_info"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id"), nullable=False, unique=True, index=True)
    
    # Decoupled price from subscription plan if needed
    monthly_price = Column(Float, default=0.0) 
    
    updated_at = Column(DateTime(timezone=True), default=tz.get_now, onupdate=tz.get_now)
    
    tenant = relationship("Tenant", back_populates="billing_info")

class AuditLog(Base):
    __tablename__ = "sys_audit_logs"
    id = Column(Integer, primary_key=True, index=True)
    # NULL = acción global del SuperAdmin (creator); solo visible bajo bypass RLS.
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id"), nullable=True, index=True)
    user_id = Column(Integer, ForeignKey("sys_users.id"), nullable=True)
    action = Column(String, nullable=False)  # login, create, update, delete, export, etc.
    resource_type = Column(String, nullable=True)  # customer, pet, service, product, user, etc.
    resource_id = Column(Integer, nullable=True)
    status = Column(String, default="success")  # success, error, warning
    status_code = Column(Integer, default=200)
    resource_name = Column(String, nullable=True)
    details = Column(String, nullable=True) # JSON string
    ip_address = Column(String, nullable=True)
    user_agent = Column(String, nullable=True)
    error_message = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now, index=True)
    
    tenant = relationship("Tenant")
    user = relationship("User")

class TemporaryFormToken(Base):
    __tablename__ = "sys_temporary_tokens"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id"), nullable=False, index=True)
    token = Column(String, unique=True, index=True, nullable=False)
    created_by_user_id = Column(Integer, ForeignKey("sys_users.id"), nullable=True)
    expires_at = Column(DateTime, nullable=False, index=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)
    
    tenant = relationship("Tenant")
    created_by = relationship("User")

class TableConfiguration(Base):
    __tablename__ = "sys_table_configurations"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id"), nullable=False, index=True)
    table_name = Column(String) # e.g., 'pets', 'customers'
    columns_config = Column(JSON) # { "col_name": true/false }
    updated_at = Column(DateTime(timezone=True), default=tz.get_now, onupdate=tz.get_now)

class SaaSConfig(Base):
    __tablename__ = "sys_saas_config"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    rut = Column(String)
    slug = Column(String, unique=True)
    logo = Column(String)
    eslogan = Column(String)
    descripcion = Column(String)
    mision = Column(String)
    vision = Column(String)
    direccion = Column(String)
    ciudad = Column(String)
    pais = Column(String)
    whatsapp = Column(String)
    correo = Column(String)
    # Correo(s) donde llegan los mensajes de los formularios públicos (separados
    # por coma). Vacío = MAIL_FROM. Ver services/email.py notification_recipients().
    notification_email = Column(String(500), nullable=True)
    # Carrusel del banner del inicio de los crematorios (/dashboard): hasta 3
    # [{image_url, title, message, button_label, whatsapp_text, show_button}].
    # Ver services/dashboard_slides.py. NULL/vacío = banner fijo.
    dashboard_slides = Column(JSON, nullable=True)
    # Página pública /tour: {"video_url", "modules": [...]}; NULL = contenido original (services/tour_content.py)
    tour_content = Column(JSON, nullable=True)
    # Plantillas de formulario para las familias (services/form_templates.py); NULL = las originales
    form_templates = Column(JSON, nullable=True)
    # Fondos del formulario de las familias (services/form_backgrounds.py); NULL = ninguno (cielo animado)
    form_backgrounds = Column(JSON, nullable=True)
    # Imagen predeterminada de la guía «Proceso de cremación» (services/process_guide.py); NULL = ninguna
    process_guide = Column(JSON, nullable=True)
    # Temas del catálogo de planes (services/catalog_themes.py); NULL = ninguno
    catalog_themes = Column(JSON, nullable=True)
    # Plantilla por defecto para el seguimiento público (classic | warm | modern)
    default_tracking_template = Column(String(50), nullable=False, default="classic")
    # Telemetría ligera y anónima de uso de módulos en el sidebar (False por defecto)
    module_tracking_enabled = Column(Boolean, nullable=False, default=False)
    redes_sociales = Column(JSON, default=list) # [{"name": "Facebook", "link": "..."}]
    imagenes = Column(JSON, default=list) # ["url1", "url2"]
    
    # --- Configuración de Respaldos ---
    backup_enabled = Column(Boolean, default=False)
    backup_day = Column(Integer, default=0) # 0-6 (Mon-Sun)
    backup_time = Column(String, default="03:00") # HH:MM
    last_backup_at = Column(DateTime(timezone=True), nullable=True)
    last_backup_status = Column(String, nullable=True) # success, error
    # Prueba mensual de restauración (services/backup_restore_check.py).
    restore_check_at = Column(DateTime(timezone=True), nullable=True)
    restore_check_status = Column(String(255), nullable=True)  # success | error: … | in_progress
    restore_check_detail = Column(JSON, nullable=True)         # {backup, size_mb, counts, alembic, seconds}

    # --- Créditos IA (plantillas para redes) ---
    ai_credit_price_usd = Column(Numeric(10, 2), nullable=False, default=1)  # puede subir con el tiempo
    ai_attempts_per_credit = Column(Integer, nullable=False, default=3)
    ai_session_days = Column(Integer, nullable=False, default=7)
    # Tipo de cambio fijo (CLP por 1 USD) para mostrar y cobrar los créditos en CLP.
    usd_clp_rate = Column(Integer, nullable=True, default=950)
    # Créditos que cuesta cada video de homenaje (services/tribute_videos.py); NULL = por defecto.
    video_credit_cost = Column(JSON, nullable=True)
    # Collage de la mascota: plantilla predeterminada global (NULL = la primera que sirva).
    pet_collage_template_id = Column(Integer, ForeignKey("sys_image_templates.id", ondelete="SET NULL"), nullable=True)
    # Aviso de saldo bajo en OpenRouter (services/ai_balance.py): umbral en USD
    # (NULL/0 = sin aviso) y último estado por clave, para avisar una vez por cruce.
    ai_balance_alert_usd = Column(Numeric(10, 2), nullable=True, default=2)
    ai_balance_alert_state = Column(JSON, nullable=True)

    # --- Datos de pago de Vinzer (compra de créditos) ---
    # {holder_name, rut, bank, account_type, account_number, email}
    payment_bank_info = Column(JSON, nullable=True)
    payment_other_instructions = Column(Text, nullable=True)

    # --- Descuento por pago anual (todos los planes; ver services/plan_pricing.py) ---
    annual_discount_pct = Column(Integer, nullable=False, default=25)
    annual_discount_launch = Column(Boolean, nullable=False, default=True)  # "precio de lanzamiento"

    # --- Funciones que la web muestra al comparar planes (services/landing_features.py) ---
    # [{key, label, group, description}] en orden; NULL = lista por defecto.
    landing_features = Column(JSON, nullable=True)

    # --- Diagnóstico 360° (services/diagnostics.py): niveles y reglas del plan sugerido; NULL = por defecto ---
    diagnostic_config = Column(JSON, nullable=True)

    # --- WhatsApp EvoAPI: cursor de GET /v1/events y último estado del canal compartido ---
    evoapi_state = Column(JSON, nullable=True)
    # Conexión con EvoAPI (URL + claves cifradas), editada en Admin → Configuración → WhatsApp automático
    evoapi_connection = Column(JSON, nullable=True)

    # --- Memoriales: campaña de precio fundador {enabled, limit}; NULL = activa, 100 cupos (services/memorial_contracts.py) ---
    memorial_founders = Column(JSON, nullable=True)
    # Correos a familias {invitation, anniversary, digest}; NULL = memorial_emails.DEFAULTS
    memorial_emails = Column(JSON, nullable=True)

    updated_at = Column(DateTime(timezone=True), default=tz.get_now, onupdate=tz.get_now)


class EvoapiEvent(Base):
    """Webhook recibido de EvoAPI (services/evoapi_webhooks.py). event_id = deduplicación.
    Global y sin RLS a propósito: hay eventos de plataforma sin crematorio."""
    __tablename__ = "sys_evoapi_events"
    event_id = Column(String(80), primary_key=True)
    event_type = Column(String(40), nullable=False)
    account_code = Column(String(64), nullable=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id", ondelete="SET NULL"), nullable=True)
    payload = Column(JSON, nullable=False)
    source = Column(String(10), nullable=False, default="webhook")  # webhook | recovery
    occurred_at = Column(DateTime(timezone=True), nullable=True)
    received_at = Column(DateTime(timezone=True), default=tz.get_now, nullable=False)
    processed_at = Column(DateTime(timezone=True), nullable=True)
    error = Column(String(300), nullable=True)


class PriceSeason(Base):
    """Temporada de precios de los planes SaaS (services/price_seasons.py). Global, sin RLS."""
    __tablename__ = "sys_price_seasons"

    id = Column(Integer, primary_key=True)
    name = Column(String(60), nullable=False)
    prices = Column(JSON, nullable=False, default=dict)  # {"<plan id>": precio mensual}
    annual_discount_pct = Column(Integer, nullable=False, default=0)
    launch = Column(Boolean, nullable=False, default=False)  # aviso «precio de lanzamiento»
    compare_season_id = Column(Integer, ForeignKey("sys_price_seasons.id", ondelete="SET NULL"), nullable=True)
    is_current = Column(Boolean, nullable=False, default=False)
    activated_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)
    updated_at = Column(DateTime(timezone=True), nullable=True, onupdate=tz.get_now)


class ModuleClickDaily(Base):
    """
    Telemetría agregada de uso de módulos por crematorio/tenant.
    Almacena contadores diarios consolidados (1 fila por módulo al día).
    No contiene datos personales ni registros individuales de usuario/IP.
    """
    __tablename__ = "sys_module_clicks_daily"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    module_key = Column(String(50), nullable=False, index=True)
    date = Column(Date, nullable=False, index=True)
    click_count = Column(Integer, nullable=False, default=1)
    updated_at = Column(DateTime(timezone=True), default=tz.get_now, onupdate=tz.get_now)

    __table_args__ = (
        UniqueConstraint("tenant_id", "module_key", "date", name="uq_module_clicks_tenant_module_date"),
    )


class TrackingCustomTemplate(Base):
    """
    Plantillas visuales configurables para el seguimiento público (Tracking).
    Permite a los administradores subir fondos (9:16 y 16:9), elemento central
    (.webp transparente como alas, corona floral, laureles), configurar colores
    y habilitar/deshabilitar la plantilla para planes específicos.
    """
    __tablename__ = "sys_tracking_custom_templates"

    id = Column(Integer, primary_key=True, index=True)
    slug = Column(String(80), unique=True, index=True, nullable=False)
    name = Column(String(120), nullable=False)
    description = Column(String(255), nullable=True)
    is_active = Column(Boolean, default=True, index=True, nullable=False)
    # Lista de nombres/códigos de planes que pueden usarla, ej: ["Track", "NORMAL", "PRO", "ULTRA"]
    allowed_plans = Column(JSON, default=["PRO", "ULTRA"], nullable=False)
    # Recursos visuales
    background_mobile_url = Column(String(500), nullable=True)
    background_desktop_url = Column(String(500), nullable=True)
    element_url = Column(String(500), nullable=True)
    preview_image_url = Column(String(500), nullable=True)
    # Configuración de estilos y colores
    theme_config = Column(JSON, default=dict, nullable=False)

    created_at = Column(DateTime(timezone=True), default=tz.get_now)
    updated_at = Column(DateTime(timezone=True), default=tz.get_now, onupdate=tz.get_now)


class PlanChangeEvent(Base):
    """
    Bitácora de hitos y cambios de estrategia en planes de suscripción.
    Registra automáticamente cambios en módulos/precios/límites y permite
    anotar manualmente movimientos estratégicos para medir su impacto antes/después.
    """
    __tablename__ = "sys_plan_change_events"

    id = Column(Integer, primary_key=True, index=True)
    plan_id = Column(Integer, ForeignKey("sys_subscription_plans.id", ondelete="SET NULL"), nullable=True, index=True)
    plan_name = Column(String(80), nullable=True)
    event_type = Column(String(30), default="auto_diff", nullable=False)  # auto_diff | manual_note
    title = Column(String(200), nullable=False)
    notes = Column(Text, nullable=True)
    changes = Column(JSON, default=dict, nullable=False)
    created_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now, index=True, nullable=False)


