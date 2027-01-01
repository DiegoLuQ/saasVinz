"""Centro de costos de Vinzer (Admin → Ingresos → «Centro de costos»).

- Un gasto tiene frecuencia, moneda, valor y próximo pago. Al registrar el pago se congelan el
  monto, el tipo de cambio y el total en CLP, y el próximo pago avanza un período: cambiar después
  el precio o el dólar no altera los meses anteriores.
- El resumen es por caja: cada pago cuenta completo en el mes en que se hizo. Aparte se informa el
  costo mensual promedio (anual ÷ 12, etc.) de los gastos activos.
- Ingresos del mes = cobros de suscripciones confirmados + compras de créditos IA aprobadas, sin
  crematorios demo. Los memoriales vendidos a familias se cobran a mano y no quedan registrados.
"""
from __future__ import annotations

import calendar
import io
import os
import uuid
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Iterable, Optional

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app import models
from app.api.internal.common.ai_credits.models import AiCreditPurchase
from app.api.internal.creator.expenses.models import Expense, ExpensePayment
from app.api.internal.creator.subscriptions.models import BillingTransaction
from app.core.config import settings
from app.services.ai_credits import DEFAULT_USD_CLP_RATE
from app.utils import tz
from app.utils.r2 import delete_file_from_r2, get_r2_client

CATEGORIES = {
    "ia": "Inteligencia artificial",
    "servidores": "Servidores y hosting",
    "dominios": "Dominios y correo",
    "software": "Software y suscripciones",
    "contabilidad": "Contador y legales",
    "arriendo": "Arriendo y oficina",
    "marketing": "Marketing y publicidad",
    "personal": "Sueldos y honorarios",
    "comunicaciones": "Telefonía e internet",
    "impuestos": "Impuestos y comisiones",
    "otros": "Otros",
}
FREQUENCIES = {  # clave: (nombre, meses; 0 = pago único)
    "monthly": ("Mensual", 1),
    "bimonthly": ("Bimestral", 2),
    "quarterly": ("Trimestral", 3),
    "semiannual": ("Semestral", 6),
    "annual": ("Anual", 12),
    "one_time": ("Pago único", 0),
}
DUE_SOON_DAYS = 5
MONTHS_SERIES = 12
MAX_FILE_BYTES = 10 * 1024 * 1024
FILE_TYPES = {".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
              ".png": "image/png", ".webp": "image/webp"}
# Sin R2 (desarrollo y pruebas): fuera de app/static, que es público.
_LOCAL_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "private_storage"))


def today() -> date:
    return tz.get_now().date()


# ===== Fechas =====

def add_months(d: date, months: int, day: Optional[int] = None) -> date:
    """Suma meses conservando el día original (31-ene → 28-feb → 31-mar)."""
    y, m = divmod(d.year * 12 + d.month - 1 + months, 12)
    return date(y, m + 1, min(day or d.day, calendar.monthrange(y, m + 1)[1]))


def following(e: Expense, due: date) -> Optional[date]:
    months = FREQUENCIES[e.frequency][1]
    return add_months(due, months, e.due_day) if months else None


def occurrences(e: Expense, start: Optional[date], end: date) -> list[date]:
    """Vencimientos sin pagar hasta `end` (desde `start`; None = incluye los atrasados)."""
    out, due = [], e.next_payment_on if e.is_active else None
    while due and due <= end:
        if start is None or due >= start:
            out.append(due)
        due = following(e, due)
    return out


# ===== Montos =====

def current_rate(db: Session) -> int:
    cfg = db.query(models.SaaSConfig).first()
    return int((cfg.usd_clp_rate if cfg else None) or DEFAULT_USD_CLP_RATE)


def to_clp(amount, currency: str, rate) -> int:
    value = Decimal(str(amount)) * (Decimal(1) if currency == "CLP" else Decimal(str(rate)))
    return int(value.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def monthly_clp(e: Expense, rate) -> int:
    """Costo mensual promedio; 0 en pagos únicos o dados de baja."""
    months = FREQUENCIES[e.frequency][1]
    return round(to_clp(e.amount, e.currency, rate) / months) if months and e.is_active else 0


# ===== Boleta o factura =====

def check_file(filename: str, content: bytes) -> str:
    ext = os.path.splitext(filename or "")[1].lower()
    if ext not in FILE_TYPES:
        raise HTTPException(400, "Formato no permitido: sube un PDF, JPG, PNG o WebP")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(400, "El archivo supera 10 MB")
    if ext == ".pdf":
        if not content.startswith(b"%PDF-"):
            raise HTTPException(400, "El archivo no es un PDF válido")
        return ext
    from PIL import Image
    try:
        with Image.open(io.BytesIO(content)) as im:
            real = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}.get(im.format or "")
            im.verify()
    except Exception:
        raise HTTPException(400, "El archivo no es una imagen válida")
    if real != FILE_TYPES[ext]:
        raise HTTPException(400, "El contenido de la imagen no coincide con su extensión")
    return ext


