"""Estudio de mercado (SuperAdmin): ficha de cada crematorio de Chile, bitácora, actividad en
redes / sitio web y un puntaje de «qué tan buen cliente de Vinzer sería».

La actividad se arma solo con lo que el SuperAdmin anota en la bitácora: cada «Revisión de
actividad» guarda el día en que se revisó (`observed_on`) y la fecha del último post o
actualización que se vio (`last_activity_on`). Comparando revisiones del mismo canal se sabe si
publicó de nuevo, cuántos días pasaron entre publicaciones o si sigue sin actualizar.
"""
from __future__ import annotations

from datetime import date
from typing import Iterable, Optional

from app.utils import tz

REGIONS = [
    "Arica y Parinacota", "Tarapacá", "Antofagasta", "Atacama", "Coquimbo", "Valparaíso",
    "Metropolitana", "O'Higgins", "Maule", "Ñuble", "Biobío", "La Araucanía", "Los Ríos",
    "Los Lagos", "Aysén", "Magallanes",
]
STATUSES = ["nuevo", "investigando", "contactado", "demo", "cliente", "descartado"]
STATUS_LABELS = {
    "nuevo": "Nuevo", "investigando": "Investigando", "contactado": "Contactado",
    "demo": "Demo", "cliente": "Cliente", "descartado": "Descartado",
}
# Canales con actividad que se puede revisar (último post / última actualización).
ACTIVITY_CHANNELS = ["instagram", "facebook", "tiktok", "website"]
CHANNEL_LABELS = {
    "instagram": "Instagram", "facebook": "Facebook", "tiktok": "TikTok", "website": "Sitio web",
    "google": "Google", "whatsapp": "WhatsApp", "phone": "Teléfono", "email": "Correo",
    "visit": "Visita", "other": "Otro",
}
CONTACT_CHANNELS = ["whatsapp", "phone", "email", "visit", "other"]
KINDS = ["note", "activity", "reviews", "contact", "status"]

# Días desde la última publicación: hasta ACTIVE_DAYS = activo; hasta SLOW_DAYS = poco activo.
ACTIVE_DAYS = 14
SLOW_DAYS = 45


def today() -> date:
    return tz.get_now().date()


def fmt(d: Optional[date]) -> str:
    return d.strftime("%d-%m-%Y") if d else "—"


def _days(n: int) -> str:
    return "1 día" if n == 1 else f"{n} días"


def _post_word(channel: str) -> tuple[str, str]:
    """(«post» / «actualización», «publicó» / «actualizó»)."""
    return ("actualización", "Actualizó") if channel == "website" else ("post", "Publicó")


def _last(noun: str) -> str:
    return "Última actualización" if noun == "actualización" else f"Último {noun}"


def _none_new(noun: str) -> str:
    return "Sin actualizaciones nuevas" if noun == "actualización" else "Sin posts nuevos"


def _prev(noun: str) -> str:
    return "la actualización anterior" if noun == "actualización" else "el post anterior"


def _activity_obs(observations: Iterable, channel: str) -> list:
    return sorted(
        (o for o in observations if o.kind == "activity" and o.channel == channel and o.last_activity_on),
        key=lambda o: (o.observed_on, o.id or 0),
    )


def activity_state(days_since: Optional[int]) -> str:
    if days_since is None:
        return "unknown"
    if days_since <= ACTIVE_DAYS:
        return "active"
    if days_since <= SLOW_DAYS:
        return "slow"
    return "inactive"


def channel_activity(observations: Iterable, channel: str, ref: Optional[date] = None) -> dict:
    """Resumen de un canal a partir de sus revisiones."""
    ref = ref or today()
    checks = _activity_obs(observations, channel)
    if not checks:
        return {"channel": channel, "label": CHANNEL_LABELS[channel], "checks": 0, "state": "unknown",
                "last_activity_on": None, "days_since": None, "previous_activity_on": None,
                "gap_days": None, "avg_gap_days": None, "last_checked_on": None, "unchanged_since": None}
    dates = sorted({o.last_activity_on for o in checks})
    last = dates[-1]
    prev = dates[-2] if len(dates) > 1 else None
    gaps = [(b - a).days for a, b in zip(dates, dates[1:])]
    # Desde qué revisión se ve el mismo último post (si hubo varias revisiones sin cambios).
    first_seen = next(o.observed_on for o in checks if o.last_activity_on == last)
    unchanged = first_seen if checks[-1].observed_on > first_seen else None
    days_since = max((ref - last).days, 0)
    return {
        "channel": channel,
        "label": CHANNEL_LABELS[channel],
        "checks": len(checks),
        "state": activity_state(days_since),
        "last_activity_on": last,
        "days_since": days_since,
        "previous_activity_on": prev,
        "gap_days": (last - prev).days if prev else None,
        "avg_gap_days": round(sum(gaps) / len(gaps), 1) if gaps else None,
        "last_checked_on": checks[-1].observed_on,
        "unchanged_since": unchanged,
    }


