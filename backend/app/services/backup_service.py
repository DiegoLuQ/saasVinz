import logging
import os
import re
import subprocess
import tempfile
import boto3
from botocore.config import Config
from app.utils import tz
from sqlalchemy.orm import Session
from app import models

logger = logging.getLogger("saas_crematorio.backups")

# Retención en el bucket: todo lo de los últimos KEEP_DAYS días con respaldo y el más
# nuevo de cada uno de los últimos KEEP_MONTHS meses. Se cuentan días CON respaldo: si
# dejan de hacerse, los que hay no se borran por antigüedad.
KEEP_DAYS = 30
KEEP_MONTHS = 12
_BACKUP_KEY = re.compile(r"^backups/backup_.+_(\d{8})_\d{6}\.(?:dump|sql)$")


def keys_to_delete(keys: list[str]) -> list[str]:
    """Respaldos que sobran. Solo mira archivos con el nombre que genera create_db_dump."""
    dated = sorted(((m.group(1), k) for k in keys if (m := _BACKUP_KEY.match(k))), reverse=True)
    days = list(dict.fromkeys(d for d, _ in dated))[:KEEP_DAYS]
    newest_of_month: dict[str, str] = {}
    for d, k in dated:
        newest_of_month.setdefault(d[:6], k)
    monthly = set(list(newest_of_month.values())[:KEEP_MONTHS])
    return [k for d, k in dated if d not in days and k not in monthly]


def prune_old_backups() -> int:
    """Borra del bucket los respaldos que sobran. Solo en producción: desarrollo podría
    compartir el bucket. Un error aquí nunca invalida el respaldo recién subido."""
    from app.core.config import settings
    from app.services.backup_restore_check import _s3
    if not settings.IS_PRODUCTION:
        return 0
    try:
        bucket, s3 = os.getenv("R2_BUCKET_BACKUPS"), _s3()
        keys = [o["Key"] for page in s3.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix="backups/")
                for o in page.get("Contents", [])]
        old = keys_to_delete(keys)
        for k in old:
            s3.delete_object(Bucket=bucket, Key=k)
        if old:
            logger.info("Respaldos antiguos borrados: %s", old)
        return len(old)
    except Exception:  # noqa: BLE001
        logger.exception("No se pudieron borrar los respaldos antiguos")
        return 0

def upload_to_r2(file_path: str, object_name: str) -> bool:
    """Uploads a file to Cloudflare R2 backup bucket."""
    bucket = os.getenv("R2_BUCKET_BACKUPS")
    account_id = os.getenv("R2_ACCOUNT_ID_BACKUP")
    access_key = os.getenv("R2_ACCESS_KEY_ID_BACKUP")
    secret_key = os.getenv("R2_SECRET_ACCESS_KEY_BACKUP")
    
    if not all([bucket, account_id, access_key, secret_key]):
        print("Error: R2 Backup credentials missing in .env")
        return False

    endpoint_url = f"https://{account_id}.r2.cloudflarestorage.com"
    
    try:
        s3 = boto3.client(
            's3',
            endpoint_url=endpoint_url,
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
            config=Config(signature_version='s3v4')
        )
        s3.upload_file(file_path, bucket, object_name)
        return True
    except Exception as e:
        print(f"Error uploading to R2: {e}")
        return False

