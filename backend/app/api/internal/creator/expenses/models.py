"""Centro de costos de Vinzer (SuperAdmin): gastos y sus pagos. Tablas globales, sin RLS.
Lógica en services/expenses.py; migración e8a0c2d4f517."""
from sqlalchemy import Boolean, Column, Date, DateTime, ForeignKey, Integer, Numeric, SmallInteger, String, Text, UniqueConstraint
from sqlalchemy.orm import relationship

from app.database import Base
from app.utils import tz


class Expense(Base):
    __tablename__ = "sys_expenses"
    id = Column(Integer, primary_key=True)
    name = Column(String(120), nullable=False)
    category = Column(String(30), nullable=False, default="otros")
    frequency = Column(String(20), nullable=False, default="monthly")
    currency = Column(String(3), nullable=False, default="CLP")
    amount = Column(Numeric(14, 2), nullable=False)       # por período, en su moneda
    start_date = Column(Date, nullable=False)
    next_payment_on = Column(Date, nullable=True)         # NULL = pago único ya pagado
    due_day = Column(SmallInteger, nullable=True)         # día original: 31-ene → 28-feb → 31-mar
    notes = Column(Text, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    created_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)
    updated_at = Column(DateTime(timezone=True), default=tz.get_now, onupdate=tz.get_now)

    payments = relationship("ExpensePayment", back_populates="expense", passive_deletes="all")


class ExpensePayment(Base):
    """Pago real: monto, tipo de cambio y total en CLP quedan congelados."""
    __tablename__ = "sys_expense_payments"
    id = Column(Integer, primary_key=True)
    expense_id = Column(Integer, ForeignKey("sys_expenses.id", ondelete="RESTRICT"), nullable=False, index=True)
    due_on = Column(Date, nullable=True)                   # vencimiento que cubre; NULL = pago anterior o extra
    paid_on = Column(Date, nullable=False, index=True)
    currency = Column(String(3), nullable=False)
    amount = Column(Numeric(14, 2), nullable=False)
    exchange_rate = Column(Numeric(12, 4), nullable=True)  # CLP por unidad; NULL en CLP
    amount_clp = Column(Integer, nullable=False)
    notes = Column(Text, nullable=True)
    # Boleta o factura: solo se entrega por la API del SuperAdmin, nunca por su URL pública.
    file_key = Column(String(300), nullable=True)
    file_name = Column(String(200), nullable=True)
    file_type = Column(String(60), nullable=True)
    file_size = Column(Integer, nullable=True)
    created_by = Column(Integer, ForeignKey("sys_users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=tz.get_now)

    expense = relationship("Expense", back_populates="payments")

    __table_args__ = (UniqueConstraint("expense_id", "due_on", name="uix_expense_payment_due"),)
