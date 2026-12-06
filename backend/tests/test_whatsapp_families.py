"""WhatsApp familias con Moon (services/whatsapp_families.py): clics, «No, gracias», embudo
del crematorio y resumen del SuperAdmin. EvoAPI se simula."""
import uuid

import pytest

from app import models
from app.services import whatsapp_activation as wa, whatsapp_families as wf
from tests.test_whatsapp_activation import FAMILY, _inbound, evo, setup  # noqa: F401 (fixtures)

TENANT_URL = "/api/internal/operations/whatsapp-families"


@pytest.fixture
def plan_on(monkeypatch):
    monkeypatch.setattr(wf, "tenant_allows", lambda t: True)


def _code(db, setup):
    return wa.offer(db, setup["tenant"], setup["sub"])["code"]


def test_clic_de_pantalla_y_no_gracias(client, db, setup):
    t, sub = setup["tenant"], setup["sub"]
    code = _code(db, setup)
    assert client.post(f"/api/public/moon/{t.slug}/{code}/click", json={"source": "screen"}).status_code == 204
    db.refresh(sub)
    assert sub.wa_state["clicks"] == {"screen": 1} and sub.wa_state["first_click_source"] == "screen"
    assert client.post(f"/api/public/moon/{t.slug}/{code}/decline").status_code == 204
    db.refresh(sub)
    assert sub.wa_state["declined_at"]
    # Dijo «No, gracias»: el correo ya no le recuerda a Moon
    assert wa.email_card(db, t, submission=sub) is None
    # Código de otro crematorio / inventado: 204 igual, sin tocar nada
    assert client.post(f"/api/public/moon/otro-slug/{code}/decline").status_code == 204
    assert client.post(f"/api/public/moon/{t.slug}/VZ-ZZZZZ/click", json={}).status_code == 204


def test_enlace_contado_del_qr_redirige_a_whatsapp(client, db, setup, monkeypatch):
    monkeypatch.setattr(wf, "public_base", lambda: "https://track.vinzer.test")
    t, sub = setup["tenant"], setup["sub"]
    off = wa.offer(db, t, sub)
    assert off["qr_url"] == f"https://track.vinzer.test/api/public/moon/r/{t.slug}/{off['code']}?src=qr"
    r = client.get(f"/api/public/moon/r/{t.slug}/{off['code']}?src=qr", follow_redirects=False,
                   headers={"User-Agent": "Mozilla/5.0 (iPhone) Safari"})
    assert r.status_code == 302 and r.headers["location"] == off["url"]
    # Un antivirus de correo (robot) no cuenta
    client.get(f"/api/public/moon/r/{t.slug}/{off['code']}?src=email", follow_redirects=False,
               headers={"User-Agent": "Mimecast scanner"})
    db.refresh(sub)
    assert sub.wa_state["clicks"] == {"qr": 1}
    # El correo usa el mismo enlace contado
    card = wa.email_card(db, t, submission=sub)
    assert card["url"].endswith(f"/{off['code']}?src=email")


def test_en_local_el_qr_va_directo_a_whatsapp(db, setup, monkeypatch):
    monkeypatch.setattr(wf, "public_base", lambda: None)
    off = wa.offer(db, setup["tenant"], setup["sub"])
    assert off["qr_url"] == off["url"]


def test_embudo_del_crematorio(client, auth, db, setup, plan_on):
    t, sub = setup["tenant"], setup["sub"]
    code = _code(db, setup)
    client.post(f"/api/public/moon/{t.slug}/{code}/click", json={"source": "screen"})
    # Segundo registro que dice «No, gracias»
    other = models.FormSubmission(tenant_id=t.id, slug=t.slug, status="pending", code=f"R{uuid.uuid4().hex[:6].upper()}",
                                  owner_data={"fullName": "Pía Rojas"}, pet_data={"name": "Mota"})
    db.add(other)
    db.commit()
    code2 = wa.offer(db, t, other)["code"]
    client.post(f"/api/public/moon/{t.slug}/{code2}/decline")
    # El primero escribe su código a Moon
    result, _ = _inbound(client, f"Hola. Código {code}", account_code=t.evoapi_account_code)
    assert result == "inbound:activated"

    r = client.get(TENANT_URL, headers=auth("a"))
    assert r.status_code == 200, r.text
    data = r.json()
    f = data["funnel"]
    assert f["offered"] >= 2 and f["activated"] >= 1 and f["declined"] >= 1
    assert f["activation_sources"]["screen"] >= 1
    mine = {row["submission_id"]: row for row in data["rows"]}
    assert mine[sub.id]["state"] == "activated" and mine[sub.id]["source"] == "screen"
    assert mine[sub.id]["phone"] == FAMILY
    assert mine[other.id]["state"] == "declined"
    only = client.get(TENANT_URL, params={"state": "declined"}, headers=auth("a")).json()
    assert all(row["state"] == "declined" for row in only["rows"])
    # La baja manda sobre la activación
    from app.utils import tz
    setup["customer"].whatsapp_opt_out_at = tz.get_now()
    db.commit()
    again = {row["submission_id"]: row for row in client.get(TENANT_URL, headers=auth("a")).json()["rows"]}
    assert again[sub.id]["state"] == "opted_out"


