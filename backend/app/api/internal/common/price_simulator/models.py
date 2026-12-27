from sqlalchemy import Column, DateTime, ForeignKey, Integer, JSON, String

from app.database import Base
from app.utils import tz


class PriceSimulation(Base):
    """Escenario guardado del simulador de precios (services/price_simulator.py). `config` = lo
    que se envió (con el mes base congelado) y `result` = su resultado."""
    __tablename__ = "srv_price_simulations"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("sys_tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(80), nullable=False)
    config = Column(JSON, nullable=False)
    result = Column(JSON, nullable=False)
    created_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=tz.get_now, onupdate=tz.get_now, nullable=False)
