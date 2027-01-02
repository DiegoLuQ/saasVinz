"""Pago en línea de memoriales con Mercado Pago (Checkout Pro).

Tres cobros: `new` (memorial de pago creado y pendiente), `upgrade` (subir de plan pagando la
diferencia) y `renewal` (2 años más). Precio, cupo fundador y vigencia salen de `memorial_contracts`.
El monto lo calcula siempre el servidor y queda congelado en `rec_payments`; el memorial
solo cambia cuando la API de Mercado Pago confirma ese pago con ese monto, una sola vez.
Tres caminos llevan a la misma función `apply`: el webhook, la página de regreso y la revisión
cada 15 min. Sin clave en el .env todo sigue por WhatsApp.

Lo que no calza (monto distinto, memorial borrado o ya activado a mano) queda en `review` y avisa al
SuperAdmin. Las devoluciones se hacen en Mercado Pago: aquí se registran y avisan; el memorial no se toca.
"""
from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import timedelta

from fastapi import HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import and_, or_, text
from sqlalchemy.orm import Session

from app.api.internal.memorials import models as mem_models
from app.core.config import settings
from app.core.tenant_context import apply_bypass_rls
from app.services import garden, memorial_contracts, memorial_plans, memorial_signup, mercadopago
from app.utils import tz

logger = logging.getLogger(__name__)

Payment = mem_models.MemorialPayment
CHECKOUT_HOURS = 24  # validez del enlace de pago: el precio no queda ofrecido para siempre
LOCK_ID = 815007
LOOP_SECONDS = 15 * 60
CHECK_EVERY_SECONDS = 5
PENDING_DAYS = 35  # hasta cuándo se sigue un pago en proceso
PENDING_STATUSES = {"pending", "in_process", "authorized", "in_mediation"}
# La familia aún no paga (transferencia, efectivo o un paso de su banco): puede elegir otro medio
WAITING_DETAILS = {"pending_waiting_payment", "pending_waiting_transfer", "pending_challenge"}
REFUNDED_STATUSES = {"refunded", "charged_back"}
NO_SLOTS = "Pagó precio fundador después de vencer su reserva y ya no quedaban cupos."
FAILED_MESSAGE = "No pudimos abrir el pago en este momento. Intenta de nuevo o escríbenos por WhatsApp."

enabled = mercadopago.enabled


def _status(memorial) -> str:
    return getattr(memorial.status, "value", memorial.status)


def _base_url() -> str:
    from app.services.memorial_notifications import _memorial_base_url
    return _memorial_base_url()


def pay_url(memorial) -> str:
    """Página para pagar un memorial pendiente (va en el correo «Recibimos el memorial»)."""
    return f"{_base_url()}/memorials/pagar/{memorial.id_recuerdo}"


# ----------------------------- qué se cobra -----------------------------

def _quote_renewal(db: Session, memorial, current) -> dict:
    price = memorial.renewal_price if memorial.renewal_price is not None else (current.renewal_price if current else None)
    if not price or (memorial.plan_currency or "CLP") != "CLP" or memorial.plan_billing != memorial_plans.BILLING_BIENNIAL:
        raise HTTPException(409, "Esta renovación se coordina por WhatsApp.")
    if not memorial_contracts.renewal_open(memorial):
        raise HTTPException(409, f"Podrás renovar desde {memorial_contracts.RENEW_WINDOW_DAYS} días antes del vencimiento.")
    return {"kind": "renewal", "plan": current, "from_plan": current.name, "amount": int(round(price)), "founder": False}


