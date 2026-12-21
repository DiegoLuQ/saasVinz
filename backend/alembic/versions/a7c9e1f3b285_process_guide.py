"""process_guide

Guía «Proceso de cremación» para las familias (services/process_guide.py):
`sys_saas_config.process_guide` = imagen predeterminada que sube el SuperAdmin
({image_url, email_image_url, ratio, title, intro}). Lo de cada crematorio vive en
`sys_tenants.form_config["process_guide"]` (JSON existente, sin columna nueva).

Revision ID: a7c9e1f3b285
Revises: e3a5c7e9b146
Create Date: 2026-12-20 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op

revision: str = 'a7c9e1f3b285'
down_revision: Union[str, Sequence[str], None] = 'e3a5c7e9b146'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE sys_saas_config ADD COLUMN IF NOT EXISTS process_guide JSON")


def downgrade() -> None:
    op.execute("ALTER TABLE sys_saas_config DROP COLUMN IF EXISTS process_guide")
