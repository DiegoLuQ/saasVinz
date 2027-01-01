"""Un producto sin costo registrado no impide abrir la lista de productos ni los planes que lo incluyen."""
import uuid


def test_producto_sin_costo_no_rompe_la_lista_ni_el_plan(client, auth):
    h, tag = auth("a"), uuid.uuid4().hex[:6]
    prod = client.post("/api/internal/products", headers=h, json={
        "name": f"Ánfora {tag}", "cost_price": 5000, "sale_price": 9000, "stock": 3}).json()
    plan = client.post("/api/internal/plans", headers=h, json={
        "name": f"Plan {tag}", "price": 50000, "product_ids": [prod["id"]]}).json()

    r = client.patch(f"/api/internal/products/{prod['id']}", headers=h, json={"cost_price": None})
    assert r.status_code == 200, r.text
    assert r.json()["cost_price"] == 0

    r = client.get(f"/api/internal/plans/{plan['id']}", headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["products"][0]["cost_price"] == 0
    r = client.get("/api/internal/products", headers=h)
    assert r.status_code == 200
    assert next(p for p in r.json() if p["id"] == prod["id"])["sale_price"] == 9000
