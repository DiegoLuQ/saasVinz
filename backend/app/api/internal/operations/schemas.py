from pydantic import AliasChoices, BaseModel, Field, field_validator, model_validator
from typing import Optional, List, Any
from datetime import datetime
from app.api.internal.crm.schemas import PetInDB
from app.api.internal.catalog.schemas import ProductInDB, ServiceInDB, PlanInDB
from app.api.internal.partners.schemas import PartnerLinkResponse

# ==========================================
# Operations Schemas (Cremations, Orders, Logistics)
# ==========================================

# Esquemas de Orden de Cremación (OC)

class ProductoOCBase(BaseModel):
    product_id: int
    cantidad: int = Field(..., alias="quantity")
    precio_costo: float = 0.0
    precio_venta: float = Field(..., alias="unit_price")
    plan_id: Optional[int] = None  # incluido en ese plan de la orden

    # Permitir tanto el alias como el nombre original
    model_config = {"populate_by_name": True}

class ProductoOCCreate(ProductoOCBase):
    pass

class ProductoOCInDB(ProductoOCBase):
    id: int
    product: Optional['ProductInDB'] = None 
    model_config = {"from_attributes": True}

class ServicioOCBase(BaseModel):
    service_id: int
    cantidad: int = Field(1, alias="quantity")
    precio_costo: float = 0.0
    precio_venta: float = Field(..., alias="unit_price")
    es_principal: bool = True
    model_config = {"populate_by_name": True}

class ServicioOCCreate(ServicioOCBase):
    pass

class ServicioOCInDB(ServicioOCBase):
    id: int
    service: Optional[ServiceInDB] = None
    # Copia al venderse (services/order_snapshot.py)
    service_name: Optional[str] = None
    is_special: Optional[bool] = None
    price_on_request: Optional[bool] = None
    model_config = {"from_attributes": True}

class PlanOCBase(BaseModel):
    plan_id: int
    cantidad: int = Field(1, alias="quantity")
    precio_costo: float = 0.0
    precio_venta: float = Field(..., alias="unit_price")
    es_principal: bool = True
    model_config = {"populate_by_name": True}

class PlanOCCreate(PlanOCBase):
    pass

class PlanOCInDB(PlanOCBase):
    id: int
    plan: Optional[PlanInDB] = None
    # Lo contratado (services/order_snapshot.py): no cambia si después se edita el plan
    plan_name: Optional[str] = None
    plan_group: Optional[str] = None
    included_services: Optional[list] = None
    snapshot_source: Optional[str] = None
    model_config = {"from_attributes": True}

class CremationTechnicalBase(BaseModel):
    cremation_id: int
    step_id: Optional[int] = None
    operator_id: Optional[int] = None
    furnace_id: Optional[str] = None
    start_at: Optional[datetime] = None
    end_at: Optional[datetime] = None
    temperature: Optional[float] = None
    evidence_url: Optional[str] = None
    timeline: Optional[dict] = None

class CremationTechnicalInDB(CremationTechnicalBase):
    model_config = {"from_attributes": True}

class PartnerCommissionBase(BaseModel):
    cremation_id: int
    # El modelo guarda el vínculo en `partner_link_id`; la API lo expone como
    # `partner_id`. Sin el alias, serializar una comisión desde el ORM fallaba
    # (500 en el bootstrap veterinario y en órdenes con comisión).
    partner_id: int = Field(validation_alias=AliasChoices("partner_id", "partner_link_id"))
    amount: float
    status: str
    paid_at: Optional[datetime] = None
    notes: Optional[str] = None

class PartnerCommissionInDB(PartnerCommissionBase):
    id: int
    created_at: datetime
    model_config = {"from_attributes": True}

# Partitioned Schemas
class CremationLogisticsInDB(BaseModel):
    region: Optional[str] = None
    city: Optional[str] = None
    address: Optional[str] = None
    pickup_region: Optional[str] = None
    pickup_city: Optional[str] = None
    pickup_address: Optional[str] = None
    model_config = {"from_attributes": True}

