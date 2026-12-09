"""Centro de costos de Vinzer (solo SuperAdmin). Lógica en services/expenses.py."""
from datetime import date
from decimal import Decimal
from typing import Literal, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth import get_current_creator
from app.core.tenant_context import apply_bypass_rls
from app.database import get_db
from app.services import expenses as svc

from .models import Expense, ExpensePayment

router = APIRouter()


def _db(db: Session = Depends(get_db), _creator=Depends(get_current_creator)) -> Session:
    apply_bypass_rls(db)
    return db


class ExpenseIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    category: str
    frequency: str
    currency: Literal["CLP", "USD"]
    amount: Decimal = Field(..., gt=0, lt=1_000_000_000, decimal_places=2)
    start_date: date
    next_payment_on: Optional[date] = None
    notes: Optional[str] = Field(None, max_length=1000)
    is_active: bool = True

    @field_validator("name", "notes", mode="before")
    @classmethod
    def _strip(cls, v):
        return (v.strip() or None) if isinstance(v, str) else v

    @field_validator("category")
    @classmethod
    def _category(cls, v):
        if v not in svc.CATEGORIES:
            raise ValueError("Categoría no válida")
        return v

    @field_validator("frequency")
    @classmethod
    def _frequency(cls, v):
        if v not in svc.FREQUENCIES:
            raise ValueError("Frecuencia no válida")
        return v


def _get(db: Session, eid: int, lock: bool = False) -> Expense:
    q = db.query(Expense).filter(Expense.id == eid)
    e = (q.populate_existing().with_for_update() if lock else q).first()
    if not e:
        raise HTTPException(404, "Gasto no encontrado")
    return e


def _payment(db: Session, pid: int) -> ExpensePayment:
    p = db.query(ExpensePayment).filter(ExpensePayment.id == pid).first()
    if not p:
        raise HTTPException(404, "Pago no encontrado")
    return p


def _last_due(db: Session, eid: int) -> Optional[date]:
    return db.query(func.max(ExpensePayment.due_on)).filter(ExpensePayment.expense_id == eid).scalar()


def _paid(db: Session, eid: int) -> tuple:
    return tuple(db.query(func.count(ExpensePayment.id), func.sum(ExpensePayment.amount_clp))
                 .filter(ExpensePayment.expense_id == eid).one())


def _apply(db: Session, e: Expense, data: ExpenseIn) -> None:
    last = _last_due(db, e.id) if e.id else None
    nxt = data.next_payment_on
    if nxt is None and not (data.frequency == "one_time" and last):
        raise HTTPException(400, "Indica la fecha del próximo pago")
    if nxt and nxt < data.start_date:
        raise HTTPException(400, "El próximo pago no puede ser anterior a la fecha de inicio")
    if nxt and last and nxt <= last:
        raise HTTPException(400, f"El vencimiento del {last:%d-%m-%Y} ya está pagado: elige una fecha posterior")
    if nxt and nxt != e.next_payment_on:
        e.due_day = nxt.day  # si no cambió, se conserva el día original (31 → 28-feb → 31)
    for k, v in data.model_dump().items():
        setattr(e, k, v)


@router.get("/meta")
def meta(db: Session = Depends(_db)):
    return {
        "categories": [{"key": k, "label": v} for k, v in svc.CATEGORIES.items()],
        "frequencies": [{"key": k, "label": v[0], "months": v[1]} for k, v in svc.FREQUENCIES.items()],
        "usd_clp_rate": svc.current_rate(db), "due_soon_days": svc.DUE_SOON_DAYS,
    }


@router.get("/summary")
def get_summary(month: Optional[str] = None, db: Session = Depends(_db)):
    """`month` = AAAA-MM (por defecto, el actual)."""
    try:
        first = date.fromisoformat(f"{month}-01") if month else svc.today().replace(day=1)
    except ValueError:
        raise HTTPException(400, "Mes no válido")
    if not 2000 <= first.year <= 2100:
        raise HTTPException(400, "Mes no válido")
    return svc.summary(db, first)


@router.get("")
def list_expenses(db: Session = Depends(_db)):
    paid = {eid: (n, total) for eid, n, total in db.query(
        ExpensePayment.expense_id, func.count(ExpensePayment.id), func.sum(ExpensePayment.amount_clp))
        .group_by(ExpensePayment.expense_id)}
    rate = svc.current_rate(db)
    rows = db.query(Expense).order_by(Expense.is_active.desc(), Expense.next_payment_on.asc().nullslast(), Expense.name)
    return [svc.expense_out(e, rate, paid.get(e.id, (0, 0))) for e in rows]


@router.post("")
def create_expense(data: ExpenseIn, db: Session = Depends(_db), creator=Depends(get_current_creator)):
    e = Expense(created_by=creator.id)
    _apply(db, e, data)
    db.add(e)
    db.commit()
    return svc.expense_out(e, svc.current_rate(db))


@router.put("/{eid}")
def update_expense(eid: int, data: ExpenseIn, db: Session = Depends(_db)):
    e = _get(db, eid, lock=True)
    _apply(db, e, data)
    db.commit()
    return svc.expense_out(e, svc.current_rate(db), _paid(db, eid))


