"""Cuándo se enviaron a la familia el enlace y el PIN de su memorial.

Revision ID: b1d3f5a7c9e6
Revises: a0c2e4f6b8d1
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'b1d3f5a7c9e6'
down_revision: Union[str, Sequence[str], None] = 'a0c2e4f6b8d1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("rec_recuerdos", sa.Column("credentials_sent_at", sa.DateTime(timezone=True), nullable=True))
    # De los memoriales anteriores no se sabe si se enviaron: se dan por enviados para no pedirlo de nuevo
    op.execute("UPDATE rec_recuerdos SET credentials_sent_at = COALESCE(fecha, now())")


def downgrade() -> None:
    op.drop_column("rec_recuerdos", "credentials_sent_at")