def quote(db: Session, memorial, plan_key: str | None = None, renew: bool = False) -> dict:
    """{kind, plan, from_plan, amount, founder}. `memorial` = el que tiene el contrato. 400/409 con un mensaje para la familia si no hay nada que cobrar."""
    current = memorial_plans.plan_of(db, memorial)
    key = (plan_key or "").strip().lower()
    status = _status(memorial)
    if status not in ("pending", "active", "expired"):
        raise HTTPException(409, "Este memorial no se puede pagar en línea. Escríbenos por WhatsApp.")
    if renew:
        return _quote_renewal(db, memorial, current)
    pending = status == "pending"
    target = memorial_plans.get_vinzer_plan(db, key) if key else current
    if target is None or target.kind != memorial_plans.KIND_VINZER:
        raise HTTPException(400 if key else 409, "Plan no disponible." if key else "Este memorial no tiene un pago pendiente.")
    same = current is not None and current.id == target.id
    if pending:
        if not same and not target.is_active:
            raise HTTPException(400, "Plan no disponible.")
        currency = (memorial.plan_currency if same else None) or target.currency
        kind = "new"
    else:
        if not key or same:
            raise HTTPException(409, "Este memorial ya está pagado.")
        if not target.is_active:
            raise HTTPException(400, "Plan no disponible.")
        from app.services.memorial_upgrade import _rank
        if current is not None and current.kind == memorial_plans.KIND_VINZER:
            plans = memorial_plans.vinzer_plans(db)
            if _rank(plans, target.name_db) <= _rank(plans, current.name_db):
                raise HTTPException(400, "Elige un plan superior al actual.")
        from app.services import memorial_expiry
        if memorial_expiry.is_expired(memorial):
            raise HTTPException(409, "Primero renueva el memorial y después podrás cambiar de plan.")
        currency, kind = target.currency, "upgrade"
    price = memorial_contracts.price_for(db, memorial, target)
    amount = price["amount"]
    if currency != "CLP" or target.billing not in memorial_plans.PAID_BILLINGS or round(amount) <= 0:
        raise HTTPException(409, "Este plan se coordina por WhatsApp.")
    return {"kind": kind, "plan": target, "from_plan": current.name if current else memorial.plan,
            "amount": int(round(amount)), "founder": price["founder"]}


# ----------------------------- abrir el pago -----------------------------

def _preference(row: Payment, expires) -> dict:
    base = _base_url()
    back = f"{base}/memorials/pago/{row.id}"
    body = {
        "items": [{"id": f"memorial-{row.plan_key}", "title": f"Memorial digital Vinzer · Plan {row.plan_name}",
                   "quantity": 1, "unit_price": row.amount, "currency_id": row.currency}],
        "external_reference": str(row.id),
        "back_urls": {"success": back, "pending": back, "failure": back},
        "expires": True,
        "expiration_date_to": expires.isoformat(timespec="milliseconds"),
        "statement_descriptor": "VINZER",
    }
    # Mercado Pago solo vuelve solo y solo avisa a direcciones públicas (en local se revisa al volver)
    if base.startswith("https://"):
        body["auto_return"] = "approved"
        body["notification_url"] = f"{base}/api/public/webhooks/mercadopago?source_news=webhooks"
    return body


def _changed(amount: int) -> HTTPException:
    return HTTPException(409, f"El precio cambió mientras veías la página: ahora es {_clp(amount)}. Actualízala para continuar.")


IN_PROCESS_MESSAGE = ("Ya hay un pago en proceso para este memorial. Espera la respuesta de Mercado Pago: "
                      "así no pagas dos veces.")


def in_process(db: Session, memorial) -> Payment | None:
    """Pago que Mercado Pago está revisando: todavía puede aprobarse, así que no se ofrece pagar otra vez."""
    memorial = memorial_contracts.principal_of(db, memorial)
    rows = db.query(Payment).filter(Payment.id_recuerdo == memorial.id, Payment.status == "pending",
                                    Payment.created_at > tz.get_now() - timedelta(days=PENDING_DAYS)).order_by(Payment.created_at.desc())
    return next((r for r in rows if (r.status_detail or "") not in WAITING_DETAILS), None)


def sync_open(db: Session, memorial) -> list[tuple]:
    """Antes de ofrecer un pago: pregunta a Mercado Pago por los que ya se abrieron (la familia pudo pagar
    y cerrar la ventana). Devuelve las tareas (correos) que quedan por correr. Hace commit."""
    memorial = memorial_contracts.principal_of(db, memorial)
    rows = [r for r in db.query(Payment).filter(
        Payment.id_recuerdo == memorial.id, Payment.status.in_(("created", "pending", "rejected")),
        Payment.created_at > tz.get_now() - timedelta(days=2),
    ).order_by(Payment.created_at.desc()).limit(3) if needs_check(r)]
    tasks: list[tuple] = []
    for row in rows:
        try:
            tasks += refresh(row)
        except Exception as e:  # noqa: BLE001 - sin respuesta: siguen el aviso y la revisión periódica
            logger.warning("Mercado Pago: no se pudo revisar el cobro %s: %s", row.id, e)
    if rows:
        db.rollback()  # lo aplicado quedó en otra sesión: se vuelve a leer
        apply_bypass_rls(db)
        db.refresh(memorial)
    return tasks


