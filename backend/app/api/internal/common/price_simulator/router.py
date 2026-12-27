"""Simulador de precios (Indicadores): mes base real, simulación y escenarios guardados.
Solo administración (admin / contabilidad / creator) y plan con `dashboard:simulador`."""
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app import models
from app.api.deps import get_current_user, get_tenant_id
from app.database import get_db
from app.services import price_simulator as sim
from app.services.plan_features import tenant_has

router = APIRouter()
OWNER_ROLES = ("admin", "contabilidad", "creator")


def _tenant(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    user: models.User = Depends(get_current_user),
) -> models.Tenant:
    role = str(getattr(user.role, "value", user.role) or "").strip().lower()
    if role not in OWNER_ROLES:
        raise HTTPException(status_code=403, detail="Solo la administración puede usar el simulador de precios")
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if tenant is None:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")
    if role != "creator" and not tenant_has(tenant, sim.FEATURE):
        raise HTTPException(status_code=403, detail={
            "error": "Característica no incluida en tu plan", "feature": sim.FEATURE,
            "message": "Tu plan actual no incluye el simulador de precios.",
        })
    return tenant


class ScenarioIn(BaseModel):
    name: str = Field(max_length=80)
    config: sim.SimulationIn

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Escribe un nombre para la simulación")
        return v


def _row(s: models.PriceSimulation, full: bool = False) -> dict:
    out = {"id": s.id, "name": s.name, "period": (s.config or {}).get("period"),
           "totals": (s.result or {}).get("totals"),
           "created_at": s.created_at.isoformat() if s.created_at else None,
           "updated_at": s.updated_at.isoformat() if s.updated_at else None}
    return {**out, "config": s.config, "result": s.result} if full else out


def _get(db: Session, tenant: models.Tenant, sid: int) -> models.PriceSimulation:
    s = (db.query(models.PriceSimulation)
         .filter(models.PriceSimulation.id == sid, models.PriceSimulation.tenant_id == tenant.id).first())
    if s is None:
        raise HTTPException(status_code=404, detail="Simulación no encontrada")
    return s


@router.get("/baseline")
def get_baseline(months: int = Query(3), db: Session = Depends(get_db), tenant=Depends(_tenant)):
    return sim.baseline(db, tenant, months)


@router.post("/baseline")
def build_baseline(payload: sim.SourceIn, db: Session = Depends(get_db), tenant=Depends(_tenant)):
    """Mes base con opciones: comparar con lo cobrado y pasar las ventas a otra tabla de precios."""
    return sim.baseline(db, tenant, src=payload)


@router.get("/price-table")
def get_price_table(value: str | None = Query(None, pattern=r"^(general|\d{1,9})$"), db: Session = Depends(get_db), tenant=Depends(_tenant)):
    return sim.price_table(db, tenant, value)


@router.post("/simulate")
def run_simulation(payload: sim.SimulationIn, _=Depends(_tenant)):
    return sim.simulate(payload)


@router.get("/scenarios")
def list_scenarios(db: Session = Depends(get_db), tenant=Depends(_tenant)):
    rows = (db.query(models.PriceSimulation).filter(models.PriceSimulation.tenant_id == tenant.id)
            .order_by(models.PriceSimulation.updated_at.desc(), models.PriceSimulation.id.desc()).all())
    return {"items": [_row(s) for s in rows], "max": sim.MAX_SCENARIOS}


@router.get("/scenarios/{sid}")
def get_scenario(sid: int, db: Session = Depends(get_db), tenant=Depends(_tenant)):
    return _row(_get(db, tenant, sid), full=True)


@router.post("/scenarios")
def create_scenario(payload: ScenarioIn, db: Session = Depends(get_db), tenant=Depends(_tenant),
                    user: models.User = Depends(get_current_user)):
    result = sim.simulate(payload.config)
    db.execute(text("SELECT pg_advisory_xact_lock(hashtext('price_simulations'), :t)"), {"t": tenant.id})
    count = db.query(func.count(models.PriceSimulation.id)).filter(models.PriceSimulation.tenant_id == tenant.id).scalar()
    if count >= sim.MAX_SCENARIOS:
        raise HTTPException(status_code=400, detail=f"Puedes guardar hasta {sim.MAX_SCENARIOS} simulaciones. Elimina una para guardar otra.")
    s = models.PriceSimulation(tenant_id=tenant.id, name=payload.name, config=payload.config.model_dump(),
                               result=result, created_by=user.id)
    db.add(s)
    db.commit()
    db.refresh(s)
    return _row(s, full=True)


@router.put("/scenarios/{sid}")
def update_scenario(sid: int, payload: ScenarioIn, db: Session = Depends(get_db), tenant=Depends(_tenant)):
    s = _get(db, tenant, sid)
    s.result = sim.simulate(payload.config)
    s.name, s.config = payload.name, payload.config.model_dump()
    db.commit()
    db.refresh(s)
    return _row(s, full=True)


@router.delete("/scenarios/{sid}")
def delete_scenario(sid: int, db: Session = Depends(get_db), tenant=Depends(_tenant)):
    db.delete(_get(db, tenant, sid))
    db.commit()
    return {"success": True}
