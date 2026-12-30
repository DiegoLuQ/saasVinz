from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session
from datetime import datetime, timezone
from typing import List, Literal, Optional
from pydantic import BaseModel
from app.database import get_db
from app import schemas
from app.api.deps import get_current_user, get_tenant_id
from app.api.internal.operations.operations import board
from app.api.internal.admin.rbac.router import check_permission
from app.api.deps_limits import check_resource_limit
from app.api.internal.operations.services import CremationService
from app.services import order_board

router = APIRouter()

# Dependency Helper
def get_cremation_service(db: Session = Depends(get_db)) -> CremationService:
    return CremationService(db)

@router.get("", response_model=List[schemas.CremationOCInDB])
def obtener_cremaciones(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    cremation_type: Optional[str] = None,
    status: Optional[str] = None,
    sort_order: str = Query("desc", enum=["asc", "desc"]),
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service),
    _: bool = Depends(check_permission("ordenes", "view"))
):
    """Obtiene todas las OC del tenant con filtros granulares."""
    rows = service.get_all(
        tenant_id=tenant_id,
        start_date=start_date,
        end_date=end_date,
        cremation_type=cremation_type,
        status=status,
        sort_order=sort_order
    )
    return _decorate(service, tenant_id, rows)


def _step_since(tech) -> Optional[datetime]:
    """Desde cuándo está en la fase actual: el último término de fase o, en la primera, el inicio."""
    if not tech or not tech.step_id:
        return None
    dates = [tech.start_at] if tech.start_at else []
    for step in (tech.timeline or {}).values():
        try:
            dates.append(datetime.fromisoformat(step["completed_at"]))
        except (KeyError, TypeError, ValueError):
            continue
    aware = [d if d.tzinfo else d.replace(tzinfo=timezone.utc) for d in dates]
    return max(aware) if aware else None


def _decorate(service: CremationService, tenant_id: int, rows: list) -> list:
    """Agrega a cada orden lo que muestra la lista: última fase, fase actual y certificado."""
    # «Finalizar» en recepcion-pedidos: solo en la última fase activa (mismo criterio que /ops/orders/{id}/finalize)
    from app.api.internal.operations import models as op_models
    step_names = dict(service.db.query(op_models.WorkflowStep.id, op_models.WorkflowStep.name)
                      .filter(op_models.WorkflowStep.tenant_id == tenant_id).all())
    last = (service.db.query(op_models.WorkflowStep.id)
            .filter(op_models.WorkflowStep.tenant_id == tenant_id, op_models.WorkflowStep.is_active == True)  # noqa: E712
            .order_by(op_models.WorkflowStep.order_index.desc()).first())
    # Último certificado emitido de cada orden (modo lista: botón «Certificado»), en una sola consulta
    certs: dict[int, dict] = {}
    ids = [oc.id for oc in rows]
    if ids:
        C = op_models.Certificate
        for cid, cert_id, number in (service.db.query(C.cremation_id, C.id, C.number)
                                     .filter(C.tenant_id == tenant_id, C.cremation_id.in_(ids),
                                             C.type.is_distinct_from("Recibo"))  # los recibos van en la misma tabla
                                     .order_by(C.created_at.asc(), C.id.asc()).all()):
            certs[cid] = {"id": cert_id, "number": number}
    for oc in rows:
        tech = getattr(oc, "technical", None)
        setattr(oc, "at_last_step", True if last is None else bool(tech and tech.step_id == last[0]))
        setattr(oc, "current_step", step_names.get(tech.step_id) if tech and tech.step_id else None)
        setattr(oc, "step_since", _step_since(tech))
        setattr(oc, "certificate", certs.get(oc.id))
    return rows


def _light(service: CremationService, tenant_id: int, ids: list[int]) -> JSONResponse:
    """Órdenes para las tarjetas, sin productos ni el catálogo de cada plan (eran casi todo el peso)."""
    rows = _decorate(service, tenant_id, service.get_all(tenant_id, ids=ids)) if ids else []
    out = []
    for oc in rows:
        data = schemas.CremationOCInDB.model_validate(oc).model_dump(mode="json", exclude={"productos", "products"})
        for line in data["planes"]:
            plan = line.get("plan")
            if plan:
                line["plan"] = {k: plan.get(k) for k in ("id", "name", "group_name", "is_priority")}
        out.append(data)
    return JSONResponse(out)