class CremationFinancialInDB(BaseModel):
    total_price: Optional[float] = 0.0
    total_cost: Optional[float] = 0.0
    discount: Optional[float] = 0.0
    weight_price: Optional[float] = 0.0
    transport_price: Optional[float] = 0.0
    transport_detail: Optional[dict] = None
    commission: Optional[float] = 0.0
    agreement_id: Optional[int] = None
    agreement_name: Optional[str] = None
    agreement_discount: Optional[float] = 0.0
    agreement_terms: Optional[dict] = None
    payment_status: Optional[str] = None
    payment_method: Optional[str] = None
    paid_at: Optional[datetime] = None
    paid_amount: Optional[float] = None
    model_config = {"from_attributes": True}

class CremationDetailsInDB(BaseModel):
    images: Optional[List[str]] = []
    notes: Optional[str] = None
    cancel_reason: Optional[str] = None
    tracking_token: Optional[str] = None
    additional_services: Optional[List[dict]] = []
    model_config = {"from_attributes": True}

class CremationSchedulingInDB(BaseModel):
    scheduled_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    model_config = {"from_attributes": True}

class CremationOCBase(BaseModel):
    pet_id: int
    oc_number: Optional[int] = None # Auto-asignado si es nulo
    verification_code: Optional[str] = None # Codigo unico 10 chars
    current_step_id: Optional[int] = None
    # Soporte para items múltiples
    servicios: Optional[List[ServicioOCCreate]] = []
    planes: Optional[List[PlanOCCreate]] = []
    
    # Mapeo directo con el frontend
    service_id: Optional[int] = None
    plan_id: Optional[int] = None
    additional_services: Optional[List[int]] = []
    products: Optional[List[ProductoOCCreate]] = [] # Frontend usa 'products'
    
    region: Optional[str] = None
    city: Optional[str] = None
    address: Optional[str] = None
    pickup_region: Optional[str] = None
    pickup_city: Optional[str] = None
    pickup_address: Optional[str] = None
    cremation_type: Optional[str] = None
    status: str
    scheduled_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    notes: Optional[str] = None
    images: Optional[List[str]] = []
    total_price: Optional[float] = 0.0
    discount: Optional[float] = 0.0
    weight: Optional[float] = None
    weight_price: Optional[float] = 0.0
    transport_price: Optional[float] = 0.0
    transport_detail: Optional[dict] = None
    
    tracking_token: Optional[str] = None
    partner_id: Optional[int] = None # Legacy: mapped to partner_link_id
    partner_link_id: Optional[int] = None
    agreement_id: Optional[int] = None  # Convenio con empresa (crm_agreements)

class CremationOCCreate(CremationOCBase):
    pass

class CremationOCUpdate(BaseModel):
    servicios: Optional[List[ServicioOCCreate]] = None
    planes: Optional[List[PlanOCCreate]] = None
    products: Optional[List[ProductoOCCreate]] = None
    service_id: Optional[int] = None
    plan_id: Optional[int] = None
    additional_services: Optional[List[int]] = None
    oc_number: Optional[int] = None

    region: Optional[str] = None
    city: Optional[str] = None
    address: Optional[str] = None
    pickup_region: Optional[str] = None
    pickup_city: Optional[str] = None
    pickup_address: Optional[str] = None
    status: Optional[str] = None
    scheduled_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    notes: Optional[str] = None
    images: Optional[List[str]] = None
    total_price: Optional[float] = None
    discount: Optional[float] = None
    weight: Optional[float] = None
    weight_price: Optional[float] = None
    transport_price: Optional[float] = None
    transport_detail: Optional[dict] = None
    partner_id: Optional[int] = None
    partner_link_id: Optional[int] = None
    agreement_id: Optional[int] = None  # null = quitar convenio
    cancel_reason: Optional[str] = Field(None, max_length=300)  # solo cuenta al cancelar

