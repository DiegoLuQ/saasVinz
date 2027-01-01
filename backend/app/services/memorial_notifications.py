"""
Servicio de notificaciones para Muros de Recuerdos / Memoriales Digitales.

Funcionalidades:
1. Envío de credenciales y bienvenida a la familia (al activar o solicitar reenvío).
2. Notificación en tiempo real cuando alguien enciende una vela o gesto simbólico (con cooldown anti-spam).
3. Notificación en tiempo real cuando alguien deja una dedicatoria de condolencia.
4. Recordatorio anual de aniversario luctuoso ("Hoy se cumple X año de que tu mascota es un angelito").
"""

from __future__ import annotations

import logging
import re
import unicodedata
from datetime import datetime
from urllib.parse import urlparse

from sqlalchemy.orm import Session, joinedload
from sqlalchemy.orm.attributes import flag_modified
from sqlalchemy import extract

from app import models
from app.api.internal.memorials import models as mem_models
from app.core.config import settings
from app.services.email import send_action_email
from app.services.family_notices import tenant_brand
from app.utils import tz

logger = logging.getLogger(__name__)

CANDLE_NOTIFICATION_COOLDOWN_SECONDS = 900  # 15 minutos entre avisos de velas


def slugify(text: str | None) -> str:
    if not text:
        return "memorial"
    text = unicodedata.normalize("NFD", str(text))
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    text = re.sub(r"[^\w\s-]", "", text.lower().strip())
    return re.sub(r"[-\s]+", "-", text) or "memorial"


MEMORIAL_SENDER = "Vinzer Memorial"  # remitente de los memoriales creados en Vinzer (/crear o Admin)


def is_vinzer_memorial(memorial: mem_models.Memorial) -> bool:
    return (memorial.diseno or {}).get("origen") in {"web", "invitacion", "admin"}


def _vinzer_welcome(memorial: mem_models.Memorial, first_name: str, pin: str) -> dict:
    """Textos de bienvenida de un memorial creado en Vinzer. Sin «él/ella»: no sabemos su género."""
    name = memorial.pet.name
    own = (memorial.msg_despedida or "").strip()
    return {
        "subject": f"🕊️ El recuerdo de {name} ya tiene su lugar",
        "title": f"{name} ya tiene su lugar",
        "paragraphs": [
            f"Hola, {first_name}:",
            f"Sabemos cuánto duele despedirse, y que la casa se siente distinta sin {name}. Gracias por confiarnos algo tan valioso como su recuerdo.",
            "Su memorial ya está en línea. Es un rincón tranquilo al que puedes volver cuando quieras: para mirar sus fotos, "
            "encenderle una velita en los días difíciles y leer el cariño de quienes también compartieron su vida.",
            "No hay apuro. Cuida cada detalle a tu ritmo y, cuando te sientas en paz con ello, compártelo con quienes le quisieron.",
        ],
        "rows": [("En memoria de", name), ("Tu PIN", pin)],
        # La frase por defecto del sistema no son palabras de la familia
        "notice": {"title": f"Tus palabras para {name}", "text": own} if own and not own.startswith("En memoria de ") else None,
        "button_label": f"🕊️ Visitar a {name}",
        "footer": "Guarda este correo: con tu PIN podrás administrar el memorial cuando lo necesites.\n\n"
                  "El amor que nos dejan no se va: se queda con nosotros.\nCon cariño, el equipo de Vinzer Memorial.",
        "kicker": MEMORIAL_SENDER,
        "from_name": MEMORIAL_SENDER,
        "preheader": f"Un rincón tranquilo para volver a {name} siempre que quieras.",
    }


def _first_name(name: str | None) -> str:
    return (name or "").strip().split(" ")[0] or "Familia"


def _memorial_base_url() -> str:
    """Obtiene la URL base para memoriales (subdominio memorial.)."""
    parsed = urlparse(settings.FRONTEND_URL)
    host = parsed.netloc
    if host.startswith("www."):
        host = host[4:]
    return f"{parsed.scheme or 'http'}://memorial.{host}"


