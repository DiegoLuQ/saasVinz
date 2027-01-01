"""Mascotas de una misma familia en el Jardín Vinzer y en sus memoriales (docs/JARDIN_FAMILIA.md)."""
import io
import json
from datetime import datetime, timedelta

import pytest
from starlette.datastructures import UploadFile

from app import models
from app.api.internal.memorials import models as mem
from app.services import garden, memorial_contracts, memorial_plans, memorial_signup
from app.core.config import settings
from tests.test_garden import G, _ids, _url, care, on, shown  # noqa: F401
from tests.test_memorial_contracts import _add_pet, slots  # noqa: F401
from tests.test_memorial_phase2 import _vinzer_memorial
from tests.test_memorial_signup import _data, _photo


@pytest.fixture(autouse=True)
def direct(monkeypatch, db, world):
    """Los memoriales que vende Vinzer viven en su propio tenant (aquí, el B): jardín «general»."""
    slug = db.query(models.Tenant.slug).filter(models.Tenant.id == world["tenant_b"]).scalar()
    monkeypatch.setattr(memorial_signup, "MEMORIAL_TENANT_SLUG", slug)


@pytest.fixture
def family(client, world, auth, db, on, slots, sent_emails):  # noqa: F811
    """family("infinito", "Luna", "Toby") → (memoriales, cabecera con el PIN), todas a la vista en el jardín."""
    slots(0)

    def make(plan, first, *others):
        m, pin = _vinzer_memorial(client, auth, db, plan=plan, pet=first)
        ids = [str(m.id_recuerdo)]
        for name in others:
            r = _add_pet(client, m, pin, name, garden=True)
            assert r.status_code == 200, r.text
            ids.append(r.json()["uuid"])
        pets = [db.query(mem.Memorial).filter(mem.Memorial.id_recuerdo == i).one() for i in ids]
        assert client.put(_url(m), headers={"access-key": pin}, json={"authorized": True}).status_code == 200
        return pets, {"access-key": pin}
    return make


def _save(client, m, pin, **body):
    return client.put(f"/api/internal/memorials/{m.id_recuerdo}/manage/pets", headers=pin, json=body)


def _families(client, pets):
    """`family` de cada una, igual en la lista y en la ficha."""
    listed = _ids(client)
    out = []
    for m in pets:
        row = listed.get(str(m.id_recuerdo))
        card = client.get(f"/api/public/garden/memorials/{m.id_recuerdo}", headers=G)
        assert (row is None) == (card.status_code == 404)
        if row is not None:
            assert row["family"] == card.json()["family"]
        out.append(row and row["family"])
    return out


def _public(client, m):
    r = client.get(f"/api/internal/memorials/{m.id_recuerdo}")
    assert r.status_code == 200, r.text
    return r


