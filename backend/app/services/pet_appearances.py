"""En qué collages del mes y videos de homenaje salió cada mascota.

- Collage del mes: al descargarlo se guarda su receta en sys_template_exports (kind 'collage',
  `meta.photos` = [{pet_id, url, name}]), desde que existe el collage.
- Video de homenaje: cada cobro guarda `sys_video_exports.pet_ids` desde 2026-12-13 (los
  anteriores tienen NULL y no se pueden atribuir a mascotas).
- El collage de la mascota (en la orden) no se registra: es solo para su familia.

Sirve para saber, si una familia retira el permiso de publicar las fotos, dónde salió su
mascota, y para no repetir mascotas en el próximo collage o video. Las consultas usan RLS
(sesión del crematorio) o el bypass de quien llama.
"""
from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import models

KIND_LABEL = {"collage": "Collage", "video": "Video de homenaje"}


def _iso(dt):
    return dt.isoformat() if dt else None


def for_pet(db: Session, tenant_id: int, pet_id: int, limit: int = 50) -> dict:
    """Lista (la más reciente primero) de collages y videos donde salió la mascota."""
    TE, V, T = models.TemplateExport, models.VideoExport, models.ImageTemplate
    collages = (db.query(TE.id, TE.title, TE.meta, TE.created_at, T.name)
                .outerjoin(T, T.id == TE.template_id)
                .filter(TE.tenant_id == tenant_id, TE.kind == "collage",
                        text("(sys_template_exports.meta::jsonb -> 'photos') @> CAST(:pat AS jsonb)"))
                .params(pat=f'[{{"pet_id": {int(pet_id)}}}]')
                .order_by(TE.created_at.desc()).limit(limit).all())
    videos = (db.query(V.id, V.kind, V.label, V.photos_count, V.created_at, T.name)
              .outerjoin(T, T.id == V.template_id)
              .filter(V.tenant_id == tenant_id, text("sys_video_exports.pet_ids @> CAST(:vpat AS jsonb)"))
              .params(vpat=f"[{int(pet_id)}]")
              .order_by(V.created_at.desc()).limit(limit).all())
    items = []
    for cid, title, meta, at, tpl in collages:
        meta = meta if isinstance(meta, dict) else {}
        items.append({"kind": "collage", "id": cid, "at": _iso(at), "template": tpl,
                      "label": meta.get("label") or title, "count": len(meta.get("photos") or [])})
    for vid, kind, label, count, at, tpl in videos:
        items.append({"kind": "video", "id": vid, "at": _iso(at), "template": tpl,
                      "label": label or ("Video con collages" if kind == "layouts" else "Video de fotos"),
                      "count": count})
    items.sort(key=lambda x: x["at"] or "", reverse=True)
    return {"pet_id": pet_id, "items": items[:limit],
            "collages": sum(1 for i in items if i["kind"] == "collage"),
            "videos": sum(1 for i in items if i["kind"] == "video")}


def counts(db: Session, tenant_id: int, pet_ids: list[int]) -> dict[int, dict]:
    """{pet_id: {collages, videos, last_at}} para marcar «ya usada» al elegir fotos.
    Mascotas que nunca salieron no aparecen."""
    wanted = {int(i) for i in pet_ids if isinstance(i, int)}
    if not wanted:
        return {}
    out: dict[int, dict] = {}

    def add(pid, key, at):
        if pid not in wanted:
            return
        row = out.setdefault(pid, {"collages": 0, "videos": 0, "last_at": None})
        row[key] += 1
        iso = _iso(at)
        if iso and (row["last_at"] is None or iso > row["last_at"]):
            row["last_at"] = iso

    TE, V = models.TemplateExport, models.VideoExport
    for meta, at in (db.query(TE.meta, TE.created_at)
                     .filter(TE.tenant_id == tenant_id, TE.kind == "collage").yield_per(500)):
        seen = set()
        for p in (meta or {}).get("photos") or [] if isinstance(meta, dict) else []:
            pid = p.get("pet_id") if isinstance(p, dict) else None
            if isinstance(pid, int) and pid not in seen:
                seen.add(pid)
                add(pid, "collages", at)
    for ids, at in (db.query(V.pet_ids, V.created_at)
                    .filter(V.tenant_id == tenant_id, V.pet_ids.isnot(None)).yield_per(500)):
        for pid in set(i for i in (ids or []) if isinstance(i, int)):
            add(pid, "videos", at)
    return out


def used_pet_ids(db: Session, tenant_id: int) -> set[int]:
    """Mascotas del crematorio que ya salieron en algún collage del mes o video de homenaje
    (para «Solo fotos sin usar»)."""
    out: set[int] = set()
    TE, V = models.TemplateExport, models.VideoExport
    for (meta,) in (db.query(TE.meta)
                    .filter(TE.tenant_id == tenant_id, TE.kind == "collage").yield_per(500)):
        for p in (meta or {}).get("photos") or [] if isinstance(meta, dict) else []:
            pid = p.get("pet_id") if isinstance(p, dict) else None
            if isinstance(pid, int):
                out.add(pid)
    for (ids,) in (db.query(V.pet_ids)
                   .filter(V.tenant_id == tenant_id, V.pet_ids.isnot(None)).yield_per(500)):
        out.update(i for i in (ids or []) if isinstance(i, int))
    return out