class CremationOCInDB(CremationOCBase):
    id: int
    tenant_id: int
    servicios: List[ServicioOCInDB] = []
    planes: List[PlanOCInDB] = []
    productos: List[ProductoOCInDB] = [] # Se mantiene productos en DB/InDB para no romper el modelo ORM
    products: List[ProductoOCInDB] = [] # Override to match properties
    pet: Optional[PetInDB] = None
    partner: Optional[PartnerLinkResponse] = None # Renamed type, field name kept for comp.
    partner_link: Optional[PartnerLinkResponse] = None
    partner_name: Optional[str] = None
    
    # Normalized & Partitioned relationships
    technical: Optional[CremationTechnicalInDB] = None
    # Solo en la lista: la orden está en la última fase del flujo (o no hay flujo) → se puede finalizar
    at_last_step: Optional[bool] = None
    # Solo en la lista: nombre de la fase actual (None = sin iniciar)
    current_step: Optional[str] = None
    # Solo en la lista: desde cuándo está en la fase actual
    step_since: Optional[datetime] = None
    # Solo en la lista: último certificado emitido {id, number} (None = sin certificado)
    certificate: Optional[dict] = None
    commission: Optional[PartnerCommissionInDB] = None
    logistics: Optional[CremationLogisticsInDB] = None
    financial: Optional[CremationFinancialInDB] = None
    details: Optional[CremationDetailsInDB] = None
    scheduling: Optional[CremationSchedulingInDB] = None
    
    # Enriched fields from properties
    pet_name: Optional[str] = None
    customer_name: Optional[str] = None
    pet_image_url: Optional[str] = None
    
    # Flattened Partitioned Fields (for Frontend Compatibility)
    region: Optional[str] = None
    city: Optional[str] = None
    address: Optional[str] = None
    pickup_region: Optional[str] = None
    pickup_city: Optional[str] = None
    pickup_address: Optional[str] = None
    total_price: Optional[float] = None
    total_cost: Optional[float] = None
    discount: Optional[float] = None
    weight_price: Optional[float] = None
    transport_price: Optional[float] = None
    transport_detail: Optional[dict] = None
    commission: Optional[float] = None
    agreement_name: Optional[str] = None
    agreement_discount: Optional[float] = None
    agreement_terms: Optional[dict] = None
    # Tabla de precios (promoción) de la solicitud de origen: {id, name, tiers, plan_prices}
    price_list: Optional[dict] = None
    images: Optional[List[str]] = None
    notes: Optional[str] = None
    tracking_token: Optional[str] = None
    additional_services: Optional[List[dict]] = None
    scheduled_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    created_at: Optional[datetime] = None

    @field_validator('commission', mode='before')
    @classmethod
    def check_commission_type(cls, v: Any) -> Optional[float]:
        # If v is the ORM relationship object (PartnerCommission), ignore it (return None)
        # The model_validator 'flatten_partitions' will populate it correctly from self.financial.commission
        if hasattr(v, 'amount') or hasattr(v, 'id'): 
            return None
        if isinstance(v, (float, int)):
            return float(v)
        return None

    @model_validator(mode='after')
    def flatten_partitions(self) -> 'CremationOCInDB':
        if self.logistics:
            if not self.region: self.region = self.logistics.region
            if not self.city: self.city = self.logistics.city
            if not self.address: self.address = self.logistics.address
            if not self.pickup_region: self.pickup_region = self.logistics.pickup_region
            if not self.pickup_city: self.pickup_city = self.logistics.pickup_city
            if not self.pickup_address: self.pickup_address = self.logistics.pickup_address
        if self.financial:
            if self.total_price is None or self.total_price == 0:
                self.total_price = self.financial.total_price
            if not self.total_price:
                svc = sum(s.precio_venta * s.cantidad for s in (self.servicios or []) if s.precio_venta)
                pln = sum(p.precio_venta * p.cantidad for p in (self.planes or []) if p.precio_venta)
                prd = sum(pr.precio_venta * pr.cantidad for pr in (self.productos or []) if pr.precio_venta)
                self.total_price = svc + pln + prd
            if self.total_cost is None: self.total_cost = self.financial.total_cost
            if self.discount is None: self.discount = self.financial.discount
            if self.weight_price is None: self.weight_price = self.financial.weight_price
            if self.transport_price is None: self.transport_price = self.financial.transport_price
            if self.transport_detail is None: self.transport_detail = self.financial.transport_detail
            if self.commission is None: self.commission = self.financial.commission
            if self.agreement_id is None: self.agreement_id = self.financial.agreement_id
            if self.agreement_name is None: self.agreement_name = self.financial.agreement_name
            if self.agreement_discount is None: self.agreement_discount = self.financial.agreement_discount
            if self.agreement_terms is None: self.agreement_terms = self.financial.agreement_terms
        if self.details:
            if not self.images: self.images = self.details.images
            if not self.notes: self.notes = self.details.notes
            if not self.tracking_token: self.tracking_token = self.details.tracking_token
            if not self.additional_services: self.additional_services = self.details.additional_services
        if self.scheduling:
            if not self.scheduled_at: self.scheduled_at = self.scheduling.scheduled_at
            if not self.completed_at: self.completed_at = self.scheduling.completed_at
        return self

    model_config = {"from_attributes": True}

