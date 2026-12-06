"""market_improvements_doc

Estudio de mercado: documento de mejoras (Markdown, uno por crematorio) guardado en R2.

Revision ID: d6f8a0c2e395
Revises: c4e6a8b0d273
Create Date: 2026-12-03 17:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

revision: str = 'd6f8a0c2e395'
down_revision: Union[str, Sequence[str], None] = 'c4e6a8b0d273'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE sys_market_crematories
            ADD COLUMN IF NOT EXISTS improvements_key VARCHAR(300),
            ADD COLUMN IF NOT EXISTS improvements_url VARCHAR(500),
            ADD COLUMN IF NOT EXISTS improvements_filename VARCHAR(200),
            ADD COLUMN IF NOT EXISTS improvements_size INTEGER,
            ADD COLUMN IF NOT EXISTS improvements_updated_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS improvements_updated_by VARCHAR(120);
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE sys_market_crematories
            DROP COLUMN IF EXISTS improvements_key,
            DROP COLUMN IF EXISTS improvements_url,
            DROP COLUMN IF EXISTS improvements_filename,
            DROP COLUMN IF EXISTS improvements_size,
            DROP COLUMN IF EXISTS improvements_updated_at,
            DROP COLUMN IF EXISTS improvements_updated_by;
    """)
