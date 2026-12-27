"""Configuración del formulario público (el que se envía a la familia).

Cada crematorio decide qué campos opcionales de "Datos del cliente" y "Datos
de la mascota" se muestran y cuáles son obligatorios. Se guarda en
sys_tenants.form_config; NULL o claves ausentes = DEFAULT_FIELDS, que
reproducen el formulario tal como estaba antes de esta configuración.

Campos fijos (siempre visibles y obligatorios, no configurables): nombre y
teléfono del cliente; nombre y especie de la mascota.

También concentra los tramos de peso (srv_weight_pricing), definidos como
"hasta X kg": el tramo i cubre (max anterior, max_i]; el último puede ser
abierto (max_weight NULL).
"""
import re
from typing import Any
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app import models
from app.services.form_video import DEFAULT_BUTTON_TEXT as VIDEO_BUTTON_TEXT, normalize_video

MAX_WEIGHT_TIERS = 20
# Nombre propio de un campo en un formulario personalizado (ej. «Dirección» en vez de «Lugar de retiro»).
MAX_FIELD_LABEL = 40

# key -> (sección, etiqueta, visible por defecto, obligatorio por defecto)
DEFAULT_FIELDS: dict[str, tuple[str, str, bool, bool]] = {
    # Datos del cliente
    "rut": ("owner", "RUT", False, False),
    "email": ("owner", "Email", False, False),
    "contactPreference": ("owner", "Preferencia de contacto", True, False),
    "pickup": ("owner", "Lugar de retiro", True, True),
    "address": ("owner", "Dirección de entrega", True, True),
    "comments": ("owner", "Comentarios / referencias", True, False),
    # Datos de la mascota
    "nickname": ("pet", "Cómo le decían (apodo)", False, False),
    "breed": ("pet", "Raza", False, False),
    "weight": ("pet", "Tamaño / peso", True, True),
    "age": ("pet", "Edad", True, False),  # opcional por defecto (con fechas se calcula)
    "birthDate": ("pet", "Fecha de nacimiento", False, False),
    "deathDate": ("pet", "Fecha de fallecimiento", False, False),
    "healthStatus": ("pet", "Estado de salud / Diagnóstico", False, False),
}


# Campos que nunca son obligatorios (aunque una configuración antigua lo diga)
NEVER_REQUIRED = frozenset({"age"})


DEFAULT_PHASES: dict[str, bool] = {
    "familia": True,
    "angel": True,
    "camino": True,
    "recuerdos": True,
}

DEFAULT_MEMORIES: dict[str, bool] = {
    "allow_photos": True,
    "require_photos": False,
    "allow_dedication": True,
    "require_dedication": False,
    "allow_suggestions": True,
}

DEFAULT_WELCOME_MODAL: dict[str, Any] = {
    "enabled": True,
    "title": "Lamentamos tu pérdida",
    "message": "En estos momentos difíciles, en {empresa} queremos acompañarte y brindarte todo nuestro apoyo. Estamos aquí para ayudarte a honrar la memoria de tu ser querido.",
    "button_text": "Continuar",
    # Botón "Ver video" dentro del mensaje (planes PRO/ULTRA, ver form_video.py)
    "show_video_button": False,
    "video_button_text": VIDEO_BUTTON_TEXT,
    "video": None,
    # Dónde ve la familia el botón del video: "start" = en el mensaje de bienvenida,
    # "end" = en la pantalla final, tras enviar el formulario.
    "video_position": "start",
}

VIDEO_POSITIONS = ("start", "end")

# ===== Orden y nombre de las fases (formularios personalizados) =====
# Los ids internos nunca cambian (métricas, validación, resumen); cada formulario
# personalizado puede reordenarlos y darles otro nombre visible. Sin `phase_order`
# = orden clásico. «Resumen» siempre va al final y no se configura.
PHASE_KEYS: tuple[str, ...] = ("familia", "angel", "camino", "recuerdos")
PHASE_DEFAULT_NAMES = {"familia": "Familia", "angel": "Ángel", "camino": "Camino", "recuerdos": "Recuerdos"}
MAX_PHASE_NAME = 24
MAX_PHASE_PHRASE = 120


