"use client";

import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Crop, ExternalLink, ImagePlus, Loader2, ShieldAlert, Trash2, Upload, X } from 'lucide-react';
import { apiRequest, getImageUrl } from '@/lib/admin/api';
import {
    MARKET_API, fmtBytes, fmtDate, todayIso,
    type CrematoryFull, type MarketImage, type MarketMeta,
} from '@/lib/admin/marketStudy';
import ImageCropper from '@/components/tenant/ImageCropper';
import { inputCls } from './CrematoryForm';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

const labelCls = 'block text-[11px] font-bold uppercase tracking-wider text-white/45 mb-1.5';
const MAX_BYTES = 15 * 1024 * 1024;

interface Pending {
    key: string;
    blob: Blob;
    name: string;
    preview: string;
    cropped: boolean;
    kind: string;
    caption: string;
    takenOn: string;
}

function labelOf(list: { key: string; label: string }[] | undefined, key: string) {
    return list?.find(i => i.key === key)?.label ?? key;
}

export default function MarketImages({ crematory, meta }: { crematory: CrematoryFull; meta?: MarketMeta }) {
    const qc = useQueryClient();
    const { showToast } = useToast();
    const key = ['admin', 'market', 'detail', crematory.id];
    const fileRef = useRef<HTMLInputElement>(null);

    const [pending, setPending] = useState<Pending[]>([]);
    const [quality, setQuality] = useState<'optimized' | 'original'>('optimized');
    const [source, setSource] = useState('google');
    const [sourceUrl, setSourceUrl] = useState('');
    const [cropping, setCropping] = useState<Pending | null>(null);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [filter, setFilter] = useState('');
    const [open, setOpen] = useState<MarketImage | null>(null);

    // Libera las vistas previas locales al salir.
    const pendingRef = useRef(pending);
    useEffect(() => { pendingRef.current = pending; }, [pending]);
    useEffect(() => () => pendingRef.current.forEach(p => URL.revokeObjectURL(p.preview)), []);

    const room = (meta?.images_max ?? 80) - crematory.images.length;

    const addFiles = (files: FileList | null) => {
        if (!files?.length) return;
        const list = Array.from(files);
        const ok = list.filter(f => /\.(jpe?g|png|webp)$/i.test(f.name) && f.size <= MAX_BYTES);
        if (ok.length < list.length) showToast('Algunas imágenes se omitieron: solo JPG, PNG o WebP de hasta 15 MB.', 'error');
        const free = room - pending.length;
        if (ok.length > free) showToast(`Solo caben ${Math.max(free, 0)} imágenes más en este crematorio.`, 'error');
        setPending(prev => [...prev, ...ok.slice(0, Math.max(free, 0)).map(f => ({
            key: `${f.name}-${f.size}-${Math.random().toString(36).slice(2)}`,
            blob: f, name: f.name, preview: URL.createObjectURL(f), cropped: false,
            kind: 'entrega', caption: '', takenOn: '',
        }))]);
        if (fileRef.current) fileRef.current.value = '';
    };

    const update = (k: string, patch: Partial<Pending>) => setPending(prev => prev.map(p => p.key === k ? { ...p, ...patch } : p));
    const removePending = (k: string) => setPending(prev => {
        const p = prev.find(x => x.key === k);
        if (p) URL.revokeObjectURL(p.preview);
        return prev.filter(x => x.key !== k);
    });

    const onCropped = (blob: Blob) => {
        if (!cropping) return;
        URL.revokeObjectURL(cropping.preview);
        update(cropping.key, {
            blob, cropped: true, preview: URL.createObjectURL(blob),
            name: cropping.name.replace(/\.[^.]+$/, '') + '.webp',
        });
        setCropping(null);
    };

    const upload = useMutation({
        mutationFn: async () => {
            let last: CrematoryFull | null = null;
            const failed: string[] = [];
            setProgress({ done: 0, total: pending.length });
            for (const [i, p] of pending.entries()) {
                const fd = new FormData();
                fd.append('file', p.blob, p.name);
                fd.append('kind', p.kind);
                fd.append('source', source);
                if (sourceUrl.trim()) fd.append('source_url', sourceUrl.trim());
                if (p.caption.trim()) fd.append('caption', p.caption.trim());
                if (p.takenOn) fd.append('taken_on', p.takenOn);
                fd.append('quality', quality);
                try {
                    last = await apiRequest(`${MARKET_API}/${crematory.id}/images`, { method: 'POST', body: fd });
                    removePending(p.key);
                } catch (e) {
                    failed.push(`${p.name}: ${(e as Error).message}`);
                }
                setProgress({ done: i + 1, total: pending.length });
            }
            return { last, failed };
        },
        onSuccess: ({ last, failed }) => {
            if (last) {
                qc.setQueryData(key, last);
                qc.invalidateQueries({ queryKey: ['admin', 'market', 'list'] });
            }
            if (failed.length) showToast(`No se subieron ${failed.length}: ${failed[0]}`, 'error');
            else showToast('Imágenes guardadas', 'success');
            setProgress(null);
        },
        onError: (e: Error) => { showToast(e.message, 'error'); setProgress(null); },
    });

    const kindsUsed = meta?.image_kinds.filter(k => crematory.images.some(i => i.kind === k.key)) ?? [];
    const shown = filter ? crematory.images.filter(i => i.kind === filter) : crematory.images;

    return (
        <div className="space-y-5">
            <p className="flex items-start gap-2 text-xs text-amber-200/90 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3.5 py-2.5">
                <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                <span>
                    <b>Solo para uso interno.</b> Son fotos de las familias y del crematorio: sirven para conocer cómo entregan,
                    pero no se publican ni se usan en material de Vinzer sin permiso de sus autores. Los certificados suelen
                    mostrar nombres de familias: no los compartas fuera del panel.
                </span>
            </p>

            {/* Subida */}
            <div className="bg-white/5 border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-end gap-3">
                    <label className="block">
                        <span className={labelCls}>Origen</span>
                        <select value={source} onChange={e => setSource(e.target.value)} className={`${inputCls} w-auto`}>
                            {meta?.image_sources.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                        </select>
                    </label>
                    <label className="block flex-1 min-w-[220px]">
                        <span className={labelCls}>Enlace (reseña o publicación, opcional)</span>
                        <input value={sourceUrl} onChange={e => setSourceUrl(e.target.value)} maxLength={500} className={inputCls} placeholder="https://…" />
                    </label>
                    <div>
                        <span className={labelCls}>Calidad</span>
                        <div className="flex rounded-xl border border-white/10 overflow-hidden" role="radiogroup" aria-label="Calidad">
                            {([['optimized', 'Optimizada'], ['original', 'Resolución original']] as const).map(([k, l]) => (
                                <button key={k} type="button" role="radio" aria-checked={quality === k} onClick={() => setQuality(k)}
                                    className={`px-3 py-2 text-xs font-bold ${quality === k ? 'bg-primary/25 text-white' : 'text-white/50 hover:bg-white/5'}`}>{l}</button>
                            ))}
                        </div>
                    </div>
                </div>
                <p className="text-[11px] text-white/40">
                    Todo se guarda en WebP. <b>Optimizada</b>: hasta 2160 px y liviana. <b>Resolución original</b>: mantiene el tamaño
                    (útil para leer un certificado). En ningún caso queda más pesada que el archivo que subes.
                </p>

                <input ref={fileRef} type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" multiple hidden
                    onChange={e => addFiles(e.target.files)} />
                <button type="button" disabled={room <= pending.length} onClick={() => fileRef.current?.click()}
                    onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
                    className="w-full border-2 border-dashed border-white/15 hover:border-primary/50 rounded-2xl py-6 flex flex-col items-center gap-2 text-sm text-white/60 hover:text-white disabled:opacity-40 transition-colors">
                    <ImagePlus size={22} />
                    Elegir o arrastrar imágenes (JPG, PNG o WebP, hasta 15 MB)
                    <span className="text-[11px] text-white/35">{crematory.images.length} de {meta?.images_max ?? 80} usadas</span>
                </button>

                {pending.length > 0 && (
                    <div className="space-y-3">
                        {pending.map(p => (
                            <div key={p.key} className="flex flex-col sm:flex-row gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/10">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={p.preview} alt="" className="w-full sm:w-28 h-28 object-cover rounded-lg bg-black/40" />
                                <div className="flex-1 grid sm:grid-cols-3 gap-2.5">
                                    <label className="block">
                                        <span className={labelCls}>Qué muestra</span>
                                        <select value={p.kind} onChange={e => update(p.key, { kind: e.target.value })} className={inputCls}>
                                            {meta?.image_kinds.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
                                        </select>
                                    </label>
                                    <label className="block">
                                        <span className={labelCls}>Fecha de la reseña</span>
                                        <input type="date" value={p.takenOn} max={todayIso()} onChange={e => update(p.key, { takenOn: e.target.value })} className={inputCls} />
                                    </label>
                                    <label className="block sm:col-span-3">
                                        <span className={labelCls}>Nota</span>
                                        <input value={p.caption} onChange={e => update(p.key, { caption: e.target.value })} maxLength={300} className={inputCls}
                                            placeholder="Ej.: entregan en caja de madera con flores y tarjeta" />
                                    </label>
                                </div>
                                <div className="flex sm:flex-col gap-2 shrink-0">
                                    <button type="button" onClick={() => setCropping(p)}
                                        className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 border ${p.cropped ? 'border-primary/50 text-primary' : 'border-white/10 text-white/70 hover:text-white'}`}>
                                        <Crop size={13} /> {p.cropped ? 'Encuadrada' : 'Encuadrar'}
                                    </button>
                                    <button type="button" onClick={() => removePending(p.key)} aria-label="Quitar"
                                        className="px-3 py-2 rounded-lg text-xs font-bold text-white/50 hover:text-red-300 hover:bg-white/5 flex items-center gap-1.5">
                                        <X size={13} /> Quitar
                                    </button>
                                </div>
                            </div>
                        ))}
                        <div className="flex items-center justify-end gap-3">
                            {progress && <span className="text-xs text-white/50">Subiendo {progress.done} de {progress.total}…</span>}
                            <button type="button" disabled={upload.isPending} onClick={() => upload.mutate()}
                                className="px-4 py-2.5 rounded-xl text-sm font-bold bg-primary text-white hover:brightness-110 disabled:opacity-40 flex items-center gap-2">
                                {upload.isPending ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
                                Subir {pending.length} {pending.length === 1 ? 'imagen' : 'imágenes'}
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Galería */}
            {crematory.images.length === 0 ? (
                <p className="text-sm text-white/40 text-center py-6">Aún no hay imágenes de este crematorio.</p>
            ) : (
                <>
                    {kindsUsed.length > 1 && (
                        <div className="flex flex-wrap gap-2">
                            <button type="button" onClick={() => setFilter('')}
                                className={`px-3 py-1.5 rounded-full text-xs font-bold border ${!filter ? 'border-primary bg-primary/15 text-white' : 'border-white/10 text-white/60'}`}>
                                Todas · {crematory.images.length}
                            </button>
                            {kindsUsed.map(k => (
                                <button key={k.key} type="button" onClick={() => setFilter(filter === k.key ? '' : k.key)}
                                    className={`px-3 py-1.5 rounded-full text-xs font-bold border ${filter === k.key ? 'border-primary bg-primary/15 text-white' : 'border-white/10 text-white/60'}`}>
                                    {k.label} · {crematory.images.filter(i => i.kind === k.key).length}
                                </button>
                            ))}
                        </div>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                        {shown.map(img => (
                            <button key={img.id} type="button" onClick={() => setOpen(img)}
                                className="group text-left rounded-xl overflow-hidden border border-white/10 bg-white/[0.03] hover:border-primary/50">
                                <div className="aspect-square bg-black/40 overflow-hidden">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={getImageUrl(img.url)} alt={img.caption ?? labelOf(meta?.image_kinds, img.kind)} loading="lazy"
                                        className="w-full h-full object-cover transition-transform group-hover:scale-[1.03]" />
                                </div>
                                <div className="p-2.5">
                                    <p className="text-xs font-bold text-white">{labelOf(meta?.image_kinds, img.kind)}</p>
                                    <p className="text-[11px] text-white/40 truncate">{labelOf(meta?.image_sources, img.source)} · {fmtDate(img.taken_on)}</p>
                                    {img.caption && <p className="text-[11px] text-white/60 mt-1 line-clamp-2">{img.caption}</p>}
                                </div>
                            </button>
                        ))}
                    </div>
                </>
            )}

            {cropping && (
                <ImageCropper image={cropping.preview} aspect={1} title="Encuadrar imagen"
                    onCropComplete={onCropped} onCancel={() => setCropping(null)} />
            )}
            {open && (
                <ImageViewer img={open} crematoryId={crematory.id} meta={meta}
                    onClose={() => setOpen(null)}
                    onSaved={data => {
                        qc.setQueryData(key, data);
                        qc.invalidateQueries({ queryKey: ['admin', 'market', 'list'] });
                        setOpen(data.images.find(i => i.id === open.id) ?? null);
                    }} />
            )}
        </div>
    );
}

function ImageViewer({ img, crematoryId, meta, onClose, onSaved }: {
    img: MarketImage; crematoryId: number; meta?: MarketMeta;
    onClose: () => void; onSaved: (data: CrematoryFull) => void;
}) {
    const { showToast } = useToast();
    const [form, setForm] = useState({
        kind: img.kind, source: img.source, source_url: img.source_url ?? '', caption: img.caption ?? '', taken_on: img.taken_on ?? '',
    });
    const [confirmDelete, setConfirmDelete] = useState(false);
    const dirty = form.kind !== img.kind || form.source !== img.source || form.source_url !== (img.source_url ?? '')
        || form.caption !== (img.caption ?? '') || form.taken_on !== (img.taken_on ?? '');

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const save = useMutation({
        mutationFn: () => apiRequest(`${MARKET_API}/${crematoryId}/images/${img.id}`, {
            method: 'PATCH', body: { ...form, source_url: form.source_url || null, caption: form.caption || null, taken_on: form.taken_on || null },
        }),
        onSuccess: (data: CrematoryFull) => { onSaved(data); showToast('Imagen actualizada', 'success'); },
        onError: (e: Error) => showToast(e.message, 'error'),
    });
    const remove = useMutation({
        mutationFn: () => apiRequest(`${MARKET_API}/${crematoryId}/images/${img.id}`, { method: 'DELETE' }),
        onSuccess: (data: CrematoryFull) => { onSaved(data); showToast('Imagen eliminada', 'success'); onClose(); },
        onError: (e: Error) => showToast(e.message, 'error'),
    });

    return (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Imagen" onClick={onClose}>
            <div className="w-full max-w-5xl max-h-[92vh] bg-[#0b1220] border border-white/10 rounded-2xl overflow-hidden flex flex-col lg:flex-row" onClick={e => e.stopPropagation()}>
                <div className="relative flex-1 bg-black flex items-center justify-center min-h-[240px]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={getImageUrl(img.url)} alt={img.caption ?? ''} className="max-w-full max-h-[60vh] lg:max-h-[92vh] object-contain" />
                    <a href={getImageUrl(img.url)} target="_blank" rel="noopener noreferrer"
                        className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/70 text-white text-[11px] font-bold hover:bg-black">
                        <ExternalLink size={12} /> Tamaño completo
                    </a>
                </div>
                <div className="w-full lg:w-80 shrink-0 p-5 space-y-3 overflow-y-auto">
                    <div className="flex items-center justify-between">
                        <p className="text-sm font-bold text-white">Datos de la imagen</p>
                        <button type="button" onClick={onClose} aria-label="Cerrar" className="p-1.5 rounded-lg text-white/50 hover:bg-white/10 hover:text-white"><X size={16} /></button>
                    </div>
                    <p className="text-[11px] text-white/40">{img.width}×{img.height} px · {fmtBytes(img.file_size)} · WebP</p>
                    <label className="block"><span className={labelCls}>Qué muestra</span>
                        <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} className={inputCls}>
                            {meta?.image_kinds.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
                        </select>
                    </label>
                    <label className="block"><span className={labelCls}>Origen</span>
                        <select value={form.source} onChange={e => setForm({ ...form, source: e.target.value })} className={inputCls}>
                            {meta?.image_sources.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
                        </select>
                    </label>
                    <label className="block"><span className={labelCls}>Fecha de la reseña</span>
                        <input type="date" value={form.taken_on} max={todayIso()} onChange={e => setForm({ ...form, taken_on: e.target.value })} className={inputCls} />
                    </label>
                    <label className="block"><span className={labelCls}>Enlace</span>
                        <input value={form.source_url} onChange={e => setForm({ ...form, source_url: e.target.value })} maxLength={500} className={inputCls} />
                    </label>
                    {img.source_url && (
                        <a href={img.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                            Abrir la reseña / publicación <ExternalLink size={11} />
                        </a>
                    )}
                    <label className="block"><span className={labelCls}>Nota</span>
                        <textarea value={form.caption} onChange={e => setForm({ ...form, caption: e.target.value })} rows={3} maxLength={300} className={`${inputCls} resize-y`} />
                    </label>
                    <div className="flex items-center justify-between pt-2">
                        {confirmDelete ? (
                            <span className="flex items-center gap-2 text-xs">
                                <button type="button" onClick={() => remove.mutate()} disabled={remove.isPending} className="font-bold text-red-300 hover:underline">Eliminar</button>
                                <button type="button" onClick={() => setConfirmDelete(false)} className="text-white/50 hover:underline">Cancelar</button>
                            </span>
                        ) : (
                            <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-1.5 text-xs text-white/50 hover:text-red-300">
                                <Trash2 size={13} /> Eliminar
                            </button>
                        )}
                        <button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate()}
                            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-primary text-white hover:brightness-110 disabled:opacity-40 flex items-center gap-1.5">
                            {save.isPending && <Loader2 size={13} className="animate-spin" />} Guardar
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
