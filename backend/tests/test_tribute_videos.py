"""Videos de homenaje: solo planes con certificados:video_homenaje (PRO/ULTRA), precio en
créditos editable por el SuperAdmin, cobro sin doble gasto, mismo video gratis 24 h,
solo fotos autorizadas y aislado por crematorio."""
import threading
import uuid

from app import models
from app.core.tenant_context import apply_bypass_rls
from app.database import SessionLocal
from app.services import ai_credits, tribute_videos as tv

URL = "/api/internal/videos"


def _delivered(client, h, tag, name, consent=True):
    c = client.post("/api/internal/customers", headers=h, json={"name": f"Fam {tag}", "phone": "912345678"}).json()
    p = client.post("/api/internal/pets", headers=h, json={"name": f"{name} {tag}", "species": "Canino", "customer_id": c["id"]}).json()
    url = f"https://cdn.test/{tag}/{name}.webp"
    r = client.patch(f"/api/internal/pets/{p['id']}", headers=h, json={"photo_consent": consent, "image_url": url, "images": [url]})
    assert r.status_code == 200, r.text
    r = client.post("/api/internal/cremations", headers=h, json={"pet_id": p["id"], "status": "entregado", "total_price": 1000})
    assert r.status_code == 200, r.text
    return p["id"]


def _set_extra(db, tenant_id, extra, monthly=0):
    tenant = db.query(models.Tenant).get(tenant_id)
    bal = ai_credits.get_balance(db, tenant, lock=True)
    bal.extra_remaining = extra
    bal.monthly_remaining = monthly
    db.commit()


def _balance(db, tenant_id):
    db.expire_all()
    bal = db.query(models.AiCreditBalance).filter(models.AiCreditBalance.tenant_id == tenant_id).one()
    return bal.monthly_remaining, bal.extra_remaining


def _set_feature(db, plan_id, value):
    plan = db.query(models.SubscriptionPlan).get(plan_id)
    features = dict(plan.features or {})
    if value is None:
        features.pop("certificados:video_homenaje", None)
    else:
        features["certificados:video_homenaje"] = value
    plan.features = features
    db.commit()


def test_acceso_por_plan(client, auth, db, world):
    # FREE: sin la característica (regla por defecto: solo PRO y ULTRA)
    r = client.get(f"{URL}/config", headers=auth("free"))
    assert r.status_code == 403 and r.json()["detail"]["feature"] == "certificados:video_homenaje"
    assert client.get(f"{URL}/photos", headers=auth("free"), params={"last": 5}).status_code == 403
    assert client.post(f"{URL}/charge", headers=auth("free"), json={"kind": "photos", "pet_ids": [1]}).status_code == 403

    # PRO: incluida
    r = client.get(f"{URL}/config", headers=auth("a"))
    assert r.status_code == 200, r.text
    assert r.json()["costs"] == tv.DEFAULT_COST and r.json()["max_photos"] == 90

    # Apagada a mano en PRO → 403; encendida a mano en FREE → OK
    try:
        _set_feature(db, world["pro_plan_id"], False)
        assert client.get(f"{URL}/config", headers=auth("a")).status_code == 403
        _set_feature(db, world["free_plan_id"], True)
        assert client.get(f"{URL}/config", headers=auth("free")).status_code == 200
    finally:
        _set_feature(db, world["pro_plan_id"], None)
        _set_feature(db, world["free_plan_id"], None)


