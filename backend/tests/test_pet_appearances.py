"""En qué collages del mes y videos de homenaje salió cada mascota (services/pet_appearances.py):
ficha de la mascota y marca «ya usada» al elegir fotos."""
import uuid

from tests.test_tribute_videos import URL as VIDEOS, _delivered, _set_extra


def test_apariciones_en_collage_y_video(client, auth, db, world):
    h, hb = auth("a"), auth("b")
    tag = uuid.uuid4().hex[:6]
    luna, toby = _delivered(client, h, tag, "Luna"), _delivered(client, h, tag, "Toby")

    # Sin collages ni videos
    r = client.get(f"/api/internal/pets/{luna}/appearances", headers=h).json()
    assert r["items"] == [] and r["collages"] == 0 and r["videos"] == 0

    # Collage del mes con las dos
    hc = auth("creator")
    layer = {"type": "collage", "id": "c1", "x": 50, "y": 50, "width": 80, "height": 60, "cols": 2, "rows": 1}
    tpl = client.post("/api/internal/creator/image-templates", headers=hc, json={
        "name": f"Collage ap {tag}", "supported_ratios": ["1:1"],
        "definition": {"background": {"type": "color", "value": "#000", "opacity": 1}, "layers": [layer]}}).json()
    r = client.post(f"/api/internal/image-templates/{tpl['id']}/collages", headers=h, json={
        "ratio": "1:1", "mode": "month", "period": "2026-12", "label": "Diciembre 2026",
        "photos": [{"pet_id": luna, "url": "https://cdn.test/l.webp", "name": "Luna"},
                   {"pet_id": toby, "url": "https://cdn.test/t.webp", "name": "Toby"}]})
    assert r.status_code == 200, r.text

    # Video solo con Luna (el SuperAdmin lo crea gratis; el crematorio necesita créditos)
    _set_extra(db, world["tenant_a"], 50)
    r = client.post(f"{VIDEOS}/charge", headers=h, json={"kind": "photos", "pet_ids": [luna], "label": "Luna sola"})
    assert r.status_code == 200, r.text

    r = client.get(f"/api/internal/pets/{luna}/appearances", headers=h).json()
    assert r["collages"] == 1 and r["videos"] == 1
    kinds = {i["kind"]: i for i in r["items"]}
    assert kinds["collage"]["label"] == "Diciembre 2026" and kinds["collage"]["count"] == 2
    assert kinds["video"]["label"] == "Luna sola" and kinds["video"]["count"] == 1
    r = client.get(f"/api/internal/pets/{toby}/appearances", headers=h).json()
    assert r["collages"] == 1 and r["videos"] == 0

    # Marca «ya usada» en la lista de fotos del collage / video
    photos = client.get("/api/internal/image-templates/collage/photos", headers=h, params={"last": 50}).json()["photos"]
    used = {p["pet_id"]: p.get("used") for p in photos}
    assert used[luna]["collages"] == 1 and used[luna]["videos"] == 1 and used[luna]["last_at"]
    assert used[toby]["collages"] == 1 and used[toby]["videos"] == 0

    # Otro crematorio no ve la mascota
    assert client.get(f"/api/internal/pets/{luna}/appearances", headers=hb).status_code == 404


def test_solo_fotos_sin_usar(client, auth, db, world):
    """«Solo fotos sin usar»: las mascotas que ya salieron en un collage o video no se ofrecen
    y no ocupan lugar en «Últimas N»."""
    h = auth("a")
    tag = uuid.uuid4().hex[:6]
    usada, nueva = _delivered(client, h, tag, "Usada"), _delivered(client, h, tag, "Nueva")

    _set_extra(db, world["tenant_a"], 50)
    r = client.post(f"{VIDEOS}/charge", headers=h, json={"kind": "photos", "pet_ids": [usada], "label": "Usada"})
    assert r.status_code == 200, r.text

    todas = client.get("/api/internal/image-templates/collage/photos", headers=h, params={"last": 50}).json()
    ids = {p["pet_id"] for p in todas["photos"]}
    assert {usada, nueva} <= ids and todas["unused"] is False

    for url in ("/api/internal/image-templates/collage/photos", f"{VIDEOS}/photos"):
        r = client.get(url, headers=h, params={"last": 50, "unused": "true"}).json()
        ids = {p["pet_id"] for p in r["photos"]}
        assert nueva in ids and usada not in ids, url
        assert r["unused"] is True and r["skipped_used"] >= 1
        assert r["total"] == todas["total"] - r["skipped_used"]
        assert all(not p.get("used") for p in r["photos"])