@router.get("/board")
def tablero(
    closed: int = Query(order_board.CLOSED_PAGE, ge=1, le=2000),
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service),
    _: bool = Depends(check_permission("ordenes", "view"))
):
    """Recepción y Pedidos: todas las activas + las de hoy + las últimas `closed` entregadas y canceladas."""
    return _light(service, tenant_id, order_board.board_ids(service.db, tenant_id, closed))


@router.get("/search")
def buscar_ordenes(
    q: str = Query("", max_length=200),
    order_id: Optional[int] = None,
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service),
    _: bool = Depends(check_permission("ordenes", "view"))
):
    """Busca entre todas las órdenes, también las que el tablero no cargó (`order_id` = esa orden)."""
    ids = [order_id] if order_id else order_board.search_ids(service.db, tenant_id, q)
    return _light(service, tenant_id, ids)


@router.get("/version")
def version_de_la_lista(
    tenant_id: int = Depends(get_tenant_id),
    db: Session = Depends(get_db),
    _: bool = Depends(check_permission("ordenes", "view"))
):
    """Huella de la lista + contadores: la pantalla la consulta seguido y solo recarga si cambió."""
    return order_board.version(db, tenant_id)

@router.post("", response_model=schemas.CremationOCInDB)
def crear_cremacion(
    cremation_in: schemas.CremationOCCreate,
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service),
    _: bool = Depends(check_permission("ordenes", "create")),
    __: bool = Depends(check_resource_limit("orders"))
):
    """Registra una nueva OC con múltiples servicios, planes y productos."""
    return service.create(tenant_id, cremation_in)

# --- Expediente del servicio ---------------------------------------------------
# Todo lo de una orden en una sola respuesta, para el panel de Recepción de
# pedidos: familia y mascota, servicios, etapas con evidencia, veterinaria y
# comisión, y entregables (seguimiento, tarjeta de homenaje, certificado y
# memorial) + la siguiente acción sugerida.

_FINAL = {"entregado", "delivered", "completado", "completed"}
_CANCELED = {"cancelado", "canceled", "cancelled"}
_IN_PROGRESS = {"en_proceso", "processing", "ready"}


def _status_group(raw: Optional[str]) -> str:
    v = (raw or "").strip().lower()
    if v in _FINAL:
        return "entregado"
    if v in _CANCELED:
        return "cancelado"
    if v in _IN_PROGRESS:
        return "en_proceso"
    return "pendiente"


class DedicationUpdate(BaseModel):
    dedication: Optional[str] = None


@router.put("/{cremation_id}/dedication")
def actualizar_carta_despedida(
    cremation_id: int,
    body: DedicationUpdate,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: bool = Depends(check_permission("ordenes", "edit")),
):
    """Carta de despedida de la orden (máx. 500). Sirve también para órdenes
    creadas sin formulario. Vacía = sin carta."""
    from fastapi import HTTPException
    from app import models

    text_ = (body.dedication or "").strip()
    if len(text_) > 500:
        raise HTTPException(status_code=400, detail="La carta de despedida admite hasta 500 caracteres")
    oc = db.query(models.Cremation).filter(
        models.Cremation.id == cremation_id, models.Cremation.tenant_id == tenant_id
    ).first()
    if not oc:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    if not oc.details:
        oc.details = models.CremationDetails(cremation_id=oc.id, tenant_id=tenant_id)
    # "" (no None) marca que la carta se vació a propósito: no se vuelve a tomar la del formulario
    oc.details.dedication = text_
    db.commit()
    return {"cremation_id": oc.id, "dedication": text_ or None}


from app.api.internal.operations.operations.board import priority_plan_name  # noqa: E402


