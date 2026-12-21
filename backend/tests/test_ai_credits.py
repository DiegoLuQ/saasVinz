"""Créditos IA: un crédito por diseño, intentos reservados y devueltos, y sin doble gasto."""
import threading

import pytest
from fastapi import HTTPException

from app import models
from app.core.tenant_context import apply_bypass_rls
from app.database import SessionLocal
from app.services import ai_credits


@pytest.fixture
def template(db):
    t = models.ImageTemplate(name="Plantilla prueba créditos", supported_ratios=["1:1"], definition={"layers": []},
                             usage_count=0, is_active=True)
    db.add(t)
    db.commit()
    return t.id


def _tenant_with_extra(db, tenant_id, amount):
    tenant = db.query(models.Tenant).get(tenant_id)
    bal = ai_credits.get_balance(db, tenant, lock=True)
    bal.monthly_remaining = 0
    bal.extra_remaining = amount
    db.commit()
    return tenant


def test_un_credito_da_n_intentos_y_el_fallo_se_devuelve(db, world, template):
    tenant = _tenant_with_extra(db, world["tenant_a"], 1)
    s = ai_credits.open_session(db, tenant, template_id=template, pet_id=None, user_id=None)
    assert s.max_attempts >= 1
    assert ai_credits.get_balance(db, tenant).extra_remaining == 0

    ai_credits.reserve_attempt(db, tenant.id, s.id, template_id=template, pet_id=None)
    ai_credits.release_attempt(db, s.id)  # la generación falló: el intento vuelve
    db.refresh(s)
    assert s.attempts_used == 0

    for _ in range(s.max_attempts):
        ai_credits.reserve_attempt(db, tenant.id, s.id, template_id=template, pet_id=None)
    with pytest.raises(HTTPException) as exc:
        ai_credits.reserve_attempt(db, tenant.id, s.id, template_id=template, pet_id=None)
    assert exc.value.status_code == 409 and exc.value.detail["code"] == "credit_required"

    # El crédito es de ese diseño: otra plantilla/mascota exige uno nuevo.
    with pytest.raises(HTTPException):
        ai_credits.reserve_attempt(db, tenant.id, s.id, template_id=template, pet_id=999999)


def test_sin_creditos_responde_409(db, world, template):
    tenant = _tenant_with_extra(db, world["tenant_b"], 0)
    with pytest.raises(HTTPException) as exc:
        ai_credits.open_session(db, tenant, template_id=template, pet_id=None, user_id=None)
    assert exc.value.status_code == 409 and exc.value.detail["code"] == "no_ai_credits"


def test_dos_diseños_a_la_vez_no_gastan_doble(db, world, template):
    """Con 1 crédito y dos pedidos simultáneos, solo uno lo obtiene (bloqueo de fila)."""
    _tenant_with_extra(db, world["tenant_a"], 1)
    results = []
    barrier = threading.Barrier(2)

    def worker():
        s = SessionLocal()
        apply_bypass_rls(s)
        try:
            tenant = s.query(models.Tenant).get(world["tenant_a"])
            barrier.wait()
            ai_credits.open_session(s, tenant, template_id=template, pet_id=None, user_id=None)
            results.append("ok")
        except HTTPException as e:
            results.append(e.status_code)
        finally:
            s.close()

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)
    assert sorted(map(str, results)) == ["409", "ok"], results
    db.expire_all()
    assert ai_credits.get_balance(db, db.query(models.Tenant).get(world["tenant_a"])).extra_remaining == 0


def test_cambiar_creditos_del_plan_ajusta_el_mes_en_curso(client, auth, db, world):
    """Antes el nuevo valor recién aplicaba el mes siguiente: el crematorio seguía con el anterior."""
    tenant = db.query(models.Tenant).get(world["tenant_a"])
    plan = tenant.effective_plan or tenant.subscription_plan
    original = plan.ai_monthly_credits or 0
    try:
        plan.ai_monthly_credits = 3
        db.commit()
        bal = ai_credits.get_balance(db, tenant, lock=True)
        bal.monthly_granted, bal.monthly_remaining = 3, 1  # ya gastó 2 de 3
        db.commit()

        # El SuperAdmin sube el plan a 10 en Créditos → Configuración
        r = client.put(f"/api/internal/creator/ai-credits/plans/{plan.id}", headers=auth("creator"),
                       json={"ai_monthly_credits": 10})
        assert r.status_code == 200, r.text
        row = next(x for x in client.get("/api/internal/creator/ai-credits/balances", headers=auth("creator")).json()["items"]
                   if x["tenant_id"] == tenant.id)
        assert row["monthly_remaining"] == 8  # vista previa en el panel, sin escribir
        db.expire_all()
        bal = ai_credits.get_balance(db, tenant)
        db.commit()
        assert (bal.monthly_granted, bal.monthly_remaining) == (10, 8)  # 1 + 7 de diferencia
        assert db.query(models.AiCreditLedger).filter(
            models.AiCreditLedger.tenant_id == tenant.id, models.AiCreditLedger.reason == "monthly_adjust",
            models.AiCreditLedger.delta == 7).count() >= 1

        # Bajarlo nunca deja el saldo negativo
        plan.ai_monthly_credits = 2
        db.commit()
        db.expire_all()
        bal = ai_credits.get_balance(db, tenant)
        db.commit()
        assert (bal.monthly_granted, bal.monthly_remaining) == (2, 0)
    finally:
        plan.ai_monthly_credits = original
        db.commit()
        db.expire_all()
        ai_credits.get_balance(db, tenant)
        db.commit()