def test_familia_con_nombre_en_infinito(client, db, on, family):  # noqa: F811
    pets, pin = family("infinito", "Luna", "Toby", "Mila")
    a, b, c = pets
    ids = [str(m.id_recuerdo) for m in pets]
    # guardado desde una compañera: va al principal. Sin enlazar, nadie lo sabe
    n = len(on)
    r = _save(client, b, pin, family_name="  Familia   <b>Gómez</b> ")
    assert r.status_code == 200 and r.json() == {"show_group": False, "family_name": "Gómez", "family_name_public": None, "family_searchable": True, "family_garden_url": None}
    assert len(on) == n + 1
    db.expire_all()
    assert a.diseno["nombre_familia"] == "Gómez" and "nombre_familia" not in b.diseno
    assert _families(client, pets) == [None, None, None]
    for m in pets:
        r = _public(client, m)
        assert "nombre_familia" not in r.text and "Gómez" not in r.text and r.json()["family_name"] is None

    n = len(on)
    r = _save(client, c, pin, show_group=True).json()
    assert r["show_group"] and r["family_name"] == "Gómez"
    assert len(on) == n + 1
    code = memorial_contracts.family_code(db.get(mem.Memorial, a.id, populate_existing=True))
    assert _families(client, pets) == [{"name": "Familia Gómez", "members": ids, "claro": code}] * 3
    owner = db.query(models.Customer).filter(models.Customer.id == a.pet.customer_id).one().name
    assert "Gómez" not in owner
    for m in pets:
        r = _public(client, m)
        assert r.json()["family_name"] == "Familia Gómez" and len(r.json()["companions"]) == 2
        assert "nombre_familia" not in r.text and owner not in r.text
    contract = client.get(f"/api/internal/memorials/{c.id_recuerdo}/manage", headers=pin).json()["contract"]
    assert contract["family_name"] == "Gómez" and contract["show_group"]

    # el resto del diseño no puede cambiarlos
    for m in (a, b):
        r = client.patch(f"/api/internal/memorials/{m.id_recuerdo}/manage", headers=pin,
                         json={"diseno": {"nombre_familia": "Otro", "mostrar_companeros": False}})
        assert r.status_code == 200
    db.expire_all()
    assert a.diseno["nombre_familia"] == "Gómez" and "nombre_familia" not in b.diseno
    assert _families(client, pets)[0]["name"] == "Familia Gómez"

    # vencido o con otro plan conserva todo
    a.valid_until = datetime.now() - timedelta(days=200)
    memorial_contracts.sync_group(db, a)
    db.commit()
    assert _families(client, pets) == [{"name": "Familia Gómez", "members": ids, "claro": code}] * 3
    memorial_plans.assign(a, memorial_plans.get_vinzer_plan(db, "eterno"), start_period=True)
    memorial_contracts.sync_group(db, a)
    db.commit()
    assert {f["name"] for f in _families(client, pets)} == {"Familia Gómez"}
    assert _public(client, b).json()["family_name"] == "Familia Gómez"


def test_solo_se_nombra_a_las_que_se_ven(client, db, on, family):  # noqa: F811
    pets, pin = family("infinito", "Uno", "Dos", "Tres")
    a, b, c = pets
    A, B, C = (str(m.id_recuerdo) for m in pets)
    _save(client, a, pin, show_group=True, family_name="Soto")
    client.put(_url(c), headers=pin, json={"authorized": False})
    db.expire_all()
    code = a.diseno["codigo_familia"]
    assert _families(client, pets) == [{"name": "Familia Soto", "members": [A, B], "claro": code}] * 2 + [None]
    client.put(_url(c), headers=pin, json={"authorized": True})
    # el principal es privado: las otras siguen juntas, con el nombre y sin mencionarlo
    assert client.patch(f"/api/internal/memorials/{A}/manage", headers=pin, json={"es_privado": True}).status_code == 200
    assert _families(client, pets) == [None] + [{"name": "Familia Soto", "members": [B, C], "claro": code}] * 2
    assert A not in client.get("/api/public/garden", headers=G).text
    r = _public(client, b).json()
    assert r["family_name"] == "Familia Soto" and [x["name"] for x in r["companions"]] == ["Tres"]
    # queda una sola a la vista: el enlace del claro lleva a ella, sin nombre
    client.put(_url(c), headers=pin, json={"authorized": False})
    assert _families(client, pets) == [None, {"name": None, "members": [B], "claro": code}, None]


