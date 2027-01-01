"""Para el servidor de jardin.vinzer.cl: lectura (services/garden.py), regalos y dedicatorias de las
visitas (services/garden_gifts.py), «Cuidar su lugar» y Ángel Guardián (services/garden_care.py). Exige X-Garden-Key; la IP del visitante llega en X-Garden-Client-IP."""
import secrets
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Request, Response, UploadFile
from sqlalchemy.orm import Session

from app.api.internal.memorials.schemas import (GardenGiftApproval, GardenGiftCreate, GardenLook, GardenTributeCreate,
                                                 GardenVisibility, GardenWishCreate)
from app.core.client_ip import hashed_client_ip
from app.core.config import settings
from app.database import get_db
from app.services import garden, garden_candles, garden_care, garden_gifts, garden_wishes


def require_garden_key(x_garden_key: str = Header(default="")) -> None:
    if not garden.enabled() or not secrets.compare_digest(x_garden_key.encode(), settings.GARDEN_KEY.encode()):
        raise HTTPException(401, "No autorizado.")


router = APIRouter(dependencies=[Depends(require_garden_key)])


@router.get("")
def read_garden(db: Session = Depends(get_db)):
    return garden.public_garden(db)


@router.get("/memorials/{recuerdo_uuid}")
def read_memorial(recuerdo_uuid: UUID, db: Session = Depends(get_db)):
    return garden.public_memorial(db, recuerdo_uuid)


@router.post("/memorials/{recuerdo_uuid}/gifts", status_code=201)
def leave_gift(recuerdo_uuid: UUID, data: GardenGiftCreate, request: Request, db: Session = Depends(get_db)):
    return garden_gifts.leave_gift(db, recuerdo_uuid, hashed_client_ip(request), data.kind, data.from_name, data.text)


@router.post("/memorials/{recuerdo_uuid}/tributes", status_code=201)
def leave_tribute(recuerdo_uuid: UUID, data: GardenTributeCreate, request: Request, db: Session = Depends(get_db)):
    return garden_gifts.leave_tribute(db, recuerdo_uuid, hashed_client_ip(request), data.author, data.text)


@router.post("/memorials/{recuerdo_uuid}/candles", status_code=201)
def light_candle(recuerdo_uuid: UUID, request: Request, response: Response, db: Session = Depends(get_db)):
    """201 si se encendió; 200 si este visitante ya tenía una encendida."""
    new, out = garden_candles.light(db, recuerdo_uuid, hashed_client_ip(request))
    if not new:
        response.status_code = 200
    return out


# --------------------------------------------------------------------------- deseos del lago
@router.get("/wishes")
def read_wishes(db: Session = Depends(get_db)):
    return garden_wishes.public_list(db)


@router.post("/wishes", status_code=201)
def leave_wish(data: GardenWishCreate, request: Request, db: Session = Depends(get_db)):
    return garden_wishes.leave(db, hashed_client_ip(request), data.text)


# --------------------------------------------------------------------------- cuidar su lugar
async def secret_body(request: Request) -> dict:
    """Cuerpo con PIN o contraseña: se lee a mano porque el manejador de errores 422 escribe en el
    registro lo que venía en un campo mal formado."""
    try:
        data = await request.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def session_token(x_garden_session: str = Header(default="")) -> str:
    return x_garden_session


@router.post("/memorials/{recuerdo_uuid}/session", status_code=201)
def family_session(recuerdo_uuid: UUID, request: Request, body: dict = Depends(secret_body), db: Session = Depends(get_db)):
    return garden_care.family_session(db, recuerdo_uuid, request, body.get("pin"))


@router.post("/guardian/session", status_code=201)
def guardian_session(request: Request, body: dict = Depends(secret_body), db: Session = Depends(get_db)):
    return garden_care.guardian_session(db, request, body.get("email"), body.get("password"))


@router.get("/guardian/places")
def guardian_places(q: str = "", space: str = "", limit: int = garden_care.PAGE,
                    token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_care.guardian_places(db, token, q, space, limit)


@router.get("/guardian/wishes")
def guardian_wishes(token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_wishes.guardian_list(db, token)


@router.patch("/guardian/wishes/{wish_id}")
def approve_wish(wish_id: UUID, data: GardenGiftApproval, request: Request,
                 token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_wishes.moderate(db, token, request, wish_id, approve=True)


@router.delete("/guardian/wishes/{wish_id}")
def remove_wish(wish_id: UUID, request: Request, token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_wishes.moderate(db, token, request, wish_id, approve=False)


@router.get("/memorials/{recuerdo_uuid}/place")
def read_place(recuerdo_uuid: UUID, token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_care.read_place(db, token, recuerdo_uuid)


@router.patch("/memorials/{recuerdo_uuid}/place")
def save_place(recuerdo_uuid: UUID, data: GardenLook, request: Request,
               token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_care.save_look(db, token, recuerdo_uuid, request, data.tree, data.flowers)


@router.put("/memorials/{recuerdo_uuid}/place/visibility")
def set_visibility(recuerdo_uuid: UUID, data: GardenVisibility, request: Request,
                   token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_care.set_visible(db, token, recuerdo_uuid, request, data.visible)


@router.post("/memorials/{recuerdo_uuid}/moments", status_code=201)
def add_moment(recuerdo_uuid: UUID, title: str = Form(""), text: str | None = Form(None), date: str | None = Form(None),
               photo: UploadFile | None = File(None), token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_care.add_moment(db, token, recuerdo_uuid, title, text, date, photo)


@router.get("/memorials/{recuerdo_uuid}/messages")
def read_messages(recuerdo_uuid: UUID, token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_care.read_messages(db, token, recuerdo_uuid)


@router.patch("/memorials/{recuerdo_uuid}/messages/{kind}/{item_id}")
def approve_message(recuerdo_uuid: UUID, kind: str, item_id: str, data: GardenGiftApproval, request: Request,
                    token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_care.moderate(db, token, recuerdo_uuid, request, kind, item_id, approve=True)


@router.delete("/memorials/{recuerdo_uuid}/messages/{kind}/{item_id}")
def remove_message(recuerdo_uuid: UUID, kind: str, item_id: str, request: Request,
                   token: str = Depends(session_token), db: Session = Depends(get_db)):
    return garden_care.moderate(db, token, recuerdo_uuid, request, kind, item_id, approve=False)
