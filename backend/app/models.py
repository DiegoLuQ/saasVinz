# Aggregator for all modular models
# This file maintains backward compatibility

# 1. Auth & Admin
from app.api.internal.auth.models import (
    User, UserRole, Module, UserModulePermission, RoleModuleBlueprint, TenantModuleConfig, Role,
    RefreshToken
)
from app.api.internal.admin.models import (
    Tenant, TenantStatus, TenantBillingInfo, SubscriptionPlan, AuditLog, TemporaryFormToken, TableConfiguration, SaaSConfig,
    TenantEvent, ModuleClickDaily, TrackingCustomTemplate, PlanChangeEvent, PriceSeason, EvoapiEvent,
)
from app.api.internal.admin.image_templates.models import ImageTemplate, AiGeneration, TemplateExport
from app.api.internal.creator.ai_providers.models import AiProvider
from app.api.internal.creator.diagnostics.models import DiagnosticCategory, DiagnosticQuestion, Diagnostic
from app.api.internal.creator.market.models import MarketCrematory, MarketObservation, MarketImage
from app.api.internal.creator.expenses.models import Expense, ExpensePayment
from app.api.internal.common.ai_credits.models import AiCreditBalance, AiDesignSession, AiCreditLedger, AiCreditPurchase, VideoExport
from app.api.internal.common.auto_documents.models import DocumentRun, DocumentJob
from app.api.internal.creator.subscriptions.models import (
    TenantSubscription, BillingTransaction, PlanSubscription, PlanPayment, Coupon, Receipt, ReceiptStatus
)

# 2. CRM
from app.api.internal.crm.models import (
    Customer, Pet, PetStatus
)

# 3. Catalog
from app.api.internal.catalog.models import (
    Category, Provider, Product, Service, Plan, PlanProduct, PlanService, WeightPricing, PriceList, TenantPlanChangeEvent
)

# 4. Operations
from app.api.internal.operations.models import (
    CremationOC, Cremation, OrderStatus, 
    CremationTechnical, CremationLogistics, CremationFinancial, CremationDetails, CremationScheduling,
    ServicioOC, PlanOC, ProductoOC,
    WorkflowStep, OrderEvidence, FamilyNotice, ServiceFeedback,
    Document, Certificate, CertificateTemplate, LogisticsTask
)

# 5. Partners
from app.api.internal.partners.models import (
    Veterinary, PartnerLinkV2 as PartnerLink, PartnerCommission, PartnerCommissionStatus
)

# 6. Common (Notifications, Submissions, Theme, Landing, Announcements)
from app.api.internal.common.models import (
    Notification, NotificationUserState, RecipientType, NotificationPriority,
    FormSubmission, ThemeConfig, LandingConfig, FarewellTemplate,
    TenantAnnouncement, AnnouncementType, AnnouncementDisplayType, UserAnnouncementView,
    MediaLibrary, MediaCategory, FarewellMessage
)
# 7. Memorials
from app.api.internal.memorials.models import (
    Memorial, Dedication, MemorialStatus, DedicationStatus, MemorialPlan
)

# 7a. Simulador de precios
from app.api.internal.common.price_simulator.models import PriceSimulation

# 7b. Convenios con empresas
from app.api.internal.agreements.models import Agreement

# 8. Integrations (Widget embebible / API keys públicas)
from app.api.internal.integrations.models import (
    TenantApiKey
)
