"""Estudio de mercado (SuperAdmin): crematorios de Chile, bitácora y puntaje de potencial.
Lógica en services/market_study.py."""
import os
import tempfile
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, selectinload

from app.auth import get_current_creator
from app.core.tenant_context import apply_bypass_rls
from app.database import get_db
from app.utils import tz
from app.services import market_images as images
from app.services import market_notes as notes
from app.services import market_study as svc

from .models import MarketCrematory, MarketImage, MarketObservation

router = APIRouter()


def _db(db: Session = Depends(get_db), _creator=Depends(get_current_creator)) -> Session:
    apply_bypass_rls(db)
    return db


# ===== Esquemas =====

Status = Literal["nuevo", "investigando", "contactado", "demo", "cliente", "descartado"]


def _clean(v):
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


class CrematoryIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=150)
    region: Optional[str] = Field(None, max_length=60)
    commune: Optional[str] = Field(None, max_length=80)
    address: Optional[str] = Field(None, max_length=200)
    phone: Optional[str] = Field(None, max_length=40)
    whatsapp: Optional[str] = Field(None, max_length=40)
    email: Optional[str] = Field(None, max_length=150)
    website: Optional[str] = Field(None, max_length=300)
    instagram: Optional[str] = Field(None, max_length=300)
    facebook: Optional[str] = Field(None, max_length=300)
    tiktok: Optional[str] = Field(None, max_length=300)
    google_maps_url: Optional[str] = Field(None, max_length=500)
    founded_year: Optional[int] = Field(None, ge=1900, le=2100)
    estimated_monthly: Optional[int] = Field(None, ge=0, le=100000)
    has_online_form: Optional[bool] = None
    has_tracking: Optional[bool] = None
    has_certificate: Optional[bool] = None
    has_price_catalog: Optional[bool] = None
    other_system: Optional[str] = Field(None, max_length=120)
    status: Status = "nuevo"
    responsible: Optional[str] = Field(None, max_length=80)
    next_action: Optional[str] = Field(None, max_length=200)
    next_action_on: Optional[date] = None
    notes: Optional[str] = Field(None, max_length=5000)

    _strip = field_validator("*", mode="before")(classmethod(lambda cls, v: _clean(v)))

    @field_validator("region")
    @classmethod
    def _region(cls, v):
        if v is not None and v not in svc.REGIONS:
            raise ValueError("Región no válida")
        return v


class ObservationIn(BaseModel):
    kind: Literal["note", "activity", "reviews", "contact"]
    channel: Optional[str] = Field(None, max_length=20)
    observed_on: Optional[date] = None
    last_activity_on: Optional[date] = None
    rating: Optional[float] = Field(None, ge=1, le=5)
    reviews: Optional[int] = Field(None, ge=0, le=1000000)
    text: Optional[str] = Field(None, max_length=3000)

    _strip = field_validator("channel", "text", mode="before")(classmethod(lambda cls, v: _clean(v)))


def _validate_observation(data: ObservationIn) -> dict:
    today = svc.today()
    observed = data.observed_on or today
    if observed > today:
        raise HTTPException(400, "La fecha de la revisión no puede ser futura")
    out = {"kind": data.kind, "observed_on": observed, "text": data.text,
           "channel": None, "last_activity_on": None, "rating": None, "reviews": None}
    if data.kind == "activity":
        if data.channel not in svc.ACTIVITY_CHANNELS:
            raise HTTPException(400, "Elige el canal revisado (Instagram, Facebook, TikTok o sitio web)")
        if not data.last_activity_on:
            raise HTTPException(400, "Indica la fecha de su última publicación o actualización")
        if data.last_activity_on > observed:
            raise HTTPException(400, "La última publicación no puede ser posterior al día de la revisión")
        out.update(channel=data.channel, last_activity_on=data.last_activity_on)
    elif data.kind == "reviews":
        if data.rating is None and data.reviews is None:
            raise HTTPException(400, "Indica la puntuación o el número de reseñas")
        out.update(channel="google", rating=round(data.rating, 1) if data.rating is not None else None, reviews=data.reviews)
    elif data.kind == "contact":
        if data.channel not in svc.CONTACT_CHANNELS:
            raise HTTPException(400, "Elige cómo fue el contacto")
        if not data.text:
            raise HTTPException(400, "Escribe qué pasó en el contacto")
        out["channel"] = data.channel
    else:
        if not data.text:
            raise HTTPException(400, "Escribe la nota")
    return out