def build_memorial_urls(memorial: mem_models.Memorial, tenant: models.Tenant) -> dict[str, str]:
    base = _memorial_base_url()
    tenant_slug = slugify(tenant.slug or tenant.name or "memorial")
    pet_name = slugify(memorial.pet.name if memorial.pet else "mascota")
    id_recuerdo = str(memorial.id_recuerdo)

    # Enlace corto (con el largo como respaldo para memoriales sin código)
    public_url = (f"{base}/{tenant_slug}/{pet_name}-{memorial.short_code}" if memorial.short_code
                  else f"{base}/memorials/v/{tenant_slug}/{pet_name}/{id_recuerdo}")
    portal_url = f"{base}/memorials/m/{id_recuerdo}/login"

    return {
        "public_url": public_url,
        "portal_url": portal_url,
    }


def _get_customer(memorial: mem_models.Memorial) -> models.Customer | None:
    if memorial.pet and memorial.pet.customer:
        return memorial.pet.customer
    return None


SAMPLE_NOTE = "Imagen de ejemplo. El diseño cambia según el plan del memorial."


def memorial_link_cards(db: Session, memorial: mem_models.Memorial, urls: dict[str, str]) -> list[dict]:
    """Recuadros del correo: qué es el memorial, el jardín (solo si esta familia lo tiene disponible) y compartir.

    El jardín aparece cuando está publicado y, en memoriales de crematorios, si el crematorio participa
    (plan con `configuracion:jardin`, ULTRA, y aceptó). Lo decide `garden.family_status`, como en gestión.
    """
    from urllib.parse import quote

    from app.services import garden, memorial_contracts, memorial_plans
    name, url = memorial.pet.name, urls["public_url"]
    images = f"{settings.FRONTEND_URL.rstrip('/')}/images/memorial-guia"
    how = f"{_memorial_base_url()}/como-funciona"
    share = f"Este es el memorial de {name}. Puedes encenderle una velita y dejarle un mensaje: {url}"
    cards = [{
        "title": "¿Qué es el memorial?",
        "text": f"Una página en internet para recordar a {name}. Se abre desde cualquier celular o computador.",
        "image_url": f"{images}/memorial.jpg", "image_note": SAMPLE_NOTE,
        "steps": [
            "Entra con tu PIN. Solo tu familia puede administrarlo.",
            "Elige sus fotos, sus palabras y el diseño.",
            "Compártelo: quienes le quisieron podrán encenderle una vela y dejarle un mensaje. Tú apruebas los mensajes.",
        ],
        "buttons": [{"label": "Administrar con mi PIN", "url": urls["portal_url"], "bg": "#0A192F"}],
        "link": {"label": "Ver cómo funciona", "url": how},
    }]
    st = garden.family_status(db, memorial)
    if st["available"] and not st["hidden"] and (st["visible"] or not st["is_private"]):
        visible = st["visible"]
        # Claro familiar: qué falta para abrirlo
        claro = []
        if memorial_plans.features_of(memorial_plans.plan_of(db, memorial))[memorial_plans.FAMILY_GARDEN]:
            group = memorial_contracts.group_of(db, memorial)
            if len(group) < 2 or not memorial_contracts.is_linked(group[0]):
                claro = ["Tu plan incluye un claro para tu familia, donde tus mascotas están juntas. "
                         + ("Se abre cuando agregas a la segunda." if len(group) < 2 else "Ábrelo enlazando sus memoriales con tu PIN.")]
        cards.append({
            "title": f"{name} tiene un lugar en el Jardín Vinzer" if visible else "¿Qué es el Jardín Vinzer?",
            "text": f"Un jardín en 3D donde {name} {'tiene' if visible else 'puede tener'} su propio lugar, con su foto y un árbol. "
                    "Se recorre desde el celular o el computador. Es gratis y puedes retirarlo cuando quieras.",
            "image_url": f"{images}/jardin.jpg", "image_note": SAMPLE_NOTE,
            "steps": [
                "Ya está en el jardín: cualquier persona puede visitarlo." if visible
                else f"Entra con tu PIN y activa «Un lugar para {name} en el jardín».",
                "Elige su árbol desde el mismo jardín, con tu PIN.",
                "Visítalo cuando quieras. Otras personas pueden encenderle una vela o dejarle un regalo.",
                *claro,
            ],
            "buttons": [{"label": "Visitar su lugar", "url": st["url"], "bg": "#047857"} if visible
                        else {"label": "Darle un lugar en el jardín", "url": urls["portal_url"], "bg": "#047857"}],
            "link": {"label": "Ver cómo es el jardín", "url": f"{how}#jardin"},
        })
    cards.append({
        "title": f"Comparte el memorial de {name}",
        "text": "Envía el enlace a quienes también le quisieron.",
        "buttons": [
            {"label": "Compartir por WhatsApp", "url": f"https://wa.me/?text={quote(share)}", "bg": "#128C7E"},
            {"label": "Compartir en Facebook", "url": f"https://www.facebook.com/sharer/sharer.php?u={quote(url, safe='')}", "bg": "#1558B0"},
            {"label": "Compartir por correo", "url": f"mailto:?subject={quote(f'El memorial de {name}')}&body={quote(share)}", "bg": "#475569"},
        ],
    })
    return cards


