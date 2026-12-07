"""Respaldo diario: cuándo toca, qué se conserva, aviso si falla y nunca en una carpeta pública."""
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import text

from app.services import backup_scheduler as sch
from app.services import backup_service as svc
from app.utils.tz import CHILE_TZ

URL = "/api/internal/maintenance/backups/config"


def at(*a):
    return datetime(*a, tzinfo=CHILE_TZ)


def cfg(**kw):
    return SimpleNamespace(**{"backup_enabled": True, "backup_day": sch.EVERY_DAY, "backup_time": "03:00",
                              "last_backup_at": None, "last_backup_status": "success", "updated_at": None, **kw})


def test_diario():
    now = at(2026, 12, 8, 3, 1)
    assert sch.backup_due(cfg(last_backup_at=at(2026, 12, 7, 3, 2)), now)
    assert not sch.backup_due(cfg(last_backup_at=at(2026, 12, 8, 3, 0)), now)
    assert not sch.backup_due(cfg(last_backup_at=at(2026, 12, 7, 3, 2)), at(2026, 12, 8, 2, 59))
    # Uno manual de anoche (ya es «hoy» en UTC) no reemplaza al de las 03:00
    assert sch.backup_due(cfg(last_backup_at=at(2026, 12, 7, 22, 30)), now)
    # Servidor apagado a la hora: se hace al volver
    assert sch.backup_due(cfg(last_backup_at=at(2026, 12, 6, 3, 2)), at(2026, 12, 8, 1, 0))
    assert not sch.backup_due(cfg(backup_enabled=False), now)


def test_semanal():
    c = cfg(backup_day=0, last_backup_at=at(2026, 12, 7, 3, 2))  # lunes 7
    assert not sch.backup_due(c, at(2026, 12, 13, 12, 0))
    assert sch.backup_due(c, at(2026, 12, 14, 3, 1))


def test_error_y_en_curso():
    now = at(2026, 12, 8, 5, 0)
    for status, wait in (("error: x", sch.RETRY_HOURS), ("in_progress", sch.STALE_IN_PROGRESS_HOURS)):
        assert not sch.backup_due(cfg(last_backup_status=status, updated_at=now - timedelta(minutes=10)), now)
        assert sch.backup_due(cfg(last_backup_status=status, updated_at=now - timedelta(hours=wait)), now)


def test_retencion():
    days = [datetime(2026, 12, 31) - timedelta(days=i) for i in range(500)]
    keys = [f"backups/backup_v3_saas_{d:%Y%m%d}_030000.dump" for d in days]
    other = ["backups/importante.dump", "otra/backup_v3_saas_20200101_030000.dump"]
    old = set(svc.keys_to_delete(keys + other))
    kept = [k for k in keys if k not in old]
    assert not old & set(other) and set(keys[:30]) <= set(kept)
    assert len(kept) == 30 + 11  # los 30 días más el último de cada uno de los 11 meses anteriores
    assert "backups/backup_v3_saas_20260131_030000.dump" in kept
    # Pocos respaldos, aunque sean antiguos: no se borra nada
    assert svc.keys_to_delete(["backups/backup_v3_saas_20200218_223039.sql", "backups/backup_v3_saas_20200219_223039.sql"]) == []


def test_fuera_de_produccion_no_borra(monkeypatch):
    from app.services import backup_restore_check
    monkeypatch.setattr(backup_restore_check, "_s3", lambda: pytest.fail("no debe tocar el bucket"))
    assert svc.prune_old_backups() == 0


def test_el_respaldo_no_pasa_por_la_carpeta_publica(monkeypatch, tmp_path):
    monkeypatch.setattr(svc.tempfile, "gettempdir", lambda: str(tmp_path))
    monkeypatch.setattr("shutil.which", lambda _: "pg_dump")
    monkeypatch.setattr(svc.subprocess, "run", lambda *a, **k: SimpleNamespace(returncode=0, stderr=""))
    path = svc.create_db_dump()
    assert path.startswith(str(tmp_path)) and "static" not in path


def test_ciclo_avisa_una_vez_y_suelta_el_bloqueo(client, auth, db, monkeypatch, sent_emails):
    h = auth("creator")
    assert client.post(URL, headers=h, json={"backup_day": 7}).status_code == 422
    assert client.post(URL, headers=h, json={"backup_time": "25:00"}).status_code == 422
    r = client.post(URL, headers=h, json={"backup_enabled": True, "backup_day": -1, "backup_time": "03:00"})
    assert r.status_code == 200 and r.json()["backup_day"] == -1
    runs = []
    monkeypatch.setattr(sch, "_alerted_on", None)
    monkeypatch.setattr(sch, "backup_due", lambda *_: True)
    monkeypatch.setattr("app.services.backup_restore_check.restore_check_due", lambda _: False)
    monkeypatch.setattr(svc, "run_db_backup", lambda: runs.append(1) or "error: sin conexión")
    alerts = []

    async def fake_email(*a, **k):
        alerts.append(a[1])
    monkeypatch.setattr("app.services.email.send_action_email", fake_email)
    try:
        sch._check_and_run_backup()
        sch._check_and_run_backup()
        assert len(runs) == 2 and alerts == ["El respaldo automático falló"]
        assert db.execute(text("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=:i"),
                          {"i": sch.BACKUP_ADVISORY_LOCK_ID}).scalar() == 0
    finally:
        client.post(URL, headers=h, json={"backup_enabled": False, "backup_day": 0})


def test_restauracion_solo_ignora_transaction_timeout(monkeypatch):
    from app.services import backup_restore_check as chk
    known = "\n".join([
        'pg_restore: error: could not execute query: ERROR:  unrecognized configuration parameter "transaction_timeout"',
        "Command was: SET transaction_timeout = 0;", "pg_restore: warning: errors ignored on restore: 1", ""])
    params = {"host": "h", "port": "5432", "user": "u", "password": "p"}
    monkeypatch.setattr(chk.shutil, "which", lambda _: "pg_restore")

    def run(stderr):
        monkeypatch.setattr(chk.subprocess, "run", lambda *a, **k: SimpleNamespace(returncode=1, stderr=stderr))
        chk._pg_restore(params, "x", "x.dump")
    run(known)
    for bad in (known + "pg_restore: error: could not execute query: ERROR:  relation x does not exist", "Killed", ""):
        with pytest.raises(RuntimeError):
            run(bad)
