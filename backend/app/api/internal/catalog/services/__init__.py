from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload
from fastapi import HTTPException, UploadFile
from typing import List, Optional
import os
import time

from app import models
from app.api.internal.catalog import schemas
from app.api.internal.common.media_service import MediaService

class CategoryService:
    def __init__(self, db: Session):
        self.db = db

    def get_all(self, tenant_id: int) -> List[models.Category]:
        return self.db.query(models.Category).filter(models.Category.tenant_id == tenant_id).all()

    def create(self, tenant_id: int, category_in: schemas.CategoryCreate) -> models.Category:
        existing = self.db.query(models.Category).filter(
            models.Category.tenant_id == tenant_id,
            models.Category.name == category_in.name
        ).first()
        if existing:
            raise HTTPException(status_code=400, detail=f"La categoría '{category_in.name}' ya existe.")

        db_category = models.Category(**category_in.model_dump(), tenant_id=tenant_id)
        self.db.add(db_category)
        self.db.commit()
        self.db.refresh(db_category)
        return db_category

    def update(self, tenant_id: int, category_id: int, category_update: schemas.CategoryUpdate) -> models.Category:
        db_category = self.db.query(models.Category).filter(
            models.Category.id == category_id, 
            models.Category.tenant_id == tenant_id
        ).first()
        if not db_category:
            raise HTTPException(status_code=404, detail="Category not found")
        
        update_data = category_update.model_dump(exclude_unset=True)

        if "name" in update_data and update_data["name"] != db_category.name:
            existing = self.db.query(models.Category).filter(
                models.Category.tenant_id == tenant_id,
                models.Category.name == update_data["name"],
                models.Category.id != category_id
            ).first()
            if existing:
                raise HTTPException(status_code=400, detail=f"Ya existe otra categoría con el nombre '{update_data['name']}'.")

        for key, value in update_data.items():
            setattr(db_category, key, value)
        
        self.db.commit()
        self.db.refresh(db_category)
        return db_category

    def delete(self, tenant_id: int, category_id: int) -> dict:
        db_category = self.db.query(models.Category).filter(
            models.Category.id == category_id, 
            models.Category.tenant_id == tenant_id
        ).first()
        if not db_category:
            raise HTTPException(status_code=404, detail="Category not found")
        
        products_count = self.db.query(models.Product).filter(models.Product.category_id == category_id).count()
        if products_count > 0:
            raise HTTPException(status_code=400, detail="Cannot delete category with associated products")

        self.db.delete(db_category)
        self.db.commit()
        return {"message": "Category deleted"}


class ProviderService:
    def __init__(self, db: Session):
        self.db = db

    def get_all(self, tenant_id: int) -> List[models.Provider]:
        return self.db.query(models.Provider).filter(models.Provider.tenant_id == tenant_id).all()

    def create(self, tenant_id: int, provider_in: schemas.ProviderCreate) -> models.Provider:
        if provider_in.rut:
            existing = self.db.query(models.Provider).filter(
                models.Provider.tenant_id == tenant_id,
                models.Provider.rut == provider_in.rut
            ).first()
            if existing:
                raise HTTPException(status_code=400, detail=f"Ya existe un proveedor con el RUT {provider_in.rut}.")

        db_provider = models.Provider(**provider_in.model_dump(), tenant_id=tenant_id)
        self.db.add(db_provider)
        self.db.commit()
        self.db.refresh(db_provider)
        return db_provider

    def update(self, tenant_id: int, provider_id: int, provider_update: schemas.ProviderUpdate) -> models.Provider:
        db_provider = self.db.query(models.Provider).filter(
            models.Provider.id == provider_id, 
            models.Provider.tenant_id == tenant_id
        ).first()
        if not db_provider:
            raise HTTPException(status_code=404, detail="Provider not found")
        
        update_data = provider_update.model_dump(exclude_unset=True)
        for key, value in update_data.items():
            setattr(db_provider, key, value)
        
        self.db.commit()
        self.db.refresh(db_provider)
        return db_provider

    def delete(self, tenant_id: int, provider_id: int) -> dict:
        db_provider = self.db.query(models.Provider).filter(
            models.Provider.id == provider_id, 
            models.Provider.tenant_id == tenant_id
        ).first()
        if not db_provider:
            raise HTTPException(status_code=404, detail="Provider not found")
        
        products_count = self.db.query(models.Product).filter(models.Product.provider_id == provider_id).count()
        if products_count > 0:
            raise HTTPException(status_code=400, detail="Cannot delete provider with associated products")

        self.db.delete(db_provider)
        self.db.commit()
        return {"message": "Provider deleted"}