def _get(db: Session, cid: int) -> MarketCrematory:
    c = db.query(MarketCrematory).options(
        selectinload(MarketCrematory.observations), selectinload(MarketCrematory.images)).get(cid)
    if not c:
        raise HTTPException(404, "Crematorio no encontrado")
    return c


def _author(creator) -> dict:
    return {"author_id": creator.id, "author_name": (creator.name or creator.email or "")[:120]}


# ===== Endpoints =====

@router.get("/meta")
def meta(db: Session = Depends(_db)):
    responsibles = [r for (r,) in db.query(MarketCrematory.responsible).filter(MarketCrematory.responsible.isnot(None)).distinct().order_by(MarketCrematory.responsible)]
    by_status = dict(db.query(MarketCrematory.status, func.count()).group_by(MarketCrematory.status).all())
    by_region = dict(db.query(MarketCrematory.region, func.count()).group_by(MarketCrematory.region).all())
    return {
        "regions": svc.REGIONS,
        "statuses": [{"key": s, "label": svc.STATUS_LABELS[s]} for s in svc.STATUSES],
        "activity_channels": [{"key": c, "label": svc.CHANNEL_LABELS[c]} for c in svc.ACTIVITY_CHANNELS],
        "contact_channels": [{"key": c, "label": svc.CHANNEL_LABELS[c]} for c in svc.CONTACT_CHANNELS],
        "responsibles": responsibles,
        "by_status": by_status,
        "by_region": {k or "Sin región": v for k, v in by_region.items()},
        "thresholds": {"active_days": svc.ACTIVE_DAYS, "slow_days": svc.SLOW_DAYS},
        "image_kinds": [{"key": k, "label": v} for k, v in images.KINDS.items()],
        "image_sources": [{"key": k, "label": v} for k, v in images.SOURCES.items()],
        "images_max": images.MAX_PER_CREMATORY,
    }


@router.get("")
def list_crematories(
    q: Optional[str] = None,
    region: Optional[str] = None,
    status: Optional[str] = None,
    responsible: Optional[str] = None,
    db: Session = Depends(_db),
):
    query = db.query(MarketCrematory).options(
        selectinload(MarketCrematory.observations), selectinload(MarketCrematory.images))
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(or_(MarketCrematory.name.ilike(like), MarketCrematory.commune.ilike(like),
                                 MarketCrematory.email.ilike(like), MarketCrematory.website.ilike(like),
                                 MarketCrematory.instagram.ilike(like)))
    if region:
        query = query.filter(MarketCrematory.region == region)
    if status:
        query = query.filter(MarketCrematory.status == status)
    if responsible:
        query = query.filter(MarketCrematory.responsible == responsible)
    rows = [svc.row(c) for c in query.all()]
    rows.sort(key=lambda r: (-r["score"]["score"], r["name"].lower()))
    return rows


@router.post("")
def create_crematory(data: CrematoryIn, db: Session = Depends(_db), creator=Depends(get_current_creator)):
    c = MarketCrematory(**data.model_dump(), created_by=creator.id)
    db.add(c)
    db.flush()
    db.add(MarketObservation(crematory_id=c.id, kind="status", observed_on=svc.today(),
                             text=f"Agregado al estudio de mercado ({svc.STATUS_LABELS[c.status]}).", **_author(creator)))
    db.commit()
    return svc.full(_get(db, c.id))


@router.get("/{cid}")
def get_crematory(cid: int, db: Session = Depends(_db)):
    return svc.full(_get(db, cid))


@router.put("/{cid}")
def update_crematory(cid: int, data: CrematoryIn, db: Session = Depends(_db), creator=Depends(get_current_creator)):
    c = _get(db, cid)
    old_status = c.status
    for k, v in data.model_dump().items():
        setattr(c, k, v)
    if old_status != c.status:
        db.add(MarketObservation(
            crematory_id=c.id, kind="status", observed_on=svc.today(),
            text=f"Estado: {svc.STATUS_LABELS.get(old_status, old_status)} → {svc.STATUS_LABELS[c.status]}.",
            **_author(creator)))
    db.commit()
    db.expire(c)
    return svc.full(_get(db, cid))


