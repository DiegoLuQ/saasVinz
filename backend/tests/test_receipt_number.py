"""Recibo de la orden: se guarda con el mismo número que se imprime (OC) y no pasa por certificado."""
import importlib.util
from pathlib import Path

import pytest
from sqlalchemy import text

from app import models

RECEIPT = "/api/internal/ops-records/receipt"


@pytest.fixture
def orders(client, auth, db):
    h = auth("a")
    c = client.post("/api/internal/customers", headers=h, json={"name": "Fam Recibo", "phone": "912345678"}).json()
    ids = []
    for name in ("Luna", "Sol"):
        p = client.post("/api/internal/pets", headers=h, json={"name": name, "species": "Canino", "customer_id": c["id"]}).json()
        r = client.post("/api/internal/cremations", headers=h, json={"pet_id": p["id"], "status": "pendiente"})
        assert r.status_code in (200, 201), r.text
        ids.append(r.json()["id"])
    yield ids
    db.rollback()
    for oid in ids:
        client.delete(f"/api/internal/cremations/{oid}", headers=h)


def test_recibo_guardado_con_el_numero_de_oc(client, auth, db, orders):
    h = auth("a")
    oid = orders[0]
    oc = db.get(models.CremationOC, oid)
    oc.oc_number = oid + 5000  # distinto del id interno
    db.commit()
    number = f"REC-{oid + 5000:04d}"
    for _ in range(2):  # guardar de nuevo reemplaza, no duplica
        r = client.post(RECEIPT, headers=h, json={"cremation_id": oid, "persist": True})
        assert r.status_code == 200, r.text
        assert r.json()["number"] == number and number in r.json()["html_content"]
    saved = db.query(models.Certificate).filter(models.Certificate.cremation_id == oid).all()
    assert [(s.type, s.number) for s in saved] == [("Recibo", number)]

    docs = client.get("/api/internal/ops-records/", headers=h).json()
    assert [d["type"] for d in docs["documents"] if d["number"] == number] == ["Recibo"]
    assert docs["stats"]["recibos"] >= 1
    # No es el certificado de la orden
    row = next(o for o in client.get("/api/internal/cremations", headers=h).json() if o["id"] == oid)
    assert row["certificate"] is None


def test_migracion_renumera_los_recibos_guardados(db, world, orders):
    path = next(Path(__file__).parents[1].glob("alembic/versions/e8a0c2d4f517_*.py"))
    spec = importlib.util.spec_from_file_location("mig_expenses", path)
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)

    a, b = orders
    # Cruce: el número nuevo de `a` es el que tenía guardado `b`, y al revés
    db.get(models.CremationOC, a).oc_number, db.get(models.CremationOC, b).oc_number = b, a
    certs = [models.Certificate(tenant_id=world["tenant_a"], cremation_id=o, type="Recibo", number=f"REC-{o:04d}", html_content="x")
             for o in orders]
    db.add_all(certs)
    db.flush()
    db.execute(text(mig.RENUMBER_STEP_1))
    db.execute(text(mig.RENUMBER_STEP_2))
    for c in certs:
        db.refresh(c)
    assert [c.number for c in certs] == [f"REC-{b:04d}", f"REC-{a:04d}"]
    db.rollback()
