"""Estudio de mercado: documento de mejoras de cada crematorio (Markdown, uno solo).

Se escribe en el panel o se sube un .md/.txt; se «optimiza» (UTF-8 sin BOM, saltos de línea \\n,
sin espacios al final de línea ni caracteres de control, como mucho una línea en blanco seguida)
y se guarda en R2 `market/{id}/mejoras-{uuid}.md` (o static/storage sin R2). Cada versión usa una
clave nueva (R2 se sirve con caché immutable) y la anterior se borra después del commit.
"""
from __future__ import annotations

import os
import re
import uuid

from fastapi import HTTPException

from app.core.config import settings
from app.utils.r2 import delete_file_from_r2, get_r2_client, upload_file_to_r2

MAX_UPLOAD_BYTES = 300 * 1024
MAX_CHARS = 100_000
ALLOWED_EXT = {".md", ".markdown", ".txt"}

_STORAGE_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "static", "storage"))
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def decode(raw: bytes) -> str:
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(400, "El archivo supera 300 KB")
    if b"\x00" in raw:
        raise HTTPException(400, "El archivo no es de texto")
    for enc in ("utf-8-sig", "cp1252"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    raise HTTPException(400, "No se pudo leer el archivo (usa UTF-8)")


def optimize(text: str) -> str:
    text = (text or "").replace("﻿", "").replace("\r\n", "\n").replace("\r", "\n").replace("\t", "    ")
    text = _CONTROL.sub("", text)
    lines = [ln.rstrip() for ln in text.split("\n")]
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    if len(text) > MAX_CHARS:
        raise HTTPException(400, f"El documento supera {MAX_CHARS:,} caracteres".replace(",", "."))
    return text


def _local(key: str) -> str:
    return os.path.join(_STORAGE_ROOT, *key.split("/"))


def store(crematory_id: int, text: str) -> dict:
    data = text.encode("utf-8")
    key = f"market/{crematory_id}/mejoras-{uuid.uuid4().hex[:12]}.md"
    if settings.USE_R2:
        import tempfile
        fd, tmp = tempfile.mkstemp(suffix=".md")
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
            url = upload_file_to_r2(tmp, settings.R2_BUCKET_NAME, key, content_type="text/markdown; charset=utf-8")
        finally:
            os.remove(tmp)
        if not url:
            raise HTTPException(502, "No se pudo subir el documento a R2")
    else:
        path = _local(key)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)
        url = f"/storage/{key}"
    return {"key": key, "url": url, "size": len(data)}


def read_bytes(key: str) -> bytes | None:
    """Lee un archivo del estudio (documento o imagen) desde R2 o el disco local."""
    if not key or not key.startswith("market/"):
        return None
    try:
        if settings.USE_R2:
            obj = get_r2_client().get_object(Bucket=settings.R2_BUCKET_NAME, Key=key)
            return obj["Body"].read()
        with open(_local(key), "rb") as f:
            return f.read()
    except Exception as e:  # noqa: BLE001
        print(f"[market_notes] no se pudo leer {key}: {e}")
        return None


def delete(key: str | None) -> None:
    if not key or not key.startswith("market/"):
        return
    try:
        if settings.USE_R2:
            delete_file_from_r2(settings.R2_BUCKET_NAME, key)
        elif os.path.exists(_local(key)):
            os.remove(_local(key))
    except Exception as e:  # noqa: BLE001
        print(f"[market_notes] no se pudo borrar {key}: {e}")


def meta(c) -> dict | None:
    if not c.improvements_key:
        return None
    return {
        "url": c.improvements_url, "filename": c.improvements_filename, "size": c.improvements_size,
        "updated_at": c.improvements_updated_at, "updated_by": c.improvements_updated_by,
    }
