"""Cambia la dirección pública de los archivos guardada en la base de datos.

Los archivos no se mueven ni se borran: solo cambia la dirección escrita en la base.
Antes: respaldar la base. Se puede revertir intercambiando --from y --to.

Uso (desde backend/; en el servidor: docker compose exec backend python scripts/…):
    python scripts/change_media_domain.py --from https://pub-xxxx.r2.dev --to https://media.vinzer.cl
    python scripts/change_media_domain.py --from … --to … --apply

Sin --apply solo informa. Nunca cambia nada si una muestra de archivos no abre en la
dirección nueva (por ejemplo, si el dominio está conectado a otro bucket).
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core.tenant_context import apply_bypass_rls  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.services import media_domain  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--from", dest="old", required=True, help="dirección actual en la base")
    ap.add_argument("--to", dest="new", required=True, help="dirección nueva")
    ap.add_argument("--apply", action="store_true", help="cambiar de verdad (sin esto solo informa)")
    args = ap.parse_args()

    db = SessionLocal()
    try:
        old, new = media_domain.clean_base(args.old), media_domain.clean_base(args.new)
        if old == new:
            raise media_domain.DomainError("Las dos direcciones son iguales.")
        apply_bypass_rls(db)
        hits = media_domain.find(db, old)
        if not hits:
            print(f"No hay direcciones {old} en la base: nada que cambiar.")
            return 0
        for h in hits:
            print(f"  {h['table']}.{h['column']}: {h['rows']}")
        print(f"Total: {sum(h['rows'] for h in hits)} filas en {len(hits)} columnas")

        keys = media_domain.sample_keys(db, old, hits)
        print(f"Comprobando {len(keys)} archivos en {new} …")
        missing = media_domain.missing_in_new(old, new, keys)
        if missing:
            for k in missing[:10]:
                print(f"  no abre: {new}/{k}")
            raise media_domain.DomainError(f"{len(missing)} de {len(keys)} archivos no abren en {new}.")
        print("Muestra correcta.")

        if not args.apply:
            print("\nSimulación: nada cambiado. Repite con --apply para cambiarlo.")
            return 0
        total = media_domain.replace(db, old, new, hits)
        db.commit()
        print(f"\nListo: {total} filas actualizadas.")
        return 0
    except media_domain.DomainError as e:
        db.rollback()
        print(f"\nNo se cambió nada. {e}")
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