MAX_SPECIAL_PRODUCTS = 4


class ProductService:
    def __init__(self, db: Session):
        self.db = db

    def _check_special_limit(self, tenant_id: int, exclude_id: Optional[int] = None) -> None:
        """Máximo MAX_SPECIAL_PRODUCTS productos especiales activos por crematorio."""
        q = self.db.query(func.count(models.Product.id)).filter(
            models.Product.tenant_id == tenant_id,
            models.Product.is_special.is_(True),
            models.Product.is_active.isnot(False),
        )
        if exclude_id is not None:
            q = q.filter(models.Product.id != exclude_id)
        if (q.scalar() or 0) >= MAX_SPECIAL_PRODUCTS:
            raise HTTPException(
                status_code=400,
                detail=f"Solo puedes tener {MAX_SPECIAL_PRODUCTS} productos especiales. Quita la marca a otro antes.",
            )

    def get_all(self, tenant_id: int) -> List[models.Product]:
        return self.db.query(models.Product).filter(models.Product.tenant_id == tenant_id).all()

    def _next_code(self, tenant_id: int) -> str:
        """Siguiente código libre P-0001, P-0002… (para altas sin código, p. ej. la carga masiva)."""
        codes = {c for (c,) in self.db.query(models.Product.code).filter(models.Product.tenant_id == tenant_id).all() if c}
        n = len(codes) + 1
        while f"P-{n:04d}" in codes:
            n += 1
        return f"P-{n:04d}"

    def create(self, tenant_id: int, product_in: schemas.ProductCreate) -> models.Product:
        product_in.code = (product_in.code or "").strip()
        product_in.note = (product_in.note or "").strip() or None
        if not product_in.code:
            product_in.code = self._next_code(tenant_id)
        if product_in.is_special and product_in.is_active:
            self._check_special_limit(tenant_id)
        if product_in.code:
            existing = self.db.query(models.Product).filter(
                models.Product.tenant_id == tenant_id,
                models.Product.code == product_in.code
            ).first()
            if existing:
                raise HTTPException(status_code=400, detail=f"El código de producto '{product_in.code}' ya está en uso.")
        
        db_product = models.Product(**product_in.model_dump(), tenant_id=tenant_id)
        if db_product.made_to_order:
            db_product.availability_status = "A pedido"
        self.db.add(db_product)
        self.db.commit()
        self.db.refresh(db_product)
        return db_product

    def update(self, tenant_id: int, product_id: int, product_update: schemas.ProductUpdate) -> models.Product:
        db_product = self.db.query(models.Product).filter(
            models.Product.id == product_id, 
            models.Product.tenant_id == tenant_id
        ).first()
        if not db_product:
            raise HTTPException(status_code=404, detail="Product not found")
        
        update_data = product_update.model_dump(exclude_unset=True)

        if "code" in update_data and update_data["code"] != db_product.code:
            existing = self.db.query(models.Product).filter(
                models.Product.tenant_id == tenant_id,
                models.Product.code == update_data["code"],
                models.Product.id != product_id
            ).first()
            if existing:
                raise HTTPException(status_code=400, detail=f"El código de producto '{update_data['code']}' ya está en uso por otro producto.")

        if "note" in update_data:
            update_data["note"] = (update_data["note"] or "").strip() or None
        will_special = update_data.get("is_special", db_product.is_special)
        will_active = update_data.get("is_active", db_product.is_active) is not False
        if will_special and will_active and not (db_product.is_special and db_product.is_active is not False):
            self._check_special_limit(tenant_id, exclude_id=product_id)
        if "code" in update_data and not (update_data["code"] or "").strip():
            update_data.pop("code")  # no se puede dejar sin código
        for key, value in update_data.items():
            setattr(db_product, key, value)
        if "made_to_order" in update_data:
            if db_product.made_to_order:
                db_product.availability_status = "A pedido"
            elif db_product.availability_status == "A pedido":
                db_product.availability_status = "Disponible" if (db_product.stock or 0) > 0 else "Agotado"
        
        self.db.commit()
        self.db.refresh(db_product)
        return db_product

    def delete(self, tenant_id: int, product_id: int) -> dict:
        db_product = self.db.query(models.Product).filter(
            models.Product.id == product_id, 
            models.Product.tenant_id == tenant_id
        ).first()
        if not db_product:
            raise HTTPException(status_code=404, detail="Product not found")
        
        # 1. Delete images (supports R2 and MediaLibrary)
        from app.api.internal.common.models import MediaLibrary
        
        # Helper for unified deletion
        def _safe_delete(url: str):
            if not url: return
            m_item = self.db.query(MediaLibrary).filter(MediaLibrary.url == url).first()
            if m_item:
                MediaService.delete_media(self.db, m_item)
            else:
                MediaService.delete_media_by_url(self.db, url)

        if db_product.image_url:
            _safe_delete(db_product.image_url)

        if db_product.images:
            for img_path in db_product.images:
                _safe_delete(img_path)

        self.db.delete(db_product)
        self.db.commit()
        return {"message": "Product deleted"}

    async def upload_image(self, tenant_id: int, file: UploadFile) -> str:
        """Sube una imagen de producto usando el MediaService unificado."""
        import shutil
        import uuid
        temp_dir = "temp_uploads"
        os.makedirs(temp_dir, exist_ok=True)
        ext = os.path.splitext(file.filename)[1]
        temp_path = os.path.join(temp_dir, f"{uuid.uuid4()}{ext}")
        
        with open(temp_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)

        try:
            # Prefijo amigable
            clean_name = "".join(x for x in file.filename if x.isalnum() or x in "._-")
            prefix = f"prod_{os.path.splitext(clean_name)[0]}"

            media_item = MediaService.upload_media(
                db=self.db,
                local_path=temp_path,
                media_type="image",
                category="products",
                ratio="original", # A veces los productos no son 1:1 (ej: urnas altas)
                description=f"Producto {file.filename}",
                alt_text=f"Imagen {file.filename}",
                processing_mode="optimized",
                custom_prefix=prefix,
                tenant_id=tenant_id
            )
            return media_item.url
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Error al procesar la imagen del producto: {str(e)}")
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)