async def send_memorial_welcome_email(
    db: Session,
    memorial_id: int,
    to_email: str | None = None,
) -> dict:
    """
    Envía a la familia las credenciales de su memorial digital con su PIN de acceso,
    enlace público y datos de soporte (crematorio / contacto@vinzer.cl).
    """
    memorial = db.query(mem_models.Memorial).options(
        joinedload(mem_models.Memorial.pet).joinedload(models.Pet.customer),
        joinedload(mem_models.Memorial.tenant),
    ).filter(mem_models.Memorial.id == memorial_id).first()

    if not memorial or not memorial.pet or not memorial.tenant:
        return {"sent": False, "reason": "not_found"}

    customer = _get_customer(memorial)
    target_email = (to_email or (customer.email if customer else "") or "").strip()

    if not target_email:
        return {"sent": False, "reason": "no_email"}

    tenant = memorial.tenant
    pet = memorial.pet
    urls = build_memorial_urls(memorial, tenant)
    pin = memorial.access_key or "------"
    first_name = _first_name(customer.name if customer else None)

    subject = f"🕊️ El memorial de {pet.name} ya está en línea · {tenant.name}"
    title = f"{pet.name} ya tiene su memorial"
    paragraphs = [
        f"Hola, {first_name}:",
        f"Con mucho cariño preparamos un memorial digital para {pet.name}: un rincón en internet para volver a sus fotos "
        "y a las palabras de quienes le quisieron.",
        "Guarda este correo: con tu PIN, tu familia lo administra cuando quiera.",
    ]
    footer = (f"Si tienes dudas, responde este correo{f' o escríbenos al {tenant.phone}' if tenant.phone else ''}.\n"
              f"Con cariño, el equipo de {tenant.name}.")
    rows = [("En memoria de", pet.name), ("Tu PIN", pin)]

    photo_url = memorial.main_image_url or (pet.image_url if pet else None)
    if photo_url and not photo_url.startswith(("http://", "https://")):
        photo_url = None

    content = _vinzer_welcome(memorial, first_name, pin) if is_vinzer_memorial(memorial) else {
        "subject": subject,
        "title": title,
        "paragraphs": paragraphs,
        "button_label": f"🕊️ Visitar a {pet.name}",
        "footer": footer,
        "kicker": f"Memorial Digital · {tenant.name}",
        "brand": tenant_brand(tenant),
        "reply_to": tenant.email or None,
        "rows": rows,
        "preheader": f"Aquí están el enlace y el PIN del memorial de {pet.name}.",
    }
    try:
        await send_action_email(
            to=target_email,
            link_cards=memorial_link_cards(db, memorial, urls),
            button_url=urls["public_url"],
            image_url=photo_url,
            **content,
        )
        memorial.credentials_sent_at = tz.get_now()
        db.commit()
        return {"sent": True, "email": target_email}
    except Exception as e:
        logger.error(f"Error enviando correo de bienvenida de memorial {memorial_id}: {e}")
        return {"sent": False, "reason": str(e)}