@router.get("/{cremation_id}/expediente")
def obtener_expediente(
    cremation_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: bool = Depends(check_permission("ordenes", "view")),
):
    from sqlalchemy.orm import joinedload
    from fastapi import HTTPException
    from app import models
    from app.api.internal.memorials.models import Memorial
    from app.api.public.tenants.router import resolve_farewell_template
    from app.services.public_form_config import get_weight_tiers, uses_price_table, weight_surcharge

    C = models.Cremation
    oc = db.query(C).options(
        joinedload(C.pet).joinedload(models.Pet.customer),
        joinedload(C.details), joinedload(C.financial),
        joinedload(C.logistics), joinedload(C.scheduling),
        joinedload(C.technical).joinedload(models.CremationTechnical.step),
        joinedload(C.commission), joinedload(C.evidence), joinedload(C.certificates),
        joinedload(C.partner_link),
    ).filter(C.id == cremation_id, C.tenant_id == tenant_id).first()
    if not oc:
        raise HTTPException(status_code=404, detail="Orden no encontrada")

    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    pet, customer = oc.pet, (oc.pet.customer if oc.pet else None)
    group = _status_group(oc.status)

    # Solicitud de origen (formulario): dedicatoria y fotos de la familia.
    submission = None
    if oc.pet_id:
        submission = db.query(models.FormSubmission).filter(
            models.FormSubmission.tenant_id == tenant_id,
            models.FormSubmission.pet_id == oc.pet_id,
        ).order_by(models.FormSubmission.id.desc()).first()
    pet_data = (submission.pet_data or {}) if submission else {}
    # Principal primero (image_url), luego las de la ficha y las del formulario, sin repetir
    pet_photos = [u for u in ([pet.image_url] + list(pet.images or []) if pet else []) if isinstance(u, str) and u]
    photos = []
    for u in pet_photos + [u for u in ((submission.images if submission else None) or []) if isinstance(u, str)]:
        if u not in photos:
            photos.append(u)

    # Servicios, planes y productos de la orden.
    items = []
    from app.services.order_snapshot import plan_included
    for s_ in (oc.servicios or []):
        items.append({"tipo": "servicio", "nombre": s_.service_name or getattr(s_.service, "name", "Servicio"),
                      "cantidad": s_.cantidad or 1, "precio": s_.precio_venta or 0, "especial": bool(s_.is_special)})
    for p_ in (oc.planes or []):
        # Lo contratado (copia en la orden: editar el plan después no lo cambia) + las
        # ánforas/insumos del plan, que ya son líneas de la orden (oc_products.plan_id).
        plan_products = [pr.product.name for pr in (oc.productos or [])
                         if pr.plan_id == p_.plan_id and pr.product and pr.product.name]
        if not plan_products and p_.plan:  # órdenes antiguas, anteriores a las líneas por plan
            plan_products = [pr.name for pr in (p_.plan.products or []) if pr and pr.name]
        items.append({"tipo": "plan", "nombre": p_.plan_name or getattr(p_.plan, "name", "Plan"),
                      "cantidad": getattr(p_, "cantidad", 1) or 1, "precio": p_.precio_venta or 0,
                      "incluye": plan_included(p_) + plan_products})
    for pr in (oc.productos or []):
        items.append({"tipo": "producto", "nombre": getattr(pr.product, "name", "Producto"), "cantidad": pr.cantidad or 1, "precio": pr.precio_venta or 0})

    # Recargo por peso: con peso en kg se deriva de los tramos vigentes (las
    # órdenes con peso editado en Operaciones o del Registro Rápido guardan
    # weight_price = 0). Sin kg (p. ej. orden del formulario público con el tramo
    # elegido por la familia) o sin tramos, se usa el monto guardado en la orden.
    tiers = get_weight_tiers(db, tenant_id)
    saved_weight_price = (oc.financial.weight_price or 0) if oc.financial else 0
    # Con la tabla «precio por plan y peso» (o una tabla de precios de promoción)
    # el peso ya va en el precio del plan.
    table = uses_price_table(db.query(models.Tenant).get(tenant_id)) or \
        bool(oc.financial and oc.financial.price_list_id)
    weight_price = weight_surcharge(tiers, oc.weight) if (tiers and oc.weight and not table) else saved_weight_price
    if weight_price:
        if oc.weight:
            label = f"Recargo por peso ({oc.weight:g} kg)".replace(".", ",")
        else:
            size = getattr(oc.pet, "size", None) if getattr(oc, "pet", None) else None
            label = f"Recargo por peso ({size})" if size else "Recargo por peso"
        items.append({"tipo": "peso", "nombre": label, "cantidad": 1, "precio": weight_price})
    # Traslado por comuna (retiro + entrega, services/transport.py)
    transport_price = float((oc.financial.transport_price or 0) if oc.financial else 0)
    if transport_price:
        from app.services.transport import detail_label
        items.append({"tipo": "traslado", "nombre": detail_label(oc.financial.transport_detail),
                      "cantidad": 1, "precio": transport_price})

    # Etapas del crematorio con su evidencia (misma lógica que el seguimiento público).
    steps = db.query(models.WorkflowStep).filter(
        models.WorkflowStep.tenant_id == tenant_id, models.WorkflowStep.is_active == True  # noqa: E712
    ).order_by(models.WorkflowStep.order_index).all()
    # Todas las evidencias de cada etapa (antes un dict dejaba solo la última)
    evidence_by_step: dict = {}
    for e in sorted(oc.evidence or [], key=lambda x: (x.created_at is None, x.created_at)):
        evidence_by_step.setdefault(e.step_id, []).append(e)
    current_id = oc.technical.step_id if oc.technical else None
    current_idx = next((i for i, st in enumerate(steps) if st.id == current_id), -1)

    # Fecha/hora y responsable de cada etapa completada: oc_cremation_technical.timeline
    # = {"<step_id>": {"completed_at": iso, "updated_by": user_id}}
    raw_tl = (oc.technical.timeline if oc.technical and isinstance(oc.technical.timeline, dict) else {}) or {}
    user_ids = {v.get("updated_by") for v in raw_tl.values() if isinstance(v, dict) and v.get("updated_by")}
    user_names = {}
    if user_ids:
        for uid, uname in db.query(models.User.id, models.User.name).filter(models.User.id.in_(user_ids)).all():
            user_names[uid] = uname

    def _completed(step_id):
        v = raw_tl.get(str(step_id)) if isinstance(raw_tl, dict) else None
        return v if isinstance(v, dict) else {}

    timeline = []
    for i, st in enumerate(steps):
        if group == "entregado" or (current_idx >= 0 and i < current_idx):
            state = "completado"
        elif i == current_idx:
            state = "en_curso"
        else:
            state = "pendiente"
        evs = evidence_by_step.get(st.id, [])
        evidence = []
        for ev in evs:
            comments = ev.comments if isinstance(ev.comments, list) else ([ev.comments] if ev.comments else [])
            evidence.append({"photo_url": ev.photo_url, "comments": [c for c in comments if c], "at": ev.created_at})
        done = _completed(st.id)
        # En curso: desde que se completó la etapa anterior (o desde que se creó la orden)
        started_at = None
        if state == "en_curso":
            prev = _completed(steps[i - 1].id) if i > 0 else {}
            started_at = prev.get("completed_at") or oc.created_at
        last = evidence[-1] if evidence else None
        timeline.append({
            "step_id": st.id, "name": st.name, "state": state,
            "completed_at": done.get("completed_at") if state == "completado" else None,
            "completed_by": user_names.get(done.get("updated_by")) if state == "completado" else None,
            "started_at": started_at,
            "evidence": evidence,
            # Compatibilidad: última evidencia plana
            "photo_url": next((e["photo_url"] for e in reversed(evidence) if e["photo_url"]), None),
            "comments": [c for e in evidence for c in e["comments"]],
            "at": last["at"] if last else None,
        })

    # Veterinaria y comisión (solo si la comisión es de este mismo vínculo).
    partner = None
    if oc.partner_link:
        vet = oc.partner_link.veterinary
        comm = oc.commission if (oc.commission and oc.commission.partner_link_id == oc.partner_link_id) else None
        partner = {
            "name": vet.name if vet else "Veterinaria",
            "commission": {
                "amount": comm.amount, "status": str(getattr(comm.status, "value", comm.status)), "paid_at": comm.paid_at,
            } if comm else None,
        }

    # Certificado: disponible según el plan (feature del plan, respeta demo).
    plan = getattr(tenant, "effective_plan", None) or getattr(tenant, "subscription_plan", None)
    features = getattr(plan, "features", None) or {}
    cert_enabled = bool(features.get("certificados:generar_pdf", False)) if isinstance(features, dict) else False
    certs = sorted((c for c in oc.certificates or [] if c.type != "Recibo"), key=lambda c: c.created_at or c.issue_date, reverse=True)

    memorial = db.query(Memorial).filter(Memorial.id_mascota == oc.pet_id, Memorial.id_tenant == tenant_id).first() if oc.pet_id else None
    farewell = resolve_farewell_template(db, tenant_id)

    # Siguiente acción sugerida.
    if group == "cancelado":
        next_action = None
    elif group == "entregado":
        next_action = {"key": "emitir_certificado", "label": "Emitir certificado"} if (cert_enabled and not certs) else None
    elif current_idx < 0:
        next_action = {"key": "iniciar", "label": "Iniciar operación"}
    elif current_idx < len(steps) - 1:
        next_action = {"key": "avanzar", "label": f"Avanzar a: {steps[current_idx + 1].name}"}
    else:
        next_action = {"key": "entregar", "label": "Marcar como entregado"}

    # Total como lo calcula el registro (calculateGrandTotal): ítems + recargo por
    # peso, menos el descuento %. El total_price guardado puede venir sin el recargo.
    fin = oc.financial
    discount_pct = (fin.discount or 0) if fin else 0
    agreement_discount = (fin.agreement_discount or 0) if fin else 0
    subtotal = sum(i["precio"] * i["cantidad"] for i in items)
    # Convenio primero (por ítem), luego el descuento % manual (app/services/agreements.py)
    net = subtotal - agreement_discount
    total = net - net * discount_pct / 100
    log = oc.logistics
    sched = oc.scheduling
    notes_txt = ((oc.details.notes or "").strip() or None) if oc.details else None
    return {
        "order": {
            "id": oc.id, "oc_number": oc.oc_number, "status": oc.status, "status_group": group,
            "cremation_type": oc.cremation_type, "created_at": oc.created_at,
            "scheduled_at": sched.scheduled_at if sched else None,
            "completed_at": sched.completed_at if sched else None,
            "verification_code": oc.verification_code,
            "current_step": steps[current_idx].name if current_idx >= 0 else None,
            "notes": notes_txt,
            "cancel_reason": oc.details.cancel_reason if oc.details else None,
            "priority_plan": priority_plan_name(oc),
        },
        "pet": {
            "id": pet.id if pet else None, "name": pet.name if pet else None,
            "species": pet.species if pet else None, "breed": pet.breed if pet else None,
            "weight": oc.weight,
            "size": getattr(pet, "size", None) if pet else None,
            # La de la orden manda; la solicitud es solo el respaldo (órdenes antiguas)
            "dedication": ((oc.details.dedication or None) if oc.details and oc.details.dedication is not None
                           else (pet_data.get("dedication") or None)),
            "dedication_source": ("orden" if oc.details and oc.details.dedication is not None
                                  else ("formulario" if pet_data.get("dedication") else None)),
            "photos": photos,
            # Las que se pueden marcar como principal (PUT /pets/{id}/main-image)
            "pet_photos": list(dict.fromkeys(pet_photos)),
        },
        "customer": {
            "name": customer.name if customer else None,
            "phone": customer.phone if customer else None,
            "email": customer.email if customer else None,
        },
        "logistics": {
            "pickup_address": (log.pickup_address or None) if log else None,
            "pickup_city": (log.pickup_city or None) if log else None,
            "pickup_region": (log.pickup_region or None) if log else None,
            "address": (log.address or None) if log else None,
            "city": (log.city or None) if log else None,
            "region": (log.region or None) if log else None,
        },
        "items": items,
        "financial": {
            "subtotal": subtotal,
            "total": total,
            "discount": discount_pct,
            "payment": {
                "payment_status": fin.payment_status, "payment_method": fin.payment_method,
                "paid_at": fin.paid_at, "paid_amount": fin.paid_amount,
            } if fin else None,
            "agreement": {
                "id": fin.agreement_id, "name": fin.agreement_name,
                "discount": agreement_discount, "terms": fin.agreement_terms,
            } if fin and (fin.agreement_id or fin.agreement_name) else None,
        },
        "timeline": timeline,
        "partner": partner,
        "deliverables": {
            "tracking": {
                "tenant_slug": tenant.slug if tenant else None,
                "token": (oc.details.tracking_token if oc.details else None) or oc.verification_code,
            },
            "certificate": {
                "enabled": cert_enabled,
                "issued": [{"id": c.id, "number": c.number, "issued_at": c.issue_date or c.created_at} for c in certs],
            },
            "memorial": {
                "uuid": str(memorial.id_recuerdo),
                "short_code": memorial.short_code,
                "status": str(getattr(memorial.status, "value", memorial.status)),
                "access_key": memorial.access_key,
                "scenario": (memorial.diseno or {}).get("tipo_diseno", "normal") if isinstance(memorial.diseno, dict) else "normal",
            } if memorial else None,
            "farewell_template": {"id": farewell.id, "config": farewell.config} if farewell else None,
        },
        "origin": {
            "submission_id": submission.id if submission else None,
            "submission_code": submission.code if submission else None,
        },
        "next_action": next_action,
    }


