"""Estudio de mercado (SuperAdmin): ficha, bitácora de actividad, reseñas, puntaje y permisos."""
from datetime import date, timedelta

from app.services import market_study as svc

URL = "/api/internal/creator/market"


def test_solo_superadmin(client, auth):
    assert client.get(URL, headers=auth("a")).status_code in (401, 403)
    assert client.get(URL, headers=auth("creator")).status_code == 200


def test_ficha_bitacora_y_puntaje(client, auth):
    h = auth("creator")
    r = client.post(URL, headers=h, json={
        "name": "  Crematorio Prueba Mercado  ", "region": "Biobío", "commune": "Concepción",
        "website": "https://ejemplo.cl", "instagram": "https://instagram.com/ejemplo",
        "has_online_form": False, "has_tracking": False, "has_certificate": True, "has_price_catalog": None,
        "responsible": "Ventas 1", "email": "",
    })
    assert r.status_code == 200, r.text
    c = r.json()
    cid = c["id"]
    assert c["name"] == "Crematorio Prueba Mercado" and c["email"] is None
    assert c["observations"][0]["kind"] == "status"
    assert "catálogo con precios" in c["score"]["unknown"]

    # Región inválida
    assert client.post(URL, headers=h, json={"name": "X X", "region": "Mendoza"}).status_code == 422

    t = svc.today()
    d1, d2 = t - timedelta(days=20), t - timedelta(days=10)
    # 1ª revisión de Instagram: último post hace 30 días (al revisar hace 20)
    r = client.post(f"{URL}/{cid}/observations", headers=h, json={
        "kind": "activity", "channel": "instagram", "observed_on": d1.isoformat(),
        "last_activity_on": (t - timedelta(days=30)).isoformat()})
    assert r.status_code == 200, r.text
    # 2ª revisión: sin cambios
    client.post(f"{URL}/{cid}/observations", headers=h, json={
        "kind": "activity", "channel": "instagram", "observed_on": d2.isoformat(),
        "last_activity_on": (t - timedelta(days=30)).isoformat()})
    # 3ª revisión (hoy): publicó hace 2 días → 28 días entre posts
    r = client.post(f"{URL}/{cid}/observations", headers=h, json={
        "kind": "activity", "channel": "instagram", "last_activity_on": (t - timedelta(days=2)).isoformat()})
    data = r.json()
    texts = [o["summary"] for o in data["observations"] if o["kind"] == "activity"]
    assert any("Pasaron 28 días desde el post anterior" in s for s in texts), texts
    assert any(s.startswith("Sin posts nuevos desde la revisión") for s in texts), texts
    ig = next(a for a in data["activity"] if a["channel"] == "instagram")
    assert ig["state"] == "active" and ig["days_since"] == 2 and ig["gap_days"] == 28 and ig["checks"] == 3

    # Validaciones de la bitácora
    bad = client.post(f"{URL}/{cid}/observations", headers=h, json={
        "kind": "activity", "channel": "instagram", "observed_on": d1.isoformat(), "last_activity_on": t.isoformat()})
    assert bad.status_code == 400
    assert client.post(f"{URL}/{cid}/observations", headers=h, json={"kind": "note"}).status_code == 400
    future = (t + timedelta(days=1)).isoformat()
    assert client.post(f"{URL}/{cid}/observations", headers=h, json={"kind": "note", "text": "x", "observed_on": future}).status_code == 400

    # Reseñas: la ficha toma la medición más reciente y compara con la anterior
    client.post(f"{URL}/{cid}/observations", headers=h, json={"kind": "reviews", "observed_on": d1.isoformat(), "rating": 4.6, "reviews": 120})
    r = client.post(f"{URL}/{cid}/observations", headers=h, json={"kind": "reviews", "rating": 4.7, "reviews": 131})
    data = r.json()
    assert data["google_reviews"] == 131 and data["google_rating"] == 4.7
    rev = next(o for o in data["observations"] if o["kind"] == "reviews")
    assert "+11 reseñas" in rev["summary"] and "4.6 → 4.7" in rev["summary"]

    # Puntaje: 131 reseñas (24) + sin formulario/seguimiento (28) + IG activo, web y 4.7 (30) = 82
    assert data["score"]["score"] == 82 and data["score"]["label"] == "Alto potencial"

    # Cambio de estado queda en la bitácora; otro sistema resta
    body = {k: data[k] for k in ("name", "region", "commune", "website", "instagram", "has_online_form",
                                 "has_tracking", "has_certificate", "has_price_catalog", "responsible")}
    r = client.put(f"{URL}/{cid}", headers=h, json={**body, "status": "contactado", "other_system": "Excel avanzado"})
    data = r.json()
    assert data["score"]["score"] == 67
    assert any(o["kind"] == "status" and "Nuevo → Contactado" in (o["text"] or "") for o in data["observations"])

    # Borrar la última medición vuelve a la anterior; el cambio de estado no se borra
    last_rev = next(o for o in data["observations"] if o["kind"] == "reviews")
    data = client.delete(f"{URL}/{cid}/observations/{last_rev['id']}", headers=h).json()
    assert data["google_reviews"] == 120
    status_obs = next(o for o in data["observations"] if o["kind"] == "status")
    assert client.delete(f"{URL}/{cid}/observations/{status_obs['id']}", headers=h).status_code == 400

    # Lista, filtros y meta
    rows = client.get(f"{URL}?region=Biobío&responsible=Ventas 1", headers=h).json()
    assert any(r["id"] == cid for r in rows)
    meta = client.get(f"{URL}/meta", headers=h).json()
    assert "Ventas 1" in meta["responsibles"] and len(meta["regions"]) == 16

    assert client.delete(f"{URL}/{cid}", headers=h).status_code == 200
    assert client.get(f"{URL}/{cid}", headers=h).status_code == 404


