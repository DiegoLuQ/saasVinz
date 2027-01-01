"""Correos a la familia sobre su memorial, configurables en Admin → Memoriales → «Correos a familias».

`sys_saas_config.memorial_emails` = {anniversary, digest}. El Jardín Vinzer no tiene correo propio: se explica
en el correo con los datos del memorial (memorial_notifications.send_memorial_welcome_email).
- `anniversary`: cada año, solo si se conoce el día exacto de la partida (memorial_notifications.py).
- `digest`: resumen diario del jardín, solo a quien lo pide (`rec_garden_places.digest`). Solo cantidades.
Ningún correo lleva el PIN. Los periódicos traen un enlace firmado para dejar de recibirlos.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
from datetime import datetime, time
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, or_, text
from sqlalchemy.orm import Session, joinedload

from app import models
from app.api.internal.memorials import models as mem
from app.core.config import settings
from app.core.tenant_context import apply_bypass_rls
from app.services import garden
from app.services import family_notices as fn
from app.utils import tz

logger = logging.getLogger(__name__)

DEFAULTS = {
    "anniversary": {"enabled": True, "hour": 9},
    "digest": {"enabled": True, "hour": 19},
}
HOURS = (8, 20)
WINDOW_HOURS = 3  # si el servidor estaba detenido, se envía hasta 3 horas después; nunca de noche
CHECK_INTERVAL_SECONDS = 600
ADVISORY_LOCK_ID = 815013
NO_ANNIVERSARY_KEY = "sin_aniversario"  # en `diseno` del memorial
ANNIVERSARY, DIGEST = "aniversario", "resumen"  # enlaces de baja


# --------------------------------------------------------------------------- configuración
def config(db: Session) -> dict:
    from app.api.internal.admin.models import SaaSConfig
    row = db.query(SaaSConfig.memorial_emails).first()
    saved = row[0] if row and isinstance(row[0], dict) else {}
    return {k: {**d, **{x: v for x, v in (saved.get(k) or {}).items() if x in d}} for k, d in DEFAULTS.items()}


def save_config(db: Session, data: dict) -> dict:
    """`data` = la misma forma que `config`."""
    from app.api.internal.admin.models import SaaSConfig
    prev, out = config(db), {}
    for key, defaults in DEFAULTS.items():
        item = {**prev[key], **{x: v for x, v in (data.get(key) or {}).items() if x in defaults}}
        if not HOURS[0] <= item["hour"] <= HOURS[1]:
            raise HTTPException(400, f"Elige una hora entre las {HOURS[0]}:00 y las {HOURS[1]}:00.")
        out[key] = item
    cfg = db.query(SaaSConfig).first()
    if cfg is None:
        cfg = SaaSConfig()
        db.add(cfg)
    cfg.memorial_emails = out
    db.commit()
    return out


def overview(db: Session) -> dict:
    """Configuración y qué ha pasado. Requiere bypass (memoriales de varios crematorios)."""
    M, P, G = mem.Memorial, models.Pet, mem.GardenPlace
    active = db.query(func.count(M.id)).join(P, P.id == M.id_mascota).filter(M.status == mem.MemorialStatus.active)
    full = active.filter(P.death_date.isnot(None), P.death_date_precision == "day").scalar()
    return {"config": config(db), "garden_enabled": garden.enabled(), "hours": list(HOURS),
            "stats": {"with_full_date": full, "without_full_date": active.scalar() - full,
                      "digests_on": db.query(func.count(G.id)).filter(G.digest.is_(True), G.authorized.is_(True)).scalar()}}


def in_window(hour: int, now: datetime) -> bool:
    return hour <= now.hour < hour + WINDOW_HOURS


# --------------------------------------------------------------------------- piezas comunes
def sender(memorial) -> dict:
    """Con la marca del crematorio, o «Vinzer Memorial» si el memorial se creó en Vinzer."""
    from app.services.memorial_notifications import MEMORIAL_SENDER, is_vinzer_memorial
    if is_vinzer_memorial(memorial):
        return {"from_name": MEMORIAL_SENDER, "kicker": MEMORIAL_SENDER}
    t = memorial.tenant
    return {"brand": fn.tenant_brand(t), "reply_to": t.email or None, "kicker": t.name}


def signature(memorial) -> str:
    """Quién firma, para el pie del correo."""
    return "el equipo de " + (sender(memorial).get("from_name") or memorial.tenant.name)


def _customer(memorial):
    return memorial.pet.customer if memorial.pet else None


def email_of(memorial) -> str:
    c = _customer(memorial)
    return (c.email or "").strip() if c else ""


def photo_of(memorial) -> str | None:
    url = memorial.main_image_url or (memorial.pet.image_url if memorial.pet else None)
    return url if url and url.startswith(("http://", "https://")) else None


async def _pause() -> None:
    from app.services.email import BATCH_EMAIL_DELAY_SECONDS
    if BATCH_EMAIL_DELAY_SECONDS > 0:
        await asyncio.sleep(BATCH_EMAIL_DELAY_SECONDS)


# --------------------------------------------------------------------------- dejar de recibirlos
def _signature(kind: str, uuid: str) -> str:
    key = hmac.new(settings.SECRET_KEY.encode(), b"memorial-emails", hashlib.sha256).digest()
    return hmac.new(key, f"{kind}.{uuid}".encode(), hashlib.sha256).hexdigest()[:40]


def unsubscribe_link(memorial, kind: str) -> dict:
    """Abre una página con un botón: los antivirus abren los enlaces solos y no deben dar de baja a nadie."""
    from app.services.memorial_notifications import _memorial_base_url
    uuid = str(memorial.id_recuerdo)
    label = {ANNIVERSARY: "No recibir más este recordatorio", DIGEST: "No recibir más este resumen"}[kind]
    return {"label": label, "url": f"{_memorial_base_url()}/memorials/avisos/{kind}.{uuid}.{_signature(kind, uuid)}"}


def _group_places(db: Session, memorial) -> list:
    root = memorial.principal_id or memorial.id
    return (db.query(mem.GardenPlace).join(mem.Memorial, mem.Memorial.id == mem.GardenPlace.id_recuerdo)
            .filter(or_(mem.Memorial.id == root, mem.Memorial.principal_id == root)).all())


def subscription(db: Session, token: str, subscribed: bool | None = None) -> dict:
    """Estado del enlace del correo; con `subscribed` lo cambia. El resumen es uno por familia, así que la
    baja vale para todas sus mascotas. Requiere bypass."""
    kind, _, rest = token.partition(".")
    uuid, _, sig = rest.partition(".")
    memorial = None
    if kind in (ANNIVERSARY, DIGEST) and hmac.compare_digest(sig.encode(), _signature(kind, uuid).encode()):
        memorial = db.query(mem.Memorial).filter(mem.Memorial.id_recuerdo == UUID(uuid)).first()
    if not memorial or not memorial.pet:
        raise HTTPException(404, "Este enlace no es válido.")
    if kind == DIGEST:
        places = _group_places(db, memorial)
        if subscribed is not None:
            for p in places:
                if subscribed and p.id_recuerdo == memorial.id and not p.digest:
                    p.digest, p.digest_sent_at = True, tz.get_now()
                elif not subscribed:
                    p.digest = False
            db.commit()
        on = any(p.digest for p in places)
    else:
        design = dict(memorial.diseno or {})
        if subscribed is not None:
            design.pop(NO_ANNIVERSARY_KEY, None)
            if not subscribed:
                design[NO_ANNIVERSARY_KEY] = True
            memorial.diseno = design
            db.commit()
        on = not design.get(NO_ANNIVERSARY_KEY)
    return {"kind": kind, "pet_name": memorial.pet.name, "subscribed": on}


# --------------------------------------------------------------------------- resumen diario
def set_digest(db: Session, memorial, on: bool) -> dict:
    place = garden._place(db, memorial)
    if on and not (place and place.authorized and config(db)["digest"]["enabled"]):
        raise HTTPException(409, "El resumen diario no está disponible para este memorial.")
    if on and not email_of(memorial):
        raise HTTPException(409, "Falta el correo de la familia para enviarte el resumen.")
    if place and place.digest != on:
        place.digest = on
        if on:
            place.digest_sent_at = tz.get_now()  # lo anterior no se resume
        db.commit()
    return garden.family_status(db, memorial)


def _news(db: Session, memorial, since: datetime) -> dict:
    """Cantidades desde `since`, y los mensajes que esperan su aprobación (de cualquier fecha)."""
    G, D, R, S = mem.GardenGift, mem.Dedication, mem.Ritual, mem.DedicationStatus
    gifts = db.query(func.count(G.id)).filter(G.id_recuerdo == memorial.id)
    notes = db.query(func.count(D.id_dedicatoria)).filter(D.id_recuerdo == memorial.id)
    return {
        "gifts": gifts.filter(G.created_at > since).scalar(),
        "messages": notes.filter(D.fecha > since, D.estado != S.rechazado).scalar(),
        "candles": db.query(func.count(R.id)).filter(R.id_recuerdo == memorial.id, R.kind == mem.RitualKind.vela.value,
                                                     R.created_at > since).scalar(),
        "pending": gifts.filter(G.approved.is_(False)).scalar() + notes.filter(D.estado == S.pendiente).scalar(),
    }


def _count(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def _news_text(pet: str, n: dict) -> str:
    parts = [_count(n[k], *words) for k, words in (("gifts", ("regalo", "regalos")), ("messages", ("mensaje", "mensajes")),
                                                  ("candles", ("vela", "velas"))) if n[k]]
    listed = parts[0] if len(parts) == 1 else f"{', '.join(parts[:-1])} y {parts[-1]}"
    waiting = (" Hay " + _count(n["pending"], "mensaje", "mensajes") + " por aprobar.") if n["pending"] else ""
    return f"{pet} recibió {listed}.{waiting}"


async def send_digests(db: Session, now: datetime | None = None) -> int:
    """Un correo por familia aunque tenga varias mascotas, y como máximo uno al día."""
    from app.services import email as email_service
    from app.services.memorial_notifications import _first_name, build_memorial_urls
    cfg, now = config(db)["digest"], tz.to_santiago(now or tz.get_now())
    if not (cfg["enabled"] and garden.enabled() and in_window(cfg["hour"], now)):
        return 0
    midnight = datetime.combine(now.date(), time.min, tzinfo=now.tzinfo)
    direct_id, families = garden.direct_tenant_id(db), {}
    rows = garden._query(db).filter(mem.GardenPlace.digest.is_(True), mem.GardenPlace.digest_sent_at < midnight).order_by(mem.Memorial.id)
    for m, place in rows:
        if garden._shown(m, direct_id) and email_of(m):
            families.setdefault((m.principal_id or m.id, email_of(m).lower()), []).append((m, place))
    sent = 0
    for (_, to), pets in families.items():
        news = [(m, n) for m, place in pets for n in (_news(db, m, place.digest_sent_at),) if n["gifts"] or n["messages"] or n["candles"]]
        if not news:
            continue
        first, several = news[0][0], len(news) > 1
        names = [m.pet.name for m, _ in news]
        joined = names[0] if not several else f"{', '.join(names[:-1])} y {names[-1]}"
        cards = [{"title": m.pet.name if several else "Su lugar en el jardín", "text": "",
                  "buttons": [{"label": "Visitar su lugar", "url": garden.place_url(m), "bg": "#047857"}]} for m, _ in news]
        try:
            await email_service.send_action_email(
                to=to, subject=f"Alguien pensó en {joined}", title=f"Dejaron cariño para {joined}",
                paragraphs=[f"Hola, {_first_name(_customer(first).name)}:", *(_news_text(m.pet.name, n) for m, n in news)],
                link_cards=cards, button_label="Administrar con mi PIN",
                button_url=build_memorial_urls(first, first.tenant)["portal_url"],
                footer=f"Te lo enviamos porque activaste el resumen diario.\nCon cariño, {signature(first)}.",
                unsubscribe=unsubscribe_link(first, DIGEST), **sender(first))
        except Exception:  # noqa: BLE001 - se reintenta en la próxima revisión
            logger.exception("No se pudo enviar el resumen del jardín (memorial %s)", first.id)
            continue
        for _, place in pets:
            place.digest_sent_at = now
        db.commit()
        sent += 1
        await _pause()
    return sent


# --------------------------------------------------------------------------- tarea de fondo
async def run_once() -> None:
    from app.database import SessionLocal, engine
    # El bloqueo va en su propia conexión: un commit de la sesión la devolvería al pool (ver backup_scheduler)
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as lock:
        if not lock.execute(text("SELECT pg_try_advisory_lock(:id)"), {"id": ADVISORY_LOCK_ID}).scalar():
            return
        db = SessionLocal()
        try:
            apply_bypass_rls(db)
            await send_digests(db)
        finally:
            db.close()
            lock.execute(text("SELECT pg_advisory_unlock(:id)"), {"id": ADVISORY_LOCK_ID})


async def scheduler_loop() -> None:
    await asyncio.sleep(120)
    while True:
        try:
            await run_once()
        except Exception:  # noqa: BLE001
            logger.exception("Error en la tarea de correos de memoriales")
        await asyncio.sleep(CHECK_INTERVAL_SECONDS)