def clean_phase_order(raw: Any) -> list[str] | None:
    """Permutación válida de PHASE_KEYS (las que falten se agregan al final en orden clásico).
    «Camino» siempre después de «Ángel»: el tamaño elegido ahí define los precios.
    None si no se configuró o queda igual al clásico."""
    if not isinstance(raw, list):
        return None
    order: list[str] = []
    for k in raw:
        if isinstance(k, str) and k in PHASE_KEYS and k not in order:
            order.append(k)
    order += [k for k in PHASE_KEYS if k not in order]
    if order.index("camino") < order.index("angel"):
        order.remove("camino")
        order.insert(order.index("angel") + 1, "camino")
    return None if tuple(order) == PHASE_KEYS else order


def clean_phase_labels(raw: Any) -> dict | None:
    """{fase: {"name": ≤24, "phrase": ≤120}}; solo lo escrito (vacío = el de siempre)."""
    if not isinstance(raw, dict):
        return None
    out: dict = {}
    for k in PHASE_KEYS:
        item = raw.get(k)
        if not isinstance(item, dict):
            continue
        name = " ".join(str(item.get("name") or "").split())[:MAX_PHASE_NAME]
        phrase = " ".join(str(item.get("phrase") or "").split())[:MAX_PHASE_PHRASE]
        entry = {**({"name": name} if name else {}), **({"phrase": phrase} if phrase else {})}
        if entry:
            out[k] = entry
    return out or None


def form_phase_layout(raw: Any, form_id: str | None) -> tuple[list[str], dict[str, str]]:
    """(orden de fases, nombre visible por fase) de un formulario; «main» = clásico."""
    names = dict(PHASE_DEFAULT_NAMES)
    if form_id and form_id != "main":
        cfg = raw if isinstance(raw, dict) else {}
        for cf in cfg.get("custom_forms") or []:
            if isinstance(cf, dict) and str(cf.get("id") or "") == str(form_id):
                order = clean_phase_order(cf.get("phase_order")) or list(PHASE_KEYS)
                for k, v in (clean_phase_labels(cf.get("phase_labels")) or {}).items():
                    if v.get("name"):
                        names[k] = v["name"]
                return order, names
    return list(PHASE_KEYS), names


MAX_FAMILY_NOTICE = 800


def clean_family_notice(v: Any) -> str | None:
    """«Ten en cuenta» (horarios, entrega de cenizas…): texto plano de varias líneas,
    sin espacios al final ni más de una línea en blanco seguida; vacío = None."""
    text = str(v or "").replace("\r\n", "\n").replace("\r", "\n")
    text = "".join(ch for ch in text if ch == "\n" or ch == "\t" or ord(ch) >= 32).replace("\t", " ")
    lines = [ln.rstrip() for ln in text.split("\n")]
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    return text[:MAX_FAMILY_NOTICE].rstrip() or None


def family_notice_for(cfg: dict, form_id: str | None) -> str | None:
    """Aviso del formulario: el del formulario personalizado, o el general si está vacío."""
    if form_id:
        cf = next((c for c in cfg.get("custom_forms") or [] if c.get("id") == form_id), None)
        if cf and cf.get("family_notice"):
            return cf["family_notice"]
    return cfg.get("family_notice")


def _int_or_none(v) -> int | None:
    try:
        n = int(v)
        return n if n > 0 else None
    except (TypeError, ValueError):
        return None


def form_price_list_id(raw: Any, form_id: str | None = None) -> int | None:
    """Tabla de precios elegida para el formulario (personalizado o principal)."""
    cfg = raw if isinstance(raw, dict) else {}
    if form_id:
        for cf in cfg.get("custom_forms") or []:
            if isinstance(cf, dict) and str(cf.get("id") or "") == form_id:
                own = _int_or_none(cf.get("price_list_id"))
                if own:
                    return own
                break
    return _int_or_none(cfg.get("price_list_id"))