def test_actividad_sin_revisiones():
    a = svc.channel_activity([], "website")
    assert a["state"] == "unknown" and a["checks"] == 0
    assert svc.activity_state(10) == "active" and svc.activity_state(30) == "slow" and svc.activity_state(60) == "inactive"
    assert svc.fmt(date(2026, 3, 5)) == "05-03-2026"


def _img_bytes(fmt: str, size=(1600, 900), quality=80) -> bytes:
    import io
    from PIL import Image
    buf = io.BytesIO()
    Image.effect_noise(size, 30).convert("RGB").save(buf, fmt, quality=quality)
    return buf.getvalue()


def test_imagenes_de_referencia(client, auth):
    import os
    from app.services import market_images

    h = auth("creator")
    cid = client.post(URL, headers=h, json={"name": "Crematorio Imágenes"}).json()["id"]

    # JPG → WebP optimizado (≤ 2160 px)
    r = client.post(f"{URL}/{cid}/images", headers=h,
                    files={"file": ("entrega.jpg", _img_bytes("JPEG", (3000, 1500)), "image/jpeg")},
                    data={"kind": "entrega", "source": "google", "caption": "Entrega con caja de madera",
                          "taken_on": "2026-11-20", "quality": "optimized"})
    assert r.status_code == 200, r.text
    img = r.json()["images"][0]
    assert img["url"].endswith(".webp") and img["width"] == 2160 and img["kind"] == "entrega"
    path = os.path.join(market_images._STORAGE_ROOT, *img["url"].removeprefix("/storage/").split("/"))
    assert os.path.exists(path)

    # WebP en resolución original: se mantiene tal cual
    webp = _img_bytes("WEBP", (1200, 1600), 70)
    r = client.post(f"{URL}/{cid}/images", headers=h,
                    files={"file": ("cert.webp", webp, "image/webp")},
                    data={"kind": "certificado", "source": "google", "quality": "original"})
    cert = next(i for i in r.json()["images"] if i["kind"] == "certificado")
    assert (cert["width"], cert["height"]) == (1200, 1600) and cert["file_size"] == len(webp)

    # Validaciones
    bad = client.post(f"{URL}/{cid}/images", headers=h, files={"file": ("x.gif", b"GIF89a", "image/gif")})
    assert bad.status_code == 400
    fake = client.post(f"{URL}/{cid}/images", headers=h, files={"file": ("x.jpg", b"no es imagen", "image/jpeg")})
    assert fake.status_code == 400
    assert client.post(f"{URL}/{cid}/images", headers=h, files={"file": ("a.jpg", _img_bytes("JPEG"), "image/jpeg")},
                       data={"kind": "selfie"}).status_code == 400

    # Editar datos de la imagen
    r = client.patch(f"{URL}/{cid}/images/{img['id']}", headers=h,
                     json={"kind": "anfora", "source": "instagram", "caption": "Ánfora de cerámica", "taken_on": None})
    edited = next(i for i in r.json()["images"] if i["id"] == img["id"])
    assert edited["kind"] == "anfora" and edited["source"] == "instagram"

    # La lista cuenta las imágenes
    row = next(x for x in client.get(URL, headers=h).json() if x["id"] == cid)
    assert row["images_count"] == 2
    assert row["images_bytes"] > 0 and row["storage_bytes"] == row["images_bytes"] + row["improvements_bytes"]

    # Borrar una imagen borra su archivo; borrar el crematorio borra el resto
    r = client.delete(f"{URL}/{cid}/images/{img['id']}", headers=h)
    assert r.status_code == 200 and len(r.json()["images"]) == 1 and not os.path.exists(path)
    cert_path = os.path.join(market_images._STORAGE_ROOT, *cert["url"].removeprefix("/storage/").split("/"))
    assert os.path.exists(cert_path)
    client.delete(f"{URL}/{cid}", headers=h)
    assert not os.path.exists(cert_path)


