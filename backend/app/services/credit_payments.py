"""Compra de créditos en línea con Mercado Pago (Checkout Pro).

Usa la misma cuenta, claves y aviso que los memoriales (`memorial_payments`); el `external_reference` es
`credits-<payment_ref>`, así cada aviso llega solo a su dueño. El cobro vive en `sys_ai_credit_purchases`
(`method='mercadopago'`): created (abierto, sin pagar) → processing → approved | review → refunded.
El monto lo calcula el servidor y los créditos se suman una sola vez, cuando la API de Mercado Pago confirma
ese pago por ese monto. Lo que no calza queda en `review` y avisa al SuperAdmin, que lo aprueba o devuelve.

Devoluciones (se hacen en Mercado Pago): total dentro de REFUND_DAYS días si no usó los créditos. Al llegar
el aviso se descuentan del saldo extra los que queden; una devolución parcial solo avisa.
"""
from __future__ import annotations

import logging
import uuid
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import and_, or_, text
from sqlalchemy.orm import Session

from app import models
from app.core.config import settings
from app.core.tenant_context import apply_bypass_rls
from app.services import ai_credits, memorial_payments, mercadopago
from app.services.memorial_payments import (CHECK_EVERY_SECONDS, CHECKOUT_HOURS, PENDING_DAYS, PENDING_STATUSES,
                                            REFUNDED_STATUSES, WAITING_DETAILS)
from app.utils import tz

logger = logging.getLogger(__name__)

Purchase = models.AiCreditPurchase
METHOD = "mercadopago"
REF_PREFIX = "credits-"
LOCK_ID = 815015
OPEN = ("created", "processing")
FAILED_MESSAGE = "No pudimos abrir el pago en este momento. Intenta de nuevo o paga por transferencia."


def _clp(amount: int | None) -> str:
    return f"${amount or 0:,} CLP".replace(",", ".")


def _credits(n: int) -> str:
    return f"{n} crédito{'' if n == 1 else 's'}"


# ----------------------------- abrir el pago -----------------------------

def _preference(p: Purchase, expires) -> dict:
    from app.api.internal.auth.router import _tenant_app_url

    back = f"{_tenant_app_url()}/dashboard/configuracion?tab=creditos&pago={p.payment_ref}"
    body = {
        "items": [{"id": "creditos-vinzer", "title": f"Vinzer · {_credits(p.quantity)}",
                   "quantity": 1, "unit_price": p.total_clp, "currency_id": "CLP"}],
        "external_reference": f"{REF_PREFIX}{p.payment_ref}",
        "back_urls": {"success": back, "pending": back, "failure": back},
        "expires": True,
        "expiration_date_to": expires.isoformat(timespec="milliseconds"),
        "statement_descriptor": "VINZER",
    }
    if back.startswith("https://"):
        body["auto_return"] = "approved"
    base = memorial_payments._base_url()  # el webhook es uno solo para toda la cuenta
    if base.startswith("https://"):
        body["notification_url"] = f"{base}/api/public/webhooks/mercadopago?source_news=webhooks"
    return body


def _sync_open(db: Session, tenant_id: int) -> tuple[list[tuple], int]:
    """Pregunta por los cobros ya abiertos (pudo pagar y cerrar la ventana). (tareas, créditos recién sumados)."""
    rows = [p for p in db.query(Purchase).filter(
        Purchase.tenant_id == tenant_id, Purchase.method == METHOD, Purchase.status.in_(OPEN),
        Purchase.created_at > tz.get_now() - timedelta(days=2),
    ).order_by(Purchase.created_at.desc()).limit(3) if needs_check(p)]
    tasks: list[tuple] = []
    for p in rows:
        try:
            tasks += refresh(p)
        except Exception as e:  # noqa: BLE001 - sin respuesta: siguen el aviso y la revisión periódica
            logger.warning("Mercado Pago: no se pudo revisar la compra de créditos %s: %s", p.id, e)
    added = 0
    for p in rows:
        db.refresh(p)
        added += p.quantity if p.status == "approved" else 0
    return tasks, added


