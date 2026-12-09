from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Request
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload
from app.utils.certificates import vinzer_logo_url
from app.services.plan_features import show_vinzer_brand
from app.database import get_db
from app import models
from app import schemas
from app.api.deps import get_current_user, get_tenant_id
from app.api.internal.admin.rbac.router import check_permission
from app.api.deps_features import check_feature
from typing import List, Optional
from pydantic import BaseModel, Field
import shutil
import os
import re
import uuid

from datetime import datetime
from app.utils import tz
from app.utils.certificates import certificate_owner, generate_certificate_json, generate_image_certificate_html
from app.api.internal.common.media_service import MediaService


def _transport_label(detail) -> str:
    from app.services.transport import detail_label
    return detail_label(detail)

router = APIRouter()


# Plantillas que NO son certificados (no deben elegirse al emitir uno)
RECEIPT_TEMPLATE_CATEGORIES = ("recibo_suscripcion",)

# Origen de la plantilla resuelta (para explicarlo en la UI)
SOURCE_LABELS = {
    "elegida": "Seleccionada (aún sin guardar)",
    "configuracion": "Predeterminada del crematorio (Configuración)",
    "propia": "Plantilla propia marcada como predeterminada",
    "sistema": "Predeterminada del sistema",
    "basica": "Formato básico del sistema",
}


def _certificate_templates(db: Session, tenant_id: int):
    """Plantillas de certificado visibles para el tenant (propias + globales), sin recibos."""
    return db.query(models.CertificateTemplate).filter(
        or_(models.CertificateTemplate.tenant_id == tenant_id, models.CertificateTemplate.tenant_id.is_(None)),
        or_(models.CertificateTemplate.category.is_(None),
            models.CertificateTemplate.category.notin_(RECEIPT_TEMPLATE_CATEGORIES)),
    )


def resolve_certificate_template(db: Session, tenant: Optional[models.Tenant], template_id: Optional[int] = None):
    """(plantilla, origen) que se usa al emitir un certificado.

    Orden: la indicada > la elegida en Configuración (tenant.default_certificate_template_id)
    > la propia marcada is_default > la global is_default > None (formato básico).
    Antes se ignoraba la elección de Configuración y el fallback global podía
    caer en la plantilla de recibo de suscripción.
    """
    tenant_id = tenant.id if tenant else None
    q = _certificate_templates(db, tenant_id)
    if template_id:
        t = q.filter(models.CertificateTemplate.id == template_id).first()
        if t:
            is_saved_default = bool(tenant and tenant.default_certificate_template_id == t.id)
            return t, "configuracion" if is_saved_default else "elegida"
    if tenant and tenant.default_certificate_template_id:
        t = q.filter(models.CertificateTemplate.id == tenant.default_certificate_template_id).first()
        if t:
            return t, "configuracion"
    t = q.filter(models.CertificateTemplate.tenant_id == tenant_id, models.CertificateTemplate.is_default == True).first()  # noqa: E712
    if t:
        return t, "propia"
    t = q.filter(models.CertificateTemplate.tenant_id.is_(None), models.CertificateTemplate.is_default == True).first()  # noqa: E712
    if t:
        return t, "sistema"
    return None, "basica"


def _order_cert_number(cremation, now) -> str:
    """Número del certificado de una orden: su código de seguimiento (el mismo del
    panel y del seguimiento público). Órdenes antiguas sin código: CREM-AAAA-NNNN."""
    if cremation.verification_code:
        return cremation.verification_code
    return f"CREM-{now.year}-{(cremation.oc_number or cremation.id):04d}"


def _upsert_certificate(db: Session, tenant_id: int, cremation_id: Optional[int], cert_type: str, number: str, html: str, now,
                        data: Optional[dict] = None, folio: Optional[str] = None) -> None:
    """Guarda el certificado. Una orden tiene un solo certificado por tipo: al
    volver a emitir se reemplaza (y toma el número actual) en vez de duplicarse."""
    q = db.query(models.Certificate).filter(models.Certificate.tenant_id == tenant_id)
    existing = None
    if cremation_id:
        existing = q.filter(models.Certificate.cremation_id == cremation_id, models.Certificate.type == cert_type).first()
    if not existing:
        existing = q.filter(models.Certificate.number == number).first()
    if existing:
        existing.number = number
        existing.html_content = html
        existing.issue_date = now
        existing.data = data
        existing.folio = folio or existing.folio
    else:
        db.add(models.Certificate(
            tenant_id=tenant_id,
            cremation_id=cremation_id,
            type=cert_type,
            number=number,
            html_content=html,
            issue_date=now,
            data=data,
            folio=folio,
        ))
    db.commit()


def _render_preview(request: Request, tenant: models.Tenant, template: Optional[models.CertificateTemplate], tenant_overrides: Optional[dict] = None) -> dict:
    """Renderiza la plantilla con una mascota de ejemplo y los datos reales de la
    empresa (o los aún no guardados que llegan en tenant_overrides)."""
    ov = {k: v for k, v in (tenant_overrides or {}).items() if v is not None}
    tenant_name = ov.get("name", tenant.name if tenant else "Crematorio")
    now = tz.get_now()
    logo_url = tenant.logo_url if tenant and tenant.logo_url else vinzer_logo_url()
    base_url = str(request.base_url).rstrip('/')

    if template and template.category == "certificadoImg":
        sc = template.sections_config or {}
        return generate_image_certificate_html(
            background_url=template.background_logo_url,
            aspect_ratio=sc.get("aspect_ratio", "16:9"),
            fields=sc.get("fields", []),
            elements=sc.get("elements", []),
            pet_name="Mascota de Prueba",
            birth_date=datetime(now.year - 12, 3, 15),
            death_date=datetime(now.year, now.month, 1),
            current_date=now,
            pet_images=[],
            tenant_logo_url=logo_url,
            tenant_name=tenant_name or "",
            tenant_rut=ov.get("rut", tenant.rut if tenant else "") or "",
            tenant_manager=ov.get("legal_rep_name", tenant.legal_rep_name if tenant else "") or "",
            tenant_manager_rut=ov.get("legal_rep_rut", tenant.legal_rep_rut if tenant else "") or "",
            tenant_phone=(tenant.phone if tenant else "") or "",
            tenant_address=(tenant.address if tenant else "") or "",
            certificate_type="Certificado",
            cert_number="PREVIEW-001",
            tenant_id=tenant.id if tenant else 0,
            base_url=base_url,
            verification_code="YZAEAQ7TMV",
            text_values=(tenant.cert_text_values if tenant else None),
            owner={"name": "Juan Pérez", "rut": "12.345.678-5", "email": "juan@correo.cl",
                   "phone": "+56 9 8765 4321", "address": "Los Aromos 123, Providencia"},
        )

    t = template
    data = {
        "certificate_type": "Certificado",
        "theme": (t.theme if t else None) or "Clásico",
        "tenant_id": tenant.id if tenant else 0,
        "logo_url": logo_url,
        "cert_number": "PREVIEW-001",
        "pet_name": "Mascota de Prueba",
        "pet_desc": "Especie, Raza",
        "owner_name": "Propietario de Prueba",
        "owner_contact": "correo@prueba.com +00 000 000 000",
        "process_details": f"Servicio realizado el día {now.strftime('%d/%m/%Y')}.",
        "auth_declaration": (t.declaration_text if t else None) or "Se certifica la autenticidad y el respeto absoluto.",
        "signature_text": (t.signature_text if t else None) or f"Administración {tenant_name}",
        "memorial_message": (t.memorial_message if t else None) or "",
        "memorial_title": (t.memorial_title if t else None) or "In Memoriam",
        "header_logo_url": t.header_logo_url if t else None,
        "header_logo_x": (t.header_logo_x if t else None) or "center",
        "header_logo_y": (t.header_logo_y if t else None) or "0",
        "background_logo_url": t.background_logo_url if t else None,
        "background_logo_x": (t.background_logo_x if t else None) or "50%",
        "background_logo_y": (t.background_logo_y if t else None) or "50%",
        "background_logo_opacity": t.background_logo_opacity if t and t.background_logo_opacity is not None else 0.05,
        "background_logo_rotation": t.background_logo_rotation if t and t.background_logo_rotation is not None else -15.0,
        "paper_format": (t.paper_format if t else None) or "Carta",
        "title": t.title if t else None,
        "subtitle": t.subtitle if t else None,
        "farewell_text": t.farewell_text if t else None,
        "sections_config": t.sections_config if t else None,
        "sections_order": t.sections_order if t else None,
        "header_logo_shape": (t.header_logo_shape if t else None) or "square",
        "background_logo_shape": (t.background_logo_shape if t else None) or "square",
    }
    return generate_certificate_json(**data, base_url=base_url)


