"""Jardín Vinzer: nombre de lago con que se muestra el jardín de un crematorio que ya no participa.

Revision ID: f8b0d2e4c6a9
Revises: d4f6b8c0e2a5
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'f8b0d2e4c6a9'
down_revision: Union[str, Sequence[str], None] = 'd4f6b8c0e2a5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("sys_tenants", sa.Column("garden_lake", sa.String(40), nullable=True))


def downgrade() -> None:
    op.drop_column("sys_tenants", "garden_lake")