def in_process(db: Session, tenant_id: int) -> bool:
    """Mercado Pago está revisando un pago: todavía puede aprobarse, así que no se abre otro."""
    rows = db.query(Purchase.status_detail).filter(
        Purchase.tenant_id == tenant_id, Purchase.method == METHOD, Purchase.status == "processing",
        Purchase.created_at > tz.get_now() - timedelta(days=PENDING_DAYS))
    return any((d or "") not in WAITING_DETAILS for (d,) in rows)


def start_checkout(db: Session, tenant: models.Tenant, *, quantity: int, expected: int,
                   user_id: int | None) -> tuple[Purchase | None, list[tuple], int]:
    """(cobro con `checkout_url`, correos por enviar, créditos recién sumados). Si al revisar aparece un pago
    anterior ya aprobado no se abre otro: el cobro es None y el tercer valor dice cuántos se sumaron."""
    if not mercadopago.enabled():
        raise HTTPException(409, "El pago en línea no está disponible por ahora.")
    ai_credits.check_quantity(quantity)
    prices = ai_credits.credit_prices(db, tenant)
    total = (prices["unit_clp"] or 0) * quantity
    if total <= 0:
        raise HTTPException(409, "El pago en línea no está disponible por ahora.")
    if total != expected:
        raise HTTPException(409, f"El precio cambió mientras veías la página: ahora es {_clp(total)}. Actualízala para continuar.")
    tenant_id = tenant.id
    tasks, added = _sync_open(db, tenant_id)
    if added:
        return None, tasks, added
    now = tz.get_now()
    if in_process(db, tenant_id):
        raise HTTPException(409, "Ya hay un pago en proceso. Espera la respuesta de Mercado Pago: así no pagas dos veces.")
    # Doble clic o volver atrás: el mismo cobro
    row = db.query(Purchase).filter(
        Purchase.tenant_id == tenant_id, Purchase.method == METHOD, Purchase.status == "created",
        Purchase.quantity == quantity, Purchase.total_clp == total, Purchase.checkout_url.isnot(None),
        Purchase.created_at > now - timedelta(hours=CHECKOUT_HOURS * 0.95),
    ).order_by(Purchase.created_at.desc()).first()
    if row:
        return row, tasks, 0
    row = Purchase(
        tenant_id=tenant_id, quantity=quantity, unit_price_usd=prices["unit_usd"],
        total_usd=round(prices["unit_usd"] * quantity, 2), total_clp=total, usd_clp_rate=prices["usd_clp_rate"],
        method=METHOD, status="created", created_by=user_id, created_at=now, payment_ref=uuid.uuid4(),
    )
    try:
        pref = mercadopago.create_preference(_preference(row, now + timedelta(hours=CHECKOUT_HOURS)), str(row.payment_ref))
        url = mercadopago.checkout_url(pref)
        if not url or not url.startswith("https://"):
            raise mercadopago.MercadoPagoError("sin enlace de pago")
    except mercadopago.MercadoPagoError as e:
        logger.error("Mercado Pago: no se pudo crear el cobro de créditos del tenant %s: %s", tenant_id, e)
        raise HTTPException(502, FAILED_MESSAGE)
    row.checkout_url = url
    db.add(row)
    db.commit()
    db.refresh(row)
    return row, tasks, 0


# ----------------------------- avisos -----------------------------

def _rows(tenant, p: Purchase) -> list[tuple[str, str]]:
    return [("Crematorio", tenant.name), ("Créditos", str(p.quantity)), ("Monto", _clp(p.total_clp)),
            ("Nº de pago Mercado Pago", p.mp_payment_id or "—")]