@router.delete("/{eid}")
def delete_expense(eid: int, db: Session = Depends(_db)):
    e = _get(db, eid, lock=True)
    if _paid(db, eid)[0]:
        raise HTTPException(409, "Este gasto tiene pagos registrados. Dalo de baja para conservar el historial.")
    db.delete(e)
    db.commit()
    return {"ok": True}


# ===== Pagos =====

def _amounts(currency: str, amount: Decimal, rate: Optional[Decimal]) -> dict:
    if currency == "CLP":
        rate = None
    elif rate is None:
        raise HTTPException(400, "Indica el tipo de cambio usado en el pago")
    clp = svc.to_clp(amount, currency, rate)
    if clp > 2_000_000_000:
        raise HTTPException(400, "El monto es demasiado alto")
    return {"amount": amount, "exchange_rate": rate, "amount_clp": clp}


def _check_paid_on(paid_on: date) -> None:
    if paid_on > svc.today():
        raise HTTPException(400, "La fecha del pago no puede ser futura")


def _upload(file: Optional[UploadFile]) -> dict:
    if file is None or not file.filename:
        return {}
    return svc.store_file(file.filename, file.file.read(svc.MAX_FILE_BYTES + 1))


def _commit(db: Session, stored: dict) -> None:
    try:
        db.commit()
    except Exception:
        db.rollback()
        svc.delete_file(stored.get("file_key"))
        raise


@router.get("/{eid}/payments")
def list_payments(eid: int, db: Session = Depends(_db)):
    _get(db, eid)
    rows = db.query(ExpensePayment).filter(ExpensePayment.expense_id == eid).order_by(
        ExpensePayment.paid_on.desc(), ExpensePayment.id.desc())
    return [svc.payment_out(p) for p in rows]


@router.post("/{eid}/payments")
def add_payment(
    eid: int,
    paid_on: date = Form(...),
    amount: Decimal = Form(..., gt=0, lt=1_000_000_000, decimal_places=2),
    exchange_rate: Optional[Decimal] = Form(None, gt=0, lt=100_000),
    due_on: Optional[date] = Form(None),
    notes: Optional[str] = Form(None, max_length=1000),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(_db),
    creator=Depends(get_current_creator),
):
    """Con `due_on` (= próximo pago del gasto) lo cubre y avanza un período; sin él es un pago
    anterior o extra y no mueve el vencimiento."""
    _check_paid_on(paid_on)
    e = _get(db, eid, lock=True)
    if due_on and (due_on != e.next_payment_on or not e.is_active):
        raise HTTPException(409, "Ese vencimiento ya fue pagado o cambió. Actualiza la página.")
    values = _amounts(e.currency, amount, exchange_rate)
    stored = _upload(file)
    p = ExpensePayment(expense_id=e.id, due_on=due_on, paid_on=paid_on, currency=e.currency,
                       notes=(notes or "").strip() or None, created_by=creator.id, **values, **stored)
    db.add(p)
    if due_on:
        e.next_payment_on = svc.following(e, due_on)
    _commit(db, stored)
    return svc.payment_out(p)


@router.put("/payments/{pid}")
def update_payment(
    pid: int,
    paid_on: date = Form(...),
    amount: Decimal = Form(..., gt=0, lt=1_000_000_000, decimal_places=2),
    exchange_rate: Optional[Decimal] = Form(None, gt=0, lt=100_000),
    notes: Optional[str] = Form(None, max_length=1000),
    remove_file: bool = Form(False),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(_db),
):
    _check_paid_on(paid_on)
    p = _payment(db, pid)
    values = _amounts(p.currency, amount, exchange_rate)
    stored = _upload(file)
    old_key = p.file_key if (stored or remove_file) else None
    if remove_file and not stored:
        p.file_key = p.file_name = p.file_type = p.file_size = None
    for k, v in {"paid_on": paid_on, "notes": (notes or "").strip() or None, **values, **stored}.items():
        setattr(p, k, v)
    _commit(db, stored)
    svc.delete_file(old_key)  # después del commit: si falla la base, no se pierde
    return svc.payment_out(p)


@router.delete("/payments/{pid}")
def delete_payment(pid: int, db: Session = Depends(_db)):
    """Borrar el último pago devuelve ese vencimiento a «por pagar»."""
    p = _payment(db, pid)
    e = _get(db, p.expense_id, lock=True)
    if p.due_on:
        if p.due_on != _last_due(db, e.id):
            raise HTTPException(409, "Hay pagos de vencimientos posteriores: elimina primero el más reciente.")
        e.next_payment_on = p.due_on
    key = p.file_key
    db.delete(p)
    db.commit()
    svc.delete_file(key)
    return {"ok": True}


@router.get("/payments/{pid}/file")
def payment_file(pid: int, db: Session = Depends(_db)):
    p = _payment(db, pid)
    if not p.file_key:
        raise HTTPException(404, "Este pago no tiene boleta o factura")
    return Response(svc.read_file(p.file_key), media_type=p.file_type, headers={
        "Content-Disposition": f"inline; filename*=UTF-8''{quote(p.file_name or 'comprobante', safe='')}",
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
