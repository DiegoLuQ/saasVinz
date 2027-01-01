from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy import JSON, Boolean, Column, Integer, String, DateTime, Text, ForeignKey, Numeric
from app.database import Base
from app.utils import tz


class AiCreditBalance(Base):
    """Saldo de créditos IA de un tenant. `monthly_*` se repone cada mes con lo
    que da el plan (no se acumula); `extra_remaining` (regalos/compras) no vence."""
    __tablename__ = "sys_ai_credit_balances"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id", ondelete="CASCADE"), nullable=False, unique=True)
    period = Column(String(7), nullable=False)  # 'YYYY-MM' del bolsillo mensual
    monthly_granted = Column(Integer, nullable=False, default=0)
    monthly_remaining = Column(Integer, nullable=False, default=0)
    extra_remaining = Column(Integer, nullable=False, default=0)
    updated_at = Column(DateTime(timezone=True), default=tz.get_now, onupdate=tz.get_now)


class AiDesignSession(Base):
    """Un crédito usado: un diseño (plantilla + mascota) con `max_attempts` intentos."""
    __tablename__ = "sys_ai_design_sessions"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    template_id = Column(Integer, ForeignKey("sys_image_templates.id", ondelete="SET NULL"), nullable=True)
    pet_id = Column(Integer, nullable=True)
    bucket = Column(String(10), nullable=False)  # 'monthly' | 'extra'
    attempts_used = Column(Integer, nullable=False, default=0)
    max_attempts = Column(Integer, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    created_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)


class AiCreditLedger(Base):
    """Historial de movimientos de créditos (auditoría y reporte)."""
    __tablename__ = "sys_ai_credit_ledger"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    bucket = Column(String(10), nullable=False)  # 'monthly' | 'extra'
    delta = Column(Integer, nullable=False)
    # monthly_grant | monthly_expire | monthly_adjust | gift | purchase | consume | refund | adjust | video
    reason = Column(String(20), nullable=False)
    note = Column(Text, nullable=True)
    session_id = Column(Integer, ForeignKey("sys_ai_design_sessions.id", ondelete="SET NULL"), nullable=True)
    created_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)


class AiCreditPurchase(Base):
    """Solicitud de compra de créditos (transferencia u otro medio). El SuperAdmin
    la aprueba (se suman al saldo extra) o la rechaza; el tenant puede cancelarla
    mientras está pendiente."""
    __tablename__ = "sys_ai_credit_purchases"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    quantity = Column(Integer, nullable=False)
    unit_price_usd = Column(Numeric(10, 2), nullable=False)
    total_usd = Column(Numeric(12, 2), nullable=False)
    total_clp = Column(Integer, nullable=True)
    usd_clp_rate = Column(Integer, nullable=True)  # tipo de cambio usado en la solicitud
    method = Column(String(20), nullable=False)  # 'transfer' | 'other' | 'mercadopago' (services/credit_payments.py)
    reference = Column(String(120), nullable=True)  # N° de operación / comprobante
    note = Column(Text, nullable=True)
    status = Column(String(20), nullable=False, default="pending")  # pending | approved | rejected | cancelled; en línea además created | processing | review | refunded
    review_note = Column(Text, nullable=True)
    reviewed_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    created_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)
    # Pago en línea
    payment_ref = Column(UUID(as_uuid=True), unique=True, nullable=True)
    mp_payment_id = Column(String(40), unique=True, nullable=True)  # se llena solo con el pago aprobado
    checkout_url = Column(String(500), nullable=True)
    status_detail = Column(String(300), nullable=True)
    refunded_amount = Column(Integer, nullable=False, default=0, server_default="0")
    duplicates = Column(JSON, nullable=True)  # otros pagos aprobados de la misma compra (hay que devolverlos)
    checked_at = Column(DateTime(timezone=True), nullable=True)


class VideoExport(Base):
    """Video de homenaje cobrado (services/tribute_videos.py). El video se crea en el
    navegador y no se guarda: esta fila es el registro del cobro. `charge_token` permite
    volver a descargar el MISMO video (misma `fingerprint`) sin cobrar hasta `expires_at`."""
    __tablename__ = "sys_video_exports"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String(20), nullable=False)  # 'photos' | 'layouts'
    template_id = Column(Integer, ForeignKey("sys_image_templates.id", ondelete="SET NULL"), nullable=True)
    photos_count = Column(Integer, nullable=False, default=0)
    label = Column(String(120), nullable=True)
    credits = Column(Integer, nullable=False, default=0)
    by_creator = Column(Boolean, nullable=False, default=False)
    fingerprint = Column(String(64), nullable=False)
    charge_token = Column(String(64), nullable=False, unique=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    downloads = Column(Integer, nullable=False, default=0)
    # Mascotas del video en su orden (services/pet_appearances.py); NULL = video anterior a 2026-12-13
    pet_ids = Column(JSONB, nullable=True)
    created_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)