@router.delete("/{cid}")
def delete_crematory(cid: int, db: Session = Depends(_db)):
    c = _get(db, cid)
    keys = [i.storage_key for i in c.images] + ([c.improvements_key] if c.improvements_key else [])
    db.delete(c)
    db.commit()
    for k in keys:  # archivos después del commit: si falla la base, no se pierden
        (notes.delete if k.endswith(".md") else images.delete)(k)
    return {"ok": True}


@router.post("/{cid}/observations")
def add_observation(cid: int, data: ObservationIn, db: Session = Depends(_db), creator=Depends(get_current_creator)):
    c = _get(db, cid)
    o = MarketObservation(crematory_id=c.id, **_validate_observation(data), **_author(creator))
    db.add(o)
    db.flush()
    db.refresh(c)
    svc.apply_reviews(c, c.observations)
    db.commit()
    db.expire(c)
    return svc.full(_get(db, cid))


@router.delete("/{cid}/observations/{oid}")
def delete_observation(cid: int, oid: int, db: Session = Depends(_db)):
    c = _get(db, cid)
    o = db.query(MarketObservation).filter(MarketObservation.id == oid, MarketObservation.crematory_id == c.id).first()
    if not o:
        raise HTTPException(404, "Registro no encontrado")
    if o.kind == "status":
        raise HTTPException(400, "Los cambios de estado no se borran")
    was_reviews = o.kind == "reviews"
    db.delete(o)
    db.flush()
    db.refresh(c)
    if was_reviews:
        last = svc.latest_reviews(c.observations)
        if last is None:
            c.google_rating = c.google_reviews = c.google_measured_on = None
        else:
            svc.apply_reviews(c, c.observations)
    db.commit()
    db.expire(c)
    return svc.full(_get(db, cid))


# ===== Imágenes de referencia (uso interno) =====

class ImageUpdate(BaseModel):
    kind: str = Field(..., max_length=20)
    source: str = Field(..., max_length=20)
    source_url: Optional[str] = Field(None, max_length=500)
    caption: Optional[str] = Field(None, max_length=300)
    taken_on: Optional[date] = None

    _strip = field_validator("source_url", "caption", mode="before")(classmethod(lambda cls, v: _clean(v)))


def _check_image_meta(kind: str, source: str, taken_on: Optional[date]) -> None:
    if kind not in images.KINDS:
        raise HTTPException(400, "Tipo de imagen no válido")
    if source not in images.SOURCES:
        raise HTTPException(400, "Origen no válido")
    if taken_on and taken_on > svc.today():
        raise HTTPException(400, "La fecha no puede ser futura")


@router.post("/{cid}/images")
async def upload_image(
    cid: int,
    file: UploadFile = File(...),
    kind: str = Form("entrega"),
    source: str = Form("google"),
    source_url: Optional[str] = Form(None),
    caption: Optional[str] = Form(None),
    taken_on: Optional[date] = Form(None),
    quality: Literal["optimized", "original"] = Form("optimized"),
    db: Session = Depends(_db),
    creator=Depends(get_current_creator),
):
    c = _get(db, cid)
    _check_image_meta(kind, source, taken_on)
    if len(c.images) >= images.MAX_PER_CREMATORY:
        raise HTTPException(400, f"Máximo {images.MAX_PER_CREMATORY} imágenes por crematorio")
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in images.ALLOWED_EXT:
        raise HTTPException(400, "Formato no permitido (JPG, PNG o WebP)")
    content = await file.read()
    if len(content) > images.MAX_UPLOAD_BYTES:
        raise HTTPException(400, "La imagen supera 15 MB")
    fd, tmp = tempfile.mkstemp(suffix=ext)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(content)
        stored = images.store(tmp, c.id, quality)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    img = MarketImage(
        crematory_id=c.id, kind=kind, source=source, source_url=_clean(source_url)[:500] if _clean(source_url) else None,
        caption=_clean(caption)[:300] if _clean(caption) else None, taken_on=taken_on, uploaded_by=creator.id, **stored)
    db.add(img)
    try:
        db.commit()
    except Exception:
        db.rollback()
        images.delete(stored["storage_key"])
        raise
    db.expire(c)
    return svc.full(_get(db, cid))