def create_db_dump(dest_dir: str | None = None) -> str:
    """Genera un dump .sql de la BD y devuelve la ruta del archivo local.

    A diferencia de run_db_backup, NO sube a R2 ni borra el archivo: está pensado
    para descarga directa (on-demand). El llamador es responsable de eliminar el
    archivo cuando termine de enviarlo. Lanza Exception si el dump falla.

    Va a la carpeta temporal del sistema, NUNCA a app/static: esa carpeta es pública
    (/static) y el respaldo trae los datos de todos los crematorios.
    """
    from urllib.parse import urlparse

    db_url = os.getenv("SQLALCHEMY_DATABASE_URL")
    if not db_url:
        raise Exception("SQLALCHEMY_DATABASE_URL no configurada")

    u = urlparse(db_url)
    host = u.hostname or "127.0.0.1"
    port = str(u.port or 5432)
    db_name = (u.path or "/").lstrip("/").split("?")[0]

    # IMPORTANTE: usar el usuario administrador (superusuario / BYPASSRLS). El
    # usuario de la app está sujeto a Row-Level Security y pg_dump fallaría con
    # "query would be affected by row-level security policy". Caemos al usuario
    # de la URL solo si no hay credenciales admin configuradas.
    user = os.getenv("DB_ADMIN_USER") or u.username
    password = os.getenv("DB_ADMIN_PASS") or u.password or ""

    timestamp = tz.get_now().strftime("%Y%m%d_%H%M%S")
    # Formato custom de PostgreSQL (-Fc): comprimido y restaurable con pg_restore
    # (soporta --clean --if-exists y la herramienta "Restore" de pgAdmin). Evita el
    # problema de los meta-comandos \restrict del SQL plano al restaurar por GUI.
    filename = f"backup_{db_name}_{timestamp}.dump"
    dest_dir = dest_dir or tempfile.gettempdir()
    os.makedirs(dest_dir, exist_ok=True)
    file_path = os.path.join(dest_dir, filename)

    import shutil
    pg_dump_path = shutil.which("pg_dump")

    if pg_dump_path:
        env = {**os.environ, "PGPASSWORD": password}
        command = [pg_dump_path, "-h", host, "-p", port, "-U", user, "-d", db_name, "-Fc", "-f", file_path]
        result = subprocess.run(command, env=env, capture_output=True, text=True)
        if result.returncode != 0:
            if os.path.exists(file_path):
                os.remove(file_path)
            raise Exception(f"pg_dump falló: {(result.stderr or '')[:300]}")
    else:
        # Fallback: ejecutar pg_dump dentro del contenedor de Postgres.
        # -Fc produce salida BINARIA por stdout: el archivo se abre en modo binario.
        container = os.getenv("BACKUP_PG_CONTAINER", "postgres_db")
        with open(file_path, "wb") as outfile:
            command = ["docker", "exec", "-e", f"PGPASSWORD={password}", container,
                       "pg_dump", "-U", user, "-Fc", db_name]
            result = subprocess.run(command, stdout=outfile, stderr=subprocess.PIPE)
        if result.returncode != 0:
            err = (result.stderr or b"").decode("utf-8", "replace")[:300]
            if os.path.exists(file_path):
                os.remove(file_path)
            raise Exception(f"docker pg_dump falló: {err}")

    return file_path


def run_db_backup(db: Session = None) -> str:
    """Genera un dump de la BD (formato custom) y lo sube a Cloudflare R2.
    Devuelve el estado final: "success" o "error: …".

    Reutiliza create_db_dump (que usa el usuario admin para evitar RLS).

    IMPORTANTE: esta función corre como BackgroundTask, después de que el request
    HTTP terminó. Por eso abre SIEMPRE su propia sesión de BD: la sesión del
    request ya estaría cerrada y los commits de estado no persistirían (eso dejaba
    el estado atascado en 'in_progress'). El parámetro `db` se ignora.
    """
    from app.database import SessionLocal

    def _set_status(status: str, set_time: bool = False):
        from app.core.tenant_context import apply_bypass_rls
        session = SessionLocal()
        try:
            # sys_saas_config solo se escribe con bypass de RLS: sin esto el UPDATE
            # no afectaba filas, el estado quedaba en 'in_progress' para siempre y el
            # respaldo automático no volvía a correr.
            apply_bypass_rls(session)
            config = session.query(models.SaaSConfig).first()
            if config:
                if set_time:
                    config.last_backup_at = tz.get_now()
                config.last_backup_status = status
                session.commit()
        except Exception as e:
            print(f"No se pudo actualizar el estado del respaldo: {e}")
        finally:
            session.close()

    try:
        file_path = create_db_dump()
    except Exception as e:
        print(f"Backup service exception: {e}")
        status = f"error: {str(e)[:200]}"
        _set_status(status)
        return status

    filename = os.path.basename(file_path)
    try:
        print(f"Uploading backup: {filename}")
        success = upload_to_r2(file_path, f"backups/{filename}")
        status = "success" if success else "error: no se pudo subir al bucket de respaldos"
        _set_status(status, set_time=success)
        print(f"Backup completed: {status}")
        if success:
            prune_old_backups()
        return status
    finally:
        # Limpiar el archivo local pase lo que pase
        if os.path.exists(file_path):
            os.remove(file_path)