def normalize_form_config(raw: Any) -> dict:
    """Mezcla lo guardado con los valores por defecto. Obligatorio implica visible."""
    raw = raw if isinstance(raw, dict) else {}
    saved_phases = raw.get("phases") if isinstance(raw.get("phases"), dict) else {}
    phases = {
        key: bool(saved_phases.get(key, def_val))
        for key, def_val in DEFAULT_PHASES.items()
    }
    # Asegurar que al menos una fase esté activa
    if not any(phases.values()):
        phases["familia"] = True

    saved_fields = raw.get("fields") if isinstance(raw.get("fields"), dict) else {}
    fields = {}
    for key, (_section, _label, def_visible, def_required) in DEFAULT_FIELDS.items():
        saved = saved_fields.get(key) if isinstance(saved_fields.get(key), dict) else {}
        visible = bool(saved.get("visible", def_visible))
        required = bool(saved.get("required", def_required)) and visible and key not in NEVER_REQUIRED
        fields[key] = {"visible": visible, "required": required}

    saved_memories = raw.get("memories") if isinstance(raw.get("memories"), dict) else {}
    memories = {
        key: bool(saved_memories.get(key, def_val))
        for key, def_val in DEFAULT_MEMORIES.items()
    }

    delivery_notice = str(raw.get("delivery_notice") or "").strip() or None
    family_notice = clean_family_notice(raw.get("family_notice"))

    saved_welcome = raw.get("welcome_modal") if isinstance(raw.get("welcome_modal"), dict) else {}
    welcome_modal = {
        "enabled": bool(saved_welcome.get("enabled", DEFAULT_WELCOME_MODAL["enabled"])),
        "title": str(saved_welcome.get("title") or "").strip() or DEFAULT_WELCOME_MODAL["title"],
        "message": str(saved_welcome.get("message") or "").strip() or DEFAULT_WELCOME_MODAL["message"],
        "button_text": str(saved_welcome.get("button_text") or "").strip() or DEFAULT_WELCOME_MODAL["button_text"],
        "video": normalize_video(saved_welcome.get("video")),
        "video_button_text": str(saved_welcome.get("video_button_text") or "").strip()[:40] or VIDEO_BUTTON_TEXT,
        "video_position": saved_welcome.get("video_position") if saved_welcome.get("video_position") in VIDEO_POSITIONS else "start",
    }
    welcome_modal["show_video_button"] = bool(saved_welcome.get("show_video_button")) and welcome_modal["video"] is not None

    saved_custom_forms = raw.get("custom_forms") if isinstance(raw.get("custom_forms"), list) else []
    custom_forms = []
    for cf in saved_custom_forms:
        if isinstance(cf, dict) and cf.get("name"):
            cf_fields_raw = cf.get("fields") if isinstance(cf.get("fields"), dict) else None
            cf_fields = None
            if cf_fields_raw:
                cf_fields = {}
                for k, (_sec, _lbl, def_v, def_r) in DEFAULT_FIELDS.items():
                    if k in cf_fields_raw and isinstance(cf_fields_raw[k], dict):
                        v = bool(cf_fields_raw[k].get("visible", def_v))
                        r = bool(cf_fields_raw[k].get("required", def_r)) and v and k not in NEVER_REQUIRED
                        cf_fields[k] = {"visible": v, "required": r}
                        label = " ".join(str(cf_fields_raw[k].get("label") or "").split())[:MAX_FIELD_LABEL]
                        if label:
                            cf_fields[k]["label"] = label

            cf_welcome_raw = cf.get("welcome_modal") if isinstance(cf.get("welcome_modal"), dict) else None
            cf_welcome = None
            if cf_welcome_raw:
                cf_welcome = {
                    "enabled": bool(cf_welcome_raw.get("enabled", True)),
                    "title": str(cf_welcome_raw.get("title") or "").strip() or None,
                    "message": str(cf_welcome_raw.get("message") or "").strip() or None,
                    "button_text": str(cf_welcome_raw.get("button_text") or "").strip() or None,
                    # None = hereda del mensaje general (video incluido)
                    "show_video_button": (
                        bool(cf_welcome_raw["show_video_button"])
                        if cf_welcome_raw.get("show_video_button") is not None else None
                    ),
                    "video_button_text": str(cf_welcome_raw.get("video_button_text") or "").strip()[:40] or None,
                    "video": normalize_video(cf_welcome_raw.get("video")),
                    "video_position": cf_welcome_raw.get("video_position") if cf_welcome_raw.get("video_position") in VIDEO_POSITIONS else None,
                }

            custom_forms.append({
                "id": str(cf.get("id") or ""),
                "name": str(cf.get("name") or "").strip(),
                "description": str(cf.get("description") or "").strip(),
                "phases": cf.get("phases") if isinstance(cf.get("phases"), dict) else DEFAULT_PHASES,
                "include_health_status": bool(cf.get("include_health_status", False)),
                "delivery_notice": str(cf.get("delivery_notice") or "").strip() or None,
                "family_notice": clean_family_notice(cf.get("family_notice")),
                "fields": cf_fields,
                "welcome_modal": cf_welcome,
                "associated_service_id": str(cf.get("associated_service_id") or "").strip() or None,
                # Orden y nombre propio de las fases (None = clásico)
                "phase_order": clean_phase_order(cf.get("phase_order")),
                "phase_labels": clean_phase_labels(cf.get("phase_labels")),
                # Tabla de precios (rangos de peso) de este formulario; None = la del formulario principal
                "price_list_id": _int_or_none(cf.get("price_list_id")),
                "created_at": cf.get("created_at"),
            })

    return {
        "phases": phases,
        "fields": fields,
        "show_weight_prices": bool(raw.get("show_weight_prices", False)),
        "show_service_prices": bool(raw.get("show_service_prices", False)),
        # Catálogo de planes: botón «Solicitar este plan» (lleva al formulario). Sin marcar = visible.
        "show_plan_request_button": bool(raw.get("show_plan_request_button", True)),
        # Precio por peso: "surcharge" = recargo del tramo que se suma al plan/servicio;
        # "table" = cada plan tiene su precio por tramo (srv_plans.weight_prices), sin recargo.
        "weight_pricing_mode": raw.get("weight_pricing_mode") if raw.get("weight_pricing_mode") in WEIGHT_PRICING_MODES else "surcharge",
        # Tabla de precios (con sus rangos de peso) del formulario principal; None = General
        "price_list_id": _int_or_none(raw.get("price_list_id")),
        "memories": memories,
        "delivery_notice": delivery_notice,
        "family_notice": family_notice,
        "welcome_modal": welcome_modal,
        "custom_forms": custom_forms,
        # Fondo elegido por formulario (services/form_backgrounds.py); se edita aparte
        "backgrounds": _clean_bg_choices(raw.get("backgrounds")),
        # Guía «Proceso de cremación» (services/process_guide.py); se edita aparte
        "process_guide": _clean_process_guide(raw.get("process_guide")),
    }


