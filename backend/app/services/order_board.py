"""Recepción y Pedidos por partes: qué órdenes trae el tablero, contadores y buscador.

El tablero trae todas las órdenes activas, las por cobrar, las programadas para hoy y solo las últimas
entregadas / canceladas; las antiguas llegan con «Cargar más» o buscándolas en el servidor.
"""
import re
from datetime import timedelta

from sqlalchemy import and_, func, or_, select, text
from sqlalchemy.orm import Session

from app import models
from app.api.internal.partners.models import PartnerLinkV2
from app.utils.time import get_tenant_now

DELIVERED = ("entregado", "completado", "completed", "delivered")
CANCELLED = ("cancelado", "canceled", "cancelled")
IN_PROGRESS = ("en_proceso", "processing", "in_progress", "ready")
CLOSED_PAGE = 60
SEARCH_LIMIT = 60

OC = models.CremationOC
_status = func.lower(func.trim(func.coalesce(OC.status, "")))
# Igual que matchesOrder del panel (lib/tenant/orderSearch.ts): sin tildes, ñ = n
_FROM, _TO = "áéíóúüàèìòùâêîôûãõñç", "aeiouuaeiouaeiouaonc"


def _day(db: Session, tenant_id: int):
    start = get_tenant_now(db, tenant_id).replace(hour=0, minute=0, second=0, microsecond=0)
    return start, start + timedelta(days=1)


def board_ids(db: Session, tenant_id: int, closed: int = CLOSED_PAGE) -> list[int]:
    S = models.CremationScheduling
    F = models.CremationFinancial
    start, end = _day(db, tenant_id)
    unpaid = and_(_status.notin_(CANCELLED), F.total_price > 0,
                  or_(F.payment_status == "pending",
                      and_(F.payment_status == "paid", F.total_price - F.paid_amount > 0.5)))

    def latest(statuses):
        return (select(OC.id).where(OC.tenant_id == tenant_id, _status.in_(statuses))
                .order_by(OC.created_at.desc(), OC.id.desc()).limit(closed))

    rows = (db.query(OC.id).outerjoin(S, S.cremation_id == OC.id).outerjoin(F, F.cremation_id == OC.id)
            .filter(OC.tenant_id == tenant_id,
                    or_(_status.notin_(DELIVERED + CANCELLED), unpaid,
                        and_(S.scheduled_at >= start, S.scheduled_at < end),
                        OC.id.in_(latest(DELIVERED)), OC.id.in_(latest(CANCELLED)))))
    return [r[0] for r in rows]


def _plain(value: str) -> str:
    return (value or "").lower().translate(str.maketrans(_FROM, _TO)).strip()


def search_ids(db: Session, tenant_id: int, term: str, limit: int = SEARCH_LIMIT) -> list[int]:
    """«OC 1018» = ese número exacto; «ORD-22» = número antiguo; 6+ dígitos, también el teléfono."""
    q = _plain(term)[:80]
    if not q:
        return []
    Pet, Customer, Vet, L = models.Pet, models.Customer, models.Veterinary, models.CremationLogistics
    number = func.coalesce(func.nullif(OC.oc_number, 0), OC.id)
    query = (db.query(OC.id)
             .outerjoin(Pet, Pet.id == OC.pet_id).outerjoin(Customer, Customer.id == Pet.customer_id)
             .outerjoin(L, L.cremation_id == OC.id)
             .outerjoin(PartnerLinkV2, PartnerLinkV2.id == OC.partner_link_id)
             .outerjoin(Vet, Vet.id == PartnerLinkV2.veterinary_id)
             .filter(OC.tenant_id == tenant_id))
    code = re.fullmatch(r"(oc|ord|svc|srv|#)[\s\-#]*(\d{1,9})", q)
    if code:
        query = query.filter((number if code[1] in ("oc", "#") else OC.id) == int(code[2]))
    else:
        plans = (select(func.string_agg(models.Plan.name, " "))
                 .join(models.PlanOC, models.PlanOC.plan_id == models.Plan.id)
                 .where(models.PlanOC.cremation_id == OC.id).correlate(OC).scalar_subquery())
        hay = func.translate(func.lower(func.concat_ws(
            " ", number, OC.verification_code, Pet.name, Customer.name, Customer.email,
            L.city, L.region, L.address, Vet.name, plans)), _FROM, _TO)
        cond = and_(*(hay.contains(w, autoescape=True) for w in q.split()))
        digits = re.sub(r"\D", "", q)
        if len(digits) >= 6 and re.fullmatch(r"[\d\s+()-]+", q):
            cond = or_(cond, func.regexp_replace(func.coalesce(Customer.phone, ""), r"\D", "", "g").contains(digits))
        query = query.filter(cond)
    return [r[0] for r in query.order_by(OC.created_at.desc(), OC.id.desc()).limit(limit)]


def version(db: Session, tenant_id: int) -> dict:
    """Huella de la lista (cambia si se crea, borra, avanza, reprograma, cobra o certifica una
    orden) + contadores de los filtros sobre TODAS las órdenes. Una sola consulta liviana."""
    start, end = _day(db, tenant_id)
    row = db.execute(text("""
        WITH o AS (
            SELECT c.id, c.created_at, s.scheduled_at,
                   (f.total_price > 0 AND (f.payment_status = 'pending'
                    OR (f.payment_status = 'paid' AND f.total_price - f.paid_amount > 0.5))) AS owes,
                   CASE WHEN lower(trim(c.status)) = ANY(:delivered) THEN 'completado'
                        WHEN lower(trim(c.status)) = ANY(:cancelled) THEN 'cancelado'
                        WHEN lower(trim(c.status)) = ANY(:progress) THEN 'en_proceso'
                        ELSE 'pendiente' END AS st,
                   concat_ws(':', c.id, c.status, t.step_id, s.scheduled_at, f.total_price,
                             f.payment_status, f.paid_amount, k.cert) AS line
            FROM oc_cremations c
            LEFT JOIN oc_cremation_technical t ON t.cremation_id = c.id
            LEFT JOIN oc_scheduling s ON s.cremation_id = c.id
            LEFT JOIN oc_financial f ON f.cremation_id = c.id
            LEFT JOIN (SELECT cremation_id, max(id) AS cert FROM ops_certificates
                       WHERE tenant_id = :t GROUP BY cremation_id) k ON k.cremation_id = c.id
            WHERE c.tenant_id = :t)
        SELECT md5(coalesce(string_agg(line, ',' ORDER BY id), '')) AS version,
               count(*) AS "all",
               count(*) FILTER (WHERE st = 'pendiente') AS pendiente,
               count(*) FILTER (WHERE st = 'en_proceso') AS en_proceso,
               count(*) FILTER (WHERE st = 'completado') AS completado,
               count(*) FILTER (WHERE st = 'cancelado') AS cancelado,
               count(*) FILTER (WHERE st <> 'cancelado' AND scheduled_at >= :start AND scheduled_at < :end) AS today,
               count(*) FILTER (WHERE st <> 'cancelado' AND owes) AS unpaid,
               count(*) FILTER (WHERE created_at >= :month) AS month
        FROM o"""), {"t": tenant_id, "start": start, "end": end, "month": start.replace(day=1),
                     "delivered": list(DELIVERED), "cancelled": list(CANCELLED), "progress": list(IN_PROGRESS)}).mappings().one()
    counts = dict(row)
    return {"version": counts.pop("version"), "counts": counts}