async def send_candle_notification_email(
    db: Session,
    memorial_id: int,
    ritual_kind: str = "vela",
    visitor_name: str | None = None,
) -> dict:
    """
    Avisa a la familia cuando alguien enciende una vela o deja un gesto simbólico en el memorial.
    Incluye un cooldown de 15 minutos para evitar spam.
    """
    memorial = db.query(mem_models.Memorial).options(
        joinedload(mem_models.Memorial.pet).joinedload(models.Pet.customer),
        joinedload(mem_models.Memorial.tenant),
    ).filter(mem_models.Memorial.id == memorial_id).first()

    if not memorial or not memorial.pet or not memorial.tenant:
        return {"sent": False, "reason": "not_found"}

    customer = _get_customer(memorial)
    target_email = (customer.email if customer else "").strip()
    if not target_email:
        return {"sent": False, "reason": "no_email"}

    # Cooldown anti-spam
    diseno = memorial.diseno if isinstance(memorial.diseno, dict) else {}
    last_notified_str = diseno.get("last_candle_notified_at")
    now = datetime.now()

    if last_notified_str:
        try:
            last_dt = datetime.fromisoformat(last_notified_str)
            if (now - last_dt).total_seconds() < CANDLE_NOTIFICATION_COOLDOWN_SECONDS:
                return {"sent": False, "reason": "cooldown_active"}
        except Exception:
            pass

    # Actualizar timestamp de notificación
    diseno["last_candle_notified_at"] = now.isoformat()
    memorial.diseno = diseno
    flag_modified(memorial, "diseno")
    db.commit()

    tenant = memorial.tenant
    pet = memorial.pet
    urls = build_memorial_urls(memorial, tenant)
    first_name = _first_name(customer.name if customer else None)

    kind_label = "una vela virtual"
    icon = "🕯️"
    if ritual_kind == "flor":
        kind_label = "una flor de recuerdo"
        icon = "🌸"
    elif ritual_kind == "estrella":
        kind_label = f"una estrella celestial{' (' + visitor_name + ')' if visitor_name else ''}"
        icon = "✨"
    elif ritual_kind == "beso":
        kind_label = "un abrazo y un beso al cielo"
        icon = "🕊️"

    subject = f"{icon} Han encendido {kind_label} en memoria de {pet.name}"
    title = f"Un nuevo gesto de amor para {pet.name}"

    paragraphs = [
        f"Hola {first_name}:",
        f"Alguien ha visitado con mucho cariño el santuario conmemorativo de {pet.name} y ha encendido {kind_label} en su honor.",
        f"Su luz y el amor que compartieron juntos siguen brillando en el corazón de quienes le recuerdan.",
    ]

    footer = (
        f"Memorial conmemorativo ofrecido por {tenant.name}. "
        f"Si deseas desactivar o consultar tus opciones de notificación, contáctanos a contacto@vinzer.cl."
    )

    try:
        await send_action_email(
            to=target_email,
            subject=subject,
            title=title,
            paragraphs=paragraphs,
            button_label=f"Ver Santuario de {pet.name}",
            button_url=urls["public_url"],
            footer=footer,
            kicker="Condolencias y Amor",
            brand=tenant_brand(tenant),
            reply_to=tenant.email or None,
        )
        return {"sent": True, "email": target_email}
    except Exception as e:
        logger.error(f"Error enviando aviso de vela para memorial {memorial_id}: {e}")
        return {"sent": False, "reason": str(e)}