def checkout_response(db: Session, memorial, background_tasks, plan_key: str | None = None, *, renew: bool = False,
                      expected: int | None = None, only_pending: bool = False):
    """Revisa los pagos ya abiertos y abre uno nuevo. Con error responde JSON en vez de lanzar: así los
    correos de un pago recién encontrado salen igual."""
    background_tasks.add_task(run_tasks, sync_open(db, memorial))
    try:
        if only_pending and _status(memorial) != "pending":
            raise HTTPException(409, "Este memorial ya está pagado.")
        row = start_checkout(db, memorial, plan_key, renew=renew, expected=expected)
    except HTTPException as e:
        return JSONResponse({"detail": e.detail}, status_code=e.status_code)
    return {"id": str(row.id), "url": row.checkout_url}


def start_checkout(db: Session, memorial, plan_key: str | None = None, *, renew: bool = False,
                   expected: int | None = None) -> Payment:
    """Crea (o reutiliza) el cobro y devuelve la fila con `checkout_url`. `expected` = monto que vio la
    familia: si ya no es ese (se acabaron los cupos fundadores), se le avisa en vez de cobrarle otro."""
    if not enabled():
        raise HTTPException(409, "El pago en línea no está disponible. Escríbenos por WhatsApp.")
    memorial = memorial_contracts.principal_of(db, memorial)
    if in_process(db, memorial):
        raise HTTPException(409, IN_PROCESS_MESSAGE)
    q = quote(db, memorial, plan_key, renew)
    if expected is not None and expected != q["amount"]:
        raise _changed(q["amount"])
    now = tz.get_now()
    # Precio fundador: el enlace vale una hora, lo que dura el cupo reservado
    link = timedelta(minutes=memorial_contracts.HOLD_MINUTES) if q["founder"] else timedelta(hours=CHECKOUT_HOURS)
    # Doble clic o volver atrás: mismo cobro, así no quedan dos pagos abiertos
    row = db.query(Payment).filter(
        Payment.id_recuerdo == memorial.id, Payment.kind == q["kind"], Payment.plan_key == q["plan"].name_db,
        Payment.amount == q["amount"], Payment.from_plan == q["from_plan"],
        Payment.status.in_(("created", "pending", "rejected")),
        Payment.checkout_url.isnot(None), Payment.founder == q["founder"],
        Payment.created_at > now - link * (0.5 if q["founder"] else 0.95),
    ).order_by(Payment.created_at.desc()).first()
    if row:
        return row
    # El fundador que mejora ya usó su cupo; los demás lo apartan antes de abrir el pago
    if q["founder"] and not memorial.is_founder and memorial_contracts.reserve(db, memorial, q["plan"].name_db) is None:
        raise _changed(quote(db, memorial, plan_key)["amount"])
    row = Payment(
        id=uuid.uuid4(), id_recuerdo=memorial.id, kind=q["kind"], plan_key=q["plan"].name_db,
        plan_name=q["plan"].name, from_plan=q["from_plan"], pet_name=memorial.pet.name if memorial.pet else "—",
        amount=q["amount"], currency="CLP", status="created", created_at=now, founder=q["founder"],
    )
    try:
        pref = mercadopago.create_preference(_preference(row, now + link), str(row.id))
        url = mercadopago.checkout_url(pref)
        if not url or not url.startswith("https://"):
            raise mercadopago.MercadoPagoError("sin enlace de pago")
    except mercadopago.MercadoPagoError as e:
        logger.error("Mercado Pago: no se pudo crear el cobro del memorial %s: %s", memorial.id, e)
        raise HTTPException(502, FAILED_MESSAGE)
    row.mp_preference_id = str(pref.get("id") or "")[:100]
    row.checkout_url = url
    db.add(row)
    db.commit()
    return row


# ----------------------------- aplicar lo que dice Mercado Pago -----------------------------

def _clp(amount: int) -> str:
    return memorial_plans.price_text(amount, "CLP")


def _after_refund(row: Payment) -> str:
    if row.status == "refunded" and row.kind == "new":
        return "puedes suspenderlo en Memoriales → Pagos."
    return "decide en Memoriales si cambias su plan o su vigencia."


