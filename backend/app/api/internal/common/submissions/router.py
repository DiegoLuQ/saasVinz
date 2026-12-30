from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload
from app.database import get_db
from app import models
from app import schemas
from app.api import deps
from app.utils.time import format_tenant_datetime
from pydantic import BaseModel
from datetime import datetime
import json
from app.services import stock as stock_rules
import os
import shutil
from pathlib import Path
from pathlib import Path
from app.utils.generators import generate_unique_code
from app.utils.sanitize import sanitize_email, format_title_case_name
from app.api.internal.common.media_service import MediaService

from app.api.internal.admin.rbac.router import check_permission

PROCESSED = "processed"  # ya tiene orden: fuera de la lista, se conserva para el embudo del catálogo
DELETED = "deleted"      # en la papelera: datos y fotos intactos, se puede restaurar (services/submission_trash.py)

router = APIRouter()

def parse_date(date_str: str | None) -> datetime | None:
    if not date_str or not isinstance(date_str, str):
        return None
    
    # Try multiple formats
    formats = [
        "%Y-%m-%d",      # 2024-01-15
        "%d/%m/%Y",      # 15/01/2024
        "%d-%m-%Y",      # 15-01-2024
        "%Y/%m/%d",      # 2024/01/15
    ]
    
    for fmt in formats:
        try:
            return datetime.strptime(date_str, fmt)
        except ValueError:
            continue
            
    # Try ISO format as last resort
    try:
        return datetime.fromisoformat(date_str.replace('Z', '+00:00'))
    except Exception:
        pass
        
    return None

class SubmissionListItem(BaseModel):
    id: int
    owner_name: str
    pet_name: str
    pet_type: str
    region: str | None = None
    city: str | None = None
    status: str
    created_at: str
    origin: str | None = "web_crematorio"
    partner_name: str | None = None
    deleted_at: str | None = None
    deleted_by_name: str | None = None

    class Config:
        from_attributes = True


def _submission_price_list_id(db: Session, tenant_id: int, pet_data) -> int | None:
    """Tabla de precios (promoción) con que se envió la solicitud, si aún existe."""
    pl = (pet_data or {}).get("priceList") if isinstance(pet_data, dict) else None
    pl_id = pl.get("id") if isinstance(pl, dict) else None
    if not isinstance(pl_id, int):
        return None
    exists = db.query(models.PriceList.id).filter(
        models.PriceList.id == pl_id, models.PriceList.tenant_id == tenant_id,
    ).first()
    return pl_id if exists else None

@router.get("", response_model=list[SubmissionListItem])
def get_submissions(
    status: str | None = None,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(deps.get_tenant_id),
    _: bool = Depends(check_permission("ordenes", "view"))
):
    """Bandeja (sin procesados ni eliminados) o, con `status=deleted`, la papelera."""
    q = db.query(models.FormSubmission).filter(models.FormSubmission.tenant_id == tenant_id)
    if status == DELETED:
        submissions = q.filter(models.FormSubmission.status == DELETED) \
            .order_by(models.FormSubmission.deleted_at.desc().nullslast()).all()
    else:
        submissions = q.filter(models.FormSubmission.status.notin_((PROCESSED, DELETED))) \
            .order_by(models.FormSubmission.created_at.desc()).all()

    deleters = {}
    by_ids = {s.deleted_by for s in submissions if s.deleted_by}
    if by_ids:
        deleters = {u.id: (u.name or u.email) for u in
                    db.query(models.User).filter(models.User.id.in_(by_ids)).all()}

    result = []
    for s in submissions:
        partner_id = s.owner_data.get("partner_id")
        ref_name = s.owner_data.get("referral_partner_name")
        origin = "veterinaria" if (partner_id or ref_name) else "web_crematorio"
        result.append({
            "id": s.id,
            "owner_name": s.owner_data.get("fullName", "N/A"),
            "pet_name": s.pet_data.get("name", "N/A"),
            "pet_type": s.pet_data.get("type", "N/A"),
            "region": s.owner_data.get("region"),
            "city": s.owner_data.get("commune") or s.owner_data.get("city") or s.owner_data.get("Ciudad"),
            "status": s.status,
            "created_at": format_tenant_datetime(s.created_at, db, tenant_id),
            "origin": origin,
            "partner_name": ref_name,
            "deleted_at": format_tenant_datetime(s.deleted_at, db, tenant_id) if s.deleted_at else None,
            "deleted_by_name": deleters.get(s.deleted_by),
        })
    return result