def _clean_process_guide(raw: Any) -> dict:
    from app.services.process_guide import clean_tenant
    return clean_tenant(raw)


def _clean_bg_choices(raw: Any) -> dict:
    from app.services.form_backgrounds import clean_choices
    return clean_choices(raw)


def form_config_with_meta(raw: Any) -> dict:
    """Configuración + sección/etiqueta de cada campo, para la pantalla de ajustes."""
    cfg = normalize_form_config(raw)
    return {
        "phases": cfg["phases"],
        "fields": [
            {"key": key, "section": section, "label": label, **cfg["fields"][key]}
            for key, (section, label, _v, _r) in DEFAULT_FIELDS.items()
        ],
        "show_weight_prices": cfg["show_weight_prices"],
        "show_service_prices": cfg["show_service_prices"],
        "show_plan_request_button": cfg["show_plan_request_button"],
        "weight_pricing_mode": cfg["weight_pricing_mode"],
        "price_list_id": cfg["price_list_id"],
        "memories": cfg["memories"],
        "delivery_notice": cfg["delivery_notice"],
        "family_notice": cfg["family_notice"],
        "welcome_modal": cfg["welcome_modal"],
        "custom_forms": cfg["custom_forms"],
    }


# ===== Tramos de peso =====

WEIGHT_PRICING_MODES = ("surcharge", "table")


def uses_price_table(tenant_or_cfg: Any) -> bool:
    """True si el crematorio cobra con la tabla «precio por plan y peso»."""
    raw = getattr(tenant_or_cfg, "form_config", tenant_or_cfg)
    return isinstance(raw, dict) and raw.get("weight_pricing_mode") == "table"