def _notify(db: Session, row: Payment, title: str, message: str, *, urgent: bool) -> tuple:
    """Campana del SuperAdmin; devuelve la tarea del correo."""
    from app.api.internal.common.models import Notification, NotificationPriority, RecipientType
    db.add(Notification(
        title=title, message=message, type="memorial_payment", recipient_type=RecipientType.admin,
        priority=NotificationPriority.high if urgent else NotificationPriority.normal,
        action_url="/dashboard/memorials", data={"memorial_id": row.id_recuerdo, "payment_id": str(row.id)},
    ))
    rows = [("Mascota", row.pet_name), ("Plan", row.plan_name), ("Monto", _clp(row.amount)),
            ("Nº de pago Mercado Pago", row.mp_payment_id or "—")]
    return (_email_admin, title, message, rows)


async def _email_admin(title: str, message: str, rows: list) -> None:
    from app.services.email import notification_recipients, send_action_email
    try:
        await send_action_email(to=notification_recipients(), subject=title, title=title,
                                paragraphs=[message], rows=rows, kicker="Memoriales")
    except Exception:  # noqa: BLE001
        logger.exception("No se pudo enviar el aviso de pago de memorial")


def _activate(db: Session, row: Payment, memorial) -> tuple[str | None, tuple | None]:
    """Aplica el pago al memorial. (motivo de revisión, correo para la familia)."""
    from app.services import memorial_upgrade

    target = memorial_plans.get_vinzer_plan(db, row.plan_key)
    if memorial is None or target is None:
        return "El memorial o el plan ya no existen.", None
    status = _status(memorial)
    current = memorial_plans.plan_of(db, memorial)
    if row.kind == "renewal":
        if not memorial_contracts.renewal_open(memorial):
            return "El memorial ya estaba renovado cuando llegó el pago.", None
        memorial_contracts.renew(db, memorial)
        from app.services.memorial_expiry import send_renewed_email
        return None, (send_renewed_email, memorial.id)
    if row.kind == "new":
        if status != "pending":
            return "El memorial ya estaba activo cuando llegó el pago.", None
        if not memorial_contracts.confirm_purchase(db, memorial, target, amount=row.amount, founder=row.founder):
            return NO_SLOTS, None
        return None, (memorial_signup.send_welcome_in_background, memorial.id)
    if status not in ("active", "expired"):
        return "El memorial no está activo.", None
    if (current.name if current else memorial.plan) != row.from_plan:
        return "El memorial cambió de plan antes de que llegara el pago.", None
    if not memorial_contracts.confirm_purchase(db, memorial, target, amount=row.amount, founder=row.founder):
        return NO_SLOTS, None
    return None, (memorial_upgrade.send_upgraded_email, memorial.id, row.from_plan or "su plan anterior", row.amount)


def apply(db: Session, payment: dict) -> list[tuple]:
    """Registra el estado de un pago leído de la API y, si quedó aprobado, activa o mejora el memorial.
    Idempotente. Hace commit. Devuelve las tareas (correos) que quedan por correr: ver `run_tasks`."""
    try:
        ref = uuid.UUID(str(payment.get("external_reference") or ""))
    except ValueError:
        return []  # pago de otra cosa
    pid = str(payment.get("id") or "")
    status = str(payment.get("status") or "")
    row = db.query(Payment).filter(Payment.id == ref).with_for_update().populate_existing().first()
    if row is None or not pid:
        db.rollback()
        return []
    tasks: list[tuple] = []
    memorial = None
    row.checked_at = tz.get_now()
    refunded = int(round(float(payment.get("transaction_amount_refunded") or 0)))

    if row.paid_at is not None:
        if pid != row.mp_payment_id:
            if status == "approved" and pid not in (row.duplicates or []):
                row.duplicates = [*(row.duplicates or []), pid]
                tasks.append(_notify(db, row, f"Pago repetido: memorial de {row.pet_name}",
                                     f"La familia pagó dos veces el mismo memorial. Devuelve el pago {pid} en Mercado Pago.",
                                     urgent=True))
        else:
            if status in REFUNDED_STATUSES:
                refunded = refunded or row.amount
            if refunded > (row.refunded_amount or 0):
                row.refunded_amount = refunded
                if status in REFUNDED_STATUSES:
                    row.status = "refunded"
                row.status_detail = str(payment.get("status_detail") or status)[:300]
                tasks.append(_notify(
                    db, row, f"Pago devuelto: memorial de {row.pet_name}",
                    f"Mercado Pago informa {_clp(refunded)} devueltos de {_clp(row.amount)}. El memorial no se tocó: "
                    f"{_after_refund(row)}", urgent=True))
    elif status == "approved":
        row.mp_payment_id = pid
        row.paid_at = tz.get_now()
        row.live_mode = bool(payment.get("live_mode"))
        reason = family_task = None
        if (float(payment.get("transaction_amount") or 0) != row.amount
                or payment.get("currency_id") != row.currency):
            reason = (f"El monto pagado ({payment.get('transaction_amount')} {payment.get('currency_id')}) "
                      f"no es el que se cobró.")
        elif settings.IS_PRODUCTION and not row.live_mode:
            reason = "Es un pago de prueba, no dinero real."
        else:
            if row.id_recuerdo:
                memorial = db.query(mem_models.Memorial).filter(
                    mem_models.Memorial.id == row.id_recuerdo
                ).with_for_update().populate_existing().first()
            reason, family_task = _activate(db, row, memorial)
        if reason:
            row.status, row.status_detail = "review", reason
            tasks.append(_notify(db, row, f"Revisar pago: memorial de {row.pet_name}",
                                 f"Llegó un pago que no se aplicó solo. {reason} "
                                 "Actívalo a mano en Memoriales o devuelve el dinero en Mercado Pago.", urgent=True))
        else:
            row.status, row.status_detail = "approved", None
            row.applied_at = tz.get_now()
            row.valid_until = memorial.valid_until
            tasks.append(family_task)
            done = {"new": "se activó", "renewal": "se renovó por 2 años"}.get(
                row.kind, f"pasó de {row.from_plan} a {row.plan_name}")
            tasks.append(_notify(db, row, f"Pago recibido: memorial de {row.pet_name}",
                                 f"{_clp(row.amount)} por Mercado Pago. El memorial {done} solo.", urgent=False))
    else:
        if status in PENDING_STATUSES:
            row.status = "pending"
            if row.founder:
                memorial_contracts.hold_pending(db, row.id_recuerdo)
        elif status in ("rejected", "cancelled"):
            row.status = status
            if row.founder:
                memorial_contracts.hold_link(db, row.id_recuerdo, row.created_at)
        row.status_detail = str(payment.get("status_detail") or "")[:300] or None

    db.commit()
    if memorial is not None and row.applied_at is not None:
        garden.notify(memorial)
    return tasks