@router.get("/")
@router.get("")  # Handle both with and without trailing slash
def obtener_todos_los_documentos(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _perm: bool = Depends(check_permission("certificados", "view"))
):
    """Obtiene todos los certificados emitidos con datos de mascota y cremación + estadísticas."""
    import traceback
    try:
        # 1. Obtener Certificados (Generados por sistema)
        # Optimizamos removiendo html_content que es pesado y joinedloads rotos/innecesarios
        certs_query = db.query(
            models.Certificate.id,
            models.Certificate.cremation_id,
            models.Certificate.number,
            models.Certificate.type,
            models.Certificate.issue_date,
            models.Certificate.created_at,
            models.Pet.name.label("pet_name"),
            models.Cremation.cremation_type.label("service_type")
        ).join(
            models.Cremation, models.Certificate.cremation_id == models.Cremation.id
        ).join(
            models.Pet, models.Cremation.pet_id == models.Pet.id
        ).filter(
            models.Certificate.tenant_id == tenant_id
        ).order_by(models.Certificate.issue_date.desc()).all()

        # 2. Obtener Documentos Subidos (Recibos, Autorizaciones, etc)
        docs_query = db.query(models.Document).filter(models.Document.tenant_id == tenant_id).all()

        documents_list = []
        for cert_id, crem_id, num, cert_type, issue_d, created_at, pet_name, service_type in certs_query:
            documents_list.append({
                "id": cert_id,
                "cremation_id": crem_id,
                "number": num,
                "type": "Recibo" if cert_type == "Recibo" else "Certificado",
                "pet_name": pet_name,
                "service_type": service_type,
                "issue_date": issue_d,
                "is_generated": True,
                "created_at": created_at
            })

        for d in docs_query:
            documents_list.append({
                "id": d.id,
                "cremation_id": d.cremation_id,
                "number": f"UPL-{d.id}",
                "type": (d.type or "documento").capitalize(),
                "pet_name": "N/A", # Podríamos unir con Pet si fuera necesario
                "service_type": "Archivo Externo",
                "issue_date": d.created_at,
                "file_url": d.file_url,
                "is_generated": False,
                "created_at": d.created_at
            })

        # 3. Calcular Estadísticas
        stats = {
            "certificados": len([d for d in documents_list if d.get("type", "").lower() == "certificado"]),
            "recibos": len([d for d in documents_list if d.get("type", "").lower() == "recibo"]),
            "autorizaciones": len([d for d in docs_query if (d.type or "").lower() in ["autorización", "autorizacion"]]),
            "otros": len([d for d in docs_query if (d.type or "").lower() not in ["recibo", "autorización", "autorizacion", "certificado"]])
        }

        return {
            "documents": documents_list,
            "stats": stats
        }
    except Exception as e:
        with open("debug_docs.log", "a") as f:
            f.write(f"[{tz.get_now()}] ERROR IN obtener_todos_los_documentos:\n")
            f.write(traceback.format_exc())
            f.write("\n" + "="*50 + "\n")
        raise HTTPException(status_code=500, detail=str(e))


@router.delete("/certificates/{cert_id}")
def eliminar_certificado(cert_id: int, db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id), _perm: bool = Depends(check_permission("certificados", "delete")),
                         _f: bool = Depends(check_feature("certificados:repositorio", default=True))):
    cert = db.query(models.Certificate).filter(
        models.Certificate.id == cert_id,
        models.Certificate.tenant_id == tenant_id
    ).first()
    if not cert:
        raise HTTPException(status_code=404, detail="Certificado no encontrado")
    db.delete(cert)
    db.commit()
    return {"message": "Certificado eliminado"}

def _norm(text: str) -> str:
    """Minúsculas y sin tildes, para buscar «cremacion» = «cremación»."""
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFD", text.lower()) if unicodedata.category(c) != "Mn")


@router.get("/certificates/search")
def buscar_en_certificados(q: str, db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id),
                           _perm: bool = Depends(check_permission("certificados", "view"))):
    """Buscador del Repositorio: certificados cuyo texto impreso (textos libres, nombres,
    fechas…) contiene `q`. Lee la copia de datos o, en los antiguos, los textos del HTML.
    Devuelve {matches: {id: fragmento}}."""
    term = _norm((q or "").strip())[:100]
    if len(term) < 2:
        return {"matches": {}}
    rows = db.query(models.Certificate.id, models.Certificate.data, models.Certificate.html_content).filter(
        models.Certificate.tenant_id == tenant_id).all()
    matches: dict[int, str] = {}
    for cid, data, html in rows:
        info = data or _legacy_certificate_data(html, None) or {}
        texts = [str(f.get("value") or "") for f in info.get("fields") or [] if isinstance(f, dict)]
        for t in texts:
            n = _norm(t)
            i = n.find(term)
            if i >= 0:
                start = max(0, i - 30)
                snippet = " ".join(t[start:i + len(term) + 40].split())
                matches[cid] = ("…" if start else "") + snippet + ("…" if i + len(term) + 40 < len(t) else "")
                break
    return {"matches": matches}