async def send_dedication_notification_email(
    db: Session,
    memorial_id: int,
    mensajero: str,
    mensaje: str,
) -> dict:
    """
    Avisa a la familia cuando un ser querido deja una dedicatoria / mensaje de apoyo.
    Le recuerda a la familia que pueden ingresar con su PIN para aprobarla.
    """
    memorial = db.query(mem_models.Memorial).options(
        joinedload(mem_models.Memorial.pet).joinedload(models.Pet.customer),
        joinedload(mem_models.Memorial.tenant),
    ).filter(mem_models.Memorial.id == memorial_id).first()

    if not memorial or not memorial.pet or not memorial.tenant:
        return {"sent": False, "reason": "not_found"}

    customer = _get_customer(memorial)
    target_email = (customer.email if customer else "").strip()
    if not target_email:
        return {"sent": False, "reason": "no_email"}

    tenant = memorial.tenant
    pet = memorial.pet
    urls = build_memorial_urls(memorial, tenant)
    pin = memorial.access_key or "------"
    first_name = _first_name(customer.name if customer else None)

    subject = f"💌 Nueva dedicatoria de apoyo en el memorial de {pet.name}"
    title = f"Mensaje de consuelo de parte de {mensajero}"

    paragraphs = [
        f"Hola {first_name}:",
        f"Has recibido un nuevo mensaje de consuelo y cariño para {pet.name}:",
        f"«{mensaje}»",
        f"Como administrador del memorial, puedes ingresar con tu PIN privado ({pin}) para revisar y aprobar este mensaje para que sea visible en el muro.",
    ]

    footer = (
        f"Para aprobar o moderar dedicatorias, ingresa al portal de gestión con tu PIN. "
        f"Dudas o soporte: {tenant.email or 'contacto@vinzer.cl'}."
    )

    rows = [
        ("Mensajero", mensajero),
        ("Mascota", pet.name),
        ("PIN de Aprobación", pin),
    ]

    try:
        await send_action_email(
            to=target_email,
            subject=subject,
            title=title,
            paragraphs=paragraphs,
            button_label="Revisar y Aprobar con mi PIN",
            button_url=urls["portal_url"],
            footer=footer,
            kicker="Nueva Dedicatoria",
            brand=tenant_brand(tenant),
            reply_to=tenant.email or None,
            rows=rows,
        )
        return {"sent": True, "email": target_email}
    except Exception as e:
        logger.error(f"Error enviando aviso de dedicatoria para memorial {memorial_id}: {e}")
        return {"sent": False, "reason": str(e)}


