"""Vigilancia de EvoAPI: alerta una vez por caída (tras 2 fallas) y avisa cuando vuelve."""
import asyncio
from datetime import timedelta

from app.api.internal.common.models import Notification
from app.core.tenant_context import apply_bypass_rls
from app.services import evoapi, evoapi_health as eh
from app.utils import tz


def test_evaluar_caida_y_vuelta():
    t0 = tz.get_now()
    st, alert = eh.evaluate({}, True, None, t0)
    assert st["state"] == "on" and alert is None
    st, alert = eh.evaluate(st, False, "no respondió", t0 + timedelta(minutes=5))
    assert st["state"] == "off" and st["fails"] == 1 and alert is None  # un corte breve no alarma
    st, alert = eh.evaluate(st, False, "no respondió", t0 + timedelta(minutes=10))
    assert alert == "down" and st["alerted"]
    st, alert = eh.evaluate(st, False, "no respondió", t0 + timedelta(minutes=15))
    assert alert is None  # una sola alerta por caída
    st, alert = eh.evaluate(st, True, None, t0 + timedelta(minutes=40))
    assert alert == "up" and st["state"] == "on" and st["down_for"] == "35 min" and not st["alerted"]
    # Una falla aislada que se recupera no avisa nada
    st, alert = eh.evaluate(st, False, "x", t0 + timedelta(minutes=45))
    st, alert = eh.evaluate(st, True, None, t0 + timedelta(minutes=50))
    assert alert is None


def test_rechazo_no_es_caida(monkeypatch):
    def rejected():
        raise evoapi.EvoApiError(401, "unauthorized", "clave inválida")
    monkeypatch.setattr(evoapi, "health", rejected)
    assert eh._check() == (True, None)


def test_check_once_guarda_estado_y_notifica(db, monkeypatch):
    apply_bypass_rls(db)
    monkeypatch.setattr(evoapi, "configured", lambda: True)

    def down():
        raise evoapi.EvoApiError(0, "network_error", "El servicio de WhatsApp no respondió.")
    monkeypatch.setattr(evoapi, "health", down)
    try:
        eh._write(db, {})
        assert asyncio.run(eh.check_once(db)) is None
        out = asyncio.run(eh.check_once(db))
        assert out and out[0] == "down" and "no responde" in out[1]
        assert eh._read(db)["state"] == "off"
        db.flush()  # la sesión no hace autoflush
        assert db.query(Notification).filter(Notification.type == "whatsapp_gateway").count() >= 1
        monkeypatch.setattr(evoapi, "health", lambda: {"status": "ok"})
        out = asyncio.run(eh.check_once(db))
        assert out and out[0] == "up" and eh._read(db)["state"] == "on"
    finally:
        db.rollback()