@router.get("/certificates/{cert_id}/data")
def obtener_datos_certificado(cert_id: int, db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id),
                              _perm: bool = Depends(check_permission("certificados", "view"))):
    """«Ver datos» del Repositorio: con qué se emitió el certificado. Sin copia
    (emitidos antes de guardarla) = solo número, fecha y la orden con sus datos actuales."""
    cert = db.query(models.Certificate).filter(models.Certificate.id == cert_id,
                                               models.Certificate.tenant_id == tenant_id).first()
    if not cert:
        raise HTTPException(status_code=404, detail="Certificado no encontrado")
    order = None
    if cert.cremation_id:
        c = db.query(models.Cremation).filter(models.Cremation.id == cert.cremation_id,
                                              models.Cremation.tenant_id == tenant_id).first()
        if c:
            pet = c.pet
            cust = pet.customer if pet else None
            order = {"id": c.id, "verification_code": c.verification_code, "status": c.status,
                     "pet_name": pet.name if pet else None, "owner_name": cust.name if cust else None}
    data = cert.data or _legacy_certificate_data(cert.html_content, order)
    return {"id": cert.id, "number": cert.number, "type": cert.type, "issue_date": cert.issue_date,
            "folio": cert.folio, "order": order, "data": data}


def _legacy_certificate_data(html: Optional[str], order: Optional[dict]) -> Optional[dict]:
    """Certificados emitidos antes de guardar sus datos: los textos impresos salen de la
    lista que el certificado con imagen trae en su HTML (<script id="cert-render-spec">).
    No se sabe el código ni el origen de cada texto (`legacy`)."""
    import json as _json
    m = re.search(r'<script type="application/json" id="cert-render-spec">(.*?)</script>', html or "", re.S)
    if not m:
        return None
    try:
        spec = _json.loads(m.group(1))
    except ValueError:
        return None
    items = spec.get("items") if isinstance(spec, dict) else spec
    fields = []
    for it in items or []:
        if isinstance(it, dict) and it.get("kind") == "text" and str(it.get("value") or "").strip():
            fields.append({"type": "texto_fijo" if it.get("is_free_text") else "dato",
                           "value": str(it["value"])[:1000]})
    if not fields:
        return None
    return {"legacy": True, "template": None,
            "pet": {"name": order.get("pet_name")} if order else None,
            "owner": {"name": order.get("owner_name")} if order and order.get("owner_name") else None,
            "fields": fields}


@router.get("/certificates/{cert_id}/content")
def obtener_contenido_certificado(cert_id: int, db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id), _perm: bool = Depends(check_permission("certificados", "view"))):
    cert = db.query(models.Certificate.html_content).filter(
        models.Certificate.id == cert_id,
        models.Certificate.tenant_id == tenant_id
    ).first()
    
    if not cert:
        raise HTTPException(status_code=404, detail="Certificado no encontrado")
        
    return {"html_content": cert.html_content}

@router.delete("/files/{doc_id}")
def eliminar_documento_subido(doc_id: int, db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id), _perm: bool = Depends(check_permission("certificados", "delete")),
                              _f: bool = Depends(check_feature("certificados:repositorio", default=True))):
    doc = db.query(models.Document).filter(
        models.Document.id == doc_id,
        models.Document.tenant_id == tenant_id
    ).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Documento no encontrado")
    db.delete(doc)
    db.commit()
    return {"message": "Documento eliminado"}