def test_sin_la_caracteristica_del_plan_403(client, auth, monkeypatch):
    monkeypatch.setattr(wf, "tenant_allows", lambda t: False)
    r = client.get(TENANT_URL, headers=auth("a"))
    assert r.status_code == 403


def test_superadmin_resumen_y_detalle(client, auth, db, setup):
    t = setup["tenant"]
    _code(db, setup)
    assert client.get("/api/internal/creator/catalog-funnel/whatsapp", headers=auth("a")).status_code in (401, 403)
    r = client.get("/api/internal/creator/catalog-funnel/whatsapp", headers=auth("creator"))
    assert r.status_code == 200, r.text
    row = next(x for x in r.json()["tenants"] if x["tenant_id"] == t.id)
    assert row["offered"] >= 1 and "activation_pct" in row
    d = client.get(f"/api/internal/creator/catalog-funnel/tenant/{t.id}/whatsapp", headers=auth("creator"))
    assert d.status_code == 200 and d.json()["funnel"]["offered"] >= 1
    assert "recent_not_activated" in d.json()


def test_aislamiento_entre_crematorios(client, auth, db, world, setup, monkeypatch, plan_on):
    """Un registro de B nunca aparece en el informe de A (ni al revés) y el código de B
    no se puede tocar con el slug de A. Las pruebas corren con el rol de la app (RLS real)."""
    monkeypatch.setattr(wf, "public_base", lambda: "https://track.vinzer.test")
    a = setup["tenant"]
    b = db.query(models.Tenant).get(world["tenant_b"])
    b.evoapi_account_code = f"acc_{uuid.uuid4().hex[:12]}"
    b.evoapi_config = {"mode": "shared_pro", "status": "active"}
    tag = uuid.uuid4().hex[:6]
    cb = models.Customer(tenant_id=b.id, name=f"Familia B {tag}", phone="+56 9 1111 2222")
    db.add(cb)
    db.flush()
    pb = models.Pet(tenant_id=b.id, name=f"Mascota B {tag}", species="Felino", customer_id=cb.id)
    db.add(pb)
    db.flush()
    sub_b = models.FormSubmission(tenant_id=b.id, slug=b.slug, status="pending", code=f"B{tag.upper()}",
                                  customer_id=cb.id, pet_id=pb.id,
                                  owner_data={"fullName": f"Familia B {tag}"}, pet_data={"name": f"Mascota B {tag}"})
    db.add(sub_b)
    db.commit()
    try:
        code_a = _code(db, setup)
        code_b = wa.offer(db, b, sub_b)["code"]

        # A no puede marcar ni contar clics en el código de B usando su propio slug
        client.post(f"/api/public/moon/{a.slug}/{code_b}/decline")
        client.post(f"/api/public/moon/{a.slug}/{code_b}/click", json={"source": "screen"})
        r = client.get(f"/api/public/moon/r/{a.slug}/{code_b}?src=qr", follow_redirects=False,
                       headers={"User-Agent": "Mozilla/5.0 (iPhone)"})
        assert r.status_code == 302 and code_b not in r.headers["location"]  # no arma el WhatsApp de B
        db.refresh(sub_b)
        assert not sub_b.wa_state.get("declined_at") and not sub_b.wa_state.get("clicks")

        # Informe de A: solo lo de A; informe de B: solo lo de B
        rows_a = client.get(TENANT_URL, params={"page_size": 100}, headers=auth("a")).json()["rows"]
        ids_a = {x["submission_id"] for x in rows_a}
        assert setup["sub"].id in ids_a and sub_b.id not in ids_a
        assert all(x["tenant_id"] == a.id for x in rows_a)
        rows_b = client.get(TENANT_URL, params={"page_size": 100}, headers=auth("b")).json()["rows"]
        ids_b = {x["submission_id"] for x in rows_b}
        assert sub_b.id in ids_b and setup["sub"].id not in ids_b
        assert all(x["tenant_id"] == b.id for x in rows_b)
        # Un usuario de A no puede pedir el informe de B (el X-Tenant-ID solo vale para el SuperAdmin)
        forced = client.get(TENANT_URL, params={"page_size": 100}, headers={**auth("a"), "X-Tenant-ID": str(b.id)}).json()["rows"]
        assert sub_b.id not in {x["submission_id"] for x in forced}

        # SuperAdmin (sin RLS): cada crematorio con lo suyo
        s = client.get("/api/internal/creator/catalog-funnel/whatsapp", headers=auth("creator")).json()
        by = {x["tenant_id"]: x for x in s["tenants"]}
        assert by[a.id]["offered"] >= 1 and by[b.id]["offered"] >= 1
        det_b = client.get(f"/api/internal/creator/catalog-funnel/tenant/{b.id}/whatsapp", headers=auth("creator")).json()
        seen = {x["submission_id"] for x in det_b["recent_activated"] + det_b["recent_not_activated"]}
        assert sub_b.id in seen and setup["sub"].id not in seen
        assert code_a != code_b
    finally:
        db.delete(sub_b)
        db.delete(pb)
        db.delete(cb)
        b.evoapi_account_code = None
        b.evoapi_config = None
        db.commit()