# Aliases for backward compatibility
CremationInDB = CremationOCInDB
CremationCreate = CremationOCCreate
CremationUpdate = CremationOCUpdate

# Logistics Task Schemas
class LogisticsTaskBase(BaseModel):
    cremation_id: Optional[int] = None
    type: str # pickup | delivery
    address: str
    contact_name: str
    contact_phone: str
    checklist: Optional[dict] = {"manta": False, "collar": False, "juguetes": False}

class LogisticsTaskCreate(LogisticsTaskBase):
    driver_id: Optional[int] = None

class LogisticsTaskUpdate(BaseModel):
    status: Optional[str] = None # pending | in_transit | completed
    checklist: Optional[dict] = None
    evidence_image_url: Optional[str] = None
    signature_url: Optional[str] = None
    completed_at: Optional[datetime] = None

class LogisticsTaskInDB(LogisticsTaskBase):
    id: int
    tenant_id: int
    driver_id: Optional[int] = None
    status: str
    evidence_image_url: Optional[str] = None
    signature_url: Optional[str] = None
    assigned_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    created_at: datetime
    model_config = {"from_attributes": True}

# Order Evidence
class OrderEvidenceBase(BaseModel):
    cremation_id: int
    step_id: int
    comments: List[str] = []
    photo_url: Optional[str] = None

class OrderEvidenceCreate(OrderEvidenceBase):
    pass

class OrderEvidenceInDB(OrderEvidenceBase):
    id: int
    created_at: datetime
    model_config = {"from_attributes": True}

# Tracking & Dashboard
class TrackingTimelineEvent(BaseModel):
    step_name: str
    status: str # pending, completed, current
    completed_at: Optional[datetime] = None
    evidence: Optional[OrderEvidenceInDB] = None

class PublicAiDesign(BaseModel):
    id: int
    kind: str  # "design" | "illustration"
    title: str
    url: Optional[str] = None
    meta: Optional[dict] = None
    template_definition: Optional[dict] = None
    render_data: Optional[dict] = None

class PublicTrackingResponse(BaseModel):
    # Zona horaria del crematorio: la página muestra las horas en ella (no en la del dispositivo)
    timezone: str = "America/Santiago"
    oc_number: Optional[int] = None
    verification_code: Optional[str] = None  # código corto (10 car.) para validar/buscar
    pet_name: str
    pet_species: str
    pet_breed: Optional[str] = None
    pet_image_url: Optional[str] = None
    # Hasta 3 fotos de la mascota (principal primero): la página de seguimiento las va rotando
    pet_images: List[str] = []
    pet_weight: Optional[float] = None
    customer_name: Optional[str] = None  # Nombre del dueño
    service_status: str # received, processing, etc.
    timeline: List[TrackingTimelineEvent]
    tenant_name: str
    tenant_logo: Optional[str] = None
    tenant_website: Optional[str] = None
    tenant_social_media: Optional[dict] = None
    pet_dedication: Optional[str] = None
    farewell_template_config: Optional[dict] = None
    ai_design: Optional[PublicAiDesign] = None
    # Ilustración IA cuando el diseño mostrado no la usa (si la usa, ya se ve en ai_design)
    ai_illustration: Optional[PublicAiDesign] = None
    # Collage con las 3 fotos de la mascota (services/pet_collage.public_data)
    pet_collage: Optional[dict] = None
    is_ultra_plan: Optional[bool] = False
    tenant_plan: Optional[str] = None
    # Encuesta de satisfacción: se muestra al entregar si el crematorio la tiene activa.
    feedback_enabled: Optional[bool] = False
    # «Tiendita de recuerdos»: catálogo de productos oficial (None = enlaces oficiales incompletos)
    souvenir_store_url: Optional[str] = None
    # Guía «Proceso de cremación» (services/process_guide.py); se abre con ?proceso=1
    process_guide: Optional[dict] = None
    feedback: Optional[dict] = None  # {rating, comment} si la familia ya respondió
    show_vinzer_brand: Optional[bool] = True  # «Tecnología por Vinzer» en el pie (marca blanca = False)
    tracking_template: str = "classic"  # classic | warm | modern | celestial | custom
    tracking_template_config: Optional[dict] = None