@router.post("/generate", response_model=schemas.CertificateGenerateResponse)
def generar_certificado(
    req: schemas.CertificateGenerateRequest,
    request: Request,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _feat: bool = Depends(check_feature("certificados:generar_pdf")),
    _perm: bool = Depends(check_permission("certificados", "create"))
):
    """Genera un certificado basado en datos de la DB, manuales y plantillas."""
    try:
        # 1. Resolver Plantilla
        template = None
        if req.template_id:
            template = db.query(models.CertificateTemplate).filter(
                models.CertificateTemplate.id == req.template_id,
                or_(
                    models.CertificateTemplate.tenant_id == tenant_id,
                    models.CertificateTemplate.tenant_id.is_(None)
                )
            ).first()
        else:
            # Predeterminada del crematorio (Configuración) > propia > global; nunca un recibo
            tenant_row = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
            template, _ = resolve_certificate_template(db, tenant_row)

        # 2. Obtener datos básicos del Tenant
        tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
        logo_url = tenant.logo_url if tenant and tenant.logo_url else vinzer_logo_url()

        # 2.5 Rama especial: certificado basado en imagen (categoría certificadoImg).
        # Render = imagen de fondo + campos posicionados; el tenant puede ajustar
        # formato de fecha / fotos vía image_overrides (sin mover posiciones).
        if template and template.category == "certificadoImg":
            now = tz.get_now()
            sc = template.sections_config or {}
            aspect_ratio = sc.get("aspect_ratio", "16:9")
            fields = sc.get("fields", [])
            elements = sc.get("elements", [])

            pet = None
            cremation = None
            if req.cremation_id:
                cremation = db.query(models.Cremation).filter(
                    models.Cremation.id == req.cremation_id,
                    models.Cremation.tenant_id == tenant_id
                ).first()
                if cremation:
                    pet = db.query(models.Pet).filter(models.Pet.id == cremation.pet_id).first()

            # Recopilar fotos de la mascota (principal + galería), sin duplicados
            pet_images = []
            if pet:
                if pet.image_url:
                    pet_images.append(pet.image_url)
                if isinstance(pet.images, list):
                    pet_images.extend([img for img in pet.images if img])
                seen = set()
                pet_images = [x for x in pet_images if not (x in seen or seen.add(x))]

            cert_number = req.cert_number
            if not cert_number:
                if cremation:
                    cert_number = _order_cert_number(cremation, now)
                else:
                    cert_number = f"CERT-{now.strftime('%Y%m%d%H%M%S')}"

            base_url = str(request.base_url).rstrip('/')
            # Folio automático (campo «Folio» del diseño): uno por crematorio, se reutiliza
            # al volver a emitir la orden; la vista previa no consume número.
            from app.services import cert_folio
            folio_def = cert_folio.folio_field(fields)
            folio_ov = ((req.image_overrides or {}).get(folio_def.get("id")) or {}).get("value") if folio_def else None
            folio = cert_folio.resolve(db, tenant, folio_def, cremation.id if cremation else None,
                                       req.certificate_type, now.year, folio_ov, persist=bool(req.persist))
            result = generate_image_certificate_html(
                background_url=template.background_logo_url,
                aspect_ratio=aspect_ratio,
                fields=fields,
                pet_name=req.pet_name or (pet.name if pet else ""),
                birth_date=pet.birth_date if pet else None,
                death_date=pet.death_date if pet else None,
                birth_precision=(pet.birth_date_precision if pet else None) or "day",
                death_precision=(pet.death_date_precision if pet else None) or "day",
                current_date=now,
                pet_images=pet_images,
                tenant_logo_url=logo_url,
                tenant_name=(tenant.name if tenant else "") or "",
                tenant_rut=(tenant.rut if tenant else "") or "",
                tenant_manager=(tenant.legal_rep_name if tenant else "") or "",
                tenant_manager_rut=(tenant.legal_rep_rut if tenant else "") or "",
                tenant_phone=(tenant.phone if tenant else "") or "",
                tenant_address=(tenant.address if tenant else "") or "",
                elements=elements,
                overrides=req.image_overrides,
                certificate_type=req.certificate_type,
                cert_number=cert_number,
                tenant_id=tenant_id,
                base_url=base_url,
                verification_code=(cremation.verification_code if cremation else "") or "",
                text_values=(tenant.cert_text_values if tenant else None),
                folio=folio,
                owner=certificate_owner(
                    db.query(models.Customer).filter(
                        models.Customer.id == pet.customer_id, models.Customer.tenant_id == tenant_id,
                    ).first() if pet and pet.customer_id else None
                ),
            )

            # persist=False -> solo vista previa (Documentos la pide en vivo sin
            # crear certificados). Emitir requiere persist=True.
            if not req.persist:
                return result
            customer = db.query(models.Customer).filter(
                models.Customer.id == pet.customer_id, models.Customer.tenant_id == tenant_id,
            ).first() if pet and pet.customer_id else None
            snapshot = {
                "template": {"id": template.id, "name": template.name},
                "pet": {"name": req.pet_name or (pet.name if pet else None),
                        "species": pet.species if pet else None, "breed": pet.breed if pet else None},
                "owner": {"name": customer.name, "rut": customer.rut, "email": customer.email,
                          "phone": customer.phone} if customer else None,
                "fields": result.pop("printed", []),
            }
            if folio:
                snapshot["folio"] = folio
            _upsert_certificate(db, tenant_id, req.cremation_id if cremation else None, req.certificate_type, cert_number,
                                result["html_content"], now, snapshot, folio)
            return result

        # 3. Inicializar variables con prioridad: Request > Template > Code Defaults
        now = tz.get_now()
        data = {
            "certificate_type": req.certificate_type,
            "theme": req.theme or (template.theme if template else "Clásico"),
            "tenant_id": tenant_id,
            "logo_url": logo_url,
            "cert_number": req.cert_number or f"CERT-{now.strftime('%Y%m%d%H%M%S')}",
            "pet_name": req.pet_name or "N/A",
            "pet_desc": req.pet_desc or "N/A",
            "owner_name": req.owner_name or "N/A",
            "owner_contact": req.owner_contact or "N/A",
            "process_details": req.process_details or "Proceso realizado según protocolos de calidad.",
            "auth_declaration": req.auth_declaration or (template.declaration_text if template and template.declaration_text else "Se certifica la autenticidad y el respeto absoluto."),
            "signature_text": req.signature_text or (template.signature_text if template and template.signature_text else f"Administración {tenant.name if tenant else 'Crematorio'}"),
            "memorial_message": req.memorial_message or (template.memorial_message if template and template.memorial_message else ""),
            "memorial_title": req.memorial_title or (template.memorial_title if template and template.memorial_title else "In Memoriam"),
            "header_logo_url": req.header_logo_url or (template.header_logo_url if template and template.header_logo_url else None),
            "header_logo_x": req.header_logo_x or (template.header_logo_x if template and template.header_logo_x else "center"),
            "header_logo_y": req.header_logo_y or (template.header_logo_y if template and template.header_logo_y else "0"),
            "background_logo_url": req.background_logo_url or (template.background_logo_url if template and template.background_logo_url else None),
            "background_logo_x": req.background_logo_x or (template.background_logo_x if template and template.background_logo_x else "50%"),
            "background_logo_y": req.background_logo_y or (template.background_logo_y if template and template.background_logo_y else "50%"),
            "background_logo_opacity": req.background_logo_opacity if req.background_logo_opacity is not None else (template.background_logo_opacity if template and template.background_logo_opacity is not None else 0.05),
            "background_logo_rotation": req.background_logo_rotation if req.background_logo_rotation is not None else (template.background_logo_rotation if template and template.background_logo_rotation is not None else -15.0),
            "paper_format": req.paper_format or (template.paper_format if template else "Carta"),
            "title": template.title if template and template.title else None,
            "subtitle": template.subtitle if template and template.subtitle else None,
            "farewell_text": req.farewell_text or (template.farewell_text if template and template.farewell_text else None),
            "sections_config": req.sections_config or (template.sections_config if template and template.sections_config else None),
            "sections_order": req.sections_order or (template.sections_order if template and template.sections_order else None),
            "header_logo_shape": req.header_logo_shape or (template.header_logo_shape if template and template.header_logo_shape else "square"),
            "background_logo_shape": req.background_logo_shape or (template.background_logo_shape if template and template.background_logo_shape else "square")
        }
        
        # 4. Autocompletar si hay cremation_id
        if req.cremation_id:
            cremation = db.query(models.Cremation).filter(
                models.Cremation.id == req.cremation_id,
                models.Cremation.tenant_id == tenant_id
            ).first()
            if cremation:
                if not req.cert_number:
                    data["cert_number"] = _order_cert_number(cremation, now)
                
                pet = db.query(models.Pet).filter(models.Pet.id == cremation.pet_id).first()
                if pet:
                    data["pet_name"] = req.pet_name or pet.name
                    data["pet_desc"] = req.pet_desc or f"{pet.species}, {pet.breed or ''}".strip(", ")
                    customer = db.query(models.Customer).filter(models.Customer.id == pet.customer_id).first()
                    if customer:
                        data["owner_name"] = req.owner_name or customer.name
                        data["owner_contact"] = req.owner_contact or f"{customer.email or ''} {customer.phone or ''}".strip()
                
                comp_date = cremation.scheduling.completed_at.strftime('%d/%m/%Y') if cremation.scheduling and cremation.scheduling.completed_at else now.strftime('%d/%m/%Y')
                data["process_details"] = req.process_details or f"Servicio de {cremation.cremation_type} realizado el día {comp_date}."

        # 5. Generar el JSON
        base_url = str(request.base_url).rstrip('/')
        result = generate_certificate_json(**data, base_url=base_url)
        
        # 6. Guardar en DB para historial (persist=False -> solo vista previa)
        if not req.persist:
            return result
        texts = [("declaracion", data["auth_declaration"]), ("proceso", data["process_details"]),
                 ("firma", data["signature_text"]), ("mensaje", data["memorial_message"]),
                 ("despedida", data["farewell_text"])]
        snapshot = {
            "template": {"id": template.id, "name": template.name} if template else None,
            "pet": {"name": data["pet_name"], "description": data["pet_desc"]},
            "owner": {"name": data["owner_name"], "contact": data["owner_contact"]},
            "fields": [{"type": k, "value": str(v)[:1000]} for k, v in texts if v and str(v).strip() and v != "N/A"],
        }
        _upsert_certificate(db, tenant_id, req.cremation_id, data["certificate_type"], data["cert_number"],
                            result["html_content"], now, snapshot)
        return result
    except Exception as e:
        import traceback
        error_details = traceback.format_exc()
        print(f"Error en generar_certificado: {error_details}")
        raise HTTPException(status_code=500, detail=f"Error interno: {str(e)}")

