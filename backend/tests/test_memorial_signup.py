"""Memoriales vendidos por Vinzer: formulario público (pendiente de pago), enlace de invitación
de un solo uso, creación desde Admin y activación (correo con enlace + PIN solo al activar)."""
import io
import json
import uuid

from PIL import Image

from app.api.internal.memorials import models as mem_models

EMAIL = f"familia-{uuid.uuid4().hex[:8]}@vinzer-pruebas.cl"


def _photo(name="foto.png"):
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), (200, 120, 90)).save(buf, "PNG")
    return ("photos", (name, buf.getvalue(), "image/png"))


def _data(pet="Toby", **over):
    d = {
        "family": {"name": "Familia Pérez", "email": EMAIL, "phone": "+56922222222"},
        "pet": {"name": pet, "species": "Perro", "birth_date": "2015-01-02", "death_date": "2026-10-01"},
        "message": "Siempre contigo",
        "plan": "recuerdo",
        "design": {"scenario": "altar", "theme": "oscuro", "effect": "estrellas"},
    }
    d.update(over)
    return json.dumps(d)


def test_opciones_lista_los_planes_de_vinzer(client, world):
    r = client.get("/api/public/memorial-signup")
    assert r.status_code == 200, r.text
    body = r.json()
    assert [p["key"] for p in body["plans"]] == ["gratis", "recuerdo", "eterno", "infinito"]
    # El gratis es el plan Partner; no se ofrece en la portada ni como mejora
    free = body["plans"][0]
    assert free["price"] == 0 and free["features"]["scenarios"] == ["normal"] and free["max_images"] == 3
    assert [p["key"] for p in client.get("/api/public/memorial-plans").json()] == ["recuerdo", "eterno", "infinito"]
    assert body["max_photos"] == 3 and body["invite"] is None


def test_formulario_publico_crea_pendiente_y_avisa(client, world, db, sent_emails):
    r = client.post("/api/public/memorial-signup", data={"data": _data()}, files=[_photo(), _photo("b.png")])
    assert r.status_code == 200, r.text
    # reenviar el mismo formulario no duplica el memorial
    dup = client.post("/api/public/memorial-signup", data={"data": _data()}, files=[_photo()])
    assert dup.status_code == 409, dup.text
    out = r.json()
    assert out["status"] == "pending" and len(out["pin"]) == 6 and out["short_code"]
    m = db.query(mem_models.Memorial).filter(mem_models.Memorial.id_recuerdo == out["id_recuerdo"]).first()
    assert m.status == mem_models.MemorialStatus.pending and m.plan == "recuerdo" and m.plan_price == 28990 and m.plan_billing == "biennial"
    assert len(m.lista_imagenes) == 2
    assert m.pet.customer.phone == "922222222"  # sin el +56
    assert m.diseno["tipo_diseno"] == "altar" and m.diseno["origen"] == "web"
    # familia («Recibimos…» con PIN) + SuperAdmin; aún no el de bienvenida
    subjects = [e["subject"] if isinstance(e, dict) else getattr(e, "subject", "") for e in sent_emails]
    assert any("Recibimos" in s for s in subjects), subjects
    assert any("por cobrar" in s for s in subjects), subjects


def test_validaciones(client, world):
    assert client.post("/api/public/memorial-signup", data={"data": _data()}).status_code == 400  # sin fotos
    r = client.post("/api/public/memorial-signup", data={"data": _data(plan="ultra")}, files=[_photo()])
    assert r.status_code == 400
    many = [_photo(f"{i}.png") for i in range(4)]
    assert client.post("/api/public/memorial-signup", data={"data": _data()}, files=many).status_code == 400


