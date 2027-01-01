"""«¿Cómo nos conociste?» al crear un memorial en la web (solo lo ve el SuperAdmin).

Revision ID: d2f4a6b8c0e3
Revises: c3e5a7b9d2f4
"""
from alembic import op

revision = "d2f4a6b8c0e3"
down_revision = "c3e5a7b9d2f4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE rec_recuerdos ADD COLUMN IF NOT EXISTS heard_from VARCHAR(20)")


def downgrade() -> None:
    op.execute("ALTER TABLE rec_recuerdos DROP COLUMN IF EXISTS heard_from")
