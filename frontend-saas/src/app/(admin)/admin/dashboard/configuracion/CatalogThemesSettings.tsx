"use client";

import React, { useEffect, useState } from 'react';
import {
    AlertTriangle, ArrowDown, ArrowUp, CheckCircle, Eye, EyeOff, FolderOpen, ImageIcon, Loader2,
    LayoutGrid, Monitor, Plus, Save, Smartphone, Trash2, Upload,
} from 'lucide-react';
import { LAYOUT_META, type CatalogLayout } from '@/lib/catalogThemes';
import { apiRequest } from '@/lib/admin/api';
import LibraryPickerModal from '@/components/admin/imageTemplates/LibraryPickerModal';

const BASE = '/api/internal/creator/config/catalog-themes';
const inputCls = 'w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-white text-sm outline-none focus:border-primary/60 placeholder:text-white/25';
const labelCls = 'block text-[11px] font-bold uppercase tracking-wider text-white/50 mb-1.5';

interface Bg {
    id: string;
    name: string;
    layout: CatalogLayout;
    portrait_url: string | null;
    landscape_url: string | null;
    veil: number;
    active: boolean;
    tenant_id: number | null;
}
interface TenantRow { id: number; name: string; theme_id?: string | null }
interface Payload { themes: Bg[]; max: number; category: string; tenants?: TenantRow[] }
type Side = 'portrait' | 'landscape';
const LAYOUTS = Object.keys(LAYOUT_META) as CatalogLayout[];

/** Miniatura del diseño de planes (filas / tarjetas / destacado). */
function LayoutSketch({ layout }: { layout: CatalogLayout }) {
    const box = 'rounded-[3px] bg-white/35';
    if (layout === 'rows') {
        return <div className="w-full space-y-1">{[0, 1, 2].map(k => <div key={k} className={`h-2.5 ${box}`} />)}</div>;
    }
    if (layout === 'cards') {
        return <div className="w-full grid grid-cols-3 gap-1">{[0, 1, 2].map(k => <div key={k} className={`h-8 ${box}`} />)}</div>;
    }
    return (
        <div className="w-full space-y-1">
            <div className={`h-4 ${box} bg-amber-300/60`} />
            <div className="grid grid-cols-3 gap-1">{[0, 1, 2].map(k => <div key={k} className={`h-4 ${box}`} />)}</div>
        </div>
    );
}

/** Vista previa: la portada con el velo, un título de muestra y el panel de tamaños. */
function Preview({ url, veil, side }: { url: string | null; veil: number; side: Side }) {
    const portrait = side === 'portrait';
    return (
        <div className={`relative overflow-hidden rounded-xl border border-white/15 bg-white/5 ${portrait ? 'w-[110px] aspect-[9/16]' : 'w-[220px] aspect-video'}`}>
            {url ? (
                <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="" className="absolute inset-0 w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-white" style={{ opacity: veil / 100 }} />
                    <div className={`absolute ${portrait ? 'inset-x-2 top-[14%] space-y-1' : 'left-[6%] top-[28%] w-[38%] space-y-1'}`}>
                        <div className="h-2 rounded bg-[#1b2a4e]/80" />
                        <div className="h-1.5 w-3/4 rounded bg-[#1b2a4e]/50" />
                    </div>
                    <div className={`absolute bg-white/75 rounded-lg shadow grid grid-cols-2 gap-1 p-1.5 ${portrait ? 'inset-x-2 top-[38%]' : 'right-[6%] top-[18%] w-[42%]'}`}>
                        {[0, 1, 2, 3].map(k => <div key={k} className="h-3 rounded bg-white border border-slate-200" />)}
                    </div>
                </>
            ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-white/30 text-[10px] gap-1">
                    <ImageIcon size={18} /> Sin imagen
                </div>
            )}
        </div>
    );
}

/**
 * Admin → Configuración → «Temas de catálogo»: portada (imagen vertical 9:16 para celulares y
 * horizontal 16:9 para computador; si falta una se usa la otra), velo y diseño de los planes
 * (filas / tarjetas / destacado) del catálogo de planes. Global o exclusivo de un crematorio.
 * Se asigna en la ficha del crematorio → Marca; solo aplica con la característica
 * `configuracion:tema_catalogo` (por defecto PRO y ULTRA). Backend: services/catalog_themes.py.
 */
