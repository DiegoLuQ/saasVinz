"""WhatsApp «angelito»: la familia inicia la conversación al terminar el formulario.

- web_form_submissions.wa_code: código de activación (VZ-XXXXX), único en la plataforma.
- web_form_submissions.wa_state: {expires_at, activated_at, phone, welcome_message_id, ...}
- crm_customers.whatsapp_activated_at / whatsapp_phone: la familia escribió al angelito;
  el número que escribió es el de los avisos.

Revision ID: e6a8c0e2b4d7
Revises: d4f6a8c0e2b5
"""
from alembic import op
import sqlalchemy as sa

revision = "e6a8c0e2b4d7"
down_revision = "d4f6a8c0e2b5"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("web_form_submissions", sa.Column("wa_code", sa.String(12), nullable=True))
    op.add_column("web_form_submissions", sa.Column("wa_state", sa.JSON(), nullable=True))
    op.create_index("uix_web_form_submissions_wa_code", "web_form_submissions", ["wa_code"], unique=True,
                    postgresql_where=sa.text("wa_code IS NOT NULL"))
    op.add_column("crm_customers", sa.Column("whatsapp_activated_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("crm_customers", sa.Column("whatsapp_phone", sa.String(20), nullable=True))


def downgrade():
    op.drop_column("crm_customers", "whatsapp_phone")
    op.drop_column("crm_customers", "whatsapp_activated_at")
    op.drop_index("uix_web_form_submissions_wa_code", table_name="web_form_submissions")
    op.drop_column("web_form_submissions", "wa_state")
    op.drop_column("web_form_submissions", "wa_code")