def _notify_admin(db: Session, tenant, p: Purchase, title: str, message: str, *, urgent: bool) -> tuple:
    db.add(models.Notification(
        title=title, message=message, type="ai_credit_payment", recipient_type=models.RecipientType.admin,
        priority=models.NotificationPriority.high if urgent else models.NotificationPriority.normal,
        action_url="/dashboard/creditos-ia", data={"purchase_id": p.id},
    ))
    return (_send, None, title, [message], _rows(tenant, p), None)


def _mail_tenant(db: Session, tenant, p: Purchase, available: int) -> tuple | None:
    from app.api.internal.auth.router import _tenant_app_url

    user = db.get(models.User, p.created_by) if p.created_by else None
    to = user.email if user and user.is_active and user.tenant_id == tenant.id else tenant.email
    if not to:
        return None
    return (_send, to, f"Se sumaron {_credits(p.quantity)} a tu cuenta",
            ["Recibimos tu pago. Los créditos ya están disponibles y no vencen.",
             f"Tu saldo ahora es de {_credits(available)}.",
             f"Puedes pedir la devolución total dentro de los {ai_credits.REFUND_DAYS} días corridos si no has usado estos "
             "créditos. Responde este correo para solicitarla."],
            _rows(tenant, p), f"{_tenant_app_url()}/dashboard/configuracion?tab=creditos")


async def _send(to: str | None, title: str, paragraphs: list[str], rows: list, url: str | None) -> None:
    from app.services.email import notification_recipients, send_action_email
    try:
        await send_action_email(to=to or notification_recipients(), subject=title, title=title, paragraphs=paragraphs,
                                rows=rows, kicker="Créditos", button_label="Ver mis créditos" if url else None, button_url=url)
    except Exception:  # noqa: BLE001
        logger.exception("No se pudo enviar el aviso de compra de créditos")


# ----------------------------- aplicar lo que dice Mercado Pago -----------------------------

def apply(db: Session, payment: dict) -> list[tuple]:
    """Registra el estado de un pago leído de la API y suma (o descuenta) los créditos. Idempotente. Hace commit."""
    ref, pid, status = str(payment.get("external_reference") or ""), str(payment.get("id") or ""), str(payment.get("status") or "")
    if not ref.startswith(REF_PREFIX) or not pid:
        return []
    try:
        key = uuid.UUID(ref[len(REF_PREFIX):])
    except ValueError:
        return []
    p = db.query(Purchase).filter(Purchase.payment_ref == key).with_for_update().populate_existing().first()
    if p is None:
        db.rollback()
        return []
    tenant = db.get(models.Tenant, p.tenant_id)
    tasks: list[tuple | None] = []
    detail = str(payment.get("status_detail") or "")[:300] or None
    p.checked_at = tz.get_now()

    if p.mp_payment_id:
        if pid != p.mp_payment_id:
            if status == "approved" and pid not in (p.duplicates or []):
                p.duplicates = [*(p.duplicates or []), pid]
                tasks.append(_notify_admin(db, tenant, p, f"Pago repetido: créditos de {tenant.name}",
                                           f"Pagaron dos veces la misma compra. Devuelve el pago {pid} en Mercado Pago.", urgent=True))
        else:
            tasks += _refund(db, tenant, p, payment, status)
    elif status == "approved":
        p.mp_payment_id = pid
        reason = None
        if float(payment.get("transaction_amount") or 0) != p.total_clp or payment.get("currency_id") != "CLP":
            reason = f"El monto pagado ({payment.get('transaction_amount')} {payment.get('currency_id')}) no es el que se cobró."
        elif settings.IS_PRODUCTION and not payment.get("live_mode"):
            reason = "Es un pago de prueba, no dinero real."
        if reason:
            p.status, p.status_detail = "review", reason
            tasks.append(_notify_admin(db, tenant, p, f"Revisar pago: créditos de {tenant.name}",
                                       f"Llegó un pago que no se aplicó solo. {reason} Apruébalo en Créditos → Solicitudes "
                                       "o devuelve el dinero en Mercado Pago.", urgent=True))
        else:
            p.status, p.status_detail, p.reviewed_at = "approved", None, tz.get_now()
            bal = ai_credits.add_purchased(db, tenant, p, user_id=None)
            tasks.append(_mail_tenant(db, tenant, p, bal.monthly_remaining + bal.extra_remaining))
            tasks.append(_notify_admin(db, tenant, p, f"Pago recibido: {_credits(p.quantity)} de {tenant.name}",
                                       f"{_clp(p.total_clp)} por Mercado Pago. Los créditos se sumaron solos.", urgent=False))
    elif p.status in OPEN:
        # Rechazado o vencido: el mismo enlace permite intentar de nuevo
        p.status = "processing" if status in PENDING_STATUSES else "created"
        p.status_detail = "rejected" if status == "rejected" else detail
    db.commit()
    return [t for t in tasks if t]