CERT_TEXT_CODE_RE = re.compile(r"^[A-Z0-9_]{1,40}$")
CERT_TEXT_MAX_LEN = 1000


class FolioConfig(BaseModel):
    next: int = Field(..., ge=1, le=99_999_999)


@router.get("/folio")
def obtener_folio(db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id),
                  _perm: bool = Depends(check_permission("certificados", "view"))):
    """Próximo folio correlativo del crematorio (campo «Folio» de los diseños)."""
    from app.services import cert_folio
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    last = db.query(models.Certificate.folio, models.Certificate.issue_date).filter(
        models.Certificate.tenant_id == tenant_id, models.Certificate.folio.isnot(None)
    ).order_by(models.Certificate.issue_date.desc()).first()
    return {"next": cert_folio.next_number(tenant), "last": last[0] if last else None,
            "last_at": last[1] if last else None}


@router.put("/folio")
def guardar_folio(payload: FolioConfig, db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id),
                  current_user: models.User = Depends(get_current_user),
                  _perm: bool = Depends(check_permission("certificados", "edit"))):
    """Número de partida / próximo folio. Solo el administrador del crematorio."""
    if current_user.role not in (models.UserRole.admin, models.UserRole.creator):
        raise HTTPException(status_code=403, detail="Solo el administrador puede cambiar el folio")
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).with_for_update().first()
    tenant.cert_folio_next = payload.next
    db.commit()
    return {"next": payload.next}


@router.get("/text-values")
def obtener_textos_certificado(
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _perm: bool = Depends(check_permission("certificados", "view")),
):
    """Textos con código que el crematorio guardó ({código: texto})."""
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    return {"values": (tenant.cert_text_values if tenant else None) or {}}


@router.put("/text-values")
def guardar_textos_certificado(
    payload: schemas.CertTextValuesUpdate,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _perm: bool = Depends(check_permission("certificados", "create")),
):
    """Guarda (fusiona) textos con código. Un valor null borra el guardado y el
    campo vuelve al texto por defecto del diseño."""
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    if not tenant:
        raise HTTPException(status_code=404, detail="Crematorio no encontrado")
    current = dict(tenant.cert_text_values or {})
    for code, value in payload.values.items():
        if not CERT_TEXT_CODE_RE.match(code):
            raise HTTPException(status_code=422, detail=f"Código inválido: {code}")
        if value is None:
            current.pop(code, None)
        else:
            current[code] = value[:CERT_TEXT_MAX_LEN]
    # Reasignar (no mutar) para que SQLAlchemy detecte el cambio en la columna JSON
    tenant.cert_text_values = current or None
    db.commit()
    return {"values": current}


@router.post("/receipt")
def generar_recibo(
    req: schemas.CertificateGenerateRequest, # Reutilizamos el esquema para el cremation_id
    request: Request,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _perm: bool = Depends(check_permission("pagos", "view"))
):
    """Genera un recibo/boleta detallada para una cremación."""
    try:
        if not req.cremation_id:
            raise HTTPException(status_code=400, detail="cremation_id es requerido")
            
        # 1. Obtener datos de la cremación
        cremation = db.query(models.Cremation).options(
            joinedload(models.Cremation.scheduling),
            joinedload(models.Cremation.financial),
            joinedload(models.Cremation.details),
            joinedload(models.Cremation.logistics)
        ).filter(
            models.Cremation.id == req.cremation_id,
            models.Cremation.tenant_id == tenant_id
        ).first()
        if not cremation:
            raise HTTPException(status_code=404, detail="Cremación no encontrada")
            
        # 2. Obtener Mascota y Cliente
        pet = db.query(models.Pet).filter(models.Pet.id == cremation.pet_id).first()
        customer = db.query(models.Customer).filter(models.Customer.id == pet.customer_id).first() if pet else None
        
        # 3. Datos del Tenant
        tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
        
        # 4. Detalle de Servicios (Principal y Adicionales)
        service_name = "Servicio de Cremación"
        service_price = 0.0
        additional_list = []
        first_item_found = False

        # Procesar Servicios
        for s_oc in cremation.servicios:
            pending_quote = bool(s_oc.service and s_oc.service.price_on_request and not s_oc.precio_venta)
            if not first_item_found:
                service_name = (s_oc.service.name if s_oc.service else "Servicio") + (" (precio a cotizar)" if pending_quote else "")
                service_price = s_oc.precio_venta
                # Si hay más de 1 cantidad, el resto va a adicionales? 
                # Por simplicidad aquí, si cantidad > 1, lo dejamos en el principal pero el precio es unitario?
                # El template multiplicará? Normalmente el template recibe precio individual y cantidad.
                # Reviso generate_receipt_html... recibe service_price como total del principal.
                first_item_found = True
            else:
                additional_list.append({
                    "name": f"{s_oc.service.name if s_oc.service else 'Servicio'} x{s_oc.cantidad}", 
                    "price": s_oc.precio_venta * s_oc.cantidad,
                    "on_request": pending_quote,  # «A cotizar» en vez de $0
                })

        # Procesar Planes
        for p_oc in cremation.planes:
            if not first_item_found:
                service_name = f"Plan: {p_oc.plan.name if p_oc.plan else 'Plan'}"
                service_price = p_oc.precio_venta
                first_item_found = True
            else:
                additional_list.append({
                    "name": f"Plan: {p_oc.plan.name if p_oc.plan else 'Plan'} x{p_oc.cantidad}", 
                    "price": p_oc.precio_venta * p_oc.cantidad
                })

        # 5. Servicios Adicionales
        additional_services_ids = cremation.details.additional_services if cremation.details else []
        listed_ids = {s.service_id for s in cremation.servicios}
        if additional_services_ids:
            for s_id in additional_services_ids:
                if s_id in listed_ids:
                    continue
                asvc = db.query(models.Service).filter(models.Service.id == s_id).first()
                if asvc:
                    additional_list.append({"name": asvc.name, "price": asvc.price})
                    
        # 6. Productos
        products_list = []
        for cp in cremation.productos:
            prod = cp.product # Usar la relación si existe, o buscar
            if not prod:
                prod = db.query(models.Product).filter(models.Product.id == cp.product_id).first()
            
            products_list.append({
                "name": (prod.name if prod else "Producto") + (" (incluida en el plan)" if cp.plan_id else ""),
                "quantity": cp.cantidad,
                "unit_price": cp.precio_venta
            })
            
        # 7. Generar HTML
        base_url = str(request.base_url).rstrip('/')
        from app.utils.certificates import generate_receipt_html
        
        # El mismo número que se imprime y que muestra la vista previa (número de OC)
        receipt_number = f"REC-{(cremation.oc_number or cremation.id):04d}"
        now = datetime.now()

        html_content = generate_receipt_html(
            tenant_name=tenant.name,
            tenant_rut=tenant.rut or "N/A",
            tenant_logo=tenant.logo_url,
            show_vinzer_brand=show_vinzer_brand(tenant),
            client_name=customer.name if customer else "N/A",
            client_rut=customer.rut if customer else "N/A",
            client_phone=customer.phone if customer else "N/A",
            client_address=(cremation.logistics.address if cremation.logistics else None) or (customer.address if customer else "N/A"),
            pet_name=pet.name if pet else "N/A",
            pet_species=pet.species if pet else "N/A",
            pet_breed=pet.breed if pet else "N/A",
            pet_weight=cremation.weight,
            service_name=service_name,
            service_price=service_price,
            additional_services=additional_list,
            products=products_list,
            discount_percent=cremation.financial.discount if cremation.financial else 0.0,
            total_price=cremation.financial.total_price if cremation.financial else 0.0,
            weight_price=(cremation.financial.weight_price or 0.0) if cremation.financial else 0.0,
            transport_price=(cremation.financial.transport_price or 0.0) if cremation.financial else 0.0,
            transport_label=_transport_label(cremation.financial.transport_detail if cremation.financial else None),
            agreement_name=cremation.financial.agreement_name if cremation.financial else None,
            agreement_discount=(cremation.financial.agreement_discount or 0.0) if cremation.financial else 0.0,
            scheduled_at=cremation.scheduling.scheduled_at if cremation.scheduling else None,
            issue_date=now,
            receipt_number=receipt_number,
            base_url=base_url
        )
        
        # 8. Persistencia opcional
        if req.persist:
            existing_cert = db.query(models.Certificate).filter(
                models.Certificate.cremation_id == cremation.id,
                models.Certificate.type == "Recibo",
                models.Certificate.tenant_id == tenant_id
            ).first()
            
            if existing_cert:
                existing_cert.html_content = html_content
                existing_cert.issue_date = now
            else:
                db_receipt = models.Certificate(
                    tenant_id=tenant_id,
                    cremation_id=req.cremation_id,
                    type="Recibo",
                    number=receipt_number,
                    html_content=html_content,
                    issue_date=now
                )
                db.add(db_receipt)
            db.commit()

        return {"html_content": html_content, "number": receipt_number}
        
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        raise HTTPException(status_code=500, detail=str(e))