@router.get("/{submission_id}")
def get_submission_detail(
    submission_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(deps.get_tenant_id)
):
    submission = db.query(models.FormSubmission).filter(
        models.FormSubmission.id == submission_id,
        models.FormSubmission.tenant_id == tenant_id
    ).first()
    
    if not submission:
        raise HTTPException(status_code=404, detail="Registro no encontrado")
    
    # --- AUTO-RESOLUTION LOGIC ---
    # 1. Resolver Cliente por RUT
    if not submission.customer_id:
        rut = submission.owner_data.get("rut")
        if rut:
            existing_customer = db.query(models.Customer).filter(
                models.Customer.rut == rut,
                models.Customer.tenant_id == tenant_id
            ).first()
            if existing_customer:
                submission.customer_id = existing_customer.id
                db.commit()
                print(f"Auto-resolved customer for submission {submission_id}: {existing_customer.id}")
    
    # 2. Resolver Mascota por Nombre (perteneciente al cliente)
    if submission.customer_id and not submission.pet_id:
        pet_name = submission.pet_data.get("name")
        if pet_name:
            existing_pet = db.query(models.Pet).filter(
                models.Pet.name == pet_name,
                models.Pet.customer_id == submission.customer_id,
                models.Pet.tenant_id == tenant_id
            ).first()
            if existing_pet:
                submission.pet_id = existing_pet.id
                db.commit()
                print(f"Auto-resolved pet for submission {submission_id}: {existing_pet.id}")
    # --- END AUTO-RESOLUTION ---

    # Resolve selected services
    resolved_services = []
    total = 0.0
    
    for item in (submission.selected_services or []):
        try:
            # Handle Legacy String Format
            if isinstance(item, str):
                if item.startswith("svc_"):
                    sid = int(item.split("_")[1])
                    s = db.query(models.Service).filter(models.Service.id == sid, models.Service.tenant_id == tenant_id).first()
                    if s:
                        resolved_services.append({"id": item, "name": s.name, "price": s.price, "type": "Servicio"})
                        total += (s.price or 0)
                elif item.startswith("plan_"):
                    pid = int(item.split("_")[1])
                    p = db.query(models.Plan).filter(models.Plan.id == pid, models.Plan.tenant_id == tenant_id).first()
                    if p:
                        resolved_services.append({"id": item, "name": p.name, "price": p.price, "type": "Plan"})
                        total += (p.price or 0)
                elif item.startswith("prod_"):
                    rid = int(item.split("_")[1])
                    p = db.query(models.Product).filter(models.Product.id == rid, models.Product.tenant_id == tenant_id).first()
                    if p:
                        resolved_services.append({"id": item, "name": p.name, "price": p.sale_price, "type": "Producto"})
                        total += (p.sale_price or 0)
                continue

            # Handle New Snapshot Format
            itype = item.get("type")
            if itype == "plan":
                # Add Plan Main Line
                resolved_services.append({
                    "id": item.get("id"),
                    "name": item.get("name"), 
                    "price": item.get("price"), 
                    "type": "Plan",
                    "items": item.get("items") # Pass nested items for frontend display
                })
                total += (item.get("price") or 0.0)
                
            elif itype == "service":
                resolved_services.append({
                    "id": item.get("id"),
                    "name": item.get("name"), 
                    "price": item.get("price"), 
                    "type": "Servicio"
                })
                total += (item.get("price") or 0.0)
                
            elif itype == "product":
                qty = item.get("quantity") or 1
                price = item.get("price") or 0.0
                resolved_services.append({
                    "id": item.get("id"),
                    "name": item.get("name"), 
                    "price": price * qty, # Total for line
                    "type": "Producto"
                })
                total += (price * qty)
                
        except Exception as e:
            print(f"Error resolving service {item}: {e}")
            
    # Recargo por peso (tramo elegido por la familia): se muestra como línea y suma al total.
    from app.services.public_form_config import submission_weight_charge
    weight_charge = submission_weight_charge(db, tenant_id, submission.pet_data)
    if weight_charge:
        total += weight_charge["price"]
    # Traslado por comuna congelado al enviar (services/transport.py)
    from app.services import transport as _transport
    transport_charge = (submission.owner_data or {}).get("transport") if isinstance(submission.owner_data, dict) else None
    total += _transport.submission_charge(submission.owner_data)

    # Add resolved data to response
    data = json.loads(json.dumps(submission, default=str, sort_keys=True))
    # Note: Pydantic models need to be converted to dict or use an adapter if we want to add fields
    # Here we just return a dict instead of the raw model to include the metadata
    # Resolve Partner Information
    # We store partner_id in owner_data as fallback
    partner_id = submission.owner_data.get('partner_id')
    partner_info = None
    if partner_id:
        partner_link = db.query(models.PartnerLink).filter(
            models.PartnerLink.id == partner_id,
            models.PartnerLink.tenant_id == tenant_id
        ).first()
        if partner_link and partner_link.veterinary:
            partner_info = {
                "id": partner_link.id,
                "name": partner_link.veterinary.name,
                "slug": partner_link.slug_publico
            }
    if not partner_info and submission.owner_data.get('referral_partner_name'):
        partner_info = {
            "id": partner_id or 0,
            "name": submission.owner_data.get('referral_partner_name'),
            "slug": ""
        }

    # Resolve image URLs for R2 using helper (imported at top)
    resolved_images = []
    for img in submission.images or []:
        resolved_images.append(MediaService.get_public_url(img))

    submission_dict = {
        "id": submission.id,
        "tenant_id": submission.tenant_id,
        "slug": submission.slug,
        "owner_data": submission.owner_data,
        "pet_name": submission.pet_data.get("name"), # Added for convenience
        "pet_data": submission.pet_data,
        "selected_services": submission.selected_services,
        "images": resolved_images,
        "status": submission.status,
        "code": submission.code,
        "origin": "veterinaria" if (partner_id or partner_info or submission.owner_data.get('referral_partner_name')) else "web_crematorio",
        "created_at": format_tenant_datetime(submission.created_at, db, tenant_id),
        "resolved_services": resolved_services,
        "total": total,
        "weight_charge": weight_charge,
        "transport_charge": transport_charge if isinstance(transport_charge, dict) else None,
        "customer_id": submission.customer_id,
        "pet_id": submission.pet_id,
        "partner": partner_info,
        "order": None,
        "deleted_at": format_tenant_datetime(submission.deleted_at, db, tenant_id) if submission.deleted_at else None,
    }

    # Orden generada a partir de esta solicitud (misma mascota): permite abrir
    # su expediente en Recepción de pedidos.
    if submission.pet_id:
        order = db.query(models.Cremation).filter(
            models.Cremation.tenant_id == tenant_id,
            models.Cremation.pet_id == submission.pet_id,
        ).order_by(models.Cremation.id.desc()).first()
        if order:
            submission_dict["order"] = {"id": order.id, "oc_number": order.oc_number, "status": order.status}

    return submission_dict