def test_cobro_mensual_luego_extra_y_reuso(client, auth, db, world):
    h = auth("a")
    tag = uuid.uuid4().hex[:6]
    ids = [_delivered(client, h, tag, f"V{i}") for i in range(3)]
    _set_extra(db, world["tenant_a"], extra=10, monthly=2)

    q = client.post(f"{URL}/quote", headers=h, json={"kind": "photos", "pet_ids": ids}).json()
    assert q["cost"] == 5 and q["enough"] and not q["reused"]

    r = client.post(f"{URL}/charge", headers=h, json={"kind": "photos", "pet_ids": ids, "label": "Últimos 3"})
    assert r.status_code == 200, r.text
    first = r.json()
    assert first["charged"] == 5 and not first["reused"] and first["photos_count"] == 3
    assert _balance(db, world["tenant_a"]) == (0, 7)  # 2 del mes + 3 extra

    # Mismo video dentro de 24 h: no cobra
    again = client.post(f"{URL}/charge", headers=h, json={"kind": "photos", "pet_ids": ids}).json()
    assert again["reused"] and again["charged"] == 0 and again["id"] == first["id"]
    assert _balance(db, world["tenant_a"]) == (0, 7)
    # Otro orden de fotos = otro video
    other = client.post(f"{URL}/charge", headers=h, json={"kind": "photos", "pet_ids": ids[::-1]}).json()
    assert other["charged"] == 5 and _balance(db, world["tenant_a"]) == (0, 2)

    hist = client.get(f"{URL}/history", headers=h).json()["items"]
    assert hist[0]["id"] == other["id"]

    # Sin saldo suficiente
    r = client.post(f"{URL}/charge", headers=h, json={"kind": "photos", "pet_ids": ids[:2]})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "no_ai_credits"
    assert _balance(db, world["tenant_a"]) == (0, 2)


def test_solo_fotos_autorizadas_y_de_su_crematorio(client, auth, db, world):
    h = auth("a")
    tag = uuid.uuid4().hex[:6]
    ok = _delivered(client, h, tag, "Si")
    pend = _delivered(client, h, tag, "Pend", None)
    ajena = _delivered(client, auth("b"), tag, "Ajena")
    _set_extra(db, world["tenant_a"], extra=20)
    for bad in ([ok, pend], [ok, ajena]):
        r = client.post(f"{URL}/charge", headers=h, json={"kind": "photos", "pet_ids": bad})
        assert r.status_code == 400, r.text
    assert _balance(db, world["tenant_a"])[1] == 20
    data = client.get(f"{URL}/photos", headers=h, params={"last": 90}).json()
    got = [p["pet_id"] for p in data["photos"]]
    assert ok in got and pend not in got and ajena not in got
    # Layouts exige plantilla collage
    r = client.post(f"{URL}/charge", headers=h, json={"kind": "layouts", "pet_ids": [ok]})
    assert r.status_code == 400


def test_dos_cobros_simultaneos(client, auth, db, world):
    h = auth("a")
    tag = uuid.uuid4().hex[:6]
    a = _delivered(client, h, tag, "A")
    b = _delivered(client, h, tag, "B")
    _set_extra(db, world["tenant_a"], extra=5)  # alcanza para un solo video
    results = []

    def go(ids):
        results.append(client.post(f"{URL}/charge", headers=h, json={"kind": "photos", "pet_ids": ids}).status_code)

    threads = [threading.Thread(target=go, args=([a],)), threading.Thread(target=go, args=([b],))]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(results) == [200, 409]
    assert _balance(db, world["tenant_a"]) == (0, 0)


def test_superadmin_precio_editable_y_gratis(client, auth, db, world):
    c = auth("creator")
    assert client.get("/api/internal/creator/videos/settings", headers=c).json() == tv.DEFAULT_COST
    rule = {"base": 1, "included": 10, "step": 5, "step_cost": 1}
    assert client.put("/api/internal/creator/videos/settings", headers=auth("a"),
                      json={"photos": rule, "layouts": rule}).status_code in (401, 403)
    assert client.put("/api/internal/creator/videos/settings", headers=c,
                      json={"photos": {**rule, "base": 101}, "layouts": rule}).status_code == 422
    assert client.put("/api/internal/creator/videos/settings", headers=c,
                      json={"photos": {**rule, "step": 0}, "layouts": rule}).status_code == 422
    try:
        new = {"photos": {"base": 7, "included": 20, "step": 10, "step_cost": 3},
               "layouts": {"base": 2, "included": 5, "step": 5, "step_cost": 1}}
        r = client.put("/api/internal/creator/videos/settings", headers=c, json=new)
        assert r.status_code == 200 and r.json() == new
        assert client.get(f"{URL}/config", headers=auth("a")).json()["costs"] == new

        tenants = client.get("/api/internal/creator/videos/tenants", headers=c).json()["items"]
        ids = [t["id"] for t in tenants]
        assert world["tenant_a"] in ids and world["tenant_free"] not in ids

        h = auth("a")
        pet = _delivered(client, h, uuid.uuid4().hex[:6], "Gratis")
        _set_extra(db, world["tenant_a"], extra=0)
        r = client.post(f"/api/internal/creator/videos/tenants/{world['tenant_a']}/charge", headers=c,
                        json={"kind": "photos", "pet_ids": [pet]})
        assert r.status_code == 200, r.text
        assert r.json()["charged"] == 0 and r.json()["by_creator"]
        assert client.post(f"/api/internal/creator/videos/tenants/{world['tenant_free']}/charge", headers=c,
                           json={"kind": "photos", "pet_ids": [pet]}).status_code == 400
        rep = client.get("/api/internal/creator/videos/report", headers=c).json()
        assert rep["totals"]["videos"] >= 1
    finally:
        s = SessionLocal()
        apply_bypass_rls(s)
        s.query(models.SaaSConfig).update({models.SaaSConfig.video_credit_cost: None})
        s.commit()
        s.close()


