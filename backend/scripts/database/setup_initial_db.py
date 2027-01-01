"""
Datos iniciales de un servidor NUEVO (se ejecuta a mano, una sola vez):

    python scripts/database/setup_initial_db.py
    docker compose exec backend python scripts/database/setup_initial_db.py

1. Migraciones de Alembic (crean toda la base). 2. Planes. 3. Módulos, crematorio del sistema y SuperAdmin,
con la contraseña que se escribe en la terminal (o INITIAL_PASSWORD). No hace nada si ya hay crematorios.
El inicio del backend (`entrypoint.sh`) solo aplica las migraciones; no ejecuta este script.
"""
import os
import sys

sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "../../")))

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from scripts.database import seed_core, seed_plans
from scripts.database.initial_password import initial_password
from scripts.database.run_alembic_migrations import run_migrations


def run_setup() -> None:
    engine = create_engine(settings.DB_ADMIN_URL)
    print(f"Base de datos: {settings.DB_ADMIN_URL.split('@')[-1]}")
    run_migrations()

    with engine.connect() as conn:
        tenants = conn.execute(text("SELECT count(*) FROM sys_tenants")).scalar()
    if tenants:
        print(f"Ya hay {tenants} crematorios: no se cargan datos iniciales.")
        return

    password = initial_password(seed_core.CREATOR_EMAIL)
    AdminSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    seed_plans.SessionLocal = AdminSession
    seed_plans.seed_plans()
    db = AdminSession()
    try:
        seed_core.seed_system_core(db, password)
    finally:
        db.close()
    print("Datos iniciales cargados.")


if __name__ == "__main__":
    if input("¿Cargar los datos iniciales en esta base? (yes/no): ").strip().lower() == "yes":
        run_setup()
    else:
        print("Cancelado.")