@router.patch("/{cid}/images/{iid}")
def update_image(cid: int, iid: int, data: ImageUpdate, db: Session = Depends(_db)):
    img = db.query(MarketImage).filter(MarketImage.id == iid, MarketImage.crematory_id == cid).first()
    if not img:
        raise HTTPException(404, "Imagen no encontrada")
    _check_image_meta(data.kind, data.source, data.taken_on)
    for k, v in data.model_dump().items():
        setattr(img, k, v)
    db.commit()
    return svc.full(_get(db, cid))


@router.delete("/{cid}/images/{iid}")
def delete_image(cid: int, iid: int, db: Session = Depends(_db)):
    img = db.query(MarketImage).filter(MarketImage.id == iid, MarketImage.crematory_id == cid).first()
    if not img:
        raise HTTPException(404, "Imagen no encontrada")
    key = img.storage_key
    db.delete(img)
    db.commit()
    images.delete(key)
    return svc.full(_get(db, cid))


@router.get("/{cid}/images/{iid}/preview")
def image_preview(cid: int, iid: int, w: int = 900, db: Session = Depends(_db)):
    """JPEG reducido para el informe PDF (react-pdf no lee WebP y R2 no es same-origin)."""
    import io
    from PIL import Image

    img = db.query(MarketImage).filter(MarketImage.id == iid, MarketImage.crematory_id == cid).first()
    if not img:
        raise HTTPException(404, "Imagen no encontrada")
    raw = notes.read_bytes(img.storage_key)
    if not raw:
        raise HTTPException(404, "Archivo no disponible")
    with Image.open(io.BytesIO(raw)) as im:
        im = im.convert("RGB")
        im.thumbnail((max(200, min(w, 1600)),) * 2)
        out = io.BytesIO()
        im.save(out, "JPEG", quality=82, optimize=True)
    return Response(out.getvalue(), media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})


# ===== Documento de mejoras (Markdown, uno por crematorio) =====

class ImprovementsIn(BaseModel):
    text: str = Field(..., max_length=200_000)


def _save_improvements(db: Session, c: MarketCrematory, text: str, filename: str, creator) -> dict:
    clean = notes.optimize(text)
    if not clean:
        raise HTTPException(400, "El documento está vacío")
    stored = notes.store(c.id, clean)
    old = c.improvements_key
    c.improvements_key, c.improvements_url, c.improvements_size = stored["key"], stored["url"], stored["size"]
    c.improvements_filename = (filename or "mejoras.md")[:200]
    c.improvements_updated_at = tz.get_now()
    c.improvements_updated_by = (creator.name or creator.email or "")[:120]
    try:
        db.commit()
    except Exception:
        db.rollback()
        notes.delete(stored["key"])
        raise
    if old and old != stored["key"]:
        notes.delete(old)
    return {"text": clean, **notes.meta(c)}


@router.get("/{cid}/improvements")
def get_improvements(cid: int, db: Session = Depends(_db)):
    c = _get(db, cid)
    if not c.improvements_key:
        return {"text": "", "url": None}
    raw = notes.read_bytes(c.improvements_key)
    if raw is None:
        raise HTTPException(502, "No se pudo leer el documento")
    return {"text": raw.decode("utf-8", errors="replace"), **notes.meta(c)}


@router.put("/{cid}/improvements")
def put_improvements(cid: int, data: ImprovementsIn, db: Session = Depends(_db), creator=Depends(get_current_creator)):
    c = _get(db, cid)
    return _save_improvements(db, c, data.text, c.improvements_filename or "mejoras.md", creator)


@router.post("/{cid}/improvements/upload")
async def upload_improvements(cid: int, file: UploadFile = File(...), db: Session = Depends(_db),
                              creator=Depends(get_current_creator)):
    c = _get(db, cid)
    name = os.path.basename(file.filename or "mejoras.md")
    if os.path.splitext(name)[1].lower() not in notes.ALLOWED_EXT:
        raise HTTPException(400, "Sube un archivo .md o .txt")
    text = notes.decode(await file.read(notes.MAX_UPLOAD_BYTES + 1))
    if not name.lower().endswith(".md"):
        name = os.path.splitext(name)[0] + ".md"
    return _save_improvements(db, c, text, name, creator)


@router.delete("/{cid}/improvements")
def delete_improvements(cid: int, db: Session = Depends(_db)):
    c = _get(db, cid)
    key = c.improvements_key
    for f in ("key", "url", "filename", "size", "updated_at", "updated_by"):
        setattr(c, f"improvements_{f}", None)
    db.commit()
    notes.delete(key)
    return {"text": "", "url": None}
