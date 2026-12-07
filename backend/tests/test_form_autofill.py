"""«Llenar con datos de prueba» del formulario público: nunca en un crematorio real de producción."""
import asyncio

import pytest

from app import models
from app.core.config import settings
from app.services import email as email_service


@pytest.fixture
def env(monkeypatch):
    def _set(value, declared=True):
        monkeypatch.setattr(settings, "ENVIRONMENT", value)
        (settings.model_fields_set.add if declared else settings.model_fields_set.discard)("ENVIRONMENT")
    before = "ENVIRONMENT" in settings.model_fields_set
    yield _set
    (settings.model_fields_set.add if before else settings.model_fields_set.discard)("ENVIRONMENT")


def _info(client):
    r = client.get("/api/public/tenant/crematorio-a")
    assert r.status_code == 200, r.text
    return r.json()


def test_segun_entorno_y_crematorio(client, db, world, env):
    tenant = db.get(models.Tenant, world["tenant_a"])
    links = tenant.official_links
    try:
        tenant.official_links = {"form": "main"}
        db.commit()
        env("production")
        assert _info(client)["demo_tools"] is False
        env("development", declared=False)               # servidor sin la variable = producción
        assert _info(client)["demo_tools"] is False
        env("development")
        assert _info(client)["demo_tools"] is True
        assert _info(client)["track_form"] is True

        env("production")
        tenant.environment = "demo"
        db.commit()
        info = _info(client)
        assert info["demo_tools"] is True
        assert info["track_form"] is False               # el demo no ensucia las métricas
    finally:
        tenant.environment = "production"
        tenant.official_links = links
        db.commit()


def test_no_se_envia_a_correos_de_ejemplo(monkeypatch, sent_emails):
    monkeypatch.setattr(email_service, "SAMPLE_EMAIL_DOMAINS", frozenset({"example.com"}))

    def send(to):
        asyncio.run(email_service.send_action_email(to=to, subject="s", title="t", paragraphs=["p"]))

    send("familia@Example.com")
    assert sent_emails == []
    send(["familia@example.com", "real@vinzer-prueba.cl"])
    assert len(sent_emails) == 1
    assert "example.com" not in str(sent_emails[0].recipients)
