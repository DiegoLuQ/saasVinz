"""Todas las compras que recibe Vinzer en una sola tabla (Admin → Cobros → Compras): memoriales de
familias, créditos y planes de crematorios.

Solo lectura: cada compra se sigue gestionando en su pantalla. Una sola consulta (UNION) para filtrar, sumar y
paginar en la base. No incluye los pagos en línea abiertos y nunca pagados (`created`) ni lo de crematorios demo,
salvo que sea dinero real: lo pagado en Mercado Pago y los memoriales que vende Vinzer, cuyo crematorio interno
puede estar marcado como demo.
Los pagos de prueba de Mercado Pago se listan, pero no suman."""
from __future__ import annotations

from datetime import date

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.services import memorial_signup

CATEGORIES = ("memorial", "credits", "plan")
STATUSES = ("paid", "pending", "review", "refunded", "failed")

_ALL = """
SELECT 'memorial' AS category, p.id::text AS id, COALESCE(p.paid_at, p.created_at) AS at,
       p.pet_name AS buyer, c.name AS buyer_detail, NULL::text AS tenant_slug,
       p.kind::text AS kind, p.plan_name AS item, p.from_plan AS from_item, NULL::int AS quantity,
       p.amount::numeric AS amount, p.currency::text AS currency, p.refunded_amount::numeric AS refunded,
       CASE p.status WHEN 'approved' THEN 'paid' WHEN 'pending' THEN 'pending' WHEN 'review' THEN 'review'
                     WHEN 'refunded' THEN 'refunded' ELSE 'failed' END AS status,
       p.method::text AS method, p.mp_payment_id::text AS reference, p.live_mode IS FALSE AS test
  FROM rec_payments p
  LEFT JOIN rec_recuerdos m ON m.id = p.id_recuerdo
  LEFT JOIN crm_pets pet ON pet.id = m.id_mascota
  LEFT JOIN crm_customers c ON c.id = pet.customer_id
  LEFT JOIN sys_tenants t ON t.id = m.id_tenant
 WHERE p.status <> 'created'
   AND (p.method = 'mercadopago' OR m.id_tenant = :memorial_tenant OR COALESCE(t.environment, 'production') <> 'demo')
UNION ALL
SELECT 'credits', a.id::text, COALESCE(a.reviewed_at, a.created_at),
       t.name, NULL, t.slug,
       'credits', NULL, NULL, a.quantity,
       COALESCE(a.total_clp, a.total_usd)::numeric, CASE WHEN a.total_clp IS NULL THEN 'USD' ELSE 'CLP' END,
       a.refunded_amount::numeric,
       CASE a.status WHEN 'approved' THEN 'paid' WHEN 'pending' THEN 'pending' WHEN 'processing' THEN 'pending'
                     WHEN 'review' THEN 'review' WHEN 'refunded' THEN 'refunded' ELSE 'failed' END,
       a.method::text, COALESCE(a.mp_payment_id, a.reference)::text, FALSE
  FROM sys_ai_credit_purchases a JOIN sys_tenants t ON t.id = a.tenant_id
 WHERE a.status <> 'created' AND (a.method = 'mercadopago' OR t.environment <> 'demo')
UNION ALL
SELECT 'plan', b.id::text, COALESCE(b.payment_date, b.created_at),
       t.name, NULL, t.slug,
       COALESCE(b.target_billing_cycle::text, 'plan'), sp.name, NULL, NULL,
       b.amount::numeric, 'CLP', COALESCE(pp.refunded_amount, 0)::numeric,
       CASE b.payment_status::text WHEN 'completed' THEN 'paid' WHEN 'pending' THEN 'pending'
                                   WHEN 'refunded' THEN 'refunded' ELSE 'failed' END,
       b.payment_method::text, b.payment_reference::text, pp.live_mode IS FALSE
  FROM sys_billing_transactions b JOIN sys_tenants t ON t.id = b.tenant_id
  LEFT JOIN sys_subscription_plans sp ON sp.id = b.target_plan_id
  LEFT JOIN sys_plan_payments pp ON pp.transaction_id = b.id
 WHERE t.environment <> 'demo' OR b.payment_method::text = 'mercadopago'
UNION ALL
SELECT 'plan', p.id::text, COALESCE(p.paid_at, p.created_at),
       t.name, NULL, t.slug, p.cycle, sp.name, NULL, NULL,
       p.amount::numeric, 'CLP', p.refunded_amount::numeric, p.status::text, 'mercadopago', p.mp_payment_id::text, p.live_mode IS FALSE
  FROM sys_plan_payments p JOIN sys_tenants t ON t.id = p.tenant_id
  LEFT JOIN sys_subscription_plans sp ON sp.id = p.plan_id
 WHERE p.transaction_id IS NULL AND p.status IN ('review', 'refunded')
"""
_ACCENTS = "translate(lower({0}), 'áéíóúüñ', 'aeiouun')"
# Lo recibido de verdad: pagado menos lo devuelto
_NET = "CASE WHEN status = 'paid' AND NOT test THEN amount - refunded ELSE 0 END"