async def run_tasks(tasks: list[tuple]) -> None:
    for fn, *args in tasks:
        await fn(*args)


def process_payment_id(payment_id: str) -> list[tuple]:
    """Webhook: lee el pago en la API y lo aplica (sesión propia)."""
    from app.services import credit_payments, plan_payments

    payment = mercadopago.get_payment(payment_id)
    if not payment:
        return []
    ref = str(payment.get("external_reference") or "")
    handler = (credit_payments.apply if ref.startswith(credit_payments.REF_PREFIX)
               else plan_payments.apply if plan_payments.handles(ref) else None)
    return _apply_in_session([payment], handler)


def _apply_in_session(payments: list[dict], handler=None) -> list[tuple]:
    """`handler`: quién aplica el pago (por defecto el de memoriales; credit_payments pasa el suyo)."""
    from app.database import SessionLocal

    tasks: list[tuple] = []
    for p in payments:
        db = SessionLocal()
        try:
            apply_bypass_rls(db)
            tasks += (handler or apply)(db, p)
        except Exception:
            db.rollback()
            if not tasks:
                raise
            logger.exception("Error aplicando un pago")  # no perder los correos de lo ya aplicado
        finally:
            db.close()
    return tasks


def refresh(row: Payment) -> list[tuple]:
    """Pregunta a Mercado Pago por los pagos de este cobro (página de regreso y revisión periódica)."""
    return _apply_in_session(mercadopago.search_payments(str(row.id)))


def needs_check(row: Payment) -> bool:
    if not enabled() or row.status not in ("created", "pending", "rejected"):
        return False
    return row.checked_at is None or (tz.get_now() - row.checked_at).total_seconds() >= CHECK_EVERY_SECONDS


# ----------------------------- revisión periódica -----------------------------

def _check_open() -> list[tuple]:
    from app.database import SessionLocal

    tasks: list[tuple] = []
    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        if not db.execute(text("SELECT pg_try_advisory_xact_lock(:id)"), {"id": LOCK_ID}).scalar():
            return []
        now = tz.get_now()
        rows = db.query(Payment).filter(or_(
            and_(Payment.status.in_(("created", "rejected")), Payment.created_at > now - timedelta(days=2)),
            and_(Payment.status == "pending", Payment.created_at > now - timedelta(days=PENDING_DAYS)),
        )).order_by(Payment.created_at.desc()).limit(100).all()
        for row in rows:
            try:
                tasks += refresh(row)
            except Exception as e:  # noqa: BLE001 - uno que falla no detiene a los demás
                logger.warning("Mercado Pago: no se pudo revisar el cobro %s: %s", row.id, e)
        return tasks
    finally:
        db.close()