def tier_for_weight(tiers: list, weight: float | None):
    """Tramo que corresponde a un peso en kg (misma regla que el recargo): el
    primero, por máximo ascendente, cuyo máximo lo cubre. None bajo el mínimo."""
    if not weight or weight <= 0 or not tiers:
        return None
    if weight < (tiers[0].min_weight or 0):
        return None
    for r in tiers:
        if r.max_weight is None or weight <= r.max_weight:
            return r
    return None


def plan_fits_weight(plan_max: float | None, tier_min: float | None = None, kg: float | None = None,
                     plan_min: float | None = None, tier_max: float | None = None) -> bool:
    """¿El plan acepta esta mascota? (mismo criterio que planFitsWeight del frontend)
    Con kg: kg <= máximo. Con un tramo: se muestra si el tramo empieza bajo el máximo
    y termina sobre el mínimo (ej. máximo 1 kg: «0 – 1» sí, «1 – 4» no; mínimo 1 kg: al revés).
    `tier_max` None = tramo abierto. Sin peso o sin límites: sí."""
    if kg is not None and kg > 0:
        return (not plan_max or kg <= plan_max) and (not plan_min or kg >= plan_min)
    if plan_max and tier_min is not None and tier_min > 0 and tier_min >= plan_max:
        return False
    return not (plan_min and tier_max is not None and tier_max <= plan_min)


def plan_weight_text(plan) -> str:
    """«hasta 1 kg» / «desde 1 kg» / «de 1 a 10 kg»."""
    lo, hi = (f"{v:g}".replace(".", ",") if v else None for v in (plan.min_weight, plan.max_weight))
    return f"de {lo} a {hi} kg" if lo and hi else f"desde {lo} kg" if lo else f"hasta {hi} kg"


def clean_weight_prices(raw: Any, tier_ids: set) -> dict | None:
    """{"<id tramo>": precio} solo con tramos existentes y montos válidos."""
    if not isinstance(raw, dict):
        return None
    out = {}
    for k, v in raw.items():
        if not str(k).isdigit() or int(k) not in tier_ids or v is None or v == "":
            continue
        try:
            price = float(v)
        except (TypeError, ValueError):
            continue
        if price < 0 or price > 100_000_000:
            raise HTTPException(status_code=400, detail="Precio por peso fuera de rango")
        out[str(int(k))] = price
    return out or None


def plan_price_for_tier(plan, tier_id: Any, table: bool) -> float:
    """Precio del plan para un tramo: el de la tabla si el crematorio la usa y la
    celda tiene valor; si no, el precio base del plan."""
    base = float(plan.price or 0.0)
    if not table or tier_id is None:
        return base
    prices = plan.weight_prices if isinstance(plan.weight_prices, dict) else {}
    value = prices.get(str(tier_id))
    return float(value) if value is not None else base


def submission_tier_id(db: Session, tenant_id: int, pet: dict | None, tiers: list | None = None):
    """Tramo de una solicitud: el elegido por la familia o el que cubre los kg
    (`tiers`: los de una tabla de precios; por defecto los de la General)."""
    pet = pet or {}
    tier = pet.get("weightTier") if isinstance(pet.get("weightTier"), dict) else None
    tier_id = (tier or {}).get("id") or pet.get("weightTierId")
    if tier_id is not None and str(tier_id).isdigit():
        return int(tier_id)
    if _filled(pet.get("weightKg")):
        try:
            kg = float(str(pet.get("weightKg")).replace(",", "."))
        except ValueError:
            return None
        row = tier_for_weight(tiers if tiers is not None else get_weight_tiers(db, tenant_id), kg)
        return row.id if row else None
    return None

def get_weight_tiers(db: Session, tenant_id: int, price_list_id: int | None = None) -> list:
    """Tramos ordenados por límite superior; el abierto (NULL) al final.
    Sin `price_list_id` los de la General; con él, los propios de esa tabla de precios."""
    q = db.query(models.WeightPricing).filter(models.WeightPricing.tenant_id == tenant_id)
    q = q.filter(models.WeightPricing.price_list_id == price_list_id) if price_list_id \
        else q.filter(models.WeightPricing.price_list_id.is_(None))
    return sorted(q.all(), key=lambda r: (r.max_weight is None, r.max_weight or 0))


