"""Contadores del menú del SuperAdmin: solo el creator, y cuentan lo pendiente de todos los crematorios."""
from app.api.internal.common.ai_credits.models import AiCreditPurchase
from app.core.tenant_context import apply_bypass_rls

URL = "/api/internal/creator/menu-badges"


def test_contadores_del_menu(client, auth, db, world):
    assert client.get(URL, headers=auth("a")).status_code in (401, 403)

    before = client.get(URL, headers=auth("creator"))
    assert before.status_code == 200, before.text
    data = before.json()
    for key in ("billing_pending", "ai_credit_requests", "memorial_leads", "diagnostic_leads",
                "unread_notifications", "whatsapp_down"):
        assert key in data

    # Una compra de créditos pendiente de otro crematorio sube el contador (RLS no la esconde)
    apply_bypass_rls(db)
    db.add(AiCreditPurchase(tenant_id=world["tenant_b"], quantity=1, unit_price_usd=1, total_usd=1,
                            method="transfer", status="pending"))
    db.commit()
    after = client.get(URL, headers=auth("creator")).json()
    assert after["ai_credit_requests"] == data["ai_credit_requests"] + 1