def _get_submission(db: Session, tenant_id: int, submission_id: int) -> models.FormSubmission:
    submission = db.query(models.FormSubmission).filter(
        models.FormSubmission.id == submission_id,
        models.FormSubmission.tenant_id == tenant_id
    ).first()
    if not submission:
        raise HTTPException(status_code=404, detail="Registro no encontrado")
    return submission


def _not_deleted(submission) -> None:
    if submission is not None and submission.status == DELETED:
        raise HTTPException(status_code=409, detail="El registro está en Eliminados: restáuralo para procesarlo")


@router.post("/{submission_id}/restore")
def restore_submission(
    submission_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(deps.get_tenant_id),
    _: bool = Depends(check_permission("ordenes", "delete"))
):
    """Saca el registro de Eliminados: vuelve a pendiente (o a procesado si ya tiene orden)."""
    from app.services.submission_trash import restore
    submission = _get_submission(db, tenant_id, submission_id)
    if submission.status != DELETED:
        raise HTTPException(status_code=409, detail="El registro no está en Eliminados")
    return {"status": restore(db, submission)}


@router.delete("/{submission_id}")
def delete_submission(
    submission_id: int,
    permanent: bool = False,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(deps.get_tenant_id),
    current_user: models.User = Depends(deps.get_current_user),
    _: bool = Depends(check_permission("ordenes", "delete"))
):
    """Sin `permanent`: va a Eliminados (datos y fotos se conservan). Con
    `permanent=true` (solo administrador y solo desde Eliminados): se borra
    el registro y sus fotos que nadie más usa."""
    submission = _get_submission(db, tenant_id, submission_id)

    if not permanent:
        from app.services.submission_trash import soft_delete
        soft_delete(db, submission, current_user.id)
        return {"status": DELETED}

    role = getattr(current_user.role, "value", current_user.role)
    if role not in ("admin", "creator"):
        raise HTTPException(status_code=403, detail="Solo el administrador puede eliminar definitivamente")
    if submission.status != DELETED:
        raise HTTPException(status_code=409, detail="Primero envía el registro a Eliminados")

    # 1. Carpeta local antigua (antes de R2) si existiera
    try:
        tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
        if tenant:
            submission_dir = Path("app/static/storage") / (tenant.slug or f"tenant_{tenant.id}") / "submissions" / str(submission.id)
            if submission_dir.exists():
                shutil.rmtree(submission_dir, ignore_errors=True)
    except Exception as e:
        print(f"Error cleaning up submission folder: {e}")

    # 2. Registro + aviso de la campana + fotos en la nube que nadie más usa
    from app.api.internal.crm.pets.purge import purge_submission
    summary = purge_submission(db, tenant_id, submission)
    return {"status": "success", **summary}