def _refund(db: Session, tenant, p: Purchase, payment: dict, status: str) -> list[tuple]:
    full = status in REFUNDED_STATUSES
    refunded = int(round(float(payment.get("transaction_amount_refunded") or 0))) or (p.total_clp if full else 0)
    if refunded <= (p.refunded_amount or 0) and not (full and p.status != "refunded"):
        return []
    p.refunded_amount = max(refunded, p.refunded_amount or 0)
    said = f"Mercado Pago informa {_clp(refunded)} devueltos de {_clp(p.total_clp)}. "
    if not full:
        said += "Los créditos no se tocaron: si corresponde, descuéntalos en Créditos → Saldos."
    elif p.status == "approved":
        taken = ai_credits.take_back(db, tenant, p)
        said += f"Se descontaron {_credits(taken)} del saldo."
        if taken < p.quantity:
            said += f" Faltaron {p.quantity - taken}: ya los había usado."
        ai_credits._notify_tenant(db, tenant.id, "Compra de créditos devuelta",
                                  f"Se devolvieron {_clp(refunded)} y se descontaron {_credits(taken)} de tu saldo.")
    else:
        said += "Esa compra no había sumado créditos."
    if full:
        p.status = "refunded"
    return [_notify_admin(db, tenant, p, f"Pago devuelto: créditos de {tenant.name}", said, urgent=True)]


# ----------------------------- revisar -----------------------------

def refresh(p: Purchase) -> list[tuple]:
    return memorial_payments._apply_in_session(mercadopago.search_payments(f"{REF_PREFIX}{p.payment_ref}"), apply)


def needs_check(p: Purchase) -> bool:
    if not mercadopago.enabled() or p.method != METHOD or p.status not in OPEN:
        return False
    return p.checked_at is None or (tz.get_now() - p.checked_at).total_seconds() >= CHECK_EVERY_SECONDS


def check_open() -> list[tuple]:
    """Revisión cada 15 min (memorial_payments.recovery_loop): pagos cuyo aviso no llegó."""
    from app.database import SessionLocal

    tasks: list[tuple] = []
    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        if not db.execute(text("SELECT pg_try_advisory_xact_lock(:id)"), {"id": LOCK_ID}).scalar():
            return []
        now = tz.get_now()
        for p in db.query(Purchase).filter(Purchase.method == METHOD, or_(
            and_(Purchase.status == "created", Purchase.created_at > now - timedelta(days=2)),
            and_(Purchase.status == "processing", Purchase.created_at > now - timedelta(days=PENDING_DAYS)),
        )).order_by(Purchase.created_at.desc()).limit(100).all():
            try:
                tasks += refresh(p)
            except Exception as e:  # noqa: BLE001 - uno que falla no detiene a los demás
                logger.warning("Mercado Pago: no se pudo revisar la compra de créditos %s: %s", p.id, e)
        return tasks
    finally:
        db.close()


def status_of(p: Purchase) -> dict:
    rejected = p.status == "created" and p.status_detail == "rejected"
    return {"ref": str(p.payment_ref), "status": "rejected" if rejected else p.status, "quantity": p.quantity,
            "total_clp": p.total_clp, "checkout_url": p.checkout_url if p.status == "created" else None}