def test_documento_de_mejoras_y_preview(client, auth):
    import os
    from app.services import market_notes

    h = auth("creator")
    cid = client.post(URL, headers=h, json={"name": "Crematorio Mejoras"}).json()["id"]
    assert client.get(f"{URL}/{cid}/improvements", headers=h).json()["text"] == ""

    # Escrito en el panel: se optimiza (CRLF, espacios finales, líneas en blanco de más)
    r = client.put(f"{URL}/{cid}/improvements", headers=h, json={"text": "# Mejoras  \r\n\r\n\r\n\r\n- Sin seguimiento\t\r\n"})
    assert r.status_code == 200, r.text
    assert r.json()["text"] == "# Mejoras\n\n- Sin seguimiento"
    first = client.get(f"{URL}/{cid}", headers=h).json()["improvements"]
    first_path = os.path.join(market_notes._STORAGE_ROOT, *first["url"].removeprefix("/storage/").split("/"))
    assert os.path.exists(first_path)

    # Subir un .md reemplaza al anterior (solo hay uno) y borra el archivo viejo
    r = client.post(f"{URL}/{cid}/improvements/upload", headers=h,
                    files={"file": ("plan.md", "﻿## Plan\n\n**Ofrecer** seguimiento".encode("utf-8"), "text/markdown")})
    assert r.status_code == 200 and r.json()["text"].startswith("## Plan") and r.json()["filename"] == "plan.md"
    assert not os.path.exists(first_path)
    assert client.get(f"{URL}/{cid}/improvements", headers=h).json()["text"] == "## Plan\n\n**Ofrecer** seguimiento"
    row = next(x for x in client.get(URL, headers=h).json() if x["id"] == cid)
    assert row["has_improvements"] is True and row["improvements_bytes"] > 0

    # Validaciones
    assert client.post(f"{URL}/{cid}/improvements/upload", headers=h,
                       files={"file": ("x.pdf", b"%PDF", "application/pdf")}).status_code == 400
    assert client.put(f"{URL}/{cid}/improvements", headers=h, json={"text": "  \n "}).status_code == 400

    # Preview JPEG de una imagen (para el PDF)
    up = client.post(f"{URL}/{cid}/images", headers=h,
                     files={"file": ("e.jpg", _img_bytes("JPEG", (2000, 1000)), "image/jpeg")}).json()
    iid = up["images"][0]["id"]
    p = client.get(f"{URL}/{cid}/images/{iid}/preview?w=600", headers=h)
    assert p.status_code == 200 and p.headers["content-type"] == "image/jpeg" and p.content[:2] == b"\xff\xd8"

    # Borrar el documento y luego el crematorio
    path = os.path.join(market_notes._STORAGE_ROOT, *r.json()["url"].removeprefix("/storage/").split("/"))
    assert client.delete(f"{URL}/{cid}/improvements", headers=h).json()["text"] == ""
    assert not os.path.exists(path)
    assert client.delete(f"{URL}/{cid}", headers=h).status_code == 200