def income_by_month(db: Session, start: date, end: date, usd_clp_rate: float) -> dict[str, dict]:
    """{AAAA-MM: {memorial, credits, plan}} recibido en CLP por mes de Chile; `end` exclusivo. Lo usa el Centro
    de costos, para que sus ingresos sean siempre los de esta tabla."""
    out: dict[str, dict] = {}
    for r in db.execute(text(f"""WITH x AS ({_ALL})
            SELECT to_char(at AT TIME ZONE 'America/Santiago', 'YYYY-MM') AS month, category,
                   sum({_NET} * CASE WHEN currency = 'CLP' THEN 1 ELSE CAST(:rate AS numeric) END) AS clp
              FROM x WHERE (at AT TIME ZONE 'America/Santiago')::date >= :start
                       AND (at AT TIME ZONE 'America/Santiago')::date < :end
             GROUP BY 1, 2"""), {"start": start, "end": end, "rate": usd_clp_rate,
                                 "memorial_tenant": memorial_signup.memorial_tenant_id(db)}):
        out.setdefault(r.month, dict.fromkeys(CATEGORIES, 0))[r.category] = round(r.clp or 0)
    return out


def listing(db: Session, *, category: str | None = None, status: str | None = None, q: str | None = None,
            date_from: date | None = None, date_to: date | None = None, page: int = 1, page_size: int = 25) -> dict:
    """{items, total, page, pages, totals}. `totals` = recibido por categoría con los demás filtros (no con el
    de categoría), para que las tarjetas sirvan de resumen. Fechas en hora de Chile, ambas incluidas."""
    where, params = ["TRUE"], {"memorial_tenant": memorial_signup.memorial_tenant_id(db)}
    if date_from:
        where.append("(at AT TIME ZONE 'America/Santiago')::date >= :date_from")
        params["date_from"] = date_from
    if date_to:
        where.append("(at AT TIME ZONE 'America/Santiago')::date <= :date_to")
        params["date_to"] = date_to
    if status:
        where.append("status = :status")
        params["status"] = status
    for i, word in enumerate((q or "").split()[:6]):  # todas las palabras, en cualquier columna de texto
        haystack = _ACCENTS.format("concat_ws(' ', buyer, buyer_detail, item, reference)")
        where.append(f"position({_ACCENTS.format(f'CAST(:q{i} AS text)')} in {haystack}) > 0")
        params[f"q{i}"] = word
    base = f"WITH x AS ({_ALL}), f AS (SELECT * FROM x WHERE {' AND '.join(where)}) "

    totals = {c: {"count": 0, "paid": 0, "clp": 0, "usd": 0.0} for c in CATEGORIES}
    for r in db.execute(text(base + f"""
            SELECT category, count(*) AS n, count(*) FILTER (WHERE status = 'paid' AND NOT test) AS paid,
                   COALESCE(sum({_NET}) FILTER (WHERE currency = 'CLP'), 0) AS clp,
                   COALESCE(sum({_NET}) FILTER (WHERE currency <> 'CLP'), 0) AS usd
              FROM f GROUP BY category"""), params):
        totals[r.category] = {"count": r.n, "paid": r.paid, "clp": round(r.clp), "usd": float(r.usd)}

    total = totals[category]["count"] if category else sum(t["count"] for t in totals.values())
    pages = max(1, -(-total // page_size))
    page = min(page, pages)
    rows = db.execute(text(base + "SELECT * FROM f " + ("WHERE category = :category " if category else "")
                           + "ORDER BY at DESC, category, id DESC LIMIT :limit OFFSET :offset"),
                      {**params, **({"category": category} if category else {}),
                       "limit": page_size, "offset": (page - 1) * page_size})
    items = [{**r, "amount": float(r["amount"]), "refunded": float(r["refunded"] or 0)} for r in rows.mappings()]
    return {"items": items, "total": total, "page": page, "pages": pages, "totals": totals}