async def check_and_send_anniversary_reminders(db: Session, now: datetime | None = None) -> dict:
    """
    Aniversario de la partida, una vez al año por memorial activo. Se activa y se le fija la hora en
    Admin → Memoriales → «Correos a familias» (services/memorial_emails.py).
    Solo si se conoce el día exacto: con «mes y año» o «solo año» no se envía nada. Quien partió un
    29 de febrero lo recibe el 28 en los años no bisiestos.
    """
    from calendar import isleap

    from app.services import garden, memorial_emails
    now = now or tz.get_now()
    cfg = memorial_emails.config(db)["anniversary"]
    if not (cfg["enabled"] and memorial_emails.in_window(cfg["hour"], now)):
        return {"processed": 0, "sent": 0}
    P, M = models.Pet, mem_models.Memorial
    days = [now.day] + ([29] if (now.month, now.day) == (2, 28) and not isleap(now.year) else [])
    memorials = (
        db.query(M).join(P, P.id == M.id_mascota)
        .options(joinedload(M.pet).joinedload(P.customer), joinedload(M.tenant))
        .filter(M.status == mem_models.MemorialStatus.active, P.death_date.isnot(None), P.death_date_precision == "day",
                extract("month", P.death_date) == now.month, extract("day", P.death_date).in_(days),
                extract("year", P.death_date) < now.year)
        .order_by(M.id).all()
    )
    sent_count = 0
    for memorial in memorials:
        design = memorial.diseno or {}
        target_email = memorial_emails.email_of(memorial)
        if (design.get("last_anniversary_notified_year") == now.year or design.get(memorial_emails.NO_ANNIVERSARY_KEY)
                or not target_email or not memorial.tenant):
            continue
        name, years = memorial.pet.name, now.year - memorial.pet.death_date.year
        year_str = f"{years} año" if years == 1 else f"{years} años"
        garden_url = garden.visit_url(db, memorial)
        try:
            await send_action_email(
                to=target_email,
                subject=f"🌈🕊️ En memoria de {name}: hoy se cumple {year_str} de su partida"
                        if years == 1 else f"🌈🕊️ En memoria de {name}: hoy se cumplen {year_str} de su partida",
                title=f"Hoy recordamos con amor a {name}",
                paragraphs=[
                    f"Hola, {_first_name(_get_customer(memorial).name)}:",
                    f"Hoy se {'cumple' if years == 1 else 'cumplen'} {year_str} desde que {name} cruzó el puente del arcoíris.",
                    "Su huella sigue en tu corazón y en cada recuerdo que compartieron.",
                    "En este día especial te acompañamos con cariño. Puedes visitar su memorial y encenderle una velita.",
                ],
                button_label=f"Visitar el memorial de {name}",
                button_url=build_memorial_urls(memorial, memorial.tenant)["public_url"],
                link_cards=[{
                    "title": f"{name} también está en el Jardín Vinzer", "text": "Puedes caminar hasta su lugar cuando quieras.",
                    "buttons": [{"label": "Visitar su lugar en el jardín", "url": garden_url, "bg": "#047857"}],
                }] if garden_url else None,
                footer=f"Con todo nuestro cariño, {memorial_emails.signature(memorial)}.",
                image_url=memorial_emails.photo_of(memorial),
                unsubscribe=memorial_emails.unsubscribe_link(memorial, memorial_emails.ANNIVERSARY),
                **memorial_emails.sender(memorial),
            )
        except Exception as e:  # noqa: BLE001 - se reintenta en la próxima revisión
            logger.error(f"Error enviando correo de aniversario de memorial {memorial.id}: {e}")
            continue
        db.refresh(memorial)  # la familia pudo guardar su diseño mientras salía el correo
        memorial.diseno = {**(memorial.diseno or {}), "last_anniversary_notified_year": now.year}
        db.commit()
        sent_count += 1
        await memorial_emails._pause()
    return {"processed": len(memorials), "sent": sent_count}


import asyncio

MEMORIAL_ADVISORY_LOCK_ID = 815003  # backups 815001, saldo IA 815002, google_review 815004


async def memorial_anniversary_scheduler_loop() -> None:
    """Cada hora: aniversarios (a su hora) y avisos de vencimiento (de 09:00 a 12:59 en Chile)."""
    while True:
        try:
            from sqlalchemy import text
            from app.database import SessionLocal
            from app.core.tenant_context import apply_bypass_rls
            now_dt = tz.get_now()
            # El aniversario tiene su propia hora (la revisa check_and_send_anniversary_reminders)
            if 8 <= now_dt.hour <= 23:
                db = SessionLocal()
                try:
                    apply_bypass_rls(db)
                    if db.execute(text("SELECT pg_try_advisory_lock(:id)"), {"id": MEMORIAL_ADVISORY_LOCK_ID}).scalar():
                        try:
                            await check_and_send_anniversary_reminders(db)
                            if 9 <= now_dt.hour <= 12:
                                from app.services.memorial_expiry import send_expiry_notices
                                await send_expiry_notices(db)
                        finally:
                            db.execute(text("SELECT pg_advisory_unlock(:id)"), {"id": MEMORIAL_ADVISORY_LOCK_ID})
                            db.commit()
                finally:
                    db.close()
        except Exception as e:
            logger.error(f"Error en memorial_anniversary_scheduler_loop: {e}")
        await asyncio.sleep(3600)