# Workflow Steps
class WorkflowStepBase(BaseModel):
    name: str
    order_index: int = 0
    is_active: bool = True
    notify_family: bool = False

class WorkflowStepCreate(WorkflowStepBase):
    pass

class WorkflowStepUpdate(BaseModel):
    name: Optional[str] = None
    order_index: Optional[int] = None
    is_active: Optional[bool] = None
    notify_family: Optional[bool] = None

class WorkflowStepInDB(WorkflowStepBase):
    id: int
    tenant_id: int
    created_at: datetime
    model_config = {"from_attributes": True}

# Dashboard Summary
class DashboardStatData(BaseModel):
    total_customers: int
    total_pets: int
    total_orders: int
    total_services: int
    total_users: int
    cremations_this_month: int
    monthly_revenue: float
    pending_revenue: float
    previous_month_revenue: float = 0.0
    # Comparación mes a la fecha (este mes vs. mes anterior hasta el mismo día/hora)
    new_pets_this_month: int = 0
    new_pets_previous_month: int = 0
    new_customers_this_month: int = 0
    new_customers_previous_month: int = 0
    cremations_previous_month: int = 0
    # Mes anterior completo (día 1 al último día)
    cremations_previous_month_total: int = 0
    previous_month_revenue_total: float = 0.0
    new_pets_previous_month_total: int = 0
    new_customers_previous_month_total: int = 0
    # Órdenes de cremación creadas (sin canceladas): este mes, mes anterior a la fecha y completo
    orders_this_month: int = 0
    orders_previous_month: int = 0
    orders_previous_month_total: int = 0
    partner_orders_this_month: int = 0
    pending_commissions_amount: float = 0.0

class DashboardLimitItem(BaseModel):
    usage: int
    max: int

class DashboardLimitsData(BaseModel):
    pets: DashboardLimitItem
    customers: DashboardLimitItem
    orders: DashboardLimitItem
    services: DashboardLimitItem
    products: DashboardLimitItem
    plans: DashboardLimitItem
    partners: Optional[DashboardLimitItem] = None
    users: Optional[DashboardLimitItem] = None

class DashboardPipelineCounts(BaseModel):
    por_iniciar: int = 0
    en_planta: int = 0
    atrasadas: int = 0

class DashboardLowStockProduct(BaseModel):
    id: int
    name: str
    code: Optional[str] = None
    stock: int
    category_name: Optional[str] = None
    image_url: Optional[str] = None

class DashboardRecentActivity(BaseModel):
    id: int
    priority_plan: Optional[str] = None  # plan prioritario (se marca y va primero)
    pet: str
    pet_species: Optional[str] = None
    pet_image: Optional[str] = None
    client: str
    service_name: Optional[str] = None  # plan principal de la orden (+N si hay más)
    amount: float
    status: str
    step_name: Optional[str] = None
    time: str
    verification_code: Optional[str] = None
    is_overdue: Optional[bool] = False
    scheduled_at_iso: Optional[str] = None

class DashboardSummarySchema(BaseModel):
    stats: DashboardStatData
    limits: DashboardLimitsData
    recent_cremations: List[DashboardRecentActivity]
    today_cremations: List[DashboardRecentActivity] = []
    overdue_cremations: List[DashboardRecentActivity] = []
    pipeline_counts: DashboardPipelineCounts = DashboardPipelineCounts()
    low_stock_products: List[DashboardLowStockProduct] = []
    active_count: int = 0
    # Totales reales de las listas (que vienen limitadas: En Proceso 8, Atrasadas 10)
    recent_cremations_total: int = 0
    overdue_cremations_total: int = 0
    model_config = {"from_attributes": True}

# Document Schemas
class DocumentBase(BaseModel):
    cremation_id: Optional[int] = None
    type: Optional[str] = None # certificate | receipt
    file_url: Optional[str] = None

