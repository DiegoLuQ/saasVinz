"""market_study

Estudio de mercado (SuperAdmin, app/services/market_study.py):
- sys_market_crematories: crematorios de Chile que podrían usar Vinzer (contacto, web y redes,
  medición de Google, madurez digital, estado comercial, responsable, próxima acción).
- sys_market_observations: bitácora (notas, revisiones de actividad en redes/sitio web con la
  fecha de su última publicación, mediciones de reseñas, contactos y cambios de estado).

Tablas globales del SuperAdmin: sin RLS.

Revision ID: b2d4f6a8c931
Revises: f1a3c5e7b9d2
Create Date: 2026-12-03 10:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

revision: str = 'b2d4f6a8c931'
down_revision: Union[str, Sequence[str], None] = 'f1a3c5e7b9d2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS sys_market_crematories (
            id SERIAL PRIMARY KEY,
            name VARCHAR(150) NOT NULL,
            region VARCHAR(60),
            commune VARCHAR(80),
            address VARCHAR(200),
            phone VARCHAR(40),
            whatsapp VARCHAR(40),
            email VARCHAR(150),
            website VARCHAR(300),
            instagram VARCHAR(300),
            facebook VARCHAR(300),
            tiktok VARCHAR(300),
            google_maps_url VARCHAR(500),
            google_rating DOUBLE PRECISION,
            google_reviews INTEGER,
            google_measured_on DATE,
            founded_year INTEGER,
            estimated_monthly INTEGER,
            has_online_form BOOLEAN,
            has_tracking BOOLEAN,
            has_certificate BOOLEAN,
            has_price_catalog BOOLEAN,
            other_system VARCHAR(120),
            status VARCHAR(20) NOT NULL DEFAULT 'nuevo',
            responsible VARCHAR(80),
            next_action VARCHAR(200),
            next_action_on DATE,
            notes TEXT,
            linked_tenant_id INTEGER REFERENCES sys_tenants(id) ON DELETE SET NULL,
            created_by INTEGER REFERENCES sys_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS ix_sys_market_crematories_region ON sys_market_crematories(region);
        CREATE INDEX IF NOT EXISTS ix_sys_market_crematories_status ON sys_market_crematories(status);

        CREATE TABLE IF NOT EXISTS sys_market_observations (
            id SERIAL PRIMARY KEY,
            crematory_id INTEGER NOT NULL REFERENCES sys_market_crematories(id) ON DELETE CASCADE,
            kind VARCHAR(20) NOT NULL,
            channel VARCHAR(20),
            observed_on DATE NOT NULL,
            last_activity_on DATE,
            rating DOUBLE PRECISION,
            reviews INTEGER,
            text TEXT,
            author_id INTEGER REFERENCES sys_users(id) ON DELETE SET NULL,
            author_name VARCHAR(120),
            created_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS ix_sys_market_observations_crematory ON sys_market_observations(crematory_id, observed_on);
    """)
    _grant_to_app_role()


def _grant_to_app_role() -> None:
    from sqlalchemy.engine.url import make_url
    from app.core.config import settings

    app_user = make_url(settings.SQLALCHEMY_DATABASE_URL).username or ''
    if not app_user.replace('_', '').isalnum():
        return
    op.execute(f"""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{app_user}') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON sys_market_crematories, sys_market_observations TO "{app_user}";
                GRANT USAGE, SELECT ON SEQUENCE sys_market_crematories_id_seq, sys_market_observations_id_seq TO "{app_user}";
            END IF;
        END $$;
    """)


def downgrade() -> None:
    op.execute("""
        DROP TABLE IF EXISTS sys_market_observations CASCADE;
        DROP TABLE IF EXISTS sys_market_crematories CASCADE;
    """)