def test_una_sola_a_la_vista_lleva_el_nombre_confirmado(client, db, on, family):  # noqa: F811
    for plan in ("recuerdo", "eterno", "infinito"):
        (m,), pin = family(plan, f"Sola{plan}")
        one = {"name": "Familia Rojas", "members": [str(m.id_recuerdo)], "claro": None}
        assert _families(client, [m]) == [None]
        # escrito sin el aviso nuevo (antes, o con la página abierta desde antes): se pregunta y no se muestra
        r = _save(client, m, pin, family_name="Rojas").json()
        assert r["family_name_public"] is None and _families(client, [m]) == [None]
        n = len(on)
        assert _save(client, m, pin, family_name_public=True).json()["family_name_public"] is True
        assert len(on) == n + 1 and _families(client, [m]) == [one]
        r = _public(client, m)  # en la página del memorial sigue igual: solo con mascotas enlazadas
        assert "Rojas" not in r.text and "nombre_familia" not in r.text
        assert _save(client, m, pin, family_name_public=False).json()["family_name_public"] is False
        assert _families(client, [m]) == [None] and _info(client, m, pin)["family_name"] == "Rojas"
        _save(client, m, pin, family_name_public=True)
        # otro nombre sin el aviso vuelve a quedar por confirmar; sin nombre no hay nada que confirmar
        assert _save(client, m, pin, family_name="Lagos").json()["family_name_public"] is None
        assert _families(client, [m]) == [None]
        assert _save(client, m, pin, family_name="Rojas", family_name_public=True).status_code == 200
        assert _families(client, [m]) == [one]
        r = client.patch(f"/api/internal/memorials/{m.id_recuerdo}/manage", headers=pin, json={"diseno": {"nombre_familia_publico": False}})
        assert r.status_code == 200 and _families(client, [m]) == [one]
        assert _save(client, m, pin, family_name="", family_name_public=True).json()["family_name_public"] is None
        assert _families(client, [m]) == [None]


def test_nombre_confirmado_con_varias_mascotas(client, db, on, family):  # noqa: F811
    pets, pin = family("infinito", "Moraluna", "Moratoby")
    a, b = pets
    A, B = (str(m.id_recuerdo) for m in pets)
    _save(client, a, pin, family_name="Mora", family_name_public=True)
    assert _families(client, pets) == [None, None]  # dos a la vista sin enlazar: nadie sabe que son familia
    client.put(_url(a), headers=pin, json={"authorized": False})
    assert _families(client, pets) == [None, {"name": "Familia Mora", "members": [B], "claro": None}]
    _save(client, a, pin, show_group=True)
    code = _code(db, a)
    assert code and _families(client, pets) == [None, {"name": "Familia Mora", "members": [B], "claro": code}]
    client.put(_url(a), headers=pin, json={"authorized": True})
    assert _families(client, pets) == [{"name": "Familia Mora", "members": [A, B], "claro": code}] * 2
    _save(client, b, pin, family_name_public=False)  # lo rechazó: siguen juntas, sin nombre
    assert _families(client, pets) == [{"name": None, "members": [A, B], "claro": code}] * 2


def test_nombre_opcional_y_reglas_del_texto(client, db, on, family):  # noqa: F811
    pets, pin = family("eterno", "Sol", "Mar")
    assert _save(client, pets[0], pin, show_group=True, family_name="").status_code == 200
    ids = [str(m.id_recuerdo) for m in pets]
    assert _families(client, pets) == [{"name": None, "members": ids, "claro": None}] * 2
    _save(client, pets[0], pin, family_name="Familia Pérez & Mendoza")
    assert _families(client, pets) == [{"name": "Familia Pérez & Mendoza", "members": ids, "claro": None}] * 2

    clean = memorial_contracts.clean_family_name
    assert clean("familia FAMILIA Pérez\nSoto") == "Pérez Soto" and clean("Familia") == clean(None) == ""
    assert clean("Familia - Gómez & Pérez") == "Gómez & Pérez" and clean("Familia: Chávez") == "Chávez"
    assert clean("Familiares de Toby") == "Familiares de Toby" and clean("Fam\u202eilia\u200b") == ""
    assert len(clean("Familia " + "x" * 40)) == 40
    (one,), pin = family("infinito", "Largo")
    assert _save(client, one, pin, family_name="x" * 41).status_code == 400
    assert _save(client, one, pin, family_name="Díaz").json()["family_name"] == "Díaz"
    assert _save(client, one, pin).json()["family_name"] == "Díaz"  # solo cambia lo que viene
    assert _save(client, one, pin, family_name=" ").json()["family_name"] == ""
    assert client.put(f"/api/internal/memorials/{one.id_recuerdo}/manage/pets", json={"family_name": "X"}).status_code == 401