class ReceiptPreviewItem(BaseModel):
    id: int
    price: float = 0.0
    quantity: int = 1
    plan_id: Optional[int] = None  # producto incluido en ese plan


class ReceiptPreviewRequest(BaseModel):
    """Datos del formulario de la orden (aunque no estén guardados)."""
    cremation_id: Optional[int] = None
    pet_id: Optional[int] = None
    services: List[ReceiptPreviewItem] = []
    plans: List[ReceiptPreviewItem] = []
    products: List[ReceiptPreviewItem] = []
    weight: Optional[float] = None
    weight_price: float = 0.0
    transport_price: float = 0.0
    transport_detail: Optional[dict] = None
    discount: float = 0.0
    agreement_id: Optional[int] = None
    scheduled_at: Optional[datetime] = None
    address: Optional[str] = None


@router.post("/receipt/preview")
def previsualizar_recibo(
    req: ReceiptPreviewRequest,
    request: Request,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _perm: bool = Depends(check_permission("ordenes", "view")),
):
    """Vista previa del recibo con lo que hay en Editar Orden; no guarda nada.

    Misma plantilla y mismo cálculo que el recibo real: convenio por ítem
    (app/services/agreements.py), luego el descuento especial %.
    """
    from app.utils.certificates import generate_receipt_html
    from app.api.internal.agreements.models import Agreement
    from app.services import agreements as agreement_rules

    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    pet = db.query(models.Pet).filter(models.Pet.id == req.pet_id, models.Pet.tenant_id == tenant_id).first() if req.pet_id else None
    customer = db.query(models.Customer).filter(models.Customer.id == pet.customer_id).first() if pet else None
    saved = None
    if req.cremation_id:
        saved = db.query(models.Cremation).options(joinedload(models.Cremation.financial)).filter(
            models.Cremation.id == req.cremation_id, models.Cremation.tenant_id == tenant_id).first()

    def names(model, ids):
        ids = list({i for i in ids})
        if not ids:
            return {}
        rows = db.query(model).filter(model.id.in_(ids), model.tenant_id == tenant_id).all()
        return {r.id: r.name for r in rows}

    svc_names = names(models.Service, [s.id for s in req.services])
    plan_names = names(models.Plan, [p.id for p in req.plans])
    prod_names = names(models.Product, [p.id for p in req.products])

    lines = [(f"Plan: {plan_names.get(p.id, 'Plan')}", p.price * p.quantity) for p in req.plans] + \
            [(svc_names.get(s.id, "Servicio"), s.price * s.quantity) for s in req.services]
    service_name, service_price = lines[0] if lines else ("Servicio de Cremación", 0.0)
    additional_list = [{"name": n, "price": pr} for n, pr in lines[1:]]
    products_list = [{"name": prod_names.get(p.id, "Producto") + (" (incluida en el plan)" if p.plan_id else ""), "quantity": p.quantity, "unit_price": p.price} for p in req.products]

    # Convenio: la orden guardada conserva su copia; uno recién elegido usa las condiciones vigentes.
    terms, agreement_name = None, None
    if req.agreement_id:
        fin = saved.financial if saved else None
        if fin and fin.agreement_id == req.agreement_id and fin.agreement_terms:
            terms, agreement_name = fin.agreement_terms, fin.agreement_name
        else:
            ag = db.query(Agreement).filter(Agreement.id == req.agreement_id, Agreement.tenant_id == tenant_id).first()
            if ag:
                terms, agreement_name = agreement_rules.terms_from(ag), ag.name
    agreement_discount = agreement_rules.compute_discount(
        terms,
        [{"service_id": s.id, "precio_venta": s.price, "cantidad": s.quantity} for s in req.services],
        [{"precio_venta": p.price, "cantidad": p.quantity} for p in req.plans],
        [{"precio_venta": p.price, "cantidad": p.quantity} for p in req.products],
    )

    pct = max(0.0, min(100.0, req.discount or 0.0))
    subtotal = sum(pr for _, pr in lines) + sum(p.price * p.quantity for p in req.products) + (req.weight_price or 0.0) + (req.transport_price or 0.0)
    net = subtotal - agreement_discount
    total = net - net * pct / 100

    number = f"REC-{(saved.oc_number or saved.id):04d}" if saved else "REC-BORRADOR"
    html_content = generate_receipt_html(
        tenant_name=tenant.name,
        tenant_rut=tenant.rut or "N/A",
        tenant_logo=tenant.logo_url,
        show_vinzer_brand=show_vinzer_brand(tenant),
        client_name=customer.name if customer else "N/A",
        client_rut=(customer.rut or "N/A") if customer else "N/A",
        client_phone=(customer.phone or "N/A") if customer else "N/A",
        client_address=req.address or (customer.address if customer else None) or "N/A",
        pet_name=pet.name if pet else "N/A",
        pet_species=pet.species if pet else "N/A",
        pet_breed=(pet.breed or "N/A") if pet else "N/A",
        pet_weight=req.weight,
        service_name=service_name,
        service_price=service_price,
        additional_services=additional_list,
        products=products_list,
        discount_percent=pct,
        total_price=total,
        weight_price=req.weight_price or 0.0,
        transport_price=req.transport_price or 0.0,
        transport_label=_transport_label(req.transport_detail),
        scheduled_at=req.scheduled_at,
        issue_date=datetime.now(),
        receipt_number=number,
        base_url=str(request.base_url).rstrip('/'),
        agreement_name=agreement_name,
        agreement_discount=agreement_discount,
    )
    return {"html_content": html_content, "number": number, "total": total, "agreement_discount": agreement_discount}