@router.post("/{submission_id}/create-customer")
def create_customer_from_submission(
    submission_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(deps.get_tenant_id),
    _: bool = Depends(check_permission("clientes", "create"))
):
    submission = db.query(models.FormSubmission).filter(
        models.FormSubmission.id == submission_id,
        models.FormSubmission.tenant_id == tenant_id
    ).first()
    
    if not submission:
        raise HTTPException(status_code=404, detail="Registro no encontrado")
    _not_deleted(submission)
    
    owner = submission.owner_data
    print(f"Creating customer for submission {submission_id}. owner_data: {owner}")
    rut = str(owner.get("rut") or "").strip() or None
    
    # Check if RUT already exists for this tenant (only if RUT is provided)
    if rut:
        existing = db.query(models.Customer).filter(
            models.Customer.rut == rut,
            models.Customer.tenant_id == tenant_id
        ).first()
        
        if existing:
            # Save existing ID to submission for persistence
            submission.customer_id = existing.id
            from app.services.whatsapp_activation import copy_to_customer
            copy_to_customer(submission, existing)
            db.commit()
            return {"status": "exists", "customer_id": existing.id, "message": "El cliente ya existe"}
    
    # Map city/commune with fallback
    city = owner.get("commune") or owner.get("city") or owner.get("Ciudad")
    region = owner.get("region") or owner.get("Region") or owner.get("Región")
    
    db_customer = models.Customer(
        tenant_id=tenant_id,
        name=format_title_case_name(owner.get("fullName")),
        rut=rut,
        email=sanitize_email(owner.get("email")),
        phone=owner.get("phone"),
        address=owner.get("address") or owner.get("Dirección"),
        region=region,
        city=city,
        country=owner.get("country") or "Chile"
    )
    db.add(db_customer)
    db.flush() # Get ID
    
    # Save to submission
    submission.customer_id = db_customer.id
    from app.services.whatsapp_activation import copy_to_customer
    copy_to_customer(submission, db_customer)  # la familia ya escribió a Moon
    db.commit()
    
    return {"status": "created", "customer_id": db_customer.id}

