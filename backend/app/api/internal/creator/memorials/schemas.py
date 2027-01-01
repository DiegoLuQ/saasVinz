from pydantic import BaseModel, Field
from typing import Optional, List
from datetime import datetime
from app.api.internal.memorials.models import MemorialStatus, MemorialPlan

class MemorialPlanResponse(BaseModel):
    id: int
    name: str
    name_db: str
    features: Optional[dict] = None
    
    class Config:
        from_attributes = True

class AdminMemorialResponse(BaseModel):
    id: int
    id_recuerdo: str # UUID
    pet_name: str
    pet_image_url: Optional[str] = None
    customer_name: str
    customer_location: Optional[str] = None  # «Iquique, Tarapacá»
    heard_from: Optional[str] = None  # «¿Cómo nos conociste?», ya en palabras
    tenant_name: str
    tenant_slug: str
    tenant_id: int
    short_code: Optional[str] = None
    plan_price: Optional[float] = None
    plan_currency: Optional[str] = None
    plan_billing: Optional[str] = None
    renewal_price: Optional[float] = None
    is_founder: bool = False
    principal_id: Optional[int] = None  # comparte el contrato de ese memorial
    renewable: bool = False  # contrato de 2 años dentro del plazo para renovar
    plan: Optional[str] = None
    status: MemorialStatus
    valid_until: Optional[datetime] = None
    dedicatoria: Optional[str] = None
    main_image_url: Optional[str] = None
    lista_imagenes: Optional[List[str]] = None
    diseno: Optional[dict] = None
    access_key: Optional[str] = None
    created_at: datetime
    # Mensajes (dedicatorias) en cualquier estado: con alguno, no se puede eliminar
    dedications_count: int = 0
    # Seguimiento de la última orden de la mascota (None: memorial sin orden)
    tracking_url: Optional[str] = None
    order_number: Optional[str] = None
    # Solo sin publicar: pase temporal para la vista previa del editor
    preview_key: Optional[str] = None
    
    class Config:
        from_attributes = True

class AdminMemorialUpdate(BaseModel):
    plan: Optional[str] = None
    valid_until: Optional[datetime] = None
    status: Optional[MemorialStatus] = None
    pet_name: Optional[str] = None
    pet_image_url: Optional[str] = None
    main_image_url: Optional[str] = None
    dedicatoria: Optional[str] = None
    diseno: Optional[dict] = None
    access_key: Optional[str] = None
    payment_amount: Optional[float] = Field(None, ge=0)  # lo recibido al activar o mejorar; null = el precio que corresponde, 0 = cortesía


class AdminMemorialPage(BaseModel):
    items: List[AdminMemorialResponse]
    total: int
    page: int
    pages: int
    page_size: int
    companies: List[dict]
    plans: List[str]