def test_en_jardines_distintos_y_al_borrar(client, auth, db, on, shown, family):  # noqa: F811
    """Una en el jardín de un crematorio y otra en Angelitos; al borrar la principal, las demás siguen juntas."""
    a, pin, _ = shown("Decrematorio")
    memorial_plans.assign(a, memorial_plans.get_vinzer_plan(db, "infinito"), start_period=True)
    db.commit()
    key = pin["access-key"]
    n = len(on)
    b = _add_pet(client, a, key, "Segunda", garden=True, show_group=True)
    c = _add_pet(client, a, key, "Tercera", garden=True)
    assert b.status_code == c.status_code == 200 and len(on) > n
    _save(client, a, pin, family_name="Vera")
    pets = [a, *(db.query(mem.Memorial).filter(mem.Memorial.id_recuerdo == x.json()["uuid"]).one() for x in (b, c))]
    ids = [str(m.id_recuerdo) for m in pets]
    db.expire_all()
    code = a.diseno["codigo_familia"]
    assert _families(client, pets) == [{"name": "Familia Vera", "members": ids, "claro": code}] * 3
    assert len({_ids(client)[i]["plot"]["space_id"] for i in ids}) == 2

    # borrar a la mascota principal desde el crematorio
    n = len(on)
    r = client.delete(f"/api/internal/pets/{a.id_mascota}", headers=auth("a"))
    assert r.status_code == 200, r.text
    assert len(on) == n + 1
    db.expire_all()
    assert _families(client, pets[1:]) == [{"name": "Familia Vera", "members": ids[1:], "claro": code}] * 2


def test_borrar_y_cambiar_de_plan_avisan(client, auth, db, on, family):  # noqa: F811
    pets, pin = family("infinito", "Queda", "Seva")
    _save(client, pets[0], pin, show_group=True)
    client.put(_url(pets[0]), headers=pin, json={"authorized": False})  # solo la otra está en el jardín
    h = auth("creator")
    n = len(on)
    assert client.patch(f"/api/internal/creator/memorials/{pets[0].id}", json={"plan": "eterno"}, headers=h).status_code == 200
    assert len(on) == n + 1
    r = client.post("/api/internal/creator/memorials/bulk-delete", json={"ids": [pets[1].id]}, headers=h)
    assert r.status_code == 200 and len(r.json()["deleted"]) == 1 and len(on) == n + 2


def test_nombre_al_crear_el_memorial(client, world, auth, db, on, sent_emails):  # noqa: F811
    def make(pet, plan, value, **more):
        r = client.post("/api/public/memorial-signup", files=[_photo()], data={"data": _data(pet, plan=plan, garden_family=value, design={"scenario": "normal"}, **more)})
        return r, db.query(mem.Memorial).filter(mem.Memorial.id_recuerdo == r.json()["id_recuerdo"]).one() if r.status_code == 200 else None
    r, m = make("Infi", "infinito", "Familia Lagos")
    assert m.diseno["nombre_familia"] == "Lagos" and not m.diseno.get("mostrar_companeros")
    assert m.pet.customer.name != "Lagos"
    r, _ = make("Infilargo", "infinito", "x" * 41)
    assert r.status_code == 400
    # en cualquier plan
    f = _photo()[1]
    out = memorial_signup.validate(db, json.loads(_data("Reco", garden_family="Lagos")),
                                   [UploadFile(io.BytesIO(f[1]), filename=f[0])])
    assert out["diseno"]["nombre_familia"] == "Lagos"
    r, m = make("Gratisfam", "gratis", "Pérez & Mendoza")
    assert r.status_code == 200, r.text
    assert m.diseno["nombre_familia"] == "Pérez & Mendoza"
    assert "Mendoza" not in _public(client, m).text  # sola: guardado, no publicado
    assert "nombre_familia_publico" not in m.diseno
    r, m = make("Gratisjardin", "gratis", "Pérez & Mendoza", garden=True, garden_family_public=True)
    assert _families(client, [m]) == [{"name": "Familia Pérez & Mendoza", "members": [str(m.id_recuerdo)], "claro": None}]
    # si lo escribe Vinzer desde su panel, lo confirma la familia
    r = client.post("/api/internal/creator/memorials/new", headers=auth("creator"), files=[_photo()],
                    data={"data": _data("Delpanel", plan="infinito", garden_family="Vega", garden_family_public=True), "activate": "true"})
    assert r.status_code == 200, r.text
    m = db.query(mem.Memorial).filter(mem.Memorial.id_recuerdo == r.json()["id_recuerdo"]).one()
    assert m.diseno["nombre_familia"] == "Vega" and "nombre_familia_publico" not in m.diseno


