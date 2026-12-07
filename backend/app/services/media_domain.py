"""Cambio de la dirección pública de los archivos (p. ej. pub-….r2.dev → media.vinzer.cl).

Las URLs se guardan completas en muchas tablas (texto, JSON y el HTML de los certificados):
aquí se reemplaza la dirección en TODAS las columnas de texto, en una sola transacción.
Los archivos no se mueven. Lo usa scripts/change_media_domain.py.
"""
from __future__ import annotations

import random
import re
from concurrent.futures import ThreadPoolExecutor

import requests
from sqlalchemy import text
from sqlalchemy.orm import Session

# Historial: se conserva como ocurrió
SKIP_TABLES = {"alembic_version", "sys_audit_logs", "audit_logs"}

_COLUMNS = """
SELECT c.relname, a.attname, format_type(a.atttypid, NULL)
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
  AND format_type(a.atttypid, NULL) IN
      ('text', 'character varying', 'json', 'jsonb', 'text[]', 'character varying[]')
ORDER BY 1, 2
"""


class DomainError(Exception):
    pass


def clean_base(url: str) -> str:
    base = (url or "").strip().rstrip("/")
    if not re.fullmatch(r"https://[a-z0-9.-]+\.[a-z]{2,}", base):
        raise DomainError(f"Dirección no válida: «{url}». Ejemplo: https://media.vinzer.cl")
    return base


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def find(db: Session, old: str) -> list[dict]:
    """Columnas que contienen la dirección: [{table, column, type, rows}]."""
    out = []
    for table, column, ctype in db.execute(text(_COLUMNS)).all():
        if table in SKIP_TABLES:
            continue
        rows = db.execute(text(f"SELECT count(*) FROM {_q(table)} WHERE strpos({_q(column)}::text, :o) > 0"),
                          {"o": old + "/"}).scalar()
        if rows:
            out.append({"table": table, "column": column, "type": ctype, "rows": rows})
    return out


def sample_keys(db: Session, old: str, hits: list[dict], limit: int = 60) -> list[str]:
    """Claves de archivos al azar, tomadas de todas las columnas encontradas."""
    keys: set[str] = set()
    pattern = re.compile(re.escape(old) + r"/([A-Za-z0-9_./%~-]+)")
    for h in hits:
        values = db.execute(text(
            f"SELECT {_q(h['column'])}::text FROM {_q(h['table'])} "
            f"WHERE strpos({_q(h['column'])}::text, :o) > 0 ORDER BY random() LIMIT 20"), {"o": old + "/"}).scalars()
        for v in values:
            keys.update(pattern.findall(v))
    return random.sample(sorted(keys), min(limit, len(keys)))


def _status(url: str) -> int:
    try:
        return requests.head(url, timeout=15, allow_redirects=False).status_code
    except requests.RequestException:
        return 0


def missing_in_new(old: str, new: str, keys: list[str]) -> list[str]:
    """Archivos que no abren en la dirección nueva, salvo los que ya no existían en la antigua."""
    def check(key: str) -> str | None:
        if _status(f"{new}/{key}") == 200 or _status(f"{old}/{key}") == 404:
            return None
        return key
    with ThreadPoolExecutor(max_workers=8) as pool:
        return [k for k in pool.map(check, keys) if k]


def replace(db: Session, old: str, new: str, hits: list[dict]) -> int:
    """Reemplaza sin confirmar (el commit lo hace quien llama). Devuelve filas cambiadas."""
    total = 0
    for h in hits:
        col = _q(h["column"])
        total += db.execute(text(
            f"UPDATE {_q(h['table'])} SET {col} = CAST(replace({col}::text, :o, :n) AS {h['type']}) "
            f"WHERE strpos({col}::text, :o) > 0"), {"o": old + "/", "n": new + "/"}).rowcount
    left = find(db, old)
    if left:
        raise DomainError("Quedaron direcciones sin cambiar en: "
                          + ", ".join(f"{x['table']}.{x['column']}" for x in left))
    return total