def store_file(filename: str, content: bytes) -> dict:
    """Guarda el archivo tal cual. La clave (uuid) nunca sale de la API."""
    ext = check_file(filename, content)
    key = f"expenses/{uuid.uuid4().hex}{ext}"
    if settings.USE_R2:
        try:
            get_r2_client().put_object(Bucket=settings.R2_BUCKET_NAME, Key=key, Body=content,
                                       ContentType=FILE_TYPES[ext], CacheControl="private, no-store")
        except Exception as exc:  # noqa: BLE001
            print(f"[expenses] no se pudo subir {key}: {exc}")
            raise HTTPException(502, "No se pudo guardar la boleta o factura. Intenta de nuevo.")
    else:
        path = os.path.join(_LOCAL_ROOT, *key.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(content)
    return {"file_key": key, "file_name": os.path.basename(filename)[-200:], "file_type": FILE_TYPES[ext],
            "file_size": len(content)}


def read_file(key: str) -> bytes:
    try:
        if settings.USE_R2:
            return get_r2_client().get_object(Bucket=settings.R2_BUCKET_NAME, Key=key)["Body"].read()
        with open(os.path.join(_LOCAL_ROOT, *key.split("/")), "rb") as f:
            return f.read()
    except Exception as exc:  # noqa: BLE001
        print(f"[expenses] no se pudo leer {key}: {exc}")
        raise HTTPException(404, "No se encontró el archivo")


def delete_file(key: Optional[str]) -> None:
    """Nunca lanza: un archivo que ya no está no impide borrar el registro."""
    if not key or not key.startswith("expenses/"):
        return
    if settings.USE_R2:
        delete_file_from_r2(settings.R2_BUCKET_NAME, key)
        return
    try:
        os.remove(os.path.join(_LOCAL_ROOT, *key.split("/")))
    except OSError:
        pass


# ===== Respuestas =====

def due_state(d: Optional[date], now: Optional[date] = None) -> Optional[str]:
    if d is None:
        return None
    now = now or today()
    return "overdue" if d < now else "soon" if d <= now + timedelta(days=DUE_SOON_DAYS) else "scheduled"


def expense_out(e: Expense, rate, paid: tuple = (0, 0)) -> dict:
    return {
        "id": e.id, "name": e.name, "category": e.category, "frequency": e.frequency, "currency": e.currency,
        "amount": float(e.amount), "amount_clp": to_clp(e.amount, e.currency, rate), "monthly_clp": monthly_clp(e, rate),
        "start_date": e.start_date, "next_payment_on": e.next_payment_on, "notes": e.notes, "is_active": e.is_active,
        "due_state": due_state(e.next_payment_on) if e.is_active else None,
        "payments_count": int(paid[0] or 0), "paid_total_clp": int(paid[1] or 0),
    }


def payment_out(p: ExpensePayment) -> dict:
    return {
        "id": p.id, "expense_id": p.expense_id, "expense_name": p.expense.name, "category": p.expense.category,
        "due_on": p.due_on, "paid_on": p.paid_on, "currency": p.currency, "amount": float(p.amount),
        "exchange_rate": float(p.exchange_rate) if p.exchange_rate is not None else None,
        "amount_clp": p.amount_clp, "notes": p.notes, "has_file": bool(p.file_key), "file_name": p.file_name,
        "file_size": p.file_size,
    }


# ===== Resumen =====

def _month(d: date) -> str:
    return d.strftime("%Y-%m")


def _income(db: Session, start: date, end: date) -> dict[str, dict]:
    """{mes: {subscriptions, ai_credits}} en CLP; `end` es exclusivo, meses en hora de Chile."""
    lo = datetime(start.year, start.month, start.day, tzinfo=tz.CHILE_TZ)
    hi = datetime(end.year, end.month, end.day, tzinfo=tz.CHILE_TZ)
    out: dict[str, dict] = {}

    def collect(rows: Iterable, key: str):
        for when, amount in rows:
            m = out.setdefault(_month(tz.to_santiago(when).date()), {"subscriptions": 0, "ai_credits": 0})
            m[key] += round(amount or 0)

    paid_at = func.coalesce(BillingTransaction.payment_date, BillingTransaction.created_at)
    collect(db.query(paid_at, BillingTransaction.amount)
            .join(models.Tenant, models.Tenant.id == BillingTransaction.tenant_id)
            .filter(BillingTransaction.payment_status == "completed", models.Tenant.environment != "demo",
                    paid_at >= lo, paid_at < hi), "subscriptions")
    ok_at = func.coalesce(AiCreditPurchase.reviewed_at, AiCreditPurchase.created_at)
    collect(db.query(ok_at, AiCreditPurchase.total_clp - AiCreditPurchase.refunded_amount)
            .join(models.Tenant, models.Tenant.id == AiCreditPurchase.tenant_id)
            .filter(AiCreditPurchase.status == "approved", models.Tenant.environment != "demo",
                    ok_at >= lo, ok_at < hi), "ai_credits")
    return out


def summary(db: Session, month: date) -> dict:
    """Mes elegido (día 1) + serie de los 12 meses que terminan en él."""
    now, rate = today(), current_rate(db)
    start, end = month, add_months(month, 1)
    current = now.replace(day=1)
    series_start = add_months(start, -(MONTHS_SERIES - 1))

    paid_by_month: dict[str, int] = {}
    for paid_on, amount in db.query(ExpensePayment.paid_on, func.sum(ExpensePayment.amount_clp)).filter(
            ExpensePayment.paid_on >= series_start, ExpensePayment.paid_on < end).group_by(ExpensePayment.paid_on):
        paid_by_month[_month(paid_on)] = paid_by_month.get(_month(paid_on), 0) + int(amount or 0)
    income = _income(db, series_start, end)
    payments = (db.query(ExpensePayment).options(joinedload(ExpensePayment.expense))
                .filter(ExpensePayment.paid_on >= start, ExpensePayment.paid_on < end)
                .order_by(ExpensePayment.paid_on.desc(), ExpensePayment.id.desc()).all())
    expenses = db.query(Expense).filter(Expense.is_active.is_(True)).all()

    # Por pagar: el mes en curso arrastra lo atrasado; un mes futuro, solo lo suyo; uno pasado, nada.
    pending = []
    if start >= current:
        for e in expenses:
            for due in occurrences(e, None if start == current else start, end - timedelta(days=1)):
                pending.append({
                    "expense_id": e.id, "name": e.name, "category": e.category, "due_on": due, "currency": e.currency,
                    "amount": float(e.amount), "amount_clp": to_clp(e.amount, e.currency, rate),
                    "state": due_state(due, now), "payable": due == e.next_payment_on,
                })
        pending.sort(key=lambda x: (x["due_on"], x["name"].lower()))

    by_cat: dict[str, dict] = {}
    for rows, key in (([(p.expense.category, p.amount_clp) for p in payments], "paid"),
                      ([(p["category"], p["amount_clp"]) for p in pending], "pending")):
        for cat, amount in rows:
            by_cat.setdefault(cat, {"category": cat, "paid": 0, "pending": 0})[key] += amount

    this = _month(start)
    paid = paid_by_month.get(this, 0)
    month_income = income.get(this, {"subscriptions": 0, "ai_credits": 0})
    income_total = sum(month_income.values())
    series = []
    for i in range(MONTHS_SERIES):
        m = _month(add_months(series_start, i))
        series.append({"month": m, "paid": paid_by_month.get(m, 0), "income": sum(income.get(m, {}).values())})
    return {
        "month": this, "is_current": start == current, "is_future": start > current, "usd_clp_rate": rate,
        "paid": paid, "previous_paid": paid_by_month.get(_month(add_months(start, -1)), 0),
        "pending": sum(p["amount_clp"] for p in pending),
        "overdue": sum(p["amount_clp"] for p in pending if p["state"] == "overdue"),
        "monthly_average": sum(monthly_clp(e, rate) for e in expenses),
        "income": {**month_income, "total": income_total}, "result": income_total - paid,
        "by_category": sorted(by_cat.values(), key=lambda c: -(c["paid"] + c["pending"])),
        "pending_items": pending, "payments": [payment_out(p) for p in payments], "series": series,
    }


def due_count(db: Session) -> int:
    """Gastos vencidos o que vencen en los próximos días (contador del menú)."""
    return int(db.query(func.count(Expense.id)).filter(
        Expense.is_active.is_(True), Expense.next_payment_on <= today() + timedelta(days=DUE_SOON_DAYS)).scalar() or 0)