@router.get("/{cremation_id}", response_model=schemas.CremationOCInDB)
def obtener_cremacion(
    cremation_id: int,
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service),
    _: bool = Depends(check_permission("ordenes", "view"))
):
    """Obtiene los detalles de una OC específica."""
    oc = service.get_by_id(tenant_id, cremation_id)
    out = schemas.CremationOCInDB.model_validate(oc)
    pl_id = oc.financial.price_list_id if oc.financial else None
    if pl_id:
        from app import models
        from app.services.price_lists import order_payload
        pl = service.db.query(models.PriceList).filter(
            models.PriceList.id == pl_id, models.PriceList.tenant_id == tenant_id,
        ).first()
        out.price_list = order_payload(service.db, pl)
    return out

@router.patch("/{cremation_id}", response_model=schemas.CremationOCInDB)
def actualizar_cremacion(
    cremation_id: int,
    cremation_in: schemas.CremationOCUpdate,
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service),
    current_user=Depends(get_current_user),
    _: bool = Depends(check_permission("ordenes", "edit"))
):
    """Actualiza una OC y sus asociaciones (servicios, planes, productos)."""
    # Retroceder el estado (p. ej. entregado -> pendiente) es solo del dueño.
    if cremation_in.status and not board.is_owner(current_user):
        current = service.get_by_id(tenant_id, cremation_id)
        old_rank, new_rank = board.status_rank(current.status), board.status_rank(cremation_in.status)
        if old_rank is not None and new_rank is not None and new_rank < old_rank:
            raise HTTPException(status_code=403, detail="Solo el administrador del crematorio puede retroceder el estado de una orden")
    return service.update(tenant_id, cremation_id, cremation_in)

