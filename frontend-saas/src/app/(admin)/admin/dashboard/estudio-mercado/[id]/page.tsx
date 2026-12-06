"use client";

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    ArrowLeft, ExternalLink, FileDown, Facebook, Globe, Instagram, Loader2, MapPin, Music2, Star, Trash2,
} from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import {
    ACTIVITY_META, MARKET_API, SCORE_TONE, STATUS_META,
    type CrematoryFields, type CrematoryFull, type MarketMeta,
    daysText, fmtDate, linkFor, pickFields,
} from '@/lib/admin/marketStudy';
import CrematoryForm from '@/components/admin/market/CrematoryForm';
import MarketLog from '@/components/admin/market/MarketLog';
import MarketImages from '@/components/admin/market/MarketImages';
import MarketImprovements from '@/components/admin/market/MarketImprovements';
import { buildMarketPdf, PDF_MAX_IMAGES } from '@/components/admin/market/buildMarketPdf';
import { downloadBlob } from '@/components/diagnostics/buildDiagnosticPdf';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

const card = 'bg-white/5 border border-white/10 rounded-2xl';

export default function MarketCrematoryPage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const qc = useQueryClient();
    const { showToast } = useToast();
    const key = ['admin', 'market', 'detail', Number(id)];
    const [tab, setTab] = useState<'bitacora' | 'imagenes' | 'mejoras' | 'ficha'>('bitacora');
    const [form, setForm] = useState<CrematoryFields | null>(null);
    const [formFrom, setFormFrom] = useState<CrematoryFull | null>(null);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [pdfOpen, setPdfOpen] = useState(false);
    const [pdfOpts, setPdfOpts] = useState({ log: true, images: true, improvements: true });
    const [pdfBusy, setPdfBusy] = useState(false);

    const { data: meta } = useQuery<MarketMeta>({ queryKey: ['admin', 'market', 'meta'], queryFn: () => apiRequest(`${MARKET_API}/meta`) });
    const { data: c, isLoading, error } = useQuery<CrematoryFull>({ queryKey: key, queryFn: () => apiRequest(`${MARKET_API}/${id}`) });

    // El formulario se rearma cuando llega una versión nueva de la ficha (al cargar o al guardar).
    if (c && c !== formFrom) {
        setFormFrom(c);
        setForm(pickFields(c));
    }

    const dirty = Boolean(c && form && JSON.stringify(pickFields(c)) !== JSON.stringify(form));

    const save = useMutation({
        mutationFn: () => apiRequest(`${MARKET_API}/${id}`, { method: 'PUT', body: form }),
        onSuccess: (data: CrematoryFull) => {
            qc.setQueryData(key, data);
            qc.invalidateQueries({ queryKey: ['admin', 'market', 'list'] });
            qc.invalidateQueries({ queryKey: ['admin', 'market', 'meta'] });
            showToast('Ficha guardada', 'success');
        },
        onError: (e: Error) => showToast(e.message, 'error'),
    });
    const remove = useMutation({
        mutationFn: () => apiRequest(`${MARKET_API}/${id}`, { method: 'DELETE' }),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['admin', 'market'] });
            showToast('Crematorio eliminado del estudio', 'success');
            router.push('/dashboard/estudio-mercado');
        },
        onError: (e: Error) => showToast(e.message, 'error'),
    });

    if (isLoading) return <div className="p-10 flex justify-center"><Loader2 className="animate-spin text-primary" /></div>;
    if (error || !c) return <p className="p-8 text-red-300 text-sm">{(error as Error)?.message ?? 'No encontrado'}</p>;

    const links = [
        { href: linkFor('web', c.website), icon: Globe, label: 'Sitio web' },
        { href: linkFor('instagram', c.instagram), icon: Instagram, label: 'Instagram' },
        { href: linkFor('facebook', c.facebook), icon: Facebook, label: 'Facebook' },
        { href: linkFor('tiktok', c.tiktok), icon: Music2, label: 'TikTok' },
        { href: c.google_maps_url, icon: MapPin, label: 'Google Maps' },
    ].filter(l => l.href);

    return (
        <div className="p-4 sm:p-8 max-w-7xl mx-auto space-y-6">
            <Link href="/dashboard/estudio-mercado" className="inline-flex items-center gap-1.5 text-sm text-white/50 hover:text-white">
                <ArrowLeft size={15} /> Estudio de mercado
            </Link>

            {/* Encabezado */}
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-3">
                        <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">{c.name}</h1>
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${STATUS_META[c.status].cls}`}>{STATUS_META[c.status].label}</span>
                    </div>
                    <p className="text-sm text-white/50">
                        {[c.commune, c.region].filter(Boolean).join(', ') || 'Sin ubicación'}
                        {c.responsible && <> · Responsable: <span className="text-white/80">{c.responsible}</span></>}
                        {c.founded_year && <> · Desde {c.founded_year}</>}
                    </p>
                    {links.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                            {links.map(l => (
                                <a key={l.label} href={l.href!} target="_blank" rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-bold text-white/70 hover:text-white hover:bg-white/10">
                                    <l.icon size={13} /> {l.label} <ExternalLink size={11} className="opacity-50" />
                                </a>
                            ))}
                        </div>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    <div className="relative">
                        <button type="button" onClick={() => setPdfOpen(o => !o)} aria-expanded={pdfOpen}
                            className="px-3.5 py-2.5 rounded-xl text-sm font-bold bg-white/10 text-white hover:bg-white/15 flex items-center gap-2">
                            {pdfBusy ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />} Informe PDF
                        </button>
                        {pdfOpen && (
                            <div className="absolute right-0 top-full mt-2 z-20 w-72 p-4 rounded-2xl bg-[#0f172a] border border-white/10 shadow-2xl space-y-3">
                                <p className="text-xs text-white/60">Siempre incluye la ficha, el potencial, Google y la actividad. Además:</p>
                                {([
                                    ['improvements', 'Documento de mejoras', !c.improvements],
                                    ['images', `Imágenes${c.images.length > PDF_MAX_IMAGES ? ` (las ${PDF_MAX_IMAGES} más recientes)` : ` (${c.images.length})`}`, !c.images.length],
                                    ['log', `Bitácora (${c.observations.length})`, !c.observations.length],
                                ] as const).map(([k, l, off]) => (
                                    <label key={k} className={`flex items-center gap-2 text-sm ${off ? 'text-white/30' : 'text-white/85'}`}>
                                        <input type="checkbox" disabled={off} checked={!off && pdfOpts[k]}
                                            onChange={e => setPdfOpts({ ...pdfOpts, [k]: e.target.checked })} className="accent-sky-500" />
                                        {l}
                                    </label>
                                ))}
                                <button type="button" disabled={pdfBusy} onClick={async () => {
                                    setPdfBusy(true);
                                    try {
                                        const blob = await buildMarketPdf(c, meta, pdfOpts);
                                        const slug = c.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
                                        downloadBlob(blob, `estudio-mercado-${slug || c.id}.pdf`);
                                        setPdfOpen(false);
                                    } catch (e) {
                                        showToast((e as Error).message || 'No se pudo generar el PDF', 'error');
                                    } finally {
                                        setPdfBusy(false);
                                    }
                                }} className="w-full px-3 py-2.5 rounded-xl text-sm font-bold bg-primary text-white hover:brightness-110 disabled:opacity-40 flex items-center justify-center gap-2">
                                    {pdfBusy && <Loader2 size={14} className="animate-spin" />} {pdfBusy ? 'Generando…' : 'Descargar PDF'}
                                </button>
                            </div>
                        )}
                    </div>
                    {confirmDelete ? (
                        <>
                            <span className="text-xs text-white/60">¿Eliminar ficha y bitácora?</span>
                            <button type="button" onClick={() => remove.mutate()} disabled={remove.isPending}
                                className="px-3 py-2 rounded-xl text-xs font-bold bg-red-500/80 text-white hover:bg-red-500">Eliminar</button>
                            <button type="button" onClick={() => setConfirmDelete(false)} className="px-3 py-2 rounded-xl text-xs font-bold text-white/60 hover:bg-white/10">Cancelar</button>
                        </>
                    ) : (
                        <button type="button" onClick={() => setConfirmDelete(true)} aria-label="Eliminar crematorio del estudio"
                            className="p-2.5 rounded-xl text-white/40 hover:text-red-300 hover:bg-white/5"><Trash2 size={16} /></button>
                    )}
                </div>
            </div>

            {/* Potencial + Google */}
            <div className="grid lg:grid-cols-3 gap-4">
                <div className={`${card} p-5 lg:col-span-2`}>
                    <div className="flex items-center gap-4">
                        <span className={`w-16 h-16 rounded-2xl border flex items-center justify-center text-2xl font-black ${SCORE_TONE[c.score.tone]}`}>{c.score.score}</span>
                        <div>
                            <p className="text-lg font-bold text-white">{c.score.label}</p>
                            <p className="text-xs text-white/45">Puntaje de 0 a 100 según volumen, lo que le falta y cuánto cuida su imagen.</p>
                        </div>
                    </div>
                    <ul className="mt-4 space-y-2.5">
                        {c.score.breakdown.map(b => (
                            <li key={b.key}>
                                <div className="flex justify-between text-xs">
                                    <span className="text-white/70">{b.label}</span>
                                    <span className={`font-bold ${b.points < 0 ? 'text-red-300' : 'text-white'}`}>{b.points}{b.max ? ` / ${b.max}` : ''}</span>
                                </div>
                                {b.max > 0 && (
                                    <div className="mt-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                                        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((b.points / b.max) * 100)}%` }} />
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                    {c.score.unknown.length > 0 && (
                        <p className="mt-3 text-[11px] text-amber-300/80">Sin dato (no suma): {c.score.unknown.join(', ')}. Complétalo en la ficha.</p>
                    )}
                </div>
                <div className={`${card} p-5`}>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-white/45">Google</p>
                    {c.google_rating !== null || c.google_reviews !== null ? (
                        <>
                            <p className="mt-2 flex items-center gap-2 text-3xl font-black text-white">
                                <Star size={24} className="text-amber-300 fill-amber-300" /> {c.google_rating?.toFixed(1) ?? '—'}
                            </p>
                            <p className="text-sm text-white/60">{c.google_reviews ?? '—'} reseñas</p>
                            <p className="mt-2 text-[11px] text-white/40">Medido el {fmtDate(c.google_measured_on)}</p>
                        </>
                    ) : (
                        <p className="mt-2 text-sm text-white/45">Sin medir. Agrega un registro «Reseñas de Google» en la bitácora.</p>
                    )}
                    {c.next_action && (
                        <div className="mt-4 pt-4 border-t border-white/10">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-white/45">Próxima acción</p>
                            <p className="mt-1 text-sm text-white/85">{c.next_action}</p>
                            {c.next_action_on && <p className="text-[11px] text-white/40">{fmtDate(c.next_action_on)}</p>}
                        </div>
                    )}
                </div>
            </div>

            {/* Actividad por canal */}
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {c.activity.map(a => (
                    <div key={a.channel} className={`${card} p-4`}>
                        <div className="flex items-center justify-between">
                            <p className="text-sm font-bold text-white">{a.label}</p>
                            <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${ACTIVITY_META[a.state].text}`}>
                                <span className={`w-2 h-2 rounded-full ${ACTIVITY_META[a.state].dot}`} /> {ACTIVITY_META[a.state].label}
                            </span>
                        </div>
                        {a.state === 'unknown' ? (
                            <p className="mt-2 text-xs text-white/40">Sin revisiones en la bitácora.</p>
                        ) : (
                            <dl className="mt-2 space-y-1 text-xs">
                                <div className="flex justify-between"><dt className="text-white/45">{a.channel === 'website' ? 'Último cambio' : 'Último post'}</dt><dd className="text-white">{fmtDate(a.last_activity_on)} · {daysText(a.days_since)}</dd></div>
                                {a.gap_days !== null && a.gap_days !== undefined && <div className="flex justify-between"><dt className="text-white/45">Desde el anterior</dt><dd className="text-white">{a.gap_days} días</dd></div>}
                                {a.avg_gap_days !== null && a.avg_gap_days !== undefined && (a.checks ?? 0) > 2 && <div className="flex justify-between"><dt className="text-white/45">Promedio entre posts</dt><dd className="text-white">{a.avg_gap_days} días</dd></div>}
                                {a.unchanged_since && <p className="text-amber-300/90 pt-1">Sin cambios desde la revisión del {fmtDate(a.unchanged_since)}.</p>}
                                <div className="flex justify-between pt-1"><dt className="text-white/35">Revisiones</dt><dd className="text-white/50">{a.checks} · última {fmtDate(a.last_checked_on)}</dd></div>
                            </dl>
                        )}
                    </div>
                ))}
            </div>

            {/* Bitácora / Ficha */}
            <div className="flex gap-1 border-b border-white/10" role="tablist">
                {([['bitacora', `Bitácora (${c.observations.length})`], ['imagenes', `Imágenes (${c.images.length})`], ['mejoras', c.improvements ? 'Mejoras ✓' : 'Mejoras'], ['ficha', 'Ficha']] as const).map(([k, label]) => (
                    <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                        className={`px-4 py-2.5 text-sm font-bold border-b-2 -mb-px transition-colors ${tab === k ? 'border-primary text-white' : 'border-transparent text-white/50 hover:text-white'}`}>
                        {label}{k === 'ficha' && dirty ? ' •' : ''}
                    </button>
                ))}
            </div>

            {tab === 'bitacora' ? (
                <MarketLog crematory={c} meta={meta} />
            ) : tab === 'imagenes' ? (
                <MarketImages crematory={c} meta={meta} />
            ) : tab === 'mejoras' ? (
                <MarketImprovements crematory={c} />
            ) : form && (
                <div className={`${card} p-5 sm:p-6`}>
                    <CrematoryForm value={form} onChange={setForm} meta={meta} />
                    <div className="sticky bottom-0 mt-6 -mx-5 sm:-mx-6 -mb-5 sm:-mb-6 px-5 sm:px-6 py-4 bg-[#0b1220]/95 backdrop-blur border-t border-white/10 rounded-b-2xl flex justify-end gap-2">
                        <button type="button" disabled={!dirty} onClick={() => setForm(pickFields(c))}
                            className="px-4 py-2.5 rounded-xl text-sm font-bold text-white/70 hover:bg-white/10 disabled:opacity-30">Descartar</button>
                        <button type="button" disabled={!dirty || form.name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}
                            className="px-4 py-2.5 rounded-xl text-sm font-bold bg-primary text-white hover:brightness-110 disabled:opacity-40 flex items-center gap-2">
                            {save.isPending && <Loader2 size={15} className="animate-spin" />} Guardar cambios
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