export default function CatalogThemesSettings() {
    const [items, setItems] = useState<Bg[]>([]);
    const [saved, setSaved] = useState('[]');
    const [tenants, setTenants] = useState<TenantRow[]>([]);
    const [max, setMax] = useState(20);
    const [category, setCategory] = useState('temas_catalogo');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [open, setOpen] = useState<number | null>(null);
    const [uploading, setUploading] = useState<string | null>(null);
    const [picker, setPicker] = useState<{ i: number; side: Side } | null>(null);
    const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    const load = (d: Payload) => {
        const list = d?.themes || [];
        setItems(list);
        setSaved(JSON.stringify(list));
        if (d?.max) setMax(d.max);
        if (d?.category) setCategory(d.category);
        if (d?.tenants) setTenants(d.tenants);
    };

    useEffect(() => {
        apiRequest(BASE)
            .then(load)
            .catch((e) => setMessage({ type: 'error', text: (e as Error).message || 'No se pudieron cargar los temas' }))
            .finally(() => setLoading(false));
    }, []);

    const dirty = JSON.stringify(items) !== saved;
    const usedBy = (id: string) => tenants.filter(t => id && t.theme_id === id).length;
    const invalid = items.some((b) => !b.name.trim() || (!b.portrait_url && !b.landscape_url));

    const patch = (i: number, p: Partial<Bg>) => setItems((prev) => prev.map((b, j) => (j === i ? { ...b, ...p } : b)));
    const sideKey = (side: Side): 'portrait_url' | 'landscape_url' => (side === 'portrait' ? 'portrait_url' : 'landscape_url');

    const add = () => {
        setItems((prev) => [...prev, {
            id: '', name: `Tema ${prev.length + 1}`, layout: 'rows', portrait_url: null, landscape_url: null,
            veil: 15, active: true, tenant_id: null,
        }]);
        setOpen(items.length);
    };

    const move = (i: number, d: -1 | 1) => setItems((prev) => {
        const list = [...prev];
        const j = i + d;
        if (j < 0 || j >= list.length) return prev;
        [list[i], list[j]] = [list[j], list[i]];
        setOpen(j);
        return list;
    });

    const remove = (i: number) => {
        setItems((prev) => prev.filter((_, j) => j !== i));
        setOpen(null);
    };

    const upload = async (i: number, side: Side, file: File) => {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('category', category);
        fd.append('ratio', side === 'portrait' ? '9:16' : '16:9');
        fd.append('processing_mode', 'template');
        fd.append('description', `Tema de catálogo (${side === 'portrait' ? 'vertical' : 'horizontal'}): ${items[i]?.name || file.name}`);
        setUploading(`${i}-${side}`);
        try {
            const res = await apiRequest('/api/internal/media/upload', { method: 'POST', body: fd });
            if (res?.url) patch(i, { [sideKey(side)]: res.url } as Partial<Bg>);
        } catch (e) {
            setMessage({ type: 'error', text: (e as Error).message || 'No se pudo subir la imagen' });
        } finally {
            setUploading(null);
        }
    };

    const persist = async () => {
        setSaving(true);
        setMessage(null);
        try {
            const d = await apiRequest(BASE, { method: 'PUT', body: { themes: items } });
            load({ ...d, tenants });
            setMessage({ type: 'success', text: 'Temas guardados' });
        } catch (e) {
            setMessage({ type: 'error', text: (e as Error).message || 'No se pudo guardar' });
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return <div className="flex justify-center py-16"><Loader2 className="animate-spin text-primary" /></div>;
    }

    return (
        <div className="space-y-6">
            <div className="bg-white/5 border border-white/10 rounded-2xl p-6 flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div>
                    <h3 className="text-xl font-bold flex items-center gap-2"><LayoutGrid className="text-primary" size={20} /> Temas de catálogo</h3>
                    <p className="text-sm text-white/50 mt-1 max-w-2xl">
                        Portada y diseño de planes del catálogo de planes que reciben las familias. Cada tema lleva una imagen vertical 9:16
                        (celulares) y una horizontal 16:9 (computador); si falta una se usa la otra. Cada crematorio con «Diseño del catálogo» (por defecto PRO y ULTRA)
                        elige el suyo, o el predeterminado, en Configuración → Catálogo online, donde también escribe el título, la frase y los 4
                        sellos de la portada; también puedes asignarlo desde su ficha → Marca. Desactivar o borrar un tema devuelve esos
                        catálogos al diseño de siempre. Hasta {max} temas.
                    </p>
                </div>
                <button onClick={persist} disabled={!dirty || invalid || saving}
                    className="shrink-0 flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-primary hover:bg-primary/90 text-white font-bold text-sm disabled:opacity-40 disabled:cursor-not-allowed">
                    {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Guardar temas
                </button>
            </div>

            {message && (
                <div className={`flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-bold ${message.type === 'success' ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20' : 'bg-red-500/10 text-red-300 border border-red-500/20'}`}>
                    {message.type === 'success' ? <CheckCircle size={16} /> : <AlertTriangle size={16} />} {message.text}
                </div>
            )}

            {items.length === 0 && (
                <div className="text-center text-sm text-white/40 py-10 border border-dashed border-white/10 rounded-2xl">
                    Aún no hay temas. Todos los catálogos usan el diseño de siempre.
                </div>
            )}

            {items.map((b, i) => {
                const isOpen = open === i;
                const tenantName = b.tenant_id ? tenants.find((t) => t.id === b.tenant_id)?.name || `Crematorio #${b.tenant_id}` : null;
                const thumb = b.landscape_url || b.portrait_url;
                const using = tenants.filter(t => b.id && t.theme_id === b.id);
                return (
                    <div key={`${b.id}-${i}`} className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden">
                        <div className="flex items-center gap-3 p-4">
                            <button type="button" onClick={() => setOpen(isOpen ? null : i)} className="flex-1 min-w-0 flex items-center gap-3 text-left">
                                <div className="w-16 h-10 rounded-lg overflow-hidden bg-white/10 shrink-0">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    {thumb && <img src={thumb} alt="" className="w-full h-full object-cover" />}
                                </div>
                                <div className="min-w-0">
                                    <p className="font-bold text-white truncate">{b.name || 'Sin nombre'}</p>
                                    <p className="text-xs text-white/40 truncate">
                                        {LAYOUT_META[b.layout]?.label}{' · '}
                                        {tenantName ? `Exclusivo: ${tenantName}` : 'Todos los crematorios'}
                                        {' · '}{usedBy(b.id)} en uso
                                    </p>
                                </div>
                            </button>
                            {!b.active && <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-white/10 text-white/50">Inactivo</span>}
                            <button type="button" title={b.active ? 'Desactivar' : 'Activar'} onClick={() => patch(i, { active: !b.active })}
                                className="p-2 rounded-lg text-white/50 hover:text-white hover:bg-white/10">
                                {b.active ? <Eye size={16} /> : <EyeOff size={16} />}
                            </button>
                            <button type="button" title="Subir" onClick={() => move(i, -1)} disabled={i === 0} className="p-2 rounded-lg text-white/50 hover:text-white hover:bg-white/10 disabled:opacity-20"><ArrowUp size={16} /></button>
                            <button type="button" title="Bajar" onClick={() => move(i, 1)} disabled={i === items.length - 1} className="p-2 rounded-lg text-white/50 hover:text-white hover:bg-white/10 disabled:opacity-20"><ArrowDown size={16} /></button>
                            <button type="button" title="Quitar" onClick={() => remove(i)} className="p-2 rounded-lg text-red-300/70 hover:text-red-300 hover:bg-red-500/10"><Trash2 size={16} /></button>
                        </div>

                        {isOpen && (
                            <div className="border-t border-white/10 p-5 space-y-5">
                                <div className="grid md:grid-cols-2 gap-4">
                                    <div>
                                        <label className={labelCls}>Nombre (lo ve el crematorio al elegir)</label>
                                        <input className={inputCls} value={b.name} maxLength={60} onChange={(e) => patch(i, { name: e.target.value })} />
                                    </div>
                                    <div>
                                        <label className={labelCls}>Disponible para</label>
                                        <select className={inputCls} value={b.tenant_id ?? ''} onChange={(e) => patch(i, { tenant_id: e.target.value ? Number(e.target.value) : null })}>
                                            <option value="" className="bg-slate-900">Todos los crematorios</option>
                                            {tenants.map((t) => <option key={t.id} value={t.id} className="bg-slate-900">Solo {t.name}</option>)}
                                        </select>
                                    </div>
                                    <div className="md:col-span-2">
                                        <label className={labelCls}>Diseño de los planes</label>
                                        <div className="grid sm:grid-cols-3 gap-2">
                                            {LAYOUTS.map((l) => (
                                                <button key={l} type="button" onClick={() => patch(i, { layout: l })}
                                                    className={`text-left p-3 rounded-xl border space-y-2 ${b.layout === l ? 'border-primary bg-primary/15' : 'border-white/10 hover:bg-white/5'}`}>
                                                    <LayoutSketch layout={l} />
                                                    <p className="text-xs font-bold text-white">{LAYOUT_META[l].label}</p>
                                                    <p className="text-[11px] leading-snug text-white/45">{LAYOUT_META[l].hint}</p>
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div>
                                        <label className={labelCls}>Velo de lectura: {b.veil} %</label>
                                        <input type="range" min={0} max={70} step={5} value={b.veil}
                                            onChange={(e) => patch(i, { veil: Number(e.target.value) })} className="w-full accent-primary" />
                                        <p className="text-[11px] text-white/35 mt-1">Aclara la portada para que el título se lea bien. Con fotos oscuras, súbelo.</p>
                                    </div>
                                </div>

                                <div className="grid md:grid-cols-2 gap-5">
                                    {(['portrait', 'landscape'] as Side[]).map((side) => {
                                        const url = b[sideKey(side)];
                                        const busy = uploading === `${i}-${side}`;
                                        return (
                                            <div key={side} className="space-y-2">
                                                <label className={labelCls}>
                                                    {side === 'portrait'
                                                        ? <span className="inline-flex items-center gap-1"><Smartphone size={12} /> Vertical 9:16 (celulares)</span>
                                                        : <span className="inline-flex items-center gap-1"><Monitor size={12} /> Horizontal 16:9 (computador)</span>}
                                                </label>
                                                <div className="relative">
                                                    <Preview url={url || b.portrait_url || b.landscape_url} veil={b.veil} side={side} />
                                                    {busy && <div className="absolute inset-0 bg-black/60 rounded-xl flex items-center justify-center"><Loader2 className="animate-spin text-white" /></div>}
                                                </div>
                                                {!url && (b.portrait_url || b.landscape_url) && (
                                                    <p className="text-[11px] text-amber-300/70">Sin imagen propia: se usa la {side === 'portrait' ? 'horizontal' : 'vertical'}.</p>
                                                )}
                                                <div className="flex flex-wrap gap-2">
                                                    <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold text-white">
                                                        <Upload size={13} /> Subir
                                                        <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                                                            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(i, side, f); e.target.value = ''; }} />
                                                    </label>
                                                    <button type="button" onClick={() => setPicker({ i, side })}
                                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold text-white">
                                                        <FolderOpen size={13} /> Biblioteca
                                                    </button>
                                                    {url && (
                                                        <button type="button" onClick={() => patch(i, { [sideKey(side)]: null } as Partial<Bg>)}
                                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-red-300/80 hover:bg-red-500/10">
                                                            <Trash2 size={13} /> Quitar
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                                <p className="text-[11px] text-white/35">Al subir, la imagen se recorta al centro en la proporción indicada y se optimiza (WebP). El título va a la izquierda: deja ese lado despejado.</p>
                                {using.length > 0 && (
                                    <p className="text-[11px] text-white/50">En uso por: {using.map(t => t.name).join(', ')}</p>
                                )}
                            </div>
                        )}
                    </div>
                );
            })}

            <button type="button" onClick={add} disabled={items.length >= max}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl border border-dashed border-white/15 text-sm font-bold text-white/60 hover:text-white hover:bg-white/5 disabled:opacity-30">
                <Plus size={16} /> Agregar tema
            </button>

            <LibraryPickerModal
                isOpen={!!picker}
                title={picker?.side === 'portrait' ? 'Imagen vertical 9:16' : 'Imagen horizontal 16:9'}
                defaultCategory={category}
                fallbackToAll
                onClose={() => setPicker(null)}
                onSelect={(item) => {
                    if (picker) patch(picker.i, { [sideKey(picker.side)]: item.url } as Partial<Bg>);
                    setPicker(null);
                }}
            />
        </div>
    );
}
