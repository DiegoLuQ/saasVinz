"""Índice del número que escribió a Moon (web_form_submissions.wa_state->>'phone').

Lo usa la respuesta automática (auto_reply) para saber de qué crematorio es un número sin
recorrer todos los registros. Solo registros con código de activación.

Revision ID: a9c1e3f5b7d2
Revises: f8b0d2e4a6c9
"""
from alembic import op

revision = "a9c1e3f5b7d2"
down_revision = "f8b0d2e4a6c9"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        CREATE INDEX IF NOT EXISTS ix_web_form_submissions_wa_phone
        ON web_form_submissions ((wa_state ->> 'phone'))
        WHERE wa_code IS NOT NULL
    """)


def downgrade():
    op.execute("DROP INDEX IF EXISTS ix_web_form_submissions_wa_phone")
