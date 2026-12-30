"""Admin → Memoriales: páginas de 15, búsqueda y filtros."""
import uuid

from app import models
from app.api.internal.memorials import models as mem

URL = "/api/internal/creator/memorials"


def test_paginas_busqueda_y_filtros(client, auth, db, world):
    tag, tid = f"zq{uuid.uuid4().hex[:6]}", world["tenant_a"]
    c = models.Customer(tenant_id=tid, name=f"Íñigo {tag}", email=f"{tag}@familia.cl", phone="912345678")
    db.add(c)
    db.flush()
    ids = []
    for i in range(17):
        p = models.Pet(tenant_id=tid, name=f"Ágata {i}", species="Gato", customer_id=c.id)
        db.add(p)
        db.flush()
        m = mem.Memorial(id_mascota=p.id, id_tenant=tid, msg_despedida="x", access_key="ABC234", plan="partner",
                         status=mem.MemorialStatus.pending if i == 0 else mem.MemorialStatus.active, diseno={})
        db.add(m)
        db.flush()
        ids.append(m.id)
    db.commit()
    adm = auth("creator")

    def get(**q):
        r = client.get(URL, params=q, headers=adm)
        assert r.status_code == 200, r.text
        return r.json()

    one, two = get(search=tag), get(search=tag, page=2)
    assert (one["total"], one["pages"], len(one["items"]), len(two["items"])) == (17, 2, 15, 2)
    assert sorted(m["id"] for m in one["items"] + two["items"]) == ids
    assert get(search=tag, page=9)["page"] == 2  # página que ya no existe → la última
    # Sin tildes ni mayúsculas, varias palabras, correo y código del enlace
    assert get(search=f"AGATA 3 {tag}")["total"] >= 1 and get(search=f"{tag}@familia.cl")["total"] == 17
    assert get(search=one["items"][0]["short_code"])["items"][0]["id"] == one["items"][0]["id"]
    assert get(search=f"{tag}%")["total"] == 0  # «%» es texto, no comodín
    assert [m["id"] for m in get(search=tag, status="pending")["items"]] == [ids[0]]
    assert get(search=tag, tenant_id=tid, plan="partner")["total"] == 17
    assert get(search=tag, tenant_id=world["tenant_b"])["total"] == 0 and get(search=tag, plan="infinito")["total"] == 0
    assert tid in [x["id"] for x in one["companies"]] and "partner" in one["plans"]
    assert client.get(URL, headers=auth("a")).status_code == 403

    # Enlace al seguimiento: la orden más nueva que no esté cancelada
    row = one["items"][0]
    assert row["tracking_url"] is None and row["order_number"] is None
    pet = db.query(mem.Memorial.id_mascota).filter(mem.Memorial.id == row["id"]).scalar()
    for n, status in ((990001, "entregado"), (990002, "pendiente"), (990003, "cancelado")):
        o = models.CremationOC(tenant_id=tid, pet_id=pet, oc_number=n, status=status)
        o.details = models.CremationDetails(tenant_id=tid, tracking_token=f"{tag}token{n}")
        db.add(o)
    db.commit()
    row = next(x for x in get(search=tag)["items"] if x["id"] == row["id"])
    assert row["order_number"] == "990002" and row["tracking_url"].endswith(f"/{tag}token990002")
