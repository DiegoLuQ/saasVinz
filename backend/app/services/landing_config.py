"""Configuración editable de la web vinzer.cl (sys_landing_config, clave «main_landing»).

Decisión 2026-12-02: los TEXTOS de la web (H1, títulos, descripciones, meta SEO, guías, FAQ) viven solo
en el código del frontend (versionado y renderizado en el servidor para Google). En la base de datos
queda solo lo que se cambia sin programar:

- hero: el fondo de la portada (imagen o video, opacidad, encuadre, póster del video)
- carousel: la galería de fotos
- whatsapp: el botón flotante (teléfono, mensaje, mostrar u ocultar)
- seo.ogImage: la imagen que se ve al compartir el enlace en redes

Los planes y precios salen de sys_subscription_plans (Admin → Planes); el tour, de sys_saas_config.
`clean()` descarta cualquier otra clave (los textos antiguos del Hero y del bloque SEO ya no se usan),
tanto al guardar como al leer, para que nada guardado en la base pueda pisar los textos del código.
"""
from __future__ import annotations

from typing import Any

HERO_KEYS = ("mediaType", "backgroundImage", "bgOpacity", "bgCenter", "bgStretch", "videoPosterUrl")
WHATSAPP_KEYS = ("phone", "message", "show")
SEO_KEYS = ("ogImage",)


def _pick(value: Any, keys: tuple[str, ...]) -> dict:
    if not isinstance(value, dict):
        return {}
    return {k: value[k] for k in keys if k in value and value[k] is not None}


def clean(config: Any) -> dict:
    """Solo las claves que la web usa (ver docstring del módulo)."""
    src = config if isinstance(config, dict) else {}
    out: dict = {
        "hero": _pick(src.get("hero"), HERO_KEYS),
        "whatsapp": _pick(src.get("whatsapp"), WHATSAPP_KEYS),
        "seo": _pick(src.get("seo"), SEO_KEYS),
    }
    if isinstance(src.get("carousel"), dict):
        out["carousel"] = src["carousel"]
    if isinstance(out["seo"].get("ogImage"), str):
        out["seo"]["ogImage"] = out["seo"]["ogImage"].strip()[:500]
        if not out["seo"]["ogImage"].startswith(("https://", "http://", "/")):
            out["seo"].pop("ogImage")
    return out