def test_bajar_de_plan_bloquea_el_cobro(client, auth, db, world):
    h = auth("a")
    pet = _delivered(client, h, uuid.uuid4().hex[:6], "Baja")
    _set_extra(db, world["tenant_a"], extra=20)
    try:
        _set_feature(db, world["pro_plan_id"], False)
        r = client.post(f"{URL}/charge", headers=h, json={"kind": "photos", "pet_ids": [pet]})
        assert r.status_code == 403
        assert _balance(db, world["tenant_a"])[1] == 20
    finally:
        _set_feature(db, world["pro_plan_id"], None)


def test_precio_por_tramos():
    photos = tv.DEFAULT_COST["photos"]
    assert [tv.price(photos, n)["total"] for n in (1, 40, 41, 50, 51, 60, 80, 90)] == [5, 5, 7, 7, 9, 9, 13, 15]
    d = tv.price(photos, 63)
    assert (d["included"], d["extra"], d["blocks"], d["extra_cost"]) == (40, 23, 3, 6)
    layouts = tv.DEFAULT_COST["layouts"]
    assert [tv.price(layouts, n)["total"] for n in (1, 10, 11, 15, 16, 18)] == [3, 3, 4, 4, 5, 5]

    # Formato anterior (número suelto) = precio base con el resto de la regla por defecto.
    assert tv._clean_rule(8, photos) == {**photos, "base": 8}

    # Casillas de la plantilla: diseño tipo Layout (l<N>-…) o columnas × filas.
    class T:
        def __init__(self, layer): self.definition = {"layers": [{"type": "text"}, {"type": "collage", **layer}]}
    assert tv.template_capacity(T({"layout": "l5-top", "cols": 3, "rows": 3})) == 5
    assert tv.template_capacity(T({"cols": 3, "rows": 4})) == 12
    assert tv.template_capacity(None) == 1