def test_invitacion_un_solo_uso_y_activacion(client, world, auth, db, sent_emails):
    h = auth("creator")
    inv = client.post("/api/internal/creator/memorials/invites", json={"plan": "infinito", "note": "Familia Soto"}, headers=h)
    assert inv.status_code == 200, inv.text
    token = inv.json()["url"].split("i=")[1]
    assert client.get(f"/api/public/memorial-signup?invite={token}").json()["invite"] == {"plan": "infinito"}

    r = client.post("/api/public/memorial-signup", data={"data": _data("Luna", plan="infinito"), "invite": token}, files=[_photo()])
    assert r.status_code == 200, r.text
    again = client.post("/api/public/memorial-signup", data={"data": _data("Otro"), "invite": token}, files=[_photo()])
    assert again.status_code == 410
    listed = client.get("/api/internal/creator/memorials/invites", headers=h).json()
    assert next(i for i in listed if i["id"] == inv.json()["id"])["status"] == "usado"

    m = db.query(mem_models.Memorial).filter(mem_models.Memorial.id_recuerdo == r.json()["id_recuerdo"]).first()
    assert m.diseno["origen"] == "invitacion"
    sent_emails.clear()
    p = client.patch(f"/api/internal/creator/memorials/{m.id}", json={"status": "active"}, headers=h)
    assert p.status_code == 200, p.text
    db.expire_all()
    m = db.get(mem_models.Memorial, m.id)
    assert m.status == mem_models.MemorialStatus.active and m.valid_until  # 2 años
    assert len(sent_emails) == 1  # bienvenida con enlace + PIN


def test_admin_crea_activo_y_solo_creator(client, world, auth, db):
    r = client.post("/api/internal/creator/memorials/new", data={"data": _data("Max", plan="eterno"), "activate": "true"},
                    files=[_photo()], headers=auth("creator"))
    assert r.status_code == 200, r.text
    m = db.query(mem_models.Memorial).filter(mem_models.Memorial.id_recuerdo == r.json()["id_recuerdo"]).first()
    assert m.status == mem_models.MemorialStatus.active and m.valid_until  # 2 años
    assert m.diseno["origen"] == "admin"
    assert client.post("/api/internal/creator/memorials/new", data={"data": _data()}, files=[_photo()],
                       headers=auth("a")).status_code in (401, 403)
    assert client.post("/api/internal/creator/memorials/invites", json={}, headers=auth("a")).status_code in (401, 403)


def test_memorial_gratis_se_publica_al_instante(client, world, db, sent_emails):
    url = "/api/public/memorial-signup"
    design = {"scenario": "normal", "theme": "claro", "effect": "estrellas"}
    # Solo el diseño estándar, como Partner
    r = client.post(url, data={"data": _data("Copito", plan="gratis")}, files=[_photo()])
    assert r.status_code == 400 and "diseño" in r.json()["detail"]
    r = client.post(url, data={"data": _data("Copito", plan="gratis", design=design)}, files=[_photo()])
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "active" and out["url"].endswith(out["short_code"])
    m = db.query(mem_models.Memorial).filter(mem_models.Memorial.id_recuerdo == out["id_recuerdo"]).one()
    assert m.status == mem_models.MemorialStatus.active and m.valid_until is None
    assert m.plan == "partner" and not m.plan_price and m.memorial_plan.kind == "partner"
    page = client.get(f"/api/internal/memorials/{out['id_recuerdo']}")
    assert page.status_code == 200 and page.json()["is_vinzer_plan"] is False
    manage = client.get(f"/api/internal/memorials/{out['id_recuerdo']}/manage", headers={"access-key": out["pin"]}).json()
    assert manage["is_from_crematorium"] is False and manage["plan_features"]["max_images"] == 3
    # Un solo correo: el de la familia con su PIN; nada «por cobrar»
    assert len(sent_emails) == 1
    mail = sent_emails[0]
    assert mail.from_name == "Vinzer Memorial" and "Copito" in mail.subject
    assert out["pin"] in mail.body and "Siempre contigo" in mail.body and "wa.me/?text=" in mail.body