def test_la_lista_no_consulta_por_mascota(client, db, on, family):  # noqa: F811
    from sqlalchemy import event
    groups = [family("infinito", f"P{i}", f"H{i}", f"M{i}") for i in range(2)]
    for pets, pin in groups:
        _save(client, pets[0], pin, show_group=True, family_name="Una")
        client.put(_url(pets[0]), headers=pin, json={"authorized": False})  # los principales no se ven
    rows = [(m, None) for pets, _ in groups for m in pets[1:]]
    db.expire_all()
    [(m.id, m.principal_id, m.id_recuerdo) for m, _ in rows]
    seen = []
    hook = lambda *a: seen.append(a[2])  # noqa: E731
    event.listen(db.get_bind(), "before_cursor_execute", hook)
    try:
        out = garden._families(db, rows)
    finally:
        event.remove(db.get_bind(), "before_cursor_execute", hook)
    assert len(out) == 4 and len(seen) == 1


def test_otra_mascota_subiendo_de_plan(client, db, on, family):  # noqa: F811
    """Tope por plan 1 / 2 / 3: sin espacio se ofrece el plan siguiente, pagando la diferencia."""
    def info(m, pin):
        return client.get(f"/api/internal/memorials/{m.id_recuerdo}/manage", headers=pin).json()["contract"]
    (one,), pin = family("recuerdo", "Solita")
    c = info(one, pin)
    assert (c["max_pets"], c["can_add_pet"]) == (1, False)
    assert c["next_pet"] == {"plan": "eterno", "name": c["next_pet"]["name"], "max_pets": 2, "currency": "CLP",
                             "amount": c["offers"]["eterno"]["amount"]}
    assert c["next_pet"]["amount"] == 47990 - 28990
    (one,), pin = family("eterno", "Conespacio")
    assert info(one, pin)["next_pet"] is None and info(one, pin)["can_add_pet"]
    pets, pin = family("eterno", "Par", "Dupla")
    c = info(pets[1], pin)
    assert (c["next_pet"]["plan"], c["next_pet"]["max_pets"]) == ("infinito", 3)
    pets, pin = family("infinito", "Trio", "Trino", "Tris")
    c = info(pets[0], pin)
    assert (c["max_pets"], c["can_add_pet"], c["next_pet"]) == (3, False, None)


# ------------------------------------------------- claro familiar (docs/JARDIN_CLARO_FAMILIAR.md)
def _code(db, m):
    db.expire_all()
    return (m.diseno or {}).get("codigo_familia")


def _info(client, m, pin):
    return client.get(f"/api/internal/memorials/{m.id_recuerdo}/manage", headers=pin).json()["contract"]


def _plots(db):
    return sorted((p.id_recuerdo, p.garden_key, p.plot) for p in db.query(mem.GardenPlace).all())