def clean_tier_icon(value: Any) -> str | None:
    """URL del ícono de un rango: solo http(s) o una ruta local (/static…); vacío = sin ícono."""
    v = (value or "").strip() if isinstance(value, str) else ""
    if not v:
        return None
    if not (v.startswith("https://") or v.startswith("http://") or v.startswith("/")):
        raise HTTPException(status_code=400, detail="El ícono del rango debe ser una imagen subida (URL).")
    return v[:500]


def clean_tier_examples(value: Any) -> str | None:
    v = " ".join(value.split()) if isinstance(value, str) else ""
    return v[:60] or None


def resolve_tier_inputs(tiers: list) -> list:
    """Valida rangos «desde – hasta» escritos por el crematorio (sin solapes, solo el
    último abierto, 0–500 kg). Devuelve [(tramo, min_weight)]. Sin min_weight se usa
    el máximo del anterior (clientes antiguos)."""
    if len(tiers) > MAX_WEIGHT_TIERS:
        raise HTTPException(status_code=400, detail=f"Máximo {MAX_WEIGHT_TIERS} rangos de peso")
    resolved = []
    prev_max = None
    for idx, t in enumerate(tiers):
        n = idx + 1
        is_last = idx == len(tiers) - 1
        min_w = t.min_weight if t.min_weight is not None else (prev_max or 0.0)
        if min_w < 0 or min_w > 500:
            raise HTTPException(status_code=400, detail=f"Rango {n}: el peso desde debe estar entre 0 y 500 kg")
        if prev_max is not None and min_w < prev_max:
            raise HTTPException(
                status_code=400,
                detail=f"Rango {n}: debe empezar en {prev_max:g} kg o más (el rango anterior llega hasta {prev_max:g} kg)"
            )
        if t.max_weight is None:
            if not is_last:
                raise HTTPException(status_code=400, detail="Solo el último rango puede quedar abierto (sin máximo)")
        else:
            if t.max_weight <= min_w:
                raise HTTPException(status_code=400, detail=f"Rango {n}: el peso hasta debe ser mayor que el peso desde")
            if t.max_weight > 500:
                raise HTTPException(status_code=400, detail=f"Rango {n}: máximo fuera de rango (500 kg)")
            prev_max = t.max_weight
        resolved.append((t, min_w))
    return resolved


def weight_surcharge(tiers: list, weight: float | None) -> float:
    """Recargo por peso (misma regla que calculateWeightPrice del frontend): el
    primer tramo, por máximo ascendente, cuyo máximo cubre el peso. Bajo el
    mínimo del primer tramo no hay recargo. `tiers` viene de get_weight_tiers."""
    row = tier_for_weight(tiers, weight)
    return (row.price or 0.0) if row else 0.0


def submission_weight_charge(db: Session, tenant_id: int, pet: dict | None) -> dict | None:
    """Recargo por peso de una solicitud del formulario público: el precio guardado
    al enviarla (snapshot del tramo) o, en solicitudes antiguas sin snapshot, el del
    tramo vigente; con peso exacto en kg, la misma regla que weight_surcharge.
    None si no corresponde recargo."""
    pet = pet or {}
    tier = pet.get("weightTier") if isinstance(pet.get("weightTier"), dict) else None
    price = None
    if tier and tier.get("price") is not None:
        price = float(tier.get("price") or 0)
    elif uses_price_table(db.query(models.Tenant).get(tenant_id)):
        # Con la tabla por plan el peso ya va en el precio del plan.
        return None
    else:
        tier_id = pet.get("weightTierId") or (tier or {}).get("id")
        if tier_id is not None and str(tier_id).isdigit():
            row = db.query(models.WeightPricing).filter(
                models.WeightPricing.id == int(tier_id), models.WeightPricing.tenant_id == tenant_id,
            ).first()
            price = float(row.price or 0) if row else None
        elif _filled(pet.get("weightKg")):
            try:
                kg = float(str(pet.get("weightKg")).replace(",", "."))
            except ValueError:
                kg = 0
            price = weight_surcharge(get_weight_tiers(db, tenant_id), kg)
    if not price or price <= 0:
        return None
    size = pet.get("size") or ""
    return {"label": f"Recargo por peso{f' ({size})' if size else ''}", "price": price}


