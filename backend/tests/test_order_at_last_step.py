"""recepcion-pedidos: la lista de órdenes indica si están en la última fase (botón «Finalizar»)."""
import uuid


def test_lista_indica_ultima_fase(client, auth, db):
    h = auth("a")
    tag = uuid.uuid4().hex[:6]
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"Luna {tag}", "species": "Perro", "customer_id": c["id"]}).json()
    o = client.post("/api/internal/cremations", headers=h, json={"pet_id": p["id"], "status": "en_proceso"})
    assert o.status_code in (200, 201), o.text

    steps = client.get("/api/internal/operations/steps", headers=h).json()
    rows = client.get("/api/internal/cremations", headers=h).json()
    row = next(r for r in rows if r["id"] == o.json()["id"])
    # Sin fase asignada: solo se puede finalizar si el crematorio no tiene flujo
    assert row["at_last_step"] is (len(steps) == 0)

    if steps:
        from app.api.internal.operations import models as m
        tech = db.query(m.CremationTechnical).filter_by(cremation_id=row["id"]).first()
        if tech:
            tech.step_id = steps[-1]["id"]
        else:
            db.add(m.CremationTechnical(cremation_id=row["id"], tenant_id=row["tenant_id"], step_id=steps[-1]["id"]))
        db.commit()
        rows = client.get("/api/internal/cremations", headers=h).json()
        assert next(x for x in rows if x["id"] == row["id"])["at_last_step"] is True


def test_lista_trae_ultimo_certificado(client, auth, db):
    """Modo lista: cada orden trae su último certificado emitido {id, number} (o None)."""
    from app.api.internal.operations import models as m
    h = auth("a")
    tag = uuid.uuid4().hex[:6]
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"Kira {tag}", "species": "Perro", "customer_id": c["id"]}).json()
    oid = client.post("/api/internal/cremations", headers=h, json={"pet_id": p["id"], "status": "en_proceso"}).json()["id"]
    row = next(r for r in client.get("/api/internal/cremations", headers=h).json() if r["id"] == oid)
    assert row["certificate"] is None
    tid = row["tenant_id"]
    db.add(m.Certificate(tenant_id=tid, cremation_id=oid, type="cremacion", number=f"C-{tag}-1", html_content="<p>1</p>"))
    db.commit()
    db.add(m.Certificate(tenant_id=tid, cremation_id=oid, type="cremacion", number=f"C-{tag}-2", html_content="<p>2</p>"))
    db.commit()
    row = next(r for r in client.get("/api/internal/cremations", headers=h).json() if r["id"] == oid)
    assert row["certificate"]["number"] == f"C-{tag}-2"
    assert client.get("/api/internal/cremations", headers=auth("b")).json() == [] or \
        all(r["id"] != oid for r in client.get("/api/internal/cremations", headers=auth("b")).json())


def test_fase_actual_y_huella_de_la_lista(client, auth, db):
    """La tarjeta muestra la fase, y /version cambia solo cuando algo de la lista cambia."""
    from app.api.internal.operations import models as m
    h, url = auth("a"), "/api/internal/cremations"
    version = lambda who="a": client.get(f"{url}/version", headers=auth(who)).json()["version"]
    tag = uuid.uuid4().hex[:6]
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"Nube {tag}", "species": "Perro", "customer_id": c["id"]}).json()
    v0, other = version(), version("b")
    o = client.post(url, headers=h, json={"pet_id": p["id"], "status": "en_proceso"}).json()
    v1 = version()
    assert v1 != v0 and version() == v1 and version("b") == other
    row = lambda: next(r for r in client.get(url, headers=h).json() if r["id"] == o["id"])
    assert row()["current_step"] is None

    step = m.WorkflowStep(tenant_id=o["tenant_id"], name=f"Fase {tag}", order_index=0, is_active=False)
    db.add(step)
    db.flush()
    tech = db.query(m.CremationTechnical).filter_by(cremation_id=o["id"]).first()
    if not tech:
        tech = m.CremationTechnical(cremation_id=o["id"], tenant_id=o["tenant_id"])
        db.add(tech)
    tech.step_id = step.id
    db.commit()
    assert row()["current_step"] == f"Fase {tag}"
    v2 = version()
    assert v2 != v1
    client.patch(f"{url}/{o['id']}", headers=h, json={"scheduled_at": "2026-12-30T15:00:00Z"})
    assert version() != v2
    assert client.get(f"{url}/version").status_code == 401
