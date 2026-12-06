"""Crematorio de demostración (Cielo Norte): marcar, borrar y volver a rellenar sus datos.

Uso (desde backend/):
    python scripts/demo/demo_tenant.py --mark --yes      # 1ª vez: marca cielo-norte como demo (plan ULTRA)
    python scripts/demo/demo_tenant.py --yes             # restablecer = borrar + rellenar
    python scripts/demo/demo_tenant.py --reset --yes     # solo borrar
    python scripts/demo/demo_tenant.py --seed            # solo rellenar (debe estar vacío)
    python scripts/demo/demo_tenant.py --status          # qué tiene hoy

En el VPS:  docker compose exec backend python scripts/demo/demo_tenant.py --yes

Solo actúa sobre un crematorio con environment='demo'. No envía correos ni WhatsApp.
Lógica en app/services/demo_tenant.py; fotos en scripts/demo/assets/.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.core.tenant_context import apply_bypass_rls  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.services import demo_tenant  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--slug", default=demo_tenant.DEMO_SLUG)
    ap.add_argument("--mark", action="store_true", help="marcar el crematorio como demo (y plan ULTRA)")
    ap.add_argument("--reset", action="store_true", help="solo borrar los datos")
    ap.add_argument("--seed", action="store_true", help="solo rellenar")
    ap.add_argument("--status", action="store_true", help="mostrar lo que tiene")
    ap.add_argument("--yes", action="store_true", help="confirmar (necesario para borrar o marcar)")
    a = ap.parse_args()

    db = SessionLocal()
    apply_bypass_rls(db)
    try:
        tenant = demo_tenant.get_tenant(db, a.slug)
        print(f"Crematorio: {tenant.name} (slug {tenant.slug}, id {tenant.id}, environment {tenant.environment})")
        if a.status:
            print(demo_tenant.summary(db, tenant))
            return 0
        if a.mark:
            if not a.yes:
                print("Agrega --yes para marcarlo como demo.")
                return 1
            demo_tenant.mark_demo(db, tenant)
            print("Marcado como demo (plan ULTRA).")
            if not (a.reset or a.seed):
                return 0
        do_reset = a.reset or not a.seed
        do_seed = a.seed or not a.reset
        if do_reset:
            if not a.yes:
                print("Borrar los datos de demostración requiere --yes.")
                return 1
            deleted = demo_tenant.reset(db, tenant)
            print("Borrado:", deleted or "nada")
        if do_seed:
            photos = demo_tenant.asset_urls()
            print(f"Fotos disponibles: {len(photos)}")
            print("Creado:", demo_tenant.seed(db, tenant, photos))
        print("Ahora:", demo_tenant.summary(db, tenant))
        return 0
    except demo_tenant.DemoError as e:
        print(f"ERROR: {e}")
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