def activity(observations: Iterable, ref: Optional[date] = None) -> list[dict]:
    obs = list(observations)
    return [channel_activity(obs, ch, ref) for ch in ACTIVITY_CHANNELS]


def summaries(observations: Iterable) -> dict[int, str]:
    """Texto automático de cada revisión de actividad / medición de reseñas, comparado con la
    anterior del mismo canal: «Último post el 12-11-2026 (hace 9 días). Pasaron 10 días desde el
    post anterior (02-11-2026).» o «Sin publicaciones nuevas desde la revisión del …»."""
    obs = sorted(observations, key=lambda o: (o.observed_on, o.id or 0))
    out: dict[int, str] = {}
    last_by_channel: dict[str, object] = {}
    last_reviews = None
    for o in obs:
        if o.kind == "activity" and o.channel in ACTIVITY_CHANNELS and o.last_activity_on:
            noun, verb = _post_word(o.channel)
            ago = max((o.observed_on - o.last_activity_on).days, 0)
            prev = last_by_channel.get(o.channel)
            if prev is None:
                txt = f"{_last(noun)} el {fmt(o.last_activity_on)} (hace {_days(ago)} al revisarlo)."
            elif o.last_activity_on == prev.last_activity_on:
                txt = (f"{_none_new(noun)} desde la revisión del {fmt(prev.observed_on)}: "
                       f"sigue el del {fmt(o.last_activity_on)} (hace {_days(ago)}).")
            elif o.last_activity_on > prev.last_activity_on:
                gap = (o.last_activity_on - prev.last_activity_on).days
                txt = (f"{verb} de nuevo: {_last(noun).lower()} el {fmt(o.last_activity_on)} (hace {_days(ago)}). "
                       f"Pasaron {_days(gap)} desde {_prev(noun)} ({fmt(prev.last_activity_on)}).")
            else:
                txt = (f"{_last(noun)} el {fmt(o.last_activity_on)}, anterior al registrado el "
                       f"{fmt(prev.observed_on)} ({fmt(prev.last_activity_on)}): revisar la fecha.")
            out[o.id] = txt
            if prev is None or o.last_activity_on >= prev.last_activity_on:
                last_by_channel[o.channel] = o
        elif o.kind == "reviews" and (o.rating is not None or o.reviews is not None):
            parts = []
            if o.rating is not None:
                parts.append(f"{o.rating:.1f} ★")
            if o.reviews is not None:
                parts.append(f"{o.reviews} reseñas")
            txt = "Google: " + " · ".join(parts) + "."
            if last_reviews is not None:
                diff = []
                if o.reviews is not None and last_reviews.reviews is not None:
                    d = o.reviews - last_reviews.reviews
                    diff.append(f"{'+' if d >= 0 else ''}{d} reseñas")
                if o.rating is not None and last_reviews.rating is not None and o.rating != last_reviews.rating:
                    diff.append(f"puntuación {last_reviews.rating:.1f} → {o.rating:.1f}")
                if diff:
                    txt += f" Desde la medición del {fmt(last_reviews.observed_on)}: {', '.join(diff)}."
            out[o.id] = txt
            last_reviews = o
    return out


def latest_reviews(observations: Iterable):
    revs = [o for o in observations if o.kind == "reviews" and (o.rating is not None or o.reviews is not None)]
    return max(revs, key=lambda o: (o.observed_on, o.id or 0)) if revs else None


