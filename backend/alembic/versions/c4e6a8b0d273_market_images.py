"""market_images

Estudio de mercado: imágenes de referencia por crematorio (entregas, certificados, instalaciones,
productos) tomadas de reseñas de Google o redes. WebP en R2 `market/{crematory_id}/`.
Uso interno del SuperAdmin. Tabla global, sin RLS.

Revision ID: c4e6a8b0d273
Revises: b2d4f6a8c931
Create Date: 2026-12-03 15:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

revision: str = 'c4e6a8b0d273'
down_revision: Union[str, Sequence[str], None] = 'b2d4f6a8c931'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS sys_market_images (
            id SERIAL PRIMARY KEY,
            crematory_id INTEGER NOT NULL REFERENCES sys_market_crematories(id) ON DELETE CASCADE,
            url VARCHAR(500) NOT NULL,
            storage_key VARCHAR(300) NOT NULL,
            width INTEGER,
            height INTEGER,
            file_size INTEGER,
            kind VARCHAR(20) NOT NULL DEFAULT 'entrega',
            source VARCHAR(20) NOT NULL DEFAULT 'google',
            source_url VARCHAR(500),
            caption VARCHAR(300),
            taken_on DATE,
            uploaded_by INTEGER REFERENCES sys_users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS ix_sys_market_images_crematory ON sys_market_images(crematory_id);
    """)
    from sqlalchemy.engine.url import make_url
    from app.core.config import settings

    app_user = make_url(settings.SQLALCHEMY_DATABASE_URL).username or ''
    if app_user.replace('_', '').isalnum():
        op.execute(f"""
            DO $$
            BEGIN
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{app_user}') THEN
                    GRANT SELECT, INSERT, UPDATE, DELETE ON sys_market_images TO "{app_user}";
                    GRANT USAGE, SELECT ON SEQUENCE sys_market_images_id_seq TO "{app_user}";
                END IF;
            END $$;
        """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS sys_market_images CASCADE;")