def _fmt_kg(value: float) -> str:
    return f"{value:g}".replace(".", ",")


def tier_range_text(min_weight: float | None, max_weight: float | None) -> str:
    """Texto del rango tal como lo escribió el crematorio: "0 – 4 kg", "4,1 – 7 kg",
    "Desde 7,1 kg" (último abierto)."""
    if max_weight is None:
        return f"Desde {_fmt_kg(min_weight or 0)} kg"
    return f"{_fmt_kg(min_weight or 0)} – {_fmt_kg(max_weight)} kg"


def public_weight_tiers(db: Session, tenant_id: int, include_price: bool, price_list=None) -> list[dict]:
    """Tramos públicos; con `price_list` (promoción del enlace) los rangos propios de
    esa tabla, sin recargo (el precio va en cada plan)."""
    if price_list is not None:
        include_price = False
    tiers = []
    for r in get_weight_tiers(db, tenant_id, price_list.id if price_list is not None else None):
        item = {
            "id": r.id,
            "label": r.label,
            "min_weight": r.min_weight or 0,
            "max_weight": r.max_weight,
            "range_text": tier_range_text(r.min_weight, r.max_weight),
            "icon_url": r.icon_url,
            "examples": r.examples,
        }
        if include_price:
            item["price"] = r.price or 0
        tiers.append(item)
    return tiers


# ===== Validación del envío =====

def _filled(value: Any) -> bool:
    return value is not None and str(value).strip() != ""