def score(c, act: list[dict]) -> dict:
    """Puntaje 0–100 de potencial como cliente de Vinzer (sin dato = no suma):
    - Volumen (30): reseñas en Google o cremaciones al mes estimadas.
    - Oportunidad (40): lo que le falta y Vinzer resuelve (formulario, seguimiento, certificado, catálogo).
    - Cuida su imagen (30): actividad en redes / web, sitio web y buena puntuación.
    - Ya usa otro sistema: −15."""
    breakdown = []

    vol = 0
    r = c.google_reviews or 0
    if r >= 200:
        vol = 30
    elif r >= 100:
        vol = 24
    elif r >= 50:
        vol = 18
    elif r >= 20:
        vol = 12
    elif r >= 1:
        vol = 6
    m = c.estimated_monthly or 0
    vol_m = 30 if m >= 40 else 24 if m >= 25 else 15 if m >= 10 else 8 if m > 0 else 0
    vol = max(vol, vol_m)
    breakdown.append({"key": "volume", "label": "Volumen (reseñas / cremaciones al mes)", "points": vol, "max": 30})

    opp = 0
    for flag, pts in ((c.has_online_form, 14), (c.has_tracking, 14), (c.has_certificate, 7), (c.has_price_catalog, 5)):
        if flag is False:
            opp += pts
    breakdown.append({"key": "opportunity", "label": "Oportunidad (lo que le falta y Vinzer resuelve)", "points": opp, "max": 40})

    img = 0
    states = [a["state"] for a in act if a["channel"] != "website"]
    if "active" in states:
        img += 18
    elif "slow" in states:
        img += 9
    if c.website:
        img += 6
    if c.google_rating is not None and c.google_rating >= 4.5:
        img += 6
    breakdown.append({"key": "image", "label": "Cuida su imagen (redes, sitio web, puntuación)", "points": img, "max": 30})

    penalty = -15 if (c.other_system or "").strip() else 0
    if penalty:
        breakdown.append({"key": "other_system", "label": f"Ya usa otro sistema ({c.other_system.strip()})", "points": penalty, "max": 0})

    total = max(0, min(100, vol + opp + img + penalty))
    label, tone = ("Alto potencial", "good") if total >= 70 else ("Potencial medio", "mid") if total >= 45 else ("Bajo potencial", "bad")
    missing = [n for n, v in (("formulario online", c.has_online_form), ("seguimiento", c.has_tracking),
                              ("certificado", c.has_certificate), ("catálogo con precios", c.has_price_catalog)) if v is None]
    return {"score": total, "label": label, "tone": tone, "breakdown": breakdown, "unknown": missing}


# ===== Serialización =====

_FIELDS = [
    "id", "name", "region", "commune", "address", "phone", "whatsapp", "email", "website", "instagram",
    "facebook", "tiktok", "google_maps_url", "google_rating", "google_reviews", "google_measured_on",
    "founded_year", "estimated_monthly", "has_online_form", "has_tracking", "has_certificate",
    "has_price_catalog", "other_system", "status", "responsible", "next_action", "next_action_on", "notes",
    "linked_tenant_id", "created_at", "updated_at",
]


def row(c) -> dict:
    obs = list(c.observations)
    act = activity(obs)
    data = {f: getattr(c, f) for f in _FIELDS}
    data["score"] = score(c, act)
    data["activity"] = [{k: a[k] for k in ("channel", "label", "state", "last_activity_on", "days_since")} for a in act]
    data["observations_count"] = len(obs)
    data["images_count"] = len(c.images)
    data["has_improvements"] = bool(c.improvements_key)
    data["images_bytes"] = sum(i.file_size or 0 for i in c.images)
    data["improvements_bytes"] = (c.improvements_size or 0) if c.improvements_key else 0
    data["storage_bytes"] = data["images_bytes"] + data["improvements_bytes"]
    data["last_observed_on"] = max((o.observed_on for o in obs), default=None)
    return data


def full(c) -> dict:
    obs = list(c.observations)
    act = activity(obs)
    texts = summaries(obs)
    data = {f: getattr(c, f) for f in _FIELDS}
    data["score"] = score(c, act)
    data["activity"] = act
    data["observations"] = [
        {
            "id": o.id, "kind": o.kind, "channel": o.channel, "observed_on": o.observed_on,
            "last_activity_on": o.last_activity_on, "rating": o.rating, "reviews": o.reviews,
            "text": o.text, "summary": texts.get(o.id), "author_name": o.author_name, "created_at": o.created_at,
        }
        for o in sorted(obs, key=lambda o: (o.observed_on, o.id or 0), reverse=True)
    ]
    from app.services import market_images
    data["images"] = [market_images.serialize(i) for i in sorted(
        c.images, key=lambda i: (i.taken_on or date.min, i.id or 0), reverse=True)]
    from app.services import market_notes
    data["improvements"] = market_notes.meta(c)
    return data


def apply_reviews(c, observations: Iterable) -> None:
    """La ficha muestra siempre la medición de Google más reciente de la bitácora."""
    last = latest_reviews(observations)
    if last is None:
        return
    if last.rating is not None:
        c.google_rating = last.rating
    if last.reviews is not None:
        c.google_reviews = last.reviews
    c.google_measured_on = last.observed_on
