"""Contraseña inicial de los usuarios que crean los scripts: nunca va escrita en el código."""
import getpass
import os

MIN_LENGTH = 10


def initial_password(who: str) -> str:
    """La de la variable INITIAL_PASSWORD o, si no está, la que se escribe en la terminal."""
    value = os.getenv("INITIAL_PASSWORD") or getpass.getpass(f"Contraseña para {who}: ")
    if len(value) < MIN_LENGTH:
        raise SystemExit(f"La contraseña debe tener al menos {MIN_LENGTH} caracteres. No se creó nada.")
    return value
