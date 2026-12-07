"""
Scheduler de backups automáticos.

Reemplaza al antiguo BackupSchedulerMiddleware, que solo corría si alguien
visitaba /api/internal/maintenance/backups/status y podía dispararse en dos
réplicas a la vez (race entre leer last_backup_at y marcar in_progress).

Diseño:
  - Tarea asyncio lanzada en el startup de cada réplica; cada CHECK_INTERVAL
    revisa la configuración en DB.
  - `pg_try_advisory_lock` (nivel sesión) garantiza que solo UNA réplica evalúa
    y ejecuta el backup; las demás se saltan el ciclo sin bloquear.
  - Frecuencia: todos los días (`backup_day` = EVERY_DAY) o un día de la semana, a
    `backup_time` en hora de Chile. Toca si no hay respaldo desde el último horario.
  - Si falla: reintento cada hora + correo y notificación al SuperAdmin (uno por día).
"""
import asyncio
import logging
from datetime import datetime, timedelta

from app.utils import tz

from sqlalchemy import text

logger = logging.getLogger("saas_crematorio.backups")

CHECK_INTERVAL_SECONDS = 300

# Identificador arbitrario y fijo del advisory lock de backups (único en la app).
BACKUP_ADVISORY_LOCK_ID = 815001
STALE_IN_PROGRESS_HOURS = 3
RETRY_HOURS = 1
EVERY_DAY = -1  # sys_saas_config.backup_day

_alerted_on = None  # día del último aviso de fallo (por proceso)


def last_slot(day: int, time_str: str, now: datetime) -> datetime:
    """Último momento programado que ya pasó (hora de Chile). `day` = EVERY_DAY o 0-6 (lunes-domingo)."""
    try:
        hour, minute = (int(x) for x in (time_str or "03:00").split(":")[:2])
        slot = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    except ValueError:
        slot = now.replace(hour=3, minute=0, second=0, microsecond=0)
    while slot > now or (day != EVERY_DAY and slot.weekday() != day):
        slot -= timedelta(days=1)
    return slot


def backup_due(config, now: datetime) -> bool:
    """¿Falta el respaldo del último horario programado? Si el servidor estaba apagado a esa
    hora, se hace apenas vuelve. `now` con zona horaria de Chile."""
    if not (config and config.backup_enabled):
        return False
    day = EVERY_DAY if config.backup_day is None else config.backup_day
    last = config.last_backup_at
    if last is not None and tz.to_santiago(last) >= last_slot(day, config.backup_time, now):
        return False
    status = config.last_backup_status or ""
    changed = config.updated_at
    since = now - tz.to_santiago(changed) if changed is not None else None
    # Uno en curso bloquea otro, salvo que lleve demasiado (se cortó, p. ej. un reinicio).
    if status == "in_progress":
        return since is not None and since >= timedelta(hours=STALE_IN_PROGRESS_HOURS)
    # Tras un error se reintenta cada hora, no cada 5 minutos.
    if status.startswith("error"):
        return since is None or since >= timedelta(hours=RETRY_HOURS)
    return True


def _alert_failure(error: str, now: datetime) -> None:
    """Correo y notificación al SuperAdmin: como máximo uno por día."""
    global _alerted_on
    if _alerted_on == now.date():
        return
    _alerted_on = now.date()
    title = "El respaldo automático falló"
    message = f"No se pudo guardar el respaldo de la base de datos ({error}). Se reintenta cada hora."
    from app import models
    from app.api.internal.common.models import NotificationPriority, RecipientType
    from app.core.tenant_context import apply_bypass_rls
    from app.database import SessionLocal
    db = SessionLocal()
    try:
        apply_bypass_rls(db)
        db.add(models.Notification(title=title, message=message, type="backup_failed", recipient_type=RecipientType.admin,
                                   priority=NotificationPriority.high, action_url="/dashboard/configuracion?tab=backups"))
        db.commit()
    except Exception:  # noqa: BLE001
        logger.exception("No se pudo crear la notificación del respaldo fallido")
    finally:
        db.close()
    try:
        from app.services.email import notification_recipients, send_action_email
        asyncio.run(send_action_email(
            notification_recipients(), title, title,
            [message, "Revisa Admin → Configuración → Respaldos. Hasta resolverlo, los datos nuevos no tienen copia."],
            kicker="Respaldos",
        ))
    except Exception:  # noqa: BLE001
        logger.exception("No se pudo enviar el correo del respaldo fallido")


def _check_and_run_backup() -> None:
    from app import models
    from app.core.tenant_context import apply_bypass_rls
    from app.database import SessionLocal, engine
    from app.services.backup_restore_check import restore_check_due, run_restore_check
    from app.services.backup_service import run_db_backup

    # El bloqueo es de la CONEXIÓN: va en una propia durante todo el proceso. En la sesión,
    # cada commit devolvía la conexión al pool y el unlock podía salir por otra, dejando
    # el bloqueo tomado y los respaldos detenidos.
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as lock:
        if not lock.execute(text("SELECT pg_try_advisory_lock(:id)"), {"id": BACKUP_ADVISORY_LOCK_ID}).scalar():
            return
        db = SessionLocal()
        try:
            apply_bypass_rls(db)
            config = db.query(models.SaaSConfig).first()
            now = tz.get_now()
            if backup_due(config, now):
                config.last_backup_status = "in_progress"
                db.commit()
                logger.info("Iniciando respaldo automático (%s)", now)
                status = run_db_backup()
                if status != "success":
                    logger.error("Respaldo automático: %s", status)
                    _alert_failure(status.removeprefix("error: "), now)
                db.expire_all()
                config = db.query(models.SaaSConfig).first()
            # Prueba mensual de restauración del último respaldo.
            if restore_check_due(config) and config.last_backup_status == "success":
                db.commit()
                logger.info("Iniciando prueba mensual de restauración del respaldo")
                run_restore_check()
        finally:
            db.close()
            lock.execute(text("SELECT pg_advisory_unlock(:id)"), {"id": BACKUP_ADVISORY_LOCK_ID})


async def backup_scheduler_loop() -> None:
    """Bucle infinito: corre en background desde el startup de la app."""
    logger.info("Backup scheduler iniciado (intervalo %ss)", CHECK_INTERVAL_SECONDS)
    while True:
        try:
            # El chequeo usa SQLAlchemy síncrono: se ejecuta en un thread para
            # no bloquear el event loop.
            await asyncio.to_thread(_check_and_run_backup)
        except Exception:
            logger.exception("Error en el ciclo del backup scheduler")
        await asyncio.sleep(CHECK_INTERVAL_SECONDS)
