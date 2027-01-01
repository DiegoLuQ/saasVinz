"""Contadores de pendientes del menú del SuperAdmin (components/admin/Sidebar.tsx).

Una sola consulta liviana por contador (sin traer filas), separada del bootstrap del admin, que es
pesado: el menú la vuelve a pedir cada minuto y cuando llega una notificación. Cada clave es lo que
alguien de Vinzer tiene que atender; para agregar uno nuevo basta sumar su clave aquí y en BADGE_KEYS
del menú.
"""
from __future__ import annotations

import json

from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app import models
from app.api.internal.common.ai_credits.models import AiCreditPurchase
from app.api.internal.creator.diagnostics.models import Diagnostic
from app.api.internal.creator.subscriptions.models import BillingTransaction
from app.api.internal.memorials import models as mem_models
from app.core.tenant_context import apply_bypass_rls
from app.services import expenses
from app.services.memorial_signup import memorial_tenant_id


def _count(db: Session, query) -> int:
    return int(query.scalar() or 0)


def _gateway_down(db: Session) -> bool:
    """EvoAPI caída (lo que vigila services/evoapi_health.py; solo después de avisar, no por un fallo suelto)."""
    raw = db.execute(text("SELECT evoapi_state FROM sys_saas_config ORDER BY id LIMIT 1")).scalar()
    if isinstance(raw, str):
        try:
            raw = json.loads(raw or "{}")
        except ValueError:
            return False
    gw = (raw or {}).get("gateway") if isinstance(raw, dict) else None
    return bool(isinstance(gw, dict) and gw.get("state") == "off" and gw.get("alerted"))


def counts(db: Session) -> dict:
    """{billing_pending, ai_credit_requests, memorial_leads, diagnostic_leads, unread_notifications, whatsapp_down,
    expenses_due}."""
    apply_bypass_rls(db)  # compras de créditos tienen RLS: el SuperAdmin cuenta las de todos
    return {
        # Pagos registrados por confirmar (Cobros → Transacciones)
        "billing_pending": _count(db, db.query(func.count(BillingTransaction.id))
                                  .filter(BillingTransaction.payment_status == "pending")),
        # Compras de créditos IA por aprobar (Créditos IA → Solicitudes)
        "ai_credit_requests": _count(db, db.query(func.count(AiCreditPurchase.id))
                                     .filter(AiCreditPurchase.status.in_(("pending", "review")))),
        # Memoriales de familias esperando el pago (Memoriales, crematorio de Vinzer)
        "memorial_leads": _count(db, db.query(func.count(mem_models.Memorial.id)).filter(
            mem_models.Memorial.id_tenant == memorial_tenant_id(db),
            mem_models.Memorial.status == mem_models.MemorialStatus.pending)),
        # Diagnósticos terminados en la web que nadie ha contactado
        "diagnostic_leads": _count(db, db.query(func.count(Diagnostic.id)).filter(
            Diagnostic.status == "nuevo", Diagnostic.completed_at.isnot(None))),
        "unread_notifications": _count(db, db.query(func.count(models.Notification.id)).filter(
            models.Notification.recipient_type == models.RecipientType.admin,
            models.Notification.is_read.is_(False))),
        "whatsapp_down": _gateway_down(db),
        # Gastos de Vinzer vencidos o por vencer (Centro de costos)
        "expenses_due": expenses.due_count(db),
    }
