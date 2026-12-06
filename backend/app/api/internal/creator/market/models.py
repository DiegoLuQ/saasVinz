"""Estudio de mercado (SuperAdmin): crematorios de Chile que podrían usar Vinzer y su bitácora.
Tablas globales, sin RLS. Lógica en services/market_study.py; migración b2d4f6a8c931."""
from sqlalchemy import Boolean, Column, Date, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship

from app.database import Base
from app.utils import tz


class MarketCrematory(Base):
    __tablename__ = "sys_market_crematories"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(150), nullable=False)
    region = Column(String(60), nullable=True)
    commune = Column(String(80), nullable=True)
    address = Column(String(200), nullable=True)
    phone = Column(String(40), nullable=True)
    whatsapp = Column(String(40), nullable=True)
    email = Column(String(150), nullable=True)
    website = Column(String(300), nullable=True)
    instagram = Column(String(300), nullable=True)
    facebook = Column(String(300), nullable=True)
    tiktok = Column(String(300), nullable=True)
    google_maps_url = Column(String(500), nullable=True)
    # Última medición de Google (se actualiza con cada registro «Reseñas» de la bitácora).
    google_rating = Column(Float, nullable=True)
    google_reviews = Column(Integer, nullable=True)
    google_measured_on = Column(Date, nullable=True)
    founded_year = Column(Integer, nullable=True)
    estimated_monthly = Column(Integer, nullable=True)   # cremaciones al mes estimadas
    # Madurez digital: NULL = sin dato (no suma ni resta en el puntaje).
    has_online_form = Column(Boolean, nullable=True)
    has_tracking = Column(Boolean, nullable=True)
    has_certificate = Column(Boolean, nullable=True)
    has_price_catalog = Column(Boolean, nullable=True)
    other_system = Column(String(120), nullable=True)    # software que ya usa, si se sabe
    status = Column(String(20), nullable=False, default="nuevo")
    responsible = Column(String(80), nullable=True)
    next_action = Column(String(200), nullable=True)
    next_action_on = Column(Date, nullable=True)
    notes = Column(Text, nullable=True)
    linked_tenant_id = Column(Integer, ForeignKey("sys_tenants.id", ondelete="SET NULL"), nullable=True)
    created_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)
    updated_at = Column(DateTime(timezone=True), default=tz.get_now, onupdate=tz.get_now)
    # Documento de mejoras (Markdown, uno por crematorio) en R2 `market/{id}/mejoras-*.md`;
    # migración d6f8a0c2e395. Ver app/services/market_notes.py.
    improvements_key = Column(String(300), nullable=True)
    improvements_url = Column(String(500), nullable=True)
    improvements_filename = Column(String(200), nullable=True)
    improvements_size = Column(Integer, nullable=True)
    improvements_updated_at = Column(DateTime(timezone=True), nullable=True)
    improvements_updated_by = Column(String(120), nullable=True)

    observations = relationship(
        "MarketObservation", back_populates="crematory",
        cascade="all, delete-orphan", passive_deletes=True,
    )
    images = relationship(
        "MarketImage", back_populates="crematory",
        cascade="all, delete-orphan", passive_deletes=True,
    )


class MarketObservation(Base):
    """Entrada de la bitácora. kind:
    - note: nota libre.
    - activity: revisión de un canal (instagram/facebook/tiktok/website) con la fecha de su
      última publicación o actualización vista ese día (`last_activity_on`).
    - reviews: medición de Google (`rating`, `reviews`).
    - contact: contacto comercial (canal whatsapp/phone/email/visit).
    - status: cambio de estado (lo crea el sistema)."""
    __tablename__ = "sys_market_observations"
    id = Column(Integer, primary_key=True, index=True)
    crematory_id = Column(Integer, ForeignKey("sys_market_crematories.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String(20), nullable=False)
    channel = Column(String(20), nullable=True)
    observed_on = Column(Date, nullable=False)           # día en que se revisó
    last_activity_on = Column(Date, nullable=True)       # su último post / actualización
    rating = Column(Float, nullable=True)
    reviews = Column(Integer, nullable=True)
    text = Column(Text, nullable=True)
    author_id = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    author_name = Column(String(120), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)

    crematory = relationship("MarketCrematory", back_populates="observations")


class MarketImage(Base):
    """Imagen de referencia de un crematorio (entregas, certificados, instalaciones…) tomada de
    reseñas o redes. USO INTERNO: son fotos de terceros (familias y el propio crematorio).
    WebP en R2 `market/{crematory_id}/`; migración c4e6a8b0d273."""
    __tablename__ = "sys_market_images"
    id = Column(Integer, primary_key=True, index=True)
    crematory_id = Column(Integer, ForeignKey("sys_market_crematories.id", ondelete="CASCADE"), nullable=False, index=True)
    url = Column(String(500), nullable=False)
    storage_key = Column(String(300), nullable=False)   # clave en R2 (o ruta local) para borrar el archivo
    width = Column(Integer, nullable=True)
    height = Column(Integer, nullable=True)
    file_size = Column(Integer, nullable=True)
    kind = Column(String(20), nullable=False, default="entrega")
    source = Column(String(20), nullable=False, default="google")
    source_url = Column(String(500), nullable=True)
    caption = Column(String(300), nullable=True)
    taken_on = Column(Date, nullable=True)              # fecha de la reseña / publicación
    uploaded_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)

    crematory = relationship("MarketCrematory", back_populates="images")