def apply_form_config_to_submission(
    db: Session, 
    tenant: models.Tenant, 
    owner: dict, 
    pet: dict, 
    form_preset_id: str | None = None,
    photo_count: int = 0,
    plan_rules: dict | None = None,
) -> None:
    """Valida obligatorios según la configuración del tenant y completa
    pet["size"] / pet["weightTier"] a partir del tramo elegido (snapshot del
    servidor: no se confía en etiquetas enviadas por el cliente).

    pet["size"] es lo que muestran la ficha de la solicitud y la mascota creada
    al aprobarla.

    `plan_rules`: lo que el plan elegido no pide (services/plan_form_rules.py).
    """
    plan_rules = plan_rules or {}
    norm = normalize_form_config(tenant.form_config)
    phases = norm["phases"]
    cfg = norm["fields"]

    # Fechas: completa, mes y año o solo el año (se guardan normalizadas)
    from app.utils.partial_dates import validate_partial_date
    for key, label in (("birthDate", "Fecha de nacimiento"), ("deathDate", "Fecha de fallecimiento")):
        try:
            norm_value = validate_partial_date(pet.get(key), label)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        if norm_value is None:
            pet.pop(key, None)
        else:
            pet[key] = norm_value

    # Edad con unidad (días/semanas/meses/años); vacía + ambas fechas = se calcula
    from app.utils.partial_dates import parse_partial_date
    from app.utils.pet_age import normalize_form_age
    b, _ = parse_partial_date(pet.get("birthDate"))
    d, _ = parse_partial_date(pet.get("deathDate"))
    if b and d and d < b:
        raise HTTPException(status_code=400, detail="La fecha de fallecimiento no puede ser anterior al nacimiento")
    try:
        normalize_form_age(pet)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    # Autorización de la foto para homenajes (casilla del resumen): solo true/false.
    if "photoConsent" in pet:
        pet["photoConsent"] = pet.get("photoConsent") is True

    if form_preset_id:
        for cf in norm.get("custom_forms", []):
            if cf.get("id") == form_preset_id or cf.get("name", "").lower() == form_preset_id.lower():
                if isinstance(cf.get("phases"), dict):
                    phases = {**phases, **cf["phases"]}
                if isinstance(cf.get("fields"), dict):
                    cfg = {**cfg, **cf["fields"]}
                if cf.get("include_health_status"):
                    cfg["healthStatus"] = {**cfg.get("healthStatus", {}), "visible": True, "required": True}
                break

    # El plan elegido no usa estas direcciones / fase: dejan de ser obligatorias
    for rule, key in (("pickup_at_local", "pickup"), ("delivery_at_local", "address")):
        if plan_rules.get(rule):
            cfg = {**cfg, key: {**cfg[key], "required": False}}
    if plan_rules.get("hide_memories"):
        phases = {**phases, "recuerdos": False}

    # Fotos (fase Recuerdos): "Al menos una foto obligatoria" se exige también aquí,
    # no solo en el navegador. El máximo (3) lo controla enforce_max_files.
    mem = norm["memories"]
    if phases.get("recuerdos", True) and mem.get("allow_photos") and mem.get("require_photos") and photo_count < 1:
        raise HTTPException(status_code=400, detail="Sube al menos una fotografía de tu mascota.")

    # Peso: solo si la fase de la mascota (Ángel) está activa
    if phases.get("angel", True):
        tier_id = pet.get("weightTierId")
        weight_kg = pet.get("weightKg")
        if _filled(tier_id):
            tier = db.query(models.WeightPricing).filter(
                models.WeightPricing.id == int(tier_id),
                models.WeightPricing.tenant_id == tenant.id,
            ).first() if str(tier_id).isdigit() else None
            if not tier:
                raise HTTPException(status_code=400, detail="El rango de peso seleccionado ya no existe. Recarga el formulario.")
            range_text = tier_range_text(tier.min_weight, tier.max_weight)
            pet["weightTier"] = {
                "id": tier.id, "label": tier.label,
                "min_weight": tier.min_weight or 0, "max_weight": tier.max_weight,
                # Precio al momento del envío: el registro no cambia si luego se editan los tramos.
                # Con la tabla por plan no hay recargo: el peso va en el precio del plan.
                "price": 0 if (uses_price_table(tenant) or tier.price_list_id) else (tier.price or 0),
            }
            pet["size"] = f"{tier.label} ({range_text})" if tier.label else range_text
        elif _filled(weight_kg):
            try:
                kg = float(str(weight_kg).replace(",", "."))
            except ValueError:
                raise HTTPException(status_code=400, detail="Peso inválido")
            if kg <= 0 or kg > 200:
                raise HTTPException(status_code=400, detail="Peso fuera de rango (0-200 kg)")
            pet["size"] = f"{_fmt_kg(kg)} kg"
        elif _filled(pet.get("weightRange")) and not _filled(pet.get("size")):
            # Borradores antiguos con los rangos fijos previos.
            legacy = {"small": "Pequeño (0 – 10 kg)", "medium": "Mediano (10 – 25 kg)",
                      "large": "Grande (25 – 45 kg)", "giant": "Gigante (45+ kg)"}
            pet["size"] = legacy.get(pet["weightRange"], pet["weightRange"])

    present = {
        "rut": _filled(owner.get("rut")),
        "email": _filled(owner.get("email")),
        "contactPreference": _filled(owner.get("contactPreference")),
        "pickup": _filled(owner.get("veterinary")),
        "address": _filled(owner.get("address")),
        "comments": _filled(owner.get("comments")),
        "nickname": _filled(pet.get("nickname")),
        "breed": _filled(pet.get("breed")),
        "weight": _filled(pet.get("size")),
        "age": _filled(pet.get("age")),  # con ambas fechas ya viene calculada
        "birthDate": _filled(pet.get("birthDate")),
        "deathDate": _filled(pet.get("deathDate")),
        "healthStatus": _filled(pet.get("healthStatus")),
    }

    missing = []
    for k, c in cfg.items():
        section = DEFAULT_FIELDS[k][0]
        phase_active = (section == "owner" and phases.get("familia", True)) or \
                       (section == "pet" and phases.get("angel", True))
        if phase_active and c["required"] and not present[k]:
            missing.append(c.get("label") or DEFAULT_FIELDS[k][1])

    if missing:
        raise HTTPException(status_code=400, detail=f"Faltan campos obligatorios: {', '.join(missing)}")

    # Nombres propios del formulario usado: el detalle del registro los muestra igual
    # que los vio la familia (ej. «Dirección» en vez de «Lugar de retiro»).
    labels = {k: c["label"] for k, c in cfg.items() if c.get("label")}
    if labels:
        owner["formLabels"] = labels