def test_aislamiento_entre_crematorios(client, auth, db, world):
    """Las fotos, plantillas exclusivas y cobros de un crematorio nunca llegan a otro,
    tampoco cuando el SuperAdmin crea el video desde su panel."""
    tag = uuid.uuid4().hex[:6]
    foto_a = _delivered(client, auth("a"), tag, "DeA")
    foto_b = _delivered(client, auth("b"), tag, "DeB")

    # Cada crematorio ve solo sus fotos (lado del crematorio y lado del SuperAdmin).
    ver = lambda h, url: [p["pet_id"] for p in client.get(url, headers=h, params={"last": 90}).json()["photos"]]
    vistas_a = ver(auth("a"), f"{URL}/photos")
    assert foto_a in vistas_a and foto_b not in vistas_a
    c = auth("creator")
    admin_a = ver(c, f"/api/internal/creator/videos/tenants/{world['tenant_a']}/photos")
    assert foto_a in admin_a and foto_b not in admin_a

    # El SuperAdmin no puede meter la foto de B en el video de A.
    r = client.post(f"/api/internal/creator/videos/tenants/{world['tenant_a']}/charge", headers=c,
                    json={"kind": "photos", "pet_ids": [foto_a, foto_b]})
    assert r.status_code == 400

    # Plantilla de collage exclusiva de B: A no puede usarla.
    s = SessionLocal()
    apply_bypass_rls(s)
    t = models.ImageTemplate(name=f"Solo B {tag}", tenant_id=world["tenant_b"], kind="collage", is_active=True,
                             supported_ratios=["9:16"], definition={"layers": [{"type": "collage", "cols": 2, "rows": 2}]})
    s.add(t)
    s.commit()
    try:
        _set_extra(db, world["tenant_a"], extra=20)
        r = client.post(f"{URL}/charge", headers=auth("a"),
                        json={"kind": "layouts", "template_id": t.id, "pet_ids": [foto_a]})
        assert r.status_code == 400
        assert _balance(db, world["tenant_a"])[1] == 20  # nada cobrado

        # El historial de A no muestra los videos de B.
        r = client.post(f"{URL}/charge", headers=auth("a"), json={"kind": "photos", "pet_ids": [foto_a]})
        assert r.status_code == 200, r.text
        ids_a = {v["id"] for v in client.get(f"{URL}/history", headers=auth("a")).json()["items"]}
        assert r.json()["id"] in ids_a
        if client.get(f"{URL}/config", headers=auth("b")).status_code == 200:
            ids_b = {v["id"] for v in client.get(f"{URL}/history", headers=auth("b")).json()["items"]}
            assert not ids_a & ids_b
    finally:
        s.delete(s.get(models.ImageTemplate, t.id))
        s.commit()
        s.close()


def test_plantilla_de_video_en_video_de_fotos(client, auth, db, world):
    """El video de fotos acepta una plantilla de video (un solo marco); no una de collage,
    ni una sin marco, ni una exclusiva de otro crematorio. El precio no cambia."""
    tag = uuid.uuid4().hex[:6]
    foto = _delivered(client, auth("a"), tag, "Marco")
    marco = {"type": "photo", "id": "f", "x": 50, "y": 45, "width": 80, "height": 45, "shape": "rounded"}
    s = SessionLocal()
    apply_bypass_rls(s)
    ok = models.ImageTemplate(name=f"Video {tag}", kind="video", is_active=True, supported_ratios=["3:4"],
                              definition={"background": {}, "layers": [marco]})
    sin_marco = models.ImageTemplate(name=f"Sin marco {tag}", kind="video", is_active=True, supported_ratios=["3:4"],
                                     definition={"background": {}, "layers": []})
    de_b = models.ImageTemplate(name=f"Video B {tag}", kind="video", is_active=True, supported_ratios=["3:4"],
                                tenant_id=world["tenant_b"], definition={"background": {}, "layers": [marco]})
    collage = models.ImageTemplate(name=f"Collage {tag}", kind="collage", is_active=True, supported_ratios=["9:16"],
                                   definition={"layers": [{"type": "collage", "cols": 2, "rows": 2}]})
    s.add_all([ok, sin_marco, de_b, collage])
    s.commit()
    try:
        _set_extra(db, world["tenant_a"], extra=50)
        for bad in (sin_marco, de_b, collage):
            r = client.post(f"{URL}/charge", headers=auth("a"),
                            json={"kind": "photos", "template_id": bad.id, "pet_ids": [foto]})
            assert r.status_code == 400, (bad.name, r.text)
        assert _balance(db, world["tenant_a"])[1] == 50
        r = client.post(f"{URL}/charge", headers=auth("a"),
                        json={"kind": "photos", "template_id": ok.id, "pet_ids": [foto]})
        assert r.status_code == 200, r.text
        assert r.json()["credits"] == tv.video_price(db, "photos", ok.id, 1)["total"]
        # Lista de plantillas del crematorio: las de video aparecen con kind=video.
        ids = [t["id"] for t in client.get("/api/internal/image-templates", headers=auth("a"),
                                           params={"kind": "video", "page_size": 60}).json()["items"]]
        assert ok.id in ids and de_b.id not in ids and collage.id not in ids
    finally:
        for t in (ok, sin_marco, de_b, collage):
            s.delete(s.get(models.ImageTemplate, t.id))
        s.commit()
        s.close()