class PlanService:
    def __init__(self, db: Session):
        self.db = db

    def get_all(self, tenant_id: int) -> List[models.Plan]:
        return self.db.query(models.Plan).options(
            selectinload(models.Plan.services),
            selectinload(models.Plan.products)
        ).filter(models.Plan.tenant_id == tenant_id).order_by(
            models.Plan.sort_order.asc(), models.Plan.price.asc(), models.Plan.name.asc()
        ).all()

    def get_by_id(self, tenant_id: int, plan_id: int) -> models.Plan:
        plan = self.db.query(models.Plan).options(
            selectinload(models.Plan.services),
            selectinload(models.Plan.products)
        ).filter(
            models.Plan.id == plan_id, 
            models.Plan.tenant_id == tenant_id
        ).first()
        if not plan:
            raise HTTPException(status_code=404, detail="Plan no encontrado")
        return plan

    def _duplicate(self, tenant_id: int, name: str, group_name, exclude_id: int = None):
        """Plan con el mismo nombre en el mismo grupo (sin distinguir mayúsculas)."""
        q = self.db.query(models.Plan).filter(
            models.Plan.tenant_id == tenant_id,
            func.lower(models.Plan.name) == (name or "").strip().lower(),
            func.lower(func.coalesce(models.Plan.group_name, "")) == (group_name or "").lower(),
        )
        if exclude_id is not None:
            q = q.filter(models.Plan.id != exclude_id)
        return q.first()

    @staticmethod
    def _duplicate_message(name: str, group_name) -> str:
        where = f"en el grupo «{group_name}»" if group_name else "sin grupo"
        return f"Ya existe un plan '{name}' {where}."

    def create(self, tenant_id: int, plan_in: schemas.PlanCreate) -> models.Plan:
        if self._duplicate(tenant_id, plan_in.name, plan_in.group_name):
            raise HTTPException(status_code=400, detail=self._duplicate_message(plan_in.name, plan_in.group_name))

        self._check_weight_range(plan_in.min_weight, plan_in.max_weight)
        if plan_in.is_featured:
            self._clear_featured(tenant_id, group_name=plan_in.group_name)

        db_plan = models.Plan(
            name=plan_in.name,
            description=plan_in.description,
            price=plan_in.price,
            cost=plan_in.cost,
            image_url=plan_in.image_url,
            is_active=plan_in.is_active,
            is_featured=plan_in.is_featured,
            price_label=(plan_in.price_label or "").strip() or None,
            important_note=(plan_in.important_note or "").strip() or None,
            sort_order=plan_in.sort_order,
            group_name=plan_in.group_name,
            max_weight=plan_in.max_weight,
            min_weight=plan_in.min_weight,
            is_priority=plan_in.is_priority,
            form_rules=plan_in.form_rules,
            tenant_id=tenant_id
        )
        self.db.add(db_plan)
        self.db.commit()
        self.db.refresh(db_plan)

        self._link_services(tenant_id, db_plan.id, plan_in.service_ids, plan_in.optional_service_ids)
        
        # Vincular productos
        for prod_id in plan_in.product_ids:
            prod = self.db.query(models.Product).filter(
                models.Product.id == prod_id, 
                models.Product.tenant_id == tenant_id
            ).first()
            if prod:
                self.db.add(models.PlanProduct(plan_id=db_plan.id, product_id=prod_id, tenant_id=tenant_id))
        
        self.db.commit()
        self.db.refresh(db_plan)
        return db_plan

    @staticmethod
    def _check_weight_range(lo: Optional[float], hi: Optional[float]) -> None:
        if lo and hi and lo >= hi:
            raise HTTPException(status_code=400, detail="El peso mínimo del plan debe ser menor que el máximo")

    def copy(self, tenant_id: int, plan_id: int) -> models.Plan:
        """Copia un plan (servicios, opcionales, productos, precios por peso y por tabla
        de precios) como «<nombre> (copia)», INACTIVO y sin «Más solicitado», para
        ajustarlo sin tocar el original ni las órdenes que lo usan."""
        src = self.get_by_id(tenant_id, plan_id)

        base = f"{src.name} (copia)"
        name, n = base, 2
        while self._duplicate(tenant_id, name, src.group_name):
            name, n = f"{src.name} (copia {n})", n + 1

        new = models.Plan(
            tenant_id=tenant_id, name=name, description=src.description,
            price=src.price, cost=src.cost, image_url=src.image_url,
            is_active=False, is_featured=False,
            price_label=src.price_label, important_note=src.important_note,
            sort_order=src.sort_order,
            weight_prices=dict(src.weight_prices) if isinstance(src.weight_prices, dict) else src.weight_prices,
            group_name=src.group_name, max_weight=src.max_weight, min_weight=src.min_weight, is_priority=src.is_priority,
            form_rules=dict(src.form_rules) if isinstance(src.form_rules, dict) else None,
        )
        self.db.add(new)
        self.db.flush()

        links = sorted(src.plan_links, key=lambda l: (l.sort_order or 0, l.id))
        for link in links:
            self.db.add(models.PlanService(
                tenant_id=tenant_id, plan_id=new.id, service_id=link.service_id,
                sort_order=link.sort_order or 0, is_optional=bool(link.is_optional),
            ))
        for link in src.product_links:
            self.db.add(models.PlanProduct(tenant_id=tenant_id, plan_id=new.id, product_id=link.product_id))

        # Precios del plan en cada tabla de precios (promociones): {"<id plan>": {...}}
        key = str(src.id)
        for pl in self.db.query(models.PriceList).filter(models.PriceList.tenant_id == tenant_id).all():
            prices = pl.plan_prices if isinstance(pl.plan_prices, dict) else None
            if prices and isinstance(prices.get(key), dict):
                pl.plan_prices = {**prices, str(new.id): dict(prices[key])}

        self.db.commit()
        return self.get_by_id(tenant_id, new.id)

    def update(self, tenant_id: int, plan_id: int, plan_update: schemas.PlanUpdate) -> models.Plan:
        from app.services.tenant_plan_impact import snapshot_tenant_plan, record_tenant_plan_diff_event
        db_plan = self.get_by_id(tenant_id, plan_id)
        plan_before_snapshot = snapshot_tenant_plan(db_plan)
        
        update_data = plan_update.model_dump(exclude_unset=True)

        self._check_weight_range(update_data.get("min_weight", db_plan.min_weight),
                                 update_data.get("max_weight", db_plan.max_weight))
        new_group = update_data["group_name"] if "group_name" in update_data else db_plan.group_name
        if "name" in update_data or "group_name" in update_data:
            new_name = update_data.get("name", db_plan.name)
            if self._duplicate(tenant_id, new_name, new_group, exclude_id=plan_id):
                raise HTTPException(status_code=400, detail=self._duplicate_message(new_name, new_group))
        
        optional_ids = update_data.pop("optional_service_ids", None)
        if "service_ids" in update_data:
            service_ids = update_data.pop("service_ids")
            if optional_ids is None:
                optional_ids = db_plan.optional_service_ids  # conservar los opcionales actuales
            self.db.query(models.PlanService).filter(
                models.PlanService.plan_id == plan_id,
                models.PlanService.tenant_id == tenant_id
            ).delete()
            self._link_services(tenant_id, plan_id, service_ids, optional_ids)
        elif optional_ids is not None:
            optional_set = set(optional_ids)
            for link in db_plan.plan_links:
                link.is_optional = link.service_id in optional_set

        # Textos del catálogo: vacío = no se muestra
        for key in ("price_label", "important_note"):
            if key in update_data:
                update_data[key] = (update_data[key] or "").strip() or None

        # «Más solicitado»: uno por grupo (cada enlace del catálogo muestra un grupo)
        if update_data.get("is_featured") or (db_plan.is_featured and "group_name" in update_data
                                              and update_data.get("is_featured") is not False):
            self._clear_featured(tenant_id, exclude_plan_id=plan_id, group_name=new_group)

        if "product_ids" in update_data:
            product_ids = update_data.pop("product_ids")
            self.db.query(models.PlanProduct).filter(
                models.PlanProduct.plan_id == plan_id, 
                models.PlanProduct.tenant_id == tenant_id
            ).delete()
            for prod_id in product_ids:
                prod = self.db.query(models.Product).filter(
                    models.Product.id == prod_id, 
                    models.Product.tenant_id == tenant_id
                ).first()
                if prod:
                    self.db.add(models.PlanProduct(plan_id=plan_id, product_id=prod_id, tenant_id=tenant_id))

        # Si se reemplaza/borra la imagen, eliminar el objeto anterior de R2 para
        # no acumular huérfanos (el gemelo de productos solo limpia al borrar el
        # producto; aquí lo hacemos también al reemplazar).
        # La imagen anterior NO se borra: queda en las imágenes del crematorio para
        # reutilizarla en otro plan (se elimina desde el selector cuando nadie la usa).

        for key, value in update_data.items():
            setattr(db_plan, key, value)

        self.db.commit()
        self.db.refresh(db_plan)

        try:
            record_tenant_plan_diff_event(self.db, tenant_id, db_plan, plan_before_snapshot)
        except Exception:
            self.db.rollback()

        return db_plan

    def _link_services(self, tenant_id: int, plan_id: int, service_ids: List[int], optional_ids: List[int]):
        """Vincula servicios al plan respetando el orden recibido (sort_order) y los opcionales."""
        optional_set = set(optional_ids or [])
        seen = set()
        position = 0
        for svc_id in service_ids:
            if svc_id in seen:
                continue
            seen.add(svc_id)
            svc = self.db.query(models.Service).filter(
                models.Service.id == svc_id,
                models.Service.tenant_id == tenant_id
            ).first()
            if svc:
                self.db.add(models.PlanService(
                    plan_id=plan_id, service_id=svc_id, tenant_id=tenant_id,
                    sort_order=position, is_optional=svc_id in optional_set,
                ))
                position += 1

    def _clear_featured(self, tenant_id: int, exclude_plan_id: int = None, group_name=None):
        """Un plan destacado por grupo: desmarca los demás del mismo grupo."""
        q = self.db.query(models.Plan).filter(
            models.Plan.tenant_id == tenant_id,
            models.Plan.is_featured == True,
            func.lower(func.coalesce(models.Plan.group_name, "")) == (group_name or "").lower(),
        )
        if exclude_plan_id is not None:
            q = q.filter(models.Plan.id != exclude_plan_id)
        q.update({models.Plan.is_featured: False}, synchronize_session=False)

    # --- Imágenes del crematorio para planes (reutilizables) ---
    # Solo las subidas como imagen de plan: las de productos se borran al borrar
    # el producto, y un plan que las reutilizara quedaría sin imagen.

    def list_images(self, tenant_id: int) -> list:
        """Imágenes de plan ya subidas por el crematorio, las más nuevas primero."""
        from app.api.internal.common.models import MediaLibrary
        items = (
            self.db.query(MediaLibrary)
            .filter(MediaLibrary.tenant_id == tenant_id,
                    MediaLibrary.media_type == "image",
                    MediaLibrary.category == "plans")
            .order_by(MediaLibrary.created_at.desc())
            .limit(300)
            .all()
        )
        used = {}
        for p in self.db.query(models.Plan).filter(models.Plan.tenant_id == tenant_id, models.Plan.image_url.isnot(None)):
            used.setdefault(p.image_url, []).append(p.name)
        return [{
            "id": m.id,
            "url": m.url,
            "thumbnail_url": m.thumbnail_url,
            "created_at": m.created_at,
            "used_by_plans": used.get(m.url, []),
        } for m in items]

    def delete_image(self, tenant_id: int, media_id: int) -> None:
        """Borra una imagen de plan que ya no usa ningún plan."""
        from app.api.internal.common.models import MediaLibrary
        item = self.db.query(MediaLibrary).filter(
            MediaLibrary.id == media_id,
            MediaLibrary.tenant_id == tenant_id,
            MediaLibrary.category == "plans",
        ).first()
        if not item:
            raise HTTPException(status_code=404, detail="Imagen no encontrada")
        in_use = self.db.query(models.Plan.id).filter(
            models.Plan.tenant_id == tenant_id, models.Plan.image_url == item.url
        ).first()
        if in_use:
            raise HTTPException(status_code=409, detail="La imagen la usa un plan: quítasela antes de eliminarla.")
        MediaService.delete_media(self.db, item)

    def _delete_image_from_storage(self, url: str):
        """Borra una imagen de plan de R2/biblioteca de medios (mismo patrón que productos)."""
        if not url:
            return
        from app.api.internal.common.models import MediaLibrary
        m_item = self.db.query(MediaLibrary).filter(MediaLibrary.url == url).first()
        if m_item:
            MediaService.delete_media(self.db, m_item)
        else:
            MediaService.delete_media_by_url(self.db, url)

    def delete(self, tenant_id: int, plan_id: int) -> dict:
        db_plan = self.get_by_id(tenant_id, plan_id)

        # Solo se elimina si ninguna orden lo usa; si no, se desactiva (o se copia).
        orders = self.db.query(models.PlanOC.cremation_id).filter(
            models.PlanOC.plan_id == plan_id,
            models.PlanOC.tenant_id == tenant_id,
        ).distinct().count()
        if orders:
            raise HTTPException(
                status_code=409,
                detail=(f"No se puede eliminar «{db_plan.name}»: lo usa{'n' if orders > 1 else ''} {orders} "
                        f"orden{'es' if orders > 1 else ''}. Desactívalo para que no se ofrezca más."),
            )

        # La imagen se conserva en las imágenes del crematorio (puede usarla otro plan).
        name = db_plan.name
        # Las filas de srv_plan_services / srv_plan_products se borran a mano y se olvidan
        # las colecciones ya cargadas del plan: si no, el ORM intenta borrarlas otra vez
        # al eliminar el plan y falla (StaleDataError «expected to delete N rows; 0 matched»).
        self.db.query(models.PlanService).filter(
            models.PlanService.plan_id == plan_id,
            models.PlanService.tenant_id == tenant_id,
        ).delete(synchronize_session=False)
        self.db.query(models.PlanProduct).filter(
            models.PlanProduct.plan_id == plan_id,
            models.PlanProduct.tenant_id == tenant_id,
        ).delete(synchronize_session=False)
        self.db.expire(db_plan)

        self.db.delete(db_plan)
        self.db.commit()
        return {"status": "deleted", "message": f"Plan {name} eliminado correctamente"}

    async def upload_image(self, tenant_id: int, file: UploadFile, kind: str = "plan") -> str:
        """Sube la imagen de catálogo de un plan (WEBP 1:1 optimizado en R2).
        `kind="service"`: imagen de un servicio especial (categoría «services»).

        Solo acepta JPG/JPEG/PNG; el MediaService recorta a 1:1, convierte a WEBP
        y optimiza el peso.
        """
        import shutil
        import uuid

        # Validación de formato: solo JPG/JPEG/PNG (luego se convierte a WEBP).
        allowed = {"image/jpeg", "image/jpg", "image/png"}
        if (file.content_type or "").lower() not in allowed:
            raise HTTPException(
                status_code=400,
                detail="Formato no permitido. Sube una imagen JPG, JPEG o PNG."
            )

        temp_dir = "temp_uploads"
        os.makedirs(temp_dir, exist_ok=True)
        ext = os.path.splitext(file.filename or "")[1]
        temp_path = os.path.join(temp_dir, f"{uuid.uuid4()}{ext}")

        with open(temp_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)

        try:
            svc = kind == "service"
            clean_name = "".join(x for x in (file.filename or kind) if x.isalnum() or x in "._-")
            prefix = f"{'serv' if svc else 'plan'}_{os.path.splitext(clean_name)[0]}"

            media_item = MediaService.upload_media(
                db=self.db,
                local_path=temp_path,
                media_type="image",
                category="services" if svc else "plans",
                ratio="1:1",  # Catálogo uniforme: tarjetas cuadradas consistentes
                description=f"{'Servicio' if svc else 'Plan'} {file.filename}",
                alt_text=f"Imagen de {'servicio' if svc else 'plan'} {file.filename}",
                processing_mode="optimized",
                custom_prefix=prefix,
                tenant_id=tenant_id
            )
            return media_item.url
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Error al procesar la imagen: {str(e)}")
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)