def test_campos_protegidos(client, world):
    def detail(photo=None, **over):
        payload = json.dumps({**json.loads(_data()), **over})
        r = client.post("/api/public/memorial-signup", data={"data": payload}, files=[photo or _photo()])
        assert r.status_code == 400, r.text
        return r.json()["detail"]
    pet = {"name": "Toby", "species": "Perro"}
    family = {"name": "Ana", "email": "ana@vinzer-pruebas.cl", "phone": ""}
    assert "50" in detail(pet={**pet, "name": "a" * 51})
    assert "letras" in detail(pet={**pet, "name": "Toby; DROP"})
    assert "Falta" in detail(pet={**pet, "name": ["x"]})
    assert "Falta" in detail(pet="x")
    assert "40" in detail(pet={**pet, "species": "a" * 41})
    assert "500" in detail(message="a" * 501)
    assert "50" in detail(family={**family, "name": "a" * 51})
    assert "Correo" in detail(family={**family, "email": "ana@correo"})
    assert "WhatsApp" in detail(family={**family, "phone": "llámame"})
    assert "WhatsApp" in detail(family={**family, "phone": "123"})
    assert "WhatsApp" in detail(family={**family, "phone": "12345678901"})
    assert "futura" in detail(pet={**pet, "death_date": "2999-01-01"})
    # Un archivo que dice ser imagen y no lo es
    assert "JPG" in detail(photo=("photos", ("a.png", b"<script>alert(1)</script>", "image/png")))


def test_nombres_y_especies_validos():
    from app.services.memorial_signup import EMAIL_RE, NAME_RE
    for ok in ("Ñandú", "D'Artagnan", "Señor Bigotes (Bigo)", "Kira-Luna", "Rex 2", "Erizo de tierra", "Zoë"):
        assert NAME_RE.match(ok), ok
    for bad in ("<b>", "123", " ", "a@b", "x_y", "🐶"):
        assert not NAME_RE.match(bad), bad
    assert EMAIL_RE.match("ana.perez+1@correo.com.ar") and not EMAIL_RE.match("a b@c.cl")


def test_ubicacion_y_como_nos_conocio_solo_para_vinzer(client, world, auth, db, sent_emails):
    def create(pet, place, **over):
        family = {"name": "Familia Ubicada", "email": "ubicada@example.com", "phone": "", **place}
        return client.post("/api/public/memorial-signup", files=[_photo()], data={"data": _data(pet, family=family, **over)})
    r = create("Ubicado", {"country": "Chile", "region": "Tarapacá", "city": "Alto Hospicio"}, heard_from="tiktok")
    assert r.status_code == 200, r.text
    uid = r.json()["id_recuerdo"]
    m = db.query(mem_models.Memorial).filter(mem_models.Memorial.id_recuerdo == uid).one()
    c = m.pet.customer
    assert (c.country, c.region, c.city, m.heard_from) == ("Chile", "Tarapacá", "Alto Hospicio", "tiktok")
    assert "Alto Hospicio" in str(sent_emails[-1]) and "TikTok" in str(sent_emails[-1])
    rows = client.get("/api/internal/creator/memorials?search=hospicio", headers=auth("creator")).json()["items"]
    assert [(x["id_recuerdo"], x["customer_location"], x["heard_from"]) for x in rows] == [(uid, "Alto Hospicio, Tarapacá", "TikTok")]
    # nunca sale en la página pública
    m.status = mem_models.MemorialStatus.active
    db.commit()
    public = client.get(f"/api/internal/memorials/{uid}")
    assert public.status_code == 200 and not any(x in public.text.lower() for x in ("hospicio", "tiktok", "heard_from"))

    # todo es opcional; una familia ya conocida conserva su ubicación; lo desconocido se ignora y lo inválido avisa
    r = create("Ubicadodos", {"country": "Perú", "city": "Lima"}, heard_from="inventado")
    assert r.status_code == 200, r.text
    m2 = db.query(mem_models.Memorial).filter(mem_models.Memorial.id_recuerdo == r.json()["id_recuerdo"]).one()
    db.refresh(c)
    assert m2.pet.customer_id == c.id and c.city == "Alto Hospicio" and m2.heard_from is None
    assert create("Sinubicacion", {}).status_code == 200
    assert create("Malo", {"city": "1234"}).status_code == 400
    assert create("Largoubi", {"city": "x" * 81}).status_code == 400