class DiscountsUpdate(BaseModel):
    # Mandar agreement_id (aunque sea null) = cambiar el convenio; omitirlo = no tocarlo
    agreement_id: Optional[int] = None
    discount: Optional[float] = None


@router.patch("/{cremation_id}/discounts")
def actualizar_descuentos(
    cremation_id: int,
    payload: DiscountsUpdate,
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service),
    current_user=Depends(get_current_user),
    _: bool = Depends(check_permission("ordenes", "edit"))
):
    """Convenio empresa y descuento % de la orden (vista rápida). El servidor
    recalcula el total y la comisión de la veterinaria."""
    if payload.discount is not None and not (0 <= payload.discount <= 100):
        raise HTTPException(status_code=400, detail="El descuento debe estar entre 0 y 100 %")
    current = service.get_by_id(tenant_id, cremation_id)
    if (current.status or "").lower() in ("entregado", "delivered", "completado", "completed") and not board.is_owner(current_user):
        raise HTTPException(status_code=403, detail="Solo el administrador puede cambiar descuentos de una orden entregada")
    db_obj = service.update_discounts(
        tenant_id, cremation_id,
        set_agreement="agreement_id" in payload.model_fields_set,
        agreement_id=payload.agreement_id,
        discount=payload.discount,
    )
    fin = db_obj.financial
    return {
        "total": fin.total_price if fin else 0.0,
        "discount": fin.discount if fin else 0.0,
        "agreement": {"id": fin.agreement_id, "name": fin.agreement_name, "discount": fin.agreement_discount or 0.0} if fin and fin.agreement_id else None,
        "commission": fin.commission if fin else 0.0,
    }


