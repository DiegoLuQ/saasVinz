"""«Cuidar su lugar» y Ángel Guardián del Jardín Vinzer. Contrato: docs/JARDIN_CUIDAR.md.

- La familia entra con el PIN de su memorial (2 h, solo ese memorial); el SuperAdmin, con su cuenta
  (4 h, cualquier lugar). A cambio reciben un token que solo sirve aquí: se firma con una clave
  propia, así que ni abre el panel ni un token del panel sirve en el jardín.
- La familia elige árbol y flores, aprueba mensajes y se retira. El SuperAdmin hace lo mismo y puede
  ocultar (`hidden_at`), pero nunca devolver a quien se retiró (`authorized` es solo de la familia).
- Lo que hace el SuperAdmin queda en sys_audit_logs, en la misma transacción. Nunca se registran
  PIN, contraseñas ni tokens.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import unicodedata
import warnings
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import HTTPException, Request, UploadFile
from jose import JWTError, jwt
from PIL import Image
from sqlalchemy import func
from sqlalchemy.orm import Session

from app import auth, models
from app.api.internal.memorials import models as mem
from app.core.client_ip import get_client_ip
from app.core.config import settings
from app.core.tenant_context import apply_bypass_rls, clear_rls
from app.core.window_limiter import WindowLimiter
from app.services import garden, garden_gifts, memorial_dedications, memorial_pin, memorial_plans, memorial_timeline
from app.utils import tz

FAMILY, GUARDIAN = "garden_family", "garden_guardian"
TTL = {FAMILY: 2 * 3600, GUARDIAN: 4 * 3600}
GUARDIAN_PER_IP, GUARDIAN_TOTAL = 5, 40
PAGE = 60
PHOTO_FORMATS, PHOTO_MAX = ("JPEG", "PNG", "WEBP"), 4 * 1024 * 1024

_guardian_errors = WindowLimiter(15 * 60)
reset_attempts = _guardian_errors.reset


# --------------------------------------------------------------------------- tokens
def _key() -> str:
    return hmac.new(settings.SECRET_KEY.encode(), b"jardin-vinzer", hashlib.sha256).hexdigest()


def _token(kind: str, **claims) -> dict:
    exp = datetime.now(timezone.utc) + timedelta(seconds=TTL[kind])
    return {"token": jwt.encode({"typ": kind, "exp": exp, **claims}, _key(), algorithm="HS256"),
            "expires_in": TTL[kind]}


def _pin_mark(memorial) -> str:
    """Cambia con el PIN, sin revelarlo: así un PIN nuevo cierra las sesiones de la familia."""
    value = f"{memorial.id}:{memorial_pin.clean(memorial.access_key)}"
    return hmac.new(_key().encode(), value.encode(), hashlib.sha256).hexdigest()[:32]


@dataclass
class Actor:
    guardian: bool
    memorial_uuid: str | None = None
    pin_mark: str | None = None
    user_id: int | None = None


def _denied() -> HTTPException:
    return HTTPException(401, "Vuelve a ingresar para cuidar este lugar.")


def _actor(db: Session, token: str) -> Actor:
    try:
        data = jwt.decode(token or "", _key(), algorithms=["HS256"])
    except JWTError:
        raise _denied()
    if data.get("typ") == FAMILY:
        return Actor(False, memorial_uuid=data.get("mem"), pin_mark=data.get("pin"))
    if data.get("typ") == GUARDIAN:
        user = db.query(models.User).filter(models.User.id == data.get("uid")).first()
        if user and _is_guardian(user) and (user.token_version or 0) == data.get("ver"):
            return Actor(True, user_id=user.id)
    raise _denied()


def _is_guardian(user) -> bool:
    return bool(user.is_active and user.role == models.UserRole.creator)


@contextmanager
def _bypass(db: Session):
    apply_bypass_rls(db)
    try:
        yield
    except Exception:
        db.rollback()  # nada a medias: ni el cambio ni su registro
        raise
    finally:
        clear_rls(db)


# --------------------------------------------------------------------------- ingreso
def family_session(db: Session, recuerdo_uuid: UUID, request: Request, pin) -> dict:
    with _bypass(db):
        m, _ = garden.visible_or_404(db, recuerdo_uuid)
        memorial_pin.verify(request, m, pin if isinstance(pin, str) else None,
                            "El PIN no corresponde a este memorial.")
        return _token(FAMILY, mem=str(m.id_recuerdo), pin=_pin_mark(m))


def guardian_session(db: Session, request: Request, email, password) -> dict:
    ip = f"ip:{get_client_ip(request)}"
    at = _guardian_errors.reserve((ip, GUARDIAN_PER_IP), ("total", GUARDIAN_TOTAL))
    if at is None:
        raise HTTPException(429, "Demasiados intentos. Espera 15 minutos y vuelve a probar.")
    email = email.strip().lower()[:200] if isinstance(email, str) else ""
    password = password[:200] if isinstance(password, str) else ""
    with _bypass(db):
        user = (db.query(models.User)
                .filter(func.lower(models.User.email) == email, models.User.role == models.UserRole.creator,
                        models.User.is_active.is_(True)).first()) if email else None
        if user is None:
            auth.pwd_context.dummy_verify()  # mismo tiempo de respuesta exista o no
            ok = False
        else:
            ok = auth.verify_password(password, user.password_hash)
        if not ok:
            raise HTTPException(401, "El correo o la contraseña no son correctos.")
        _guardian_errors.release(at, ip, "total")  # solo cuentan los errores
        out = _token(GUARDIAN, uid=user.id, ver=user.token_version or 0)
        _log(db, Actor(True, user_id=user.id), request, "garden_login")
        db.commit()
        return out


# --------------------------------------------------------------------------- permisos y registro
def _log(db: Session, actor: Actor, request: Request, action: str, memorial=None, **details) -> None:
    """Solo lo del SuperAdmin. Se agrega a la sesión: se guarda junto con el cambio."""
    if not actor.guardian:
        return
    db.add(models.AuditLog(
        tenant_id=None, user_id=actor.user_id, action=action, resource_type="garden_place",
        resource_id=memorial.id if memorial else None,
        resource_name=memorial.pet.name if memorial and memorial.pet else None,
        details=json.dumps(details, ensure_ascii=False) if details else None,
        ip_address=get_client_ip(request), user_agent=(request.headers.get("user-agent") or "")[:255] or None))


def _enter(db: Session, token: str, recuerdo_uuid: UUID):
    """(quién, memorial, lugar, estado). 401 sin una sesión que valga para ESTE memorial."""
    actor = _actor(db, token)
    if not actor.guardian and actor.memorial_uuid != str(recuerdo_uuid):
        raise _denied()
    row = garden.places(db).filter(mem.Memorial.id_recuerdo == recuerdo_uuid).first()
    if not actor.guardian and (not row or not hmac.compare_digest(_pin_mark(row[0]), actor.pin_mark or "")):
        raise _denied()
    if not row:
        raise HTTPException(404, "Memorial no disponible")
    m, place = row
    return actor, m, place, garden.place_status(db, m, place)


def _editable(db: Session, token: str, recuerdo_uuid: UUID):
    """La familia cuida lugares visibles; el SuperAdmin, también los que él ocultó."""
    actor, m, place, state = _enter(db, token, recuerdo_uuid)
    if state != "visible" and not (actor.guardian and state == "hidden"):
        raise HTTPException(404, "Memorial no disponible")
    return actor, m, place


# --------------------------------------------------------------------------- lugar
def _moments_out(db: Session, m) -> dict | None:
    """Recuerdos usados y tope; None si su plan no los incluye (el jardín no ofrece la opción)."""
    included, cap = memorial_timeline.settings(db, m)
    return {"used": memorial_timeline.used(db, m), "max": cap} if included and cap > 0 else None


def _place_out(db: Session, actor: Actor, m, place) -> dict:
    plan = memorial_plans.plan_of(db, m)
    return {"plan": garden.plan_key(plan), "guardian": actor.guardian,
            "look": garden.allowed_look(plan, place.look), "options": garden.look_options(plan),
            "moments": None if actor.guardian else _moments_out(db, m)}


def read_place(db: Session, token: str, recuerdo_uuid: UUID) -> dict:
    with _bypass(db):
        return _place_out(db, *_editable(db, token, recuerdo_uuid))


def save_look(db: Session, token: str, recuerdo_uuid: UUID, request: Request, tree, flowers) -> dict:
    with _bypass(db):
        actor, m, place = _editable(db, token, recuerdo_uuid)
        options = garden.look_options(memorial_plans.plan_of(db, m))
        changes = {k: v for k, v in (("tree", tree), ("flowers", flowers)) if v is not None}
        if any(v not in options[garden.LOOK_OPTION[k]] for k, v in changes.items()):
            raise HTTPException(400, "Esa opción no está incluida en el plan.")
        look = {**(place.look or {}), **changes}
        if look != (place.look or {}):
            place.look = look
            _log(db, actor, request, "garden_look", m, **changes)
            db.commit()
            garden.notify(m)
        return _place_out(db, actor, m, place)


def set_visible(db: Session, token: str, recuerdo_uuid: UUID, request: Request, visible: bool) -> dict:
    with _bypass(db):
        actor, m, place, state = _enter(db, token, recuerdo_uuid)
        if not actor.guardian:
            if visible:
                raise HTTPException(403, "Para volver al jardín, actívalo en la gestión de tu memorial.")
            if state != "visible":
                raise HTTPException(404, "Memorial no disponible")
            garden.set_authorized(db, m, False)
            return {"visible": False}
        if visible and state == "withdrawn":
            raise HTTPException(409, "La familia retiró este lugar: solo ella puede volver.")
        if visible == (place.hidden_at is not None):
            place.hidden_at = None if visible else tz.get_now()
            _log(db, actor, request, "garden_show" if visible else "garden_hide", m)
            db.commit()
            garden.refresh_garden()
        # Lo que se ve de verdad: un memorial privado sigue sin verse aunque se deje de ocultar
        return {"visible": garden.place_status(db, m, place) == "visible"}


# --------------------------------------------------------------------------- recuerdos
def _check_photo(photo: UploadFile) -> None:
    """Se revisa el contenido, no lo que dice el navegador."""
    photo.file.seek(0, 2)
    if photo.file.tell() > PHOTO_MAX:
        raise HTTPException(400, "La foto puede pesar hasta 4 MB.")
    photo.file.seek(0)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(photo.file, formats=PHOTO_FORMATS) as img:
                img.verify()
    except Exception:
        raise HTTPException(400, "La foto debe ser una imagen JPG, PNG o WebP.")
    photo.file.seek(0)


def add_moment(db: Session, token: str, recuerdo_uuid: UUID, title: str, body: str | None, when: str | None,
               photo: UploadFile | None) -> dict:
    """Un momento de la línea de tiempo del memorial. Solo la familia; editar y borrar, en su gestión."""
    with _bypass(db):
        actor, m, _ = _editable(db, token, recuerdo_uuid)
        if actor.guardian:
            raise HTTPException(403, "Los recuerdos solo los agrega la familia.")
        memorial_timeline.check_can_add(db, m)
        data = memorial_timeline.clean(title, body, when)
        image_url = None
        if photo and photo.filename:
            _check_photo(photo)
            image_url = memorial_timeline.upload_photo(db, m, photo)
        db.add(mem.TimelineMoment(id_recuerdo=m.id, image_url=image_url, **data))
        db.commit()
        garden.notify(m)
        return {"moments": _moments_out(db, m)}


# --------------------------------------------------------------------------- mensajes
def _messages(db: Session, m) -> list[dict]:
    """Pendientes primero; luego, de lo más nuevo a lo más antiguo."""
    rows = [(g.created_at, {"type": "gift", **garden_gifts.family_view(g)}) for g in garden_gifts.family_rows(db, m)]
    rows += [(d.fecha, {"type": "tribute", "id": str(d.id_dedicatoria), "kind": None, "from": d.mensajero,
                        "text": d.mensaje, "at": garden.iso(d.fecha),
                        "pending": d.estado == mem.DedicationStatus.pendiente})
             for d in memorial_dedications.not_rejected(db, m)]
    rows.sort(key=lambda r: (r[1]["pending"], r[0].timestamp() if r[0] else 0), reverse=True)
    return [item for _, item in rows]


def read_messages(db: Session, token: str, recuerdo_uuid: UUID) -> list[dict]:
    with _bypass(db):
        _, m, _ = _editable(db, token, recuerdo_uuid)
        return _messages(db, m)


def moderate(db: Session, token: str, recuerdo_uuid: UUID, request: Request, kind: str, item_id: str, approve: bool) -> list[dict]:
    with _bypass(db):
        actor, m, _ = _editable(db, token, recuerdo_uuid)
        _log(db, actor, request, "garden_message_approve" if approve else "garden_message_remove", m,
             type=kind[:10], id=item_id[:40])
        if kind == "gift":
            try:
                gift_id = UUID(item_id)
            except ValueError:
                raise HTTPException(404, "Regalo no encontrado.")
            (garden_gifts.approve if approve else garden_gifts.remove)(db, m, gift_id)
        elif kind == "tribute":
            d = memorial_dedications.own_or_404(db, m, item_id)
            if approve:
                memorial_dedications.update(db, d, {"estado": mem.DedicationStatus.aprobado})
            else:
                memorial_dedications.remove(db, d)
        else:
            raise HTTPException(404, "Mensaje no encontrado.")
        return _messages(db, m)


# --------------------------------------------------------------------------- Ángel Guardián
def _norm(value: str | None) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", (value or "").strip().lower()) if unicodedata.category(c) != "Mn")


def guardian_places(db: Session, token: str, q: str, space: str, limit: int) -> dict:
    with _bypass(db):
        if not _actor(db, token).guardian:
            raise _denied()
        # Primero solo nombres; el detalle, únicamente de los que se muestran
        rows = (db.query(mem.GardenPlace.id, models.Pet.name)
                .join(mem.Memorial, mem.Memorial.id == mem.GardenPlace.id_recuerdo)
                .join(models.Pet, models.Pet.id == mem.Memorial.id_mascota))
        if space:
            rows = rows.filter(garden.in_space(db, space))
        text = _norm(q[:80])
        found = sorted((_norm(name), pid) for pid, name in rows
                       if (_norm(name).startswith(text) if len(text) == 1 else text in _norm(name)))
        ids = [pid for _, pid in found[:max(1, min(limit, PAGE))]]
        full = {p.id: (m, p) for m, p in garden.places(db).filter(mem.GardenPlace.id.in_(ids))} if ids else {}
        items = []
        for m, p in (full[i] for i in ids if i in full):
            items.append({**garden.identity(m, p, memorial_plans.plan_of(db, m)),
                          "status": garden.place_status(db, m, p)})
        return {"total": len(found), "items": items}