async def recovery_loop() -> None:
    """Cada 15 min: pagos cuyo aviso no llegó y quien pagó no volvió a la página. Los avisos de vencimiento
    de los planes salen también sin pago en línea."""
    from app.services import credit_payments, plan_payments
    await asyncio.sleep(90)
    while True:
        online = (_check_open, credit_payments.check_open, plan_payments.check_open) if enabled() else ()
        for check in (*online, plan_payments.housekeeping):
            try:
                await run_tasks(await asyncio.to_thread(check))
            except Exception:  # noqa: BLE001
                logger.exception("Error revisando pagos en línea (%s)", check.__module__)
        await asyncio.sleep(LOOP_SECONDS)


# ----------------------------- respuestas -----------------------------

def _pets_left(db: Session, row: Payment) -> int:
    m = db.get(mem_models.Memorial, row.id_recuerdo) if row.id_recuerdo and row.applied_at else None
    return memorial_contracts.pets_left(db, m) if m else 0


def public_status(db: Session, row: Payment) -> dict:
    from app.services.memorial_notifications import build_memorial_urls

    m = db.get(mem_models.Memorial, row.id_recuerdo) if row.id_recuerdo else None
    return {
        "id": str(row.id), "kind": row.kind, "status": row.status, "pets_left": _pets_left(db, row), "applied": row.applied_at is not None,
        "pet_name": row.pet_name, "plan": row.plan_name, "amount": row.amount, "currency": row.currency,
        "checkout_url": row.checkout_url if row.status in ("created", "pending", "rejected") else None,
        "memorial_uuid": str(m.id_recuerdo) if m else None,
        "memorial_url": build_memorial_urls(m, m.tenant)["public_url"] if m and row.applied_at else None,
    }


def refunded_purchase(row: Payment) -> bool:
    """Se devolvió entera la primera compra: según los términos, el memorial deja de estar publicado."""
    return row.status == "refunded" and row.kind == "new" and row.id_recuerdo is not None


def set_suspended(db: Session, payment_id: uuid.UUID, suspended: bool) -> Payment:
    """SuperAdmin: quita de internet el memorial de una compra devuelta, o lo vuelve a publicar. Incluye a
    todas las mascotas del contrato. No borra nada ni devuelve el cupo fundador. Hace commit."""
    M = mem_models.Memorial
    row = db.get(Payment, payment_id)
    if row is None:
        raise HTTPException(404, "Pago no encontrado.")
    if not refunded_purchase(row):
        raise HTTPException(409, "Solo se suspende desde aquí el memorial de una primera compra devuelta por completo.")
    db.query(M.id).filter(M.id == row.id_recuerdo).with_for_update().first()
    memorial = db.get(M, row.id_recuerdo, populate_existing=True)
    for m in memorial_contracts.group_of(db, memorial):
        if suspended and _status(m) in ("active", "expired"):
            m.status = mem_models.MemorialStatus.archived
        elif not suspended and _status(m) == "archived":
            m.status = mem_models.MemorialStatus.active  # si ya venció, vuelve a marcarse solo al abrirlo
    db.commit()
    garden.notify(memorial)
    return row


def admin_rows(db: Session, rows: list[Payment]) -> list[dict]:
    M = mem_models.Memorial
    ids = {r.id_recuerdo for r in rows if refunded_purchase(r)}
    states = {i: getattr(s, "value", s) for i, s in db.query(M.id, M.status).filter(M.id.in_(ids))} if ids else {}
    return [{**admin_row(r), "refunded_memorial": states.get(r.id_recuerdo) if refunded_purchase(r) else None} for r in rows]


def admin_row(row: Payment) -> dict:
    return {
        "id": str(row.id), "memorial_id": row.id_recuerdo, "pet_name": row.pet_name, "kind": row.kind,
        "plan": row.plan_name, "from_plan": row.from_plan, "amount": row.amount, "currency": row.currency,
        "status": row.status, "status_detail": row.status_detail, "mp_payment_id": row.mp_payment_id,
        "method": row.method, "founder": row.founder, "valid_until": row.valid_until, "live_mode": row.live_mode, "refunded_amount": row.refunded_amount or 0,
        "duplicates": row.duplicates or [], "created_at": row.created_at, "paid_at": row.paid_at,
    }