def test_claro_un_codigo_para_siempre(client, db, on, family):  # noqa: F811
    pets, pin = family("infinito", "Lunaclaro", "Tobyclaro", "Milaclaro")
    a = pets[0]
    plots, n = _plots(db), len(on)
    assert _code(db, a) is None and _info(client, a, pin)["family_garden_url"] is None
    r = _save(client, pets[1], pin, show_group=True).json()
    code = _code(db, a)
    assert len(code) == 10 and code.isalnum() and code == code.lower() and code.isascii()
    url = f"{settings.GARDEN_URL.rstrip('/')}/familia/{code}"
    assert r["family_garden_url"] == url and len(on) == n + 1
    assert [f["claro"] for f in _families(client, pets)] == [code] * 3
    assert _info(client, pets[2], pin)["family_garden_url"] == url
    # desenlazar lo cierra; volver a enlazar usa el mismo
    assert _save(client, a, pin, show_group=False).json()["family_garden_url"] is None
    assert _families(client, pets) == [None] * 3 and _code(db, a) == code
    _save(client, a, pin, show_group=True)
    assert [f["claro"] for f in _families(client, pets)] == [code] * 3
    # nadie lo fija ni lo lee desde fuera
    for m in pets:
        r = client.patch(f"/api/internal/memorials/{m.id_recuerdo}/manage", headers=pin, json={"diseno": {"codigo_familia": "otrocodigo"}})
        assert r.status_code == 200
        assert code not in _public(client, m).text and "codigo_familia" not in _public(client, m).text
    assert _code(db, a) == code and not any("codigo_familia" in (m.diseno or {}) for m in pets[1:])
    # vencido y con un plan menor lo conserva, y el nombre se sigue pudiendo buscar
    a.valid_until = datetime.now() - timedelta(days=400)
    memorial_plans.assign(a, memorial_plans.get_vinzer_plan(db, "eterno"), start_period=False)
    memorial_contracts.sync_group(db, a)
    db.commit()
    assert [f["claro"] for f in _families(client, pets)] == [code] * 3
    assert _info(client, a, pin)["family_searchable"]
    assert _plots(db) == plots


def test_claro_se_abre_al_subir_de_plan_o_agregar(client, auth, db, on, family):  # noqa: F811
    pets, pin = family("eterno", "Solclaro", "Marclaro")
    a = pets[0]
    _save(client, a, pin, show_group=True)
    assert [f["claro"] for f in _families(client, pets)] == [None, None] and not _info(client, a, pin)["family_searchable"]
    h = auth("creator")
    r = client.patch(f"/api/internal/creator/memorials/{a.id}", headers=h, json={"plan": "infinito", "diseno": {"codigo_familia": "delpanel00"}})
    assert r.status_code == 200, r.text
    code = _code(db, a)
    assert code and code != "delpanel00"
    assert [f["claro"] for f in _families(client, pets)] == [code] * 2
    # enlazada desde antes, sola: se abre al agregar a la segunda
    (one,), pin = family("infinito", "Primera")
    _save(client, one, pin, show_group=True)
    assert _code(db, one) is None and _families(client, [one]) == [None]
    assert _add_pet(client, one, pin["access-key"], "Segunda", garden=True).status_code == 200
    assert _code(db, one)


def test_claro_de_familias_ya_enlazadas(client, db, on, family):  # noqa: F811
    """Las enlazadas antes del claro lo reciben al abrir la gestión, desde cualquiera de sus mascotas."""
    pets, pin = family("infinito", "Ante", "Rior")
    _save(client, pets[0], pin, show_group=True)
    db.expire_all()
    pets[0].diseno = {k: v for k, v in pets[0].diseno.items() if k != "codigo_familia"}
    db.commit()
    assert [f["claro"] for f in _families(client, pets)] == [None, None] and _code(db, pets[0]) is None
    n = len(on)
    url = _info(client, pets[1], pin)["family_garden_url"]
    assert url.endswith(f"/familia/{_code(db, pets[0])}") and len(on) == n + 1
    assert _info(client, pets[1], pin)["family_garden_url"] == url and len(on) == n + 1


def test_claro_en_la_venta_solo_con_el_jardin_publicado(client, db, on, family, monkeypatch):  # noqa: F811
    from app.services.memorial_notifications import build_memorial_urls, memorial_link_cards

    def plans():
        return {p["key"]: p["features"]["family_garden"] for p in client.get("/api/public/memorial-plans").json()}
    assert plans() == {"recuerdo": False, "eterno": False, "infinito": True}

    def email(m):
        return str(memorial_link_cards(db, m, build_memorial_urls(m, m.tenant)))
    (one,), pin = family("infinito", "Venta")
    assert "Se abre cuando agregas a la segunda" in email(one)
    (other,), _ = family("eterno", "Otra")
    assert "claro" not in email(other)
    monkeypatch.setattr(settings, "GARDEN_KEY", "")
    assert not any(plans().values())