class PaymentUpdate(BaseModel):
    paid: bool
    method: Optional[Literal["efectivo", "transferencia", "tarjeta", "otro"]] = None


@router.patch("/{cremation_id}/payment")
def registrar_pago(
    cremation_id: int,
    payload: PaymentUpdate,
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service),
    _: bool = Depends(check_permission("ordenes", "edit"))
):
    """Marca la orden como pagada (guarda el total cobrado) o la devuelve a «por cobrar»."""
    oc = service.get_by_id(tenant_id, cremation_id)
    fin = oc.financial
    if _status_group(oc.status) == "cancelado":
        raise HTTPException(status_code=400, detail="La orden está cancelada")
    if payload.paid and (not fin or not fin.total_price or fin.total_price <= 0):
        raise HTTPException(status_code=400, detail="La orden no tiene un monto por cobrar")
    if fin:
        fin.payment_status = "paid" if payload.paid else "pending"
        fin.payment_method = payload.method if payload.paid else None
        fin.paid_at = datetime.now(timezone.utc) if payload.paid else None
        fin.paid_amount = fin.total_price if payload.paid else None
        service.db.commit()
    return {"payment_status": fin.payment_status if fin else None, "payment_method": fin.payment_method if fin else None,
            "paid_at": fin.paid_at if fin else None, "paid_amount": fin.paid_amount if fin else None}


