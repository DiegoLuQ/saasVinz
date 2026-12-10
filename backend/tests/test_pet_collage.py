"""Collage de la mascota: plantilla predeterminada global (SuperAdmin) y acceso solo
para planes con certificados:collage_mascota (PRO/ULTRA). La imagen nunca se guarda."""
import uuid

from app import models
from app.core.tenant_context import apply_bypass_rls
from app.database import SessionLocal

ADMIN = "/api/internal/creator/image-templates/pet-collage/default"
TENANT = "/api/internal/image-templates/pet-collage/default"


def _template(s, *, cells="l3-top", kind="collage", tenant_id=None, active=True):
    layer = {"type": "collage", "cols": 4, "rows": 3}
    if cells:
        layer["layout"] = cells
    t = models.ImageTemplate(name=f"PC {uuid.uuid4().hex[:6]}", kind=kind, tenant_id=tenant_id, is_active=active,
                             supported_ratios=["4:5"], definition={"layers": [layer]})
    s.add(t)
    s.commit()
    return t.id


def test_predeterminada_del_collage_de_mascota(client, auth, world):
    s = SessionLocal()
    apply_bypass_rls(s)
    ok = _template(s)
    grid12 = _template(s, cells=None)                       # 4×3 = 12 casillas
    social = _template(s, kind="social")
    exclusive = _template(s, tenant_id=world["tenant_a"])   # solo globales
    c = auth("creator")
    try:
        assert client.put(ADMIN, headers=auth("a"), json={"template_id": ok}).status_code in (401, 403)
        for bad in (grid12, social, exclusive, 999999):
            assert client.put(ADMIN, headers=c, json={"template_id": bad}).status_code == 400, bad

        r = client.put(ADMIN, headers=c, json={"template_id": ok})
        assert r.status_code == 200 and r.json() == {"template_id": ok}
        assert client.get(ADMIN, headers=c).json() == {"template_id": ok}

        # PRO la recibe; FREE no tiene la característica.
        r = client.get(TENANT, headers=auth("a"))
        assert r.status_code == 200 and r.json() == {"template_id": ok, "max_photos": 3}
        assert client.get(TENANT, headers=auth("free")).status_code == 403

        # Desactivada deja de valer (vuelve a «la primera que sirva»).
        s.query(models.ImageTemplate).filter_by(id=ok).update({"is_active": False})
        s.commit()
        assert client.get(TENANT, headers=auth("a")).json()["template_id"] is None

        assert client.put(ADMIN, headers=c, json={"template_id": None}).json() == {"template_id": None}
    finally:
        s.query(models.SaaSConfig).update({models.SaaSConfig.pet_collage_template_id: None})
        s.query(models.ImageTemplate).filter(models.ImageTemplate.id.in_([ok, grid12, social, exclusive])).delete(
            synchronize_session=False)
        s.commit()
        s.close()