@router.post("/{submission_id}/create-pet")
def create_pet_from_submission(
    submission_id: int,
    customer_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(deps.get_tenant_id),
    _: bool = Depends(check_permission("mascotas", "create"))
):
    try:
        submission = db.query(models.FormSubmission).filter(
            models.FormSubmission.id == submission_id,
            models.FormSubmission.tenant_id == tenant_id
        ).first()
        
        if not submission:
            raise HTTPException(status_code=404, detail="Registro no encontrado")
        _not_deleted(submission)
        
        pet_data = submission.pet_data
        
        # Reutilizar las imágenes ya almacenadas del formulario.
        # submission.images contiene las URLs que devolvió MediaService.upload_media
        # (URL pública de R2 en producción, o ruta /storage en local). NO se copian
        # desde disco: bajo R2 no existe archivo local que copiar, y por eso antes la
        # mascota quedaba sin fotos. Se resuelven igual que en el detalle del registro
        # (get_public_url), garantizando que la mascota conserve las mismas fotos.
        image_urls = [
            MediaService.get_public_url(img)
            for img in (submission.images or [])
            if img
        ]

        # Edad con unidad (días/semanas/meses/años; registros antiguos = años)
        from app.utils.pet_age import clean_unit, parse_age
        try:
            age = parse_age(pet_data.get("age")) or 0
        except ValueError:
            age = 0
        age_unit = clean_unit(pet_data.get("ageUnit"))

        # Safer date conversion using helper
        # La familia puede mandar fecha completa, mes y año («2015-03») o solo el año («2015»)
        from app.utils.partial_dates import parse_partial_date
        birth_date, birth_precision = parse_partial_date(pet_data.get("birthDate") or pet_data.get("birth_date"))
        death_date, death_precision = parse_partial_date(pet_data.get("deathDate") or pet_data.get("death_date"))

        # Species mapping for legacy/human-readable values
        species_map = {
            "perro": "canino",
            "canino": "canino",
            "gato": "felino",
            "felino": "felino",
            "ave": "ave",
            "mamífero pequeño": "mamifero",
            "reptil / anfibio": "reptil",
            "exótico": "exotico",
            "exotico": "exotico",
            "exótico / otro": "exotico",
            "otro": "otro",
            "conejo": "exotico"
        }
        
        raw_type = pet_data.get("type", "canino").lower()
        species = species_map.get(raw_type, raw_type) # Fallback to raw_type if not mapped

        db_pet = models.Pet(
            tenant_id=tenant_id,
            customer_id=customer_id,
            name=format_title_case_name(pet_data.get("name")) or "Mascota S/N",
            species=species,
            breed=pet_data.get("breed", "N/A"),
            size=pet_data.get("size"), # pequeño, mediano, normal, grande, muy grande
            age=age,
            age_unit=age_unit,
            # Casilla «Autorizo usar su foto en homenajes» (None = formulario antiguo, no se preguntó)
            photo_consent=(pet_data["photoConsent"] is True) if "photoConsent" in pet_data else None,
            birth_date=birth_date,
            death_date=death_date,
            birth_date_precision=birth_precision if birth_date else "day",
            death_date_precision=death_precision if death_date else "day",
            image_url=image_urls[0] if image_urls else None,
            images=image_urls,
            status="received"
        )
        db.add(db_pet)
        db.flush() # Get ID
        
        # Save to submission
        submission.pet_id = db_pet.id
        db.commit()
        
        return {"status": "created", "pet_id": db_pet.id}
    except HTTPException:
        raise  # 404 / límite del plan: se responden tal cual, no como 500
    except Exception as e:
        print(f"🚨 EXCEPTION in create_pet: {str(e)}")
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/{submission_id}/create-services")
def create_services_from_submission(
    submission_id: int,
    pet_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(deps.get_tenant_id),
    _: bool = Depends(check_permission("ordenes", "create"))
):
    try:
        submission = db.query(models.FormSubmission).filter(
            models.FormSubmission.id == submission_id,
            models.FormSubmission.tenant_id == tenant_id
        ).first()
        
        if not submission:
            raise HTTPException(status_code=404, detail="Registro no encontrado")
        _not_deleted(submission)
        
        pet = db.query(models.Pet).get(pet_id)
        if not pet:
            raise HTTPException(status_code=404, detail="Mascota no encontrada")

        # Check if there is already a cremation for this pet
        existing_cremation = db.query(models.Cremation).filter(models.Cremation.pet_id == pet_id).first()
        if existing_cremation:
            return {"status": "exists", "cremation_id": existing_cremation.id, "message": "Ya se ha creado un servicio para esta mascota"}

        # Resolve details and calculate total
        resolved_plans = []
        resolved_services = []
        resolved_products = []
        total_price = 0.0
        total_cost = 0.0
        plan_name = "Servicio Solicitado"
        
        selected_items = submission.selected_services or []
        print(f"Resolving services for submission {submission_id}. items count: {len(selected_items)}")
        
        for item in selected_items:
            try:
                # Handle Legacy String Format (just in case)
                if isinstance(item, str):
                    print(f"Legacy item string found: {item}, skipping enrichment usage")
                    if item.startswith("plan_"):
                        pid = int(item.split("_")[1])
                        p = db.query(models.Plan).filter(models.Plan.id == pid, models.Plan.tenant_id == tenant_id).first()
                        if p:
                            resolved_plans.append({
                                "id": p.id,
                                "price": p.price or 0.0,
                                "cost": p.cost or 0.0,
                                # Sin foto del plan: sus ánforas/insumos actuales
                                "items": [{"type": "product", "id": pr.id, "quantity": 1} for pr in (p.products or [])],
                            })
                            plan_name = p.name
                            total_price += (p.price or 0.0)
                            total_cost += (p.cost or 0.0)
                    elif item.startswith("svc_"):
                        sid = int(item.split("_")[1])
                        s = db.query(models.Service).filter(models.Service.id == sid, models.Service.tenant_id == tenant_id).first()
                        if s:
                            resolved_services.append({
                                "id": s.id,
                                "price": s.price or 0.0,
                                "cost": s.cost or 0.0
                            })
                            total_price += (s.price or 0.0)
                            total_cost += (s.cost or 0.0)
                    elif item.startswith("prod_"):
                        rid = int(item.split("_")[1])
                        p = db.query(models.Product).filter(models.Product.id == rid, models.Product.tenant_id == tenant_id).first()
                        if p:
                            resolved_products.append({
                                "id": p.id,
                                "price": p.sale_price or 0.0,
                                "cost": p.cost_price or 0.0,
                                "qty": 1
                            })
                            total_price += (p.sale_price or 0.0)
                            total_cost += (p.cost_price or 0.0)
                    continue

                # Handle New Object Format (Snapshot)
                # item is a dict: { type, id, price, cost, items, etc }
                itype = item.get("type")
                
                if itype == "plan":
                    plan_name = item.get("name") or "Plan"
                    p_price = float(item.get("price") or 0.0)
                    p_cost = float(item.get("cost") or 0.0)
                    
                    resolved_plans.append({
                        "id": item.get("id"),
                        "price": p_price,
                        "cost": p_cost,
                        "items": item.get("items") or [] # Pass nested items for stock processing
                    })
                    total_price += p_price
                    total_cost += p_cost
                    
                elif itype == "service":
                    s_price = float(item.get("price") or 0.0)
                    s_cost = float(item.get("cost") or 0.0)
                    resolved_services.append({
                        "id": item.get("id"),
                        "price": s_price,
                        "cost": s_cost
                    })
                    total_price += s_price
                    total_cost += s_cost
                    
                elif itype == "product":
                    pr_price = float(item.get("price") or 0.0)
                    pr_cost = float(item.get("cost") or 0.0)
                    qty = int(item.get("quantity") or 1)
                    resolved_products.append({
                        "id": item.get("id"),
                        "price": pr_price,
                        "cost": pr_cost,
                        "qty": qty
                    })
                    total_price += (pr_price * qty)
                    total_cost += (pr_cost * qty)

            except Exception as e:
                print(f"Error resolving item {item}: {e}")

        # Recargo por el tramo de peso elegido en el formulario: se guarda como
        # weight_price y suma al total. Es editable en la orden; si el crematorio
        # registra el peso real (kg), se recalcula con los tramos vigentes.
        from app.services.public_form_config import submission_weight_charge
        weight_charge = submission_weight_charge(db, tenant_id, submission.pet_data)
        weight_price = weight_charge["price"] if weight_charge else 0.0
        total_price += weight_price
        # Traslado congelado en la solicitud (retiro + entrega por zona de comuna)
        from app.services import transport as _transport
        transport_price = _transport.submission_charge(submission.owner_data)
        total_price += transport_price

        # Create Cremation record with full details
        owner = submission.owner_data
        # Map city/commune with fallback
        city = owner.get("commune") or owner.get("city") or owner.get("Ciudad")
        region = owner.get("region") or owner.get("Region") or owner.get("Región")
        
        # Generar Número de OC correlativo por tenant
        from sqlalchemy import func
        last_oc = db.query(func.max(models.CremationOC.oc_number)).filter(
            models.CremationOC.tenant_id == tenant_id
        ).scalar() or 0
        
        # 1. Main Table (Core only)
        db_cremation = models.CremationOC(
            tenant_id=tenant_id,
            pet_id=pet_id,
            oc_number=last_oc + 1,
            status="pendiente", # Use lowercase to match frontend colors/labels
            cremation_type="Individual", # Default/Fallback
            partner_link_id=submission.owner_data.get('partner_id'),
            verification_code=generate_unique_code()
        )
        db.add(db_cremation)
        db.flush() # Get ID
        
        # 2. Partitioned: Logistics
        # Retiro: el formulario público guarda el lugar de retiro en `veterinary`
        # ("Dirección o Lugar de Retiro") y su región/comuna en pickupRegion /
        # pickupCommune. Antes solo iba a las notas y "Dirección de Retiro"
        # aparecía vacía en la orden.
        # Plan sin retiro / entrega: la orden lo dice en el mismo lugar que la dirección
        from app.services import plan_form_rules
        local = plan_form_rules.at_local(owner)
        pickup_text = plan_form_rules.ORDER_PICKUP_TEXT if local.get("pickup") else (owner.get("veterinary") or "").strip()
        db.add(models.CremationLogistics(
            cremation_id=db_cremation.id,
            tenant_id=tenant_id,
            region=region,
            city=city,
            address=plan_form_rules.ORDER_DELIVERY_TEXT if local.get("delivery")
            else (owner.get("address") or owner.get("Dirección")),
            pickup_address=pickup_text or None,
            pickup_region=(owner.get("pickupRegion") or "").strip() or None,
            pickup_city=(owner.get("pickupCommune") or "").strip() or None,
        ))
        
        # 3. Partitioned: Financial
        db.add(models.CremationFinancial(
            cremation_id=db_cremation.id,
            tenant_id=tenant_id,
            total_price=total_price,
            payment_status="pending",
            total_cost=total_cost,
            discount=0.0,
            weight_price=weight_price,
            transport_price=transport_price,
            transport_detail=_transport.submission_detail(submission.owner_data),
            price_list_id=_submission_price_list_id(db, tenant_id, submission.pet_data),
        ))
        
        # 4. Partitioned: Details
        pickup_loc = pickup_text
        if not pickup_loc:
            pickup_loc = "PARTICULAR_SIN_CONVENIO"
            
        db.add(models.CremationDetails(
            cremation_id=db_cremation.id,
            tenant_id=tenant_id,
            images=pet.images or [],
            notes=f"Generado desde formulario público. Plan: {plan_name}. [RETIRO: {pickup_loc}]",
            service_code=owner.get("service_code"),
            tracking_token=submission.code,
            dedication=((submission.pet_data or {}).get("dedication") or "").strip()[:500] or None,
        ))
        
        # 5. Partitioned: Scheduling
        db.add(models.CremationScheduling(
            cremation_id=db_cremation.id,
            tenant_id=tenant_id
        ))
        
        # Productos sin stock: no detienen la orden, quedan «pendientes de stock»
        # (se descuentan igual; el stock negativo = unidades por reponer).
        backorder: list = []

        # 1. Procesar Planes
        for idx, p in enumerate(resolved_plans):
            db_plan_oc = models.PlanOC(
                tenant_id=tenant_id,
                cremation_id=db_cremation.id,
                plan_id=p["id"],
                cantidad=1,
                precio_costo=p["cost"],
                precio_venta=p["price"],
                es_principal=(idx == 0),
            )
            db.add(db_plan_oc)
            
            # Ánforas/insumos incluidos en el plan: quedan como línea de la orden
            # (plan_id, precio 0) para que cancelar o eliminar la orden devuelva el
            # stock por el mismo camino que cualquier producto (services/stock.py).
            if "items" in p and isinstance(p["items"], list):
                for sub_item in p["items"]:
                    if sub_item.get("type") != "product":
                        continue
                    sub_orig_id = sub_item.get("origin_id") or sub_item.get("id")
                    if not sub_orig_id:
                        continue
                    qty_sub = int(sub_item.get("quantity") or 1)
                    prod_db = stock_rules.take(db, tenant_id, int(sub_orig_id), qty_sub, backorder=backorder)
                    if prod_db:
                        db.add(models.ProductoOC(
                            tenant_id=tenant_id,
                            cremation_id=db_cremation.id,
                            product_id=prod_db.id,
                            cantidad=qty_sub,
                            precio_costo=prod_db.cost_price or 0.0,
                            precio_venta=0.0,
                            plan_id=p["id"],
                        ))

        # 2. Procesar Servicios
        for s in resolved_services:
            db_serv_oc = models.ServicioOC(
                tenant_id=tenant_id,
                cremation_id=db_cremation.id,
                service_id=s["id"],
                cantidad=1,
                precio_costo=s["cost"],
                precio_venta=s["price"]
            )
            db.add(db_serv_oc)

        # 3. Procesar Productos (con descuento de stock)
        for p in resolved_products:
            # Re-fetch product only to manage STOCK (snapshot didn't hold the lock/current stock)
            db_product = db.query(models.Product).filter(
                models.Product.id == p["id"], 
                models.Product.tenant_id == tenant_id
            ).first()
            
            p_cost = p["cost"] # Use snapshot cost by default
            
            if db_product:
                stock_rules.take(db, tenant_id, db_product.id, p["qty"], backorder=backorder)
                
                # If snapshot cost was 0, maybe try to fetch current? Or stick to 0?
                # User said: "todos estos con el precio costo y venta... ya que se cobra por plan"
                # So we respect the snapshot primarily.
            
            db_assoc = models.ProductoOC(
                tenant_id=tenant_id,
                cremation_id=db_cremation.id,
                product_id=p["id"],
                cantidad=p["qty"],
                precio_costo=p_cost,
                precio_venta=p["price"]
            )
            db.add(db_assoc)

        # Sincronizar cremation_type con el nombre del plan o servicio principal
        db.flush()
        if resolved_plans or resolved_services:
            from app.api.internal.operations.services import CremationService
            CremationService(db)._sync_cremation_type(db_cremation)
        elif plan_name and plan_name not in ("No especificado", "Plan"):
            db_cremation.cremation_type = plan_name
                
        # Cleanup physical files from storage folder
        try:
            submission_dir = Path("app/static/storage") / (submission.slug or f"tenant_{tenant_id}") / "submissions" / str(submission.id)
            if submission_dir.exists():
                shutil.rmtree(submission_dir)
        except Exception as e:
            print(f"Error cleaning up submission folder: {e}")

        # El registro se conserva como «procesado» (fuera de la lista): el embudo del
        # catálogo sigue la orden por su mascota (services/catalog_funnel.py).
        submission.status = PROCESSED
        submission.pet_id = pet_id
        submission.processed_at = datetime.utcnow()
        db.commit()
        
        return {"status": "created", "cremation_id": db_cremation.id, "stock_pending": backorder}
    except HTTPException:
        raise  # 404 / límite del plan: se responden tal cual, no como 500
    except Exception as e:
        print(f"🚨 EXCEPTION in create_services: {str(e)}")
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))