class WeightUpdate(BaseModel):
    tier_id: Optional[int] = None
    weight: Optional[float] = None
    # Fase 2: cambiar el plan (reemplaza la línea `replace_line_id`, o la principal)
    plan_id: Optional[int] = None
    replace_line_id: Optional[int] = None
    dry_run: bool = False


def _check_editable_amounts(current, current_user):
    status = (current.status or "").lower()
    if status in ("cancelado", "canceled", "cancelled"):
        raise HTTPException(status_code=400, detail="La orden está cancelada")
    if status in ("entregado", "delivered", "completado", "completed") and not board.is_owner(current_user):
        raise HTTPException(status_code=403, detail="Solo el administrador puede cambiar montos de una orden entregada")


@router.get("/{cremation_id}/weight")
def opciones_peso(
    cremation_id: int,
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service),
    _: bool = Depends(check_permission("ordenes", "view"))
):
    """Rangos de peso de la orden (los de su tabla de precios o la General) y el actual."""
    from app.services import order_weight
    return order_weight.options(service.db, tenant_id, service.get_by_id(tenant_id, cremation_id))


@router.patch("/{cremation_id}/weight")
def corregir_peso(
    cremation_id: int,
    payload: WeightUpdate,
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service),
    current_user=Depends(get_current_user),
    _: bool = Depends(check_permission("ordenes", "edit"))
):
    """Corrige el rango de peso (o los kg) y recalcula el precio, el total y la
    comisión. `dry_run` = vista previa sin guardar."""
    from app.services import order_weight
    current = service.get_by_id(tenant_id, cremation_id)
    _check_editable_amounts(current, current_user)
    return order_weight.apply(service, tenant_id, current,
                              tier_id=payload.tier_id, weight=payload.weight, dry_run=payload.dry_run,
                              plan_id=payload.plan_id, replace_line_id=payload.replace_line_id)


@router.delete("/{cremation_id}")
def eliminar_cremacion(
    cremation_id: int,
    scope: str = Query("order", pattern="^(order|pet|all)$"),
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    current_user=Depends(get_current_user),
    service: CremationService = Depends(get_cremation_service),
    _: bool = Depends(check_permission("ordenes", "delete"))
):
    """Elimina una OC. Alcance (`scope`):
    - order: solo la orden y sus archivos (restaura stock).
    - pet: además la mascota con todo lo suyo (memorial, registro web, diseños e
      ilustraciones IA, fotos). Solo si la mascota no tiene otras órdenes.
    - all: además el cliente. Solo si no tiene otras mascotas."""
    if scope == "order":
        return service.delete(tenant_id, cremation_id)

    from app import models
    from app.api.internal.crm.pets import purge

    oc = db.query(models.Cremation).filter(models.Cremation.id == cremation_id, models.Cremation.tenant_id == tenant_id).first()
    if not oc:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    pet = oc.pet
    if not pet:
        raise HTTPException(status_code=400, detail="La orden no tiene mascota asociada; elimina solo la orden.")
    if db.query(models.Cremation.id).filter(models.Cremation.pet_id == pet.id, models.Cremation.id != oc.id).first():
        raise HTTPException(status_code=400, detail="La mascota tiene otras órdenes: elimina solo esta orden.")
    check_permission("mascotas", "delete")(db=db, current_user=current_user)

    customer = None
    if scope == "all":
        customer = pet.customer
        if customer is None:
            raise HTTPException(status_code=400, detail="La mascota no tiene cliente asociado.")
        if db.query(models.Pet.id).filter(models.Pet.customer_id == customer.id, models.Pet.id != pet.id).first():
            raise HTTPException(status_code=400, detail="El cliente tiene otras mascotas: no se puede eliminar.")
        check_permission("clientes", "delete")(db=db, current_user=current_user)

    pet_name = pet.name
    try:
        summary = purge.purge(db, tenant_id, pet, customer=customer)
    except ValueError as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    what = "la orden, la mascota y el cliente" if scope == "all" else "la orden y la mascota"
    return {"status": "success", "message": f"Se eliminó {what} ({pet_name}) con todos sus datos e imágenes", **summary}