@router.get("/templates/{template_id}/preview")
def preview_plantilla(
    template_id: int,
    request: Request,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id)
):
    """Vista previa de una plantilla (propia o global) con datos de prueba."""
    template = db.query(models.CertificateTemplate).filter(
        models.CertificateTemplate.id == template_id,
        or_(models.CertificateTemplate.tenant_id == tenant_id, models.CertificateTemplate.tenant_id.is_(None))
    ).first()

    if not template:
        raise HTTPException(status_code=404, detail="Plantilla no encontrada")

    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    return _render_preview(request, tenant, template)


@router.get("/templates/preview")
def preview_plantilla_certificado(
    request: Request,
    template_id: Optional[int] = None,
    name: Optional[str] = None,
    rut: Optional[str] = None,
    legal_rep_name: Optional[str] = None,
    legal_rep_rut: Optional[str] = None,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _perm: bool = Depends(check_permission("certificados", "view"))
):
    """Vista previa del certificado tal como se emitiría: sin template_id usa la
    plantilla predeterminada del crematorio. Los datos de empresa pueden venir
    sin guardar (formulario de Configuración) para verlos al instante."""
    tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
    template, source = resolve_certificate_template(db, tenant, template_id)
    result = _render_preview(request, tenant, template, {
        "name": name, "rut": rut, "legal_rep_name": legal_rep_name, "legal_rep_rut": legal_rep_rut,
    })
    return {
        "html_content": result.get("html_content"),
        "template_id": template.id if template else None,
        "template_name": template.name if template else "Formato básico",
        "is_global": bool(template and template.tenant_id is None),
        "source": source,
        "source_label": SOURCE_LABELS[source],
    }

# Endpoints CRUD para Plantillas
@router.get("/templates", response_model=List[schemas.CertificateTemplateInDB])
def obtener_plantillas(db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id)):
    return db.query(models.CertificateTemplate).filter(models.CertificateTemplate.tenant_id == tenant_id).all()

@router.post("/templates", response_model=schemas.CertificateTemplateInDB)
def crear_plantilla(template: schemas.CertificateTemplateCreate, db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id), _perm: bool = Depends(check_permission("certificados", "create"))):
    if template.is_default:
        # Desactivar otras plantillas por defecto
        db.query(models.CertificateTemplate).filter(
            models.CertificateTemplate.tenant_id == tenant_id,
            models.CertificateTemplate.is_default == True
        ).update({"is_default": False})
    
    db_template = models.CertificateTemplate(**template.model_dump(), tenant_id=tenant_id)
    db.add(db_template)
    db.commit()
    db.refresh(db_template)
    return db_template

@router.put("/templates/{template_id}", response_model=schemas.CertificateTemplateInDB)
def actualizar_plantilla(template_id: int, template: schemas.CertificateTemplateUpdate, db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id), _perm: bool = Depends(check_permission("certificados", "edit"))):
    db_template = db.query(models.CertificateTemplate).filter(
        models.CertificateTemplate.id == template_id,
        models.CertificateTemplate.tenant_id == tenant_id
    ).first()
    if not db_template:
        raise HTTPException(status_code=404, detail="Plantilla no encontrada")
    if db_template.is_locked:
        raise HTTPException(status_code=403, detail="Plantilla exclusiva: solo el administrador de Vinzer puede modificarla")
    
    if template.is_default:
        db.query(models.CertificateTemplate).filter(
            models.CertificateTemplate.tenant_id == tenant_id,
            models.CertificateTemplate.is_default == True
        ).update({"is_default": False})

    for key, value in template.model_dump(exclude_unset=True).items():
        setattr(db_template, key, value)
    
    db.commit()
    db.refresh(db_template)
    return db_template

@router.delete("/templates/{template_id}")
def eliminar_plantilla(template_id: int, db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id), _perm: bool = Depends(check_permission("certificados", "delete"))):
    db_template = db.query(models.CertificateTemplate).filter(
        models.CertificateTemplate.id == template_id,
        models.CertificateTemplate.tenant_id == tenant_id
    ).first()
    if not db_template:
        raise HTTPException(status_code=404, detail="Plantilla no encontrada")
    if db_template.is_locked:
        raise HTTPException(status_code=403, detail="Plantilla exclusiva: solo el administrador de Vinzer puede modificarla")
    db.delete(db_template)
    db.commit()
    return {"message": "Plantilla eliminada"}

@router.get("/templates/global", response_model=List[schemas.CertificateTemplateInDB])
def obtener_plantillas_globales(db: Session = Depends(get_db), tenant_id: int = Depends(get_tenant_id)):
    """
    Obtiene todas las plantillas globales creadas por el admin.
    Estas plantillas están disponibles en modo solo lectura para todos los tenants.
    """
    return db.query(models.CertificateTemplate).filter(
        models.CertificateTemplate.tenant_id == None,
        or_(models.CertificateTemplate.category.is_(None),
            models.CertificateTemplate.category.notin_(RECEIPT_TEMPLATE_CATEGORIES)),
    ).all()