class DocumentCreate(DocumentBase):
    pass

class DocumentInDB(DocumentBase):
    id: int
    tenant_id: int
    created_at: datetime
    model_config = {"from_attributes": True}

# Certificate Rendering Schemas (for router)
class CertificateGenerateMetadata(BaseModel):
    tenant_id: str
    tipo_certificado: str
    numero_certificado: str
    fecha_emision: str
    pdf_url: str
    paper_format: str
    # Folio automático del diseño (campo «Folio»); en la vista previa = el próximo, sin consumirlo
    folio: Optional[str] = None

class CertificateGenerateResponse(BaseModel):
    metadata: CertificateGenerateMetadata
    html_content: str

class CertTextValuesUpdate(BaseModel):
    """{código: texto} a guardar; null borra el valor guardado del código."""
    values: dict[str, Optional[str]] = Field(default_factory=dict, max_length=50)

class CertificateGenerateRequest(BaseModel):
    cremation_id: Optional[int] = None
    template_id: Optional[int] = None
    certificate_type: str = "Certificado"
    theme: Optional[str] = None
    cert_number: Optional[str] = None
    pet_name: Optional[str] = None
    pet_desc: Optional[str] = None
    owner_name: Optional[str] = None
    owner_contact: Optional[str] = None
    process_details: Optional[str] = None
    auth_declaration: Optional[str] = None
    signature_text: Optional[str] = None
    memorial_message: Optional[str] = None
    memorial_title: Optional[str] = None
    header_logo_url: Optional[str] = None
    header_logo_x: Optional[str] = None
    header_logo_y: Optional[str] = None
    background_logo_url: Optional[str] = None
    background_logo_x: Optional[str] = None
    background_logo_y: Optional[str] = None
    background_logo_opacity: Optional[float] = None
    background_logo_rotation: Optional[float] = None
    paper_format: Optional[str] = None
    farewell_text: Optional[str] = None
    sections_config: Optional[dict] = None
    sections_order: Optional[List[str]] = None
    header_logo_shape: Optional[str] = None
    background_logo_shape: Optional[str] = None
    # Overrides dinámicos para certificadoImg (el tenant ajusta valores al emitir,
    # sin mover posiciones): {field_id: {format, image_url}}
    image_overrides: Optional[dict] = None
    persist: bool = False

class DailyOrderSchema(BaseModel):
    id: int
    # Nombre del plan prioritario de la orden (None = sin prioridad)
    priority_plan: Optional[str] = None
    oc_number: Optional[int] = None
    verification_code: Optional[str] = None
    pet_id: int
    pet_name: str
    pet_breed: Optional[str] = None
    pet_species: str
    customer_id: int
    customer_name: str
    customer_address: Optional[str] = None
    customer_phone: Optional[str] = None
    customer_email: Optional[str] = None
    tenant_public_token: Optional[str] = None
    tenant_slug: Optional[str] = None
    tracking_token: Optional[str] = None
    timeline_metadata: Optional[dict] = None
    current_step_id: Optional[int] = None
    status: str
    weight: Optional[float] = None
    evidence: List[OrderEvidenceInDB] = []
    technical: Optional[CremationTechnicalInDB] = None
    created_at: datetime
    scheduled_at: Optional[datetime] = None
    # Inicio de la fase actual (fin de la anterior o inicio de la orden)
    step_started_at: Optional[datetime] = None
    current_step_has_evidence: bool = False
    partner_id: Optional[int] = None
    partner_name: Optional[str] = None
    partner_address: Optional[str] = None
    partner_phone: Optional[str] = None
    pickup_address: Optional[str] = None
    pickup_city: Optional[str] = None
    pickup_region: Optional[str] = None
    delivery_address: Optional[str] = None
    delivery_city: Optional[str] = None
    delivery_region: Optional[str] = None
    cremation_type: Optional[str] = None
    notes: Optional[str] = None
    pet_image_url: Optional[str] = None
    model_config = {"from_attributes": True}

class OpsBoardCounts(BaseModel):
    today: int = 0
    in_progress: int = 0
    not_started: int = 0
    finished: int = 0

class OpsBoardResponse(BaseModel):
    items: List[DailyOrderSchema]
    total: int
    page: int
    page_size: int
    counts: OpsBoardCounts