@router.get("/{cremation_id}/delete-preview")
def vista_previa_eliminacion(
    cremation_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _: bool = Depends(check_permission("ordenes", "delete"))
):
    """Lo que se borra junto con la OC (para el aviso de confirmación). Debe
    coincidir con CremationService.delete y las cascadas de CremationOC."""
    from fastapi import HTTPException
    from app import models

    C = models.Cremation
    oc = db.query(C).filter(C.id == cremation_id, C.tenant_id == tenant_id).first()
    if not oc:
        raise HTTPException(status_code=404, detail="Orden no encontrada")

    other_orders = db.query(C).filter(C.pet_id == oc.pet_id, C.id != oc.id).count() if oc.pet_id else 0
    pet = oc.pet
    evidence_photos = len([e for e in (oc.evidence or []) if e.photo_url])
    order_photos = len((oc.details.images if oc.details else None) or [])
    comm = oc.commission

    return {
        "oc_number": oc.oc_number,
        "verification_code": oc.verification_code,
        "status": oc.status,
        "pet_name": pet.name if pet else None,
        "customer_name": pet.customer.name if pet and pet.customer else None,
        "servicios": len(oc.servicios or []),
        "planes": len(oc.planes or []),
        "productos": sum((p.cantidad or 0) for p in (oc.productos or [])),
        "certificados": len(oc.certificates or []),
        "documentos": len(oc.documents or []),
        "evidencias": len(oc.evidence or []),
        "fotos": order_photos + evidence_photos,
        "tareas_logistica": len(oc.logistics_tasks or []),
        "comision": {
            "amount": comm.amount,
            "status": str(getattr(comm.status, "value", comm.status)),
        } if comm else None,
        # Alcances opcionales: borrar también la mascota (y el cliente) con todo lo suyo.
        "scopes": _scopes_preview(db, tenant_id, oc, other_orders),
    }


def _scopes_preview(db: Session, tenant_id: int, oc, other_orders: int) -> dict:
    from app import models
    from app.api.internal.crm.pets import purge

    pet = oc.pet
    if not pet:
        return {"pet": {"available": False, "reason": "La orden no tiene mascota asociada."},
                "all": {"available": False, "reason": "La orden no tiene mascota asociada."}}
    if other_orders:
        reason = f"{pet.name} tiene {other_orders} orden(es) más."
        return {"pet": {"available": False, "reason": reason}, "all": {"available": False, "reason": reason}}

    p = purge.preview(db, tenant_id, pet)
    pet_scope = {
        "available": True, "pet_name": pet.name,
        "memorials": p["memorials"], "submissions": p["submissions"], "designs": p["designs"],
        "illustrations": p["illustrations"], "digital_cards": p["digital_cards"], "images": p["images"],
    }
    customer = pet.customer
    if not customer:
        return {"pet": pet_scope, "all": {"available": False, "reason": "La mascota no tiene cliente asociado."}}
    other_pets = db.query(models.Pet.id).filter(models.Pet.customer_id == customer.id, models.Pet.id != pet.id).count()
    all_scope = ({"available": True, "customer_name": customer.name} if other_pets == 0 else
                 {"available": False, "reason": f"{customer.name} tiene {other_pets} mascota(s) más."})
    return {"pet": pet_scope, "all": all_scope}

@router.post("/upload-image")
async def upload_image(
    cremation_id: int,
    file: UploadFile = File(...),
    tenant_id: int = Depends(get_tenant_id),
    service: CremationService = Depends(get_cremation_service)
):
    """Sube una imagen para una cremación."""
    image_url = await service.upload_image(tenant_id, cremation_id, file)
    return {"image_url": image_url}