@router.get("/templates/{template_id}", response_model=schemas.CertificateTemplateInDB)
def obtener_plantilla(
    template_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _perm: bool = Depends(check_permission("certificados", "view"))
):
    """Plantilla propia del tenant (la usa el editor). Las exclusivas vienen con is_locked=True."""
    template = db.query(models.CertificateTemplate).filter(
        models.CertificateTemplate.id == template_id,
        models.CertificateTemplate.tenant_id == tenant_id
    ).first()
    if not template:
        raise HTTPException(status_code=404, detail="Plantilla no encontrada")
    return template

@router.post("/templates/copy/{template_id}", response_model=schemas.CertificateTemplateInDB)
def copiar_plantilla_global(
    template_id: int, 
    db: Session = Depends(get_db), 
    tenant_id: int = Depends(get_tenant_id),
    _perm: bool = Depends(check_permission("certificados", "create"))
):
    """
    Copia una plantilla global al repositorio del tenant.
    Crea una nueva entrada con tenant_id del tenant actual y preserva todos los atributos de diseño.
    """
    # 1. Buscar plantilla global
    global_template = db.query(models.CertificateTemplate).filter(
        models.CertificateTemplate.id == template_id,
        models.CertificateTemplate.tenant_id == None  # Asegurar que es global
    ).first()
    
    if not global_template:
        raise HTTPException(status_code=404, detail="Plantilla global no encontrada")
    
    # 2. Verificar que el tenant no tenga ya una copia de esta plantilla
    existing_copy = db.query(models.CertificateTemplate).filter(
        models.CertificateTemplate.tenant_id == tenant_id,
        models.CertificateTemplate.source_template_id == template_id
    ).first()
    
    if existing_copy:
        raise HTTPException(
            status_code=400, 
            detail="Ya tienes una copia de esta plantilla en tu biblioteca"
        )
    
    # 3. Crear copia con todos los atributos
    template_data = {
        "name": f"{global_template.name} (Copia)",
        "category": global_template.category,
        "paper_format": global_template.paper_format,
        "theme": global_template.theme,
        "title": global_template.title,
        "subtitle": global_template.subtitle,
        "declaration_text": global_template.declaration_text,
        "signature_text": global_template.signature_text,
        "memorial_message": global_template.memorial_message,
        "memorial_title": global_template.memorial_title,
        "header_logo_url": global_template.header_logo_url,
        "header_logo_x": global_template.header_logo_x,
        "header_logo_y": global_template.header_logo_y,
        "background_logo_url": global_template.background_logo_url,
        "background_logo_x": global_template.background_logo_x,
        "background_logo_y": global_template.background_logo_y,
        "background_logo_opacity": global_template.background_logo_opacity,
        "background_logo_rotation": global_template.background_logo_rotation,
        "header_logo_shape": global_template.header_logo_shape,
        "background_logo_shape": global_template.background_logo_shape,
        "farewell_text": global_template.farewell_text,
        "sections_config": global_template.sections_config,
        "sections_order": global_template.sections_order,
        "is_default": False,  # Las copias no son plantillas por defecto
        "tenant_id": tenant_id,
        "source_template_id": template_id  # Rastrear origen
    }
    
    copied_template = models.CertificateTemplate(**template_data)
    db.add(copied_template)
    db.commit()
    db.refresh(copied_template)
    
    return copied_template

@router.post("/upload-template-asset")
async def upload_template_asset(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id),
    _perm: bool = Depends(check_permission("certificados", "edit"))
):
    """Sube un recurso (logo o fondo) para una plantilla de certificado usando el MediaService unificado."""
    # Temporales para el MediaService
    temp_dir = "temp_uploads"
    os.makedirs(temp_dir, exist_ok=True)
    ext = os.path.splitext(file.filename)[1]
    temp_path = os.path.join(temp_dir, f"{uuid.uuid4()}{ext}")
    
    with open(temp_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    try:
        tenant = db.query(models.Tenant).filter(models.Tenant.id == tenant_id).first()
        if not tenant:
            raise HTTPException(status_code=404, detail="Empresa no encontrada")

        # Sanitizar nombre de empresa para el prefijo
        company_name = re.sub(r'[^\w\s-]', '', tenant.name).strip().replace(' ', '_')

        # Para certificados usamos "original" para máxima calidad de impresión
        media_item = MediaService.upload_media(
            db=db,
            local_path=temp_path,
            media_type="image",
            category="template_assets",
            ratio="original",
            description=f"Recurso para plantilla de {tenant.name}",
            alt_text=f"Asset certificado {tenant.name}",
            processing_mode="original",
            custom_prefix=company_name,
            tenant_id=tenant_id
        )
        
        return {"url": media_item.url}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error al procesar el recurso: {str(e)}")
    finally:
        if os.path.exists(temp_path):
            os.remove(temp_path)

@router.get("/{cremation_id}", response_model=List[schemas.DocumentInDB])
def obtener_documentos_cremacion(
    cremation_id: int,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id)
):
    """Obtiene los documentos (certificados/recibos) asociados a una cremación."""
    return db.query(models.Document).filter(
        models.Document.cremation_id == cremation_id,
        models.Document.tenant_id == tenant_id
    ).all()

@router.post("/", response_model=schemas.DocumentInDB)
def crear_documento(
    doc_in: schemas.DocumentCreate,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id)
):
    """Registra un nuevo documento para una cremación."""
    # Verificar que la cremación exista y pertenezca al tenant
    cremation = db.query(models.Cremation).filter(
        models.Cremation.id == doc_in.cremation_id,
        models.Cremation.tenant_id == tenant_id
    ).first()
    if not cremation:
        raise HTTPException(status_code=404, detail="Cremación no encontrada")

    db_doc = models.Document(
        **doc_in.dict(),
        tenant_id=tenant_id
    )
    db.add(db_doc)
    db.commit()
    db.refresh(db_doc)
    return db_doc

@router.patch("/{document_id}", response_model=schemas.DocumentInDB)
def actualizar_documento(
    document_id: int,
    type: Optional[str] = None,
    file_url: Optional[str] = None,
    db: Session = Depends(get_db),
    tenant_id: int = Depends(get_tenant_id)
):
    """Actualiza los metadatos de un documento."""
    db_doc = db.query(models.Document).filter(
        models.Document.id == document_id,
        models.Document.tenant_id == tenant_id
    ).first()
    if not db_doc:
        raise HTTPException(status_code=404, detail="Documento no encontrado")
    
    if type:
        db_doc.type = type
    if file_url:
        db_doc.file_url = file_url
        
    db.commit()
    db.refresh(db_doc)
    return db_doc
