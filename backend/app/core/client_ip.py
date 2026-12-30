"""
Resolución de la IP real del cliente detrás del reverse proxy (Traefik).

En producción, request.client.host es la IP del proxy, no la del cliente.
Traefik añade X-Forwarded-For con la cadena de saltos; el primer valor es
la IP original del cliente. Solo confiamos en el header cuando la conexión
directa proviene de una red privada (el proxy del docker-compose); si el
backend quedara expuesto directo a internet, el header podría falsificarse.
"""
import hashlib
import ipaddress
import secrets

from fastapi import Request


def _is_private(host: str) -> bool:
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return ip.is_private or ip.is_loopback


def _garden_visitor(request: Request) -> str | None:
    """IP del visitante que informa el servidor del jardín; solo se acepta con su clave secreta."""
    from app.core.config import settings
    key, ip = request.headers.get("x-garden-key"), request.headers.get("x-garden-client-ip")
    if not (key and ip and settings.GARDEN_KEY) or not secrets.compare_digest(key.encode(), settings.GARDEN_KEY.encode()):
        return None
    try:
        return str(ipaddress.ip_address(ip.strip()))
    except ValueError:
        return None


def hashed_client_ip(request: Request) -> str:
    """Huella de la IP para limitar por visitante sin guardar la IP."""
    from app.core.config import settings
    return hashlib.sha256(f"{settings.SECRET_KEY}:{get_client_ip(request)}".encode()).hexdigest()


def get_client_ip(request: Request) -> str:
    visitor = _garden_visitor(request)
    if visitor:
        return visitor
    direct = request.client.host if request.client else ""

    # Solo honramos X-Forwarded-For si quien nos habla es el proxy interno.
    if direct and _is_private(direct):
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            # Traefik AÑADE la IP del cliente al final del header (no lo sobreescribe),
            # por lo que el primer valor puede venir falsificado por el cliente.
            # Con exactamente un proxy de confianza, el último valor es el que
            # añadió Traefik y es el único confiable.
            last = forwarded.split(",")[-1].strip()
            if last:
                return last

    return direct or "unknown"
