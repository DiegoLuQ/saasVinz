"""Admin → Memoriales → «Fundadores y renovaciones»: campaña, cupos usados, vencimientos y renovaciones."""
from __future__ import annotations

from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app import models
from app.api.internal.memorials import models as mem
from app.services import memorial_contracts as mc
from app.services import memorial_plans as plans
from app.utils import tz

MAX_LIMIT = 10000


def set_campaign(db: Session, enabled: bool, limit: int) -> dict:
    """Prende o apaga el precio fundador y fija el cupo. Bajarlo no quita el precio a quien ya lo tiene."""
    from app.api.internal.admin.models import SaaSConfig
    if not 1 <= limit <= MAX_LIMIT:
        raise HTTPException(400, f"El cupo debe estar entre 1 y {MAX_LIMIT}.")
    cfg = db.query(SaaSConfig).first()
    if cfg is None:
        cfg = SaaSConfig()
        db.add(cfg)
    cfg.memorial_founders = {"enabled": bool(enabled), "limit": int(limit)}
    db.commit()
    return mc.campaign(db)


def _state(m, now: datetime) -> str:
    until, grace = mc._naive(m.valid_until), mc.grace_until(m)
    if until > now:
        return "soon"
    return "grace" if grace and now <= grace else "limited"


def overview(db: Session) -> dict:
    """Solo lecturas; la sesión debe venir con bypass (memoriales de varios crematorios)."""
    M, P, S, now = mem.Memorial, mem.MemorialPayment, mem.FounderSlot, datetime.now()
    names = {p.name_db: p.name for p in plans.vinzer_plans(db)}

    slots = db.query(S, M).outerjoin(M, M.id == S.id_recuerdo).options(joinedload(M.pet)).filter(
        S.used_at.isnot(None)).order_by(S.used_at.desc()).limit(500).all()
    founders = [{"id": m.id if m else None, "pet_name": m.pet.name if m and m.pet else "Memorial eliminado",
                 "plan": names.get(m.plan if m else s.plan_key, s.plan_key), "price": m.plan_price if m else None,
                 "used_at": s.used_at} for s, m in slots]

    due = db.query(M).options(joinedload(M.pet).joinedload(models.Pet.customer)).filter(
        M.plan_billing == plans.BILLING_BIENNIAL, M.principal_id.is_(None), M.valid_until.isnot(None),
        M.valid_until <= now + timedelta(days=mc.RENEW_WINDOW_DAYS),
        M.status.in_([mem.MemorialStatus.active, mem.MemorialStatus.expired])).order_by(M.valid_until).limit(300).all()
    pets = dict(db.query(M.principal_id, func.count(M.id)).filter(
        M.principal_id.in_([m.id for m in due])).group_by(M.principal_id).all()) if due else {}
    pending = [{"id": m.id, "pet_name": m.pet.name if m.pet else "—", "pets": 1 + pets.get(m.id, 0),
                "customer_name": m.pet.customer.name if m.pet and m.pet.customer else None,
                "plan": names.get(m.plan, m.plan), "valid_until": m.valid_until, "grace_until": mc.grace_until(m),
                "renewal_price": m.renewal_price, "state": _state(m, now)} for m in due]

    # Pagos de prueba de Mercado Pago (live_mode False) no son ingresos; los manuales no traen ese dato
    paid = db.query(P).filter(P.applied_at.isnot(None), P.status == "approved", P.live_mode.isnot(False))
    month = tz.get_now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)

    def total(q):
        n, amount = q.with_entities(func.count(P.id), func.coalesce(func.sum(P.amount - func.coalesce(P.refunded_amount, 0)), 0)).one()
        return {"count": int(n), "amount": int(amount)}
    renewals = paid.filter(P.kind == "renewal")
    return {
        "campaign": mc.campaign(db), "founders": founders, "pending": pending,
        "renewals": {"total": total(renewals), "month": total(renewals.filter(P.paid_at >= month)),
                     "recent": [{"id": str(p.id), "pet_name": p.pet_name, "plan": p.plan_name, "amount": p.amount,
                                 "paid_at": p.paid_at, "manual": p.method == "manual", "valid_until": p.valid_until}
                                for p in renewals.order_by(P.paid_at.desc()).limit(50)]},
        "sales": {"total": total(paid.filter(P.kind != "renewal")), "month": total(paid.filter(P.kind != "renewal", P.paid_at >= month))},
    }
