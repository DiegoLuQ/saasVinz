"""Recepción y Pedidos por partes: tablero, buscador en el servidor y contadores."""
import uuid
from datetime import datetime, timedelta, timezone

import pytest

URL = "/api/internal/cremations"


@pytest.fixture
def orders(client, auth, db):
    """5 entregadas antiguas y 1 activa aún más antigua, de una familia única."""
    from app import models
    h, tag = auth("a"), uuid.uuid4().hex[:6]
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Ñandú Peña {tag}", "phone": "912345678"}).json()
    rows = []
    for i in range(6):
        p = client.post("/api/internal/pets", headers=h, json={"name": f"Canción{i} {tag}", "species": "Perro", "customer_id": c["id"]}).json()
        rows.append(client.post(URL, headers=h, json={"pet_id": p["id"], "status": "pendiente"}).json())
    for i, r in enumerate(rows):
        oc = db.get(models.CremationOC, r["id"])
        oc.created_at = datetime.now(timezone.utc) + timedelta(days=30 - i)
        oc.status = "entregado" if i < 5 else "en_proceso"
    db.commit()
    yield h, tag, rows
    # Sin fechas futuras: las pruebas que cuentan el mes en curso comparten este crematorio
    db.rollback()
    db.query(models.CremationOC).filter(models.CremationOC.id.in_([r["id"] for r in rows])).update(
        {"created_at": datetime.now(timezone.utc)}, synchronize_session=False)
    db.commit()


def _ids(res):
    assert res.status_code == 200, res.text
    return [r["id"] for r in res.json()]


def test_tablero_trae_activas_y_ultimas_entregadas(client, auth, orders, db):
    from app import models
    h, _, rows = orders
    got = _ids(client.get(f"{URL}/board?closed=2", headers=h))
    assert [r["id"] in got for r in rows] == [True, True, False, False, False, True]
    assert set(got) <= set(_ids(client.get(URL, headers=h)))
    assert set(r["id"] for r in rows) <= set(_ids(client.get(f"{URL}/board?closed=500", headers=h)))
    assert not set(got) & set(_ids(client.get(f"{URL}/board", headers=auth("b"))))
    # Programada para hoy: aparece aunque sea una entregada antigua
    db.add(models.CremationScheduling(cremation_id=rows[4]["id"], scheduled_at=datetime.now(timezone.utc))) \
        if not db.get(models.CremationScheduling, rows[4]["id"]) else \
        setattr(db.get(models.CremationScheduling, rows[4]["id"]), "scheduled_at", datetime.now(timezone.utc))
    before = client.get(f"{URL}/version", headers=h).json()["counts"]
    db.commit()
    assert rows[4]["id"] in _ids(client.get(f"{URL}/board?closed=2", headers=h))
    assert client.get(f"{URL}/version", headers=h).json()["counts"]["today"] == before["today"] + 1


def test_buscador_encuentra_ordenes_antiguas(client, auth, orders):
    h, tag, rows = orders
    old = rows[3]
    find = lambda q, who=None: _ids(client.get(f"{URL}/search", headers=who or h, params={"q": q}))
    assert find(f"cancion3 {tag}") == [old["id"]]            # sin tildes
    assert set(find(f"NANDU pena {tag}")) == {r["id"] for r in rows}  # ñ = n, todas las palabras
    assert find(f"OC {old['oc_number']}") == [old["id"]]
    assert find(f"ORD-{old['id']}") == [old["id"]]
    assert find(old["verification_code"]) == [old["id"]]
    assert old["id"] in find("+56 9 1234 5678".replace("+56 ", ""))
    assert find("") == [] and find(f"% {tag}") == [] and find(f"nadie {tag}") == []
    assert find(tag, auth("b")) == []
    by_id = lambda who: _ids(client.get(f"{URL}/search", headers=who, params={"order_id": old["id"]}))
    assert by_id(h) == [old["id"]] and by_id(auth("b")) == []


def test_contadores_cubren_todas(client, orders):
    h, _, _rows = orders
    rows = client.get(URL, headers=h).json()
    c = client.get(f"{URL}/version", headers=h).json()["counts"]
    assert c["all"] == len(rows) == c["pendiente"] + c["en_proceso"] + c["completado"] + c["cancelado"]
    assert c["completado"] == sum(r["status"] in ("entregado", "completado") for r in rows)


def test_tarjetas_livianas(client, auth, db, orders):
    """El plan de cada línea va solo con lo que muestra la tarjeta."""
    from app import models
    h, tag, rows = orders
    plan = models.Plan(tenant_id=rows[0]["tenant_id"], name=f"Plan {tag}", price=1000)
    db.add(plan)
    db.flush()
    db.add(models.PlanOC(tenant_id=rows[0]["tenant_id"], cremation_id=rows[4]["id"], plan_id=plan.id))
    db.commit()
    got = client.get(f"{URL}/search", headers=h, params={"q": f"plan {tag}"}).json()
    assert [r["id"] for r in got] == [rows[4]["id"]]
    assert "productos" not in got[0]
    assert set(got[0]["planes"][0]["plan"]) == {"id", "name", "group_name", "is_priority"}
