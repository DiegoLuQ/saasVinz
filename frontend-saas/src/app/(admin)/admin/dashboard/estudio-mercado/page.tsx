"use client";

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpRight, CalendarClock, ExternalLink, FileText, Images, Loader2, Plus, Search, Star, Telescope, Trash2, X } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import {
    ACTIVITY_META, EMPTY_CREMATORY, MARKET_API, SCORE_TONE, STATUS_META,
    type CrematoryFields, type CrematoryFull, type CrematoryRow, type MarketMeta, type MarketStatus,
    daysText, fmtBytes, fmtDate, todayIso,
} from '@/lib/admin/marketStudy';
import CrematoryForm, { inputCls } from '@/components/admin/market/CrematoryForm';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

const filterCls = inputCls.replace('w-full ', '');
const thCls = 'text-left text-[11px] font-bold uppercase tracking-wider text-white/40 px-3 py-3 whitespace-nowrap';
const tdCls = 'px-3 py-3 text-sm text-white/80 align-top';

function NewCrematoryModal({ meta, onClose }: { meta?: MarketMeta; onClose: () => void }) {
    const router = useRouter();
    const qc = useQueryClient();
    const { showToast } = useToast();
    const [form, setForm] = useState<CrematoryFields>(EMPTY_CREMATORY);
    const save = useMutation({
        mutationFn: () => apiRequest(MARKET_API, { method: 'POST', body: form }),
        onSuccess: (c: CrematoryFull) => {
            qc.invalidateQueries({ queryKey: ['admin', 'market'] });
            showToast('Crematorio agregado', 'success');
            router.push(`/dashboard/estudio-mercado/${c.id}`);
        },
        onError: (e: Error) => showToast(e.message, 'error'),
    });

    return (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start sm:items-center justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Nuevo crematorio">
            <div className="w-full max-w-2xl bg-[#0b1220] border border-white/10 rounded-2xl shadow-2xl my-8">
                <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
                    <h2 className="text-lg font-bold text-white">Nuevo crematorio</h2>
                    <button type="button" onClick={onClose} aria-label="Cerrar" className="p-2 rounded-lg text-white/50 hover:bg-white/10 hover:text-white"><X size={18} /></button>
                </div>
                <div className="px-6 py-5 max-h-[70vh] overflow-y-auto">
                    <CrematoryForm value={form} onChange={setForm} meta={meta} />
                </div>
                <div className="flex justify-end gap-2 px-6 py-4 border-t border-white/10">
                    <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl text-sm font-bold text-white/70 hover:bg-white/10">Cancelar</button>
                    <button type="button" disabled={form.name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}
                        className="px-4 py-2.5 rounded-xl text-sm font-bold bg-primary text-white hover:brightness-110 disabled:opacity-40 flex items-center gap-2">
                        {save.isPending && <Loader2 size={15} className="animate-spin" />} Guardar y abrir ficha
                    </button>
                </div>
            </div>
        </div>
    );
}

function ModalShell({ label, onClose, children, footer, wide }: {
    label: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean;
}) {
    return (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start sm:items-center justify-center p-4 overflow-y-auto"
            role="dialog" aria-modal="true" aria-label={label} onClick={onClose}>
            <div className={`w-full ${wide ? 'max-w-4xl' : 'max-w-md'} bg-[#0b1220] border border-white/10 rounded-2xl shadow-2xl my-8`} onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-white/10">
                    <h2 className="text-lg font-bold text-white truncate">{label}</h2>
                    <button type="button" onClick={onClose} aria-label="Cerrar" className="p-2 rounded-lg text-white/50 hover:bg-white/10 hover:text-white"><X size={18} /></button>
                </div>
                {children}
                {footer && <div className="flex justify-end gap-2 px-6 py-4 border-t border-white/10">{footer}</div>}
            </div>
        </div>
    );
}

/** Imágenes de referencia de una ficha + el peso total que ocupa en R2. */
function FilesModal({ row, meta, onClose }: { row: CrematoryRow; meta?: MarketMeta; onClose: () => void }) {
    const { data, isLoading, error } = useQuery<CrematoryFull>({
        queryKey: ['admin', 'market', 'detail', row.id],
        queryFn: () => apiRequest(`${MARKET_API}/${row.id}`),
    });
    const kindLabel = (k: string) => meta?.image_kinds.find(x => x.key === k)?.label ?? k;
    const images = data?.images ?? [];
    const imagesBytes = data ? images.reduce((a, i) => a + (i.file_size ?? 0), 0) : row.images_bytes;
    const docBytes = data ? (data.improvements?.size ?? 0) : row.improvements_bytes;

    return (
        <ModalShell label={`Archivos · ${row.name}`} onClose={onClose} wide
            footer={<Link href={`/dashboard/estudio-mercado/${row.id}`} className="px-4 py-2.5 rounded-xl text-sm font-bold bg-primary text-white hover:brightness-110 flex items-center gap-2">Abrir ficha <ArrowUpRight size={15} /></Link>}>
            <div className="px-6 py-5 space-y-4 max-h-[70vh] overflow-y-auto">
                <div className="grid grid-cols-3 gap-3">
                    {[
                        { label: 'Peso total', value: fmtBytes(imagesBytes + docBytes) },
                        { label: `Imágenes (${data ? images.length : row.images_count})`, value: fmtBytes(imagesBytes) },
                        { label: 'Documento de mejoras', value: docBytes ? fmtBytes(docBytes) : 'Sin documento' },
                    ].map(t => (
                        <div key={t.label} className="rounded-xl bg-white/5 border border-white/10 p-3">
                            <p className="text-[11px] text-white/45">{t.label}</p>
                            <p className="text-lg font-black text-white mt-0.5">{t.value}</p>
                        </div>
                    ))}
                </div>
                {data?.improvements && (
                    <p className="text-xs text-white/50 flex items-center gap-1.5"><FileText size={13} /> {data.improvements.filename || 'mejoras.md'} · {fmtBytes(data.improvements.size)}</p>
                )}
                {isLoading ? (
                    <div className="py-10 flex justify-center"><Loader2 className="animate-spin text-primary" /></div>
                ) : error ? (
                    <p className="text-sm text-red-300">{(error as Error).message}</p>
                ) : !images.length ? (
                    <p className="py-8 text-center text-sm text-white/40">Esta ficha no tiene imágenes.</p>
                ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                        {images.map(i => (
                            <a key={i.id} href={i.url} target="_blank" rel="noopener noreferrer" title="Ver tamaño completo"
                                className="group rounded-xl overflow-hidden bg-black/30 border border-white/10 hover:border-primary/60">
                                <div className="aspect-square bg-black/40 relative">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={i.url} alt={i.caption || kindLabel(i.kind)} loading="lazy" className="w-full h-full object-cover" />
                                    <ExternalLink size={14} className="absolute top-2 right-2 text-white opacity-0 group-hover:opacity-100 drop-shadow" />
                                </div>
                                <div className="px-2.5 py-2">
                                    <p className="text-xs font-bold text-white/85 truncate">{kindLabel(i.kind)}{i.caption ? ` · ${i.caption}` : ''}</p>
                                    <p className="text-[11px] text-white/40">{fmtBytes(i.file_size)}{i.width && i.height ? ` · ${i.width}×${i.height}` : ''}{i.taken_on ? ` · ${fmtDate(i.taken_on)}` : ''}</p>
                                </div>
                            </a>
                        ))}
                    </div>
                )}
            </div>
        </ModalShell>
    );
}

function DeleteModal({ row, onClose }: { row: CrematoryRow; onClose: () => void }) {
    const qc = useQueryClient();
    const { showToast } = useToast();
    const remove = useMutation({
        mutationFn: () => apiRequest(`${MARKET_API}/${row.id}`, { method: 'DELETE' }),
        onSuccess: () => {
            qc.removeQueries({ queryKey: ['admin', 'market', 'detail', row.id] });
            qc.invalidateQueries({ queryKey: ['admin', 'market'] });
            showToast(`«${row.name}» eliminado del estudio`, 'success');
            onClose();
        },
        onError: (e: Error) => showToast(e.message, 'error'),
    });
    const items = [
        `La ficha y su puntaje`,
        `${row.observations_count} ${row.observations_count === 1 ? 'entrada' : 'entradas'} de la bitácora`,
        row.images_count ? `${row.images_count} ${row.images_count === 1 ? 'imagen' : 'imágenes'} (${fmtBytes(row.images_bytes)})` : null,
        row.has_improvements ? `El documento de mejoras (${fmtBytes(row.improvements_bytes)})` : null,
    ].filter(Boolean) as string[];

    return (
        <ModalShell label="Eliminar crematorio" onClose={remove.isPending ? () => {} : onClose}
            footer={<>
                <button type="button" onClick={onClose} disabled={remove.isPending} className="px-4 py-2.5 rounded-xl text-sm font-bold text-white/70 hover:bg-white/10">Cancelar</button>
                <button type="button" onClick={() => remove.mutate()} disabled={remove.isPending}
                    className="px-4 py-2.5 rounded-xl text-sm font-bold bg-red-500 text-white hover:bg-red-400 disabled:opacity-50 flex items-center gap-2">
                    {remove.isPending ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />} Eliminar definitivamente
                </button>
            </>}>
            <div className="px-6 py-5 space-y-3 text-sm text-white/75">
                <p>Vas a eliminar <strong className="text-white">{row.name}</strong> del estudio de mercado. Se borra:</p>
                <ul className="list-disc pl-5 space-y-1 text-white/65">{items.map(t => <li key={t}>{t}</li>)}</ul>
                <p className="flex items-start gap-2 p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-red-200 text-xs">
                    <AlertTriangle size={15} className="shrink-0 mt-px" /> No se puede deshacer: los archivos se borran también del almacenamiento.
                </p>
            </div>
        </ModalShell>
    );
}

export default function MarketStudyPage() {
    const [q, setQ] = useState('');
    const [region, setRegion] = useState('');
    const [status, setStatus] = useState('');
    const [responsible, setResponsible] = useState('');
    const [creating, setCreating] = useState(false);
    const [filesOf, setFilesOf] = useState<CrematoryRow | null>(null);
    const [deleting, setDeleting] = useState<CrematoryRow | null>(null);

    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (region) params.set('region', region);
    if (status) params.set('status', status);
    if (responsible) params.set('responsible', responsible);

    const { data: meta } = useQuery<MarketMeta>({
        queryKey: ['admin', 'market', 'meta'],
        queryFn: () => apiRequest(`${MARKET_API}/meta`),
    });
    const { data, isLoading, error } = useQuery<CrematoryRow[]>({
        queryKey: ['admin', 'market', 'list', q, region, status, responsible],
        queryFn: () => apiRequest(`${MARKET_API}?${params.toString()}`),
        placeholderData: prev => prev,
    });

    const total = meta ? Object.values(meta.by_status).reduce((a, b) => a + b, 0) : 0;
    const today = todayIso();
    const filtered = Boolean(q || region || status || responsible);

    return (
        <div className="p-4 sm:p-8 max-w-7xl mx-auto space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight flex items-center gap-3">
                        <Telescope className="text-primary" size={28} /> Estudio de mercado
                    </h1>
                    <p className="text-white/50 mt-2 text-sm max-w-3xl">
                        Crematorios de Chile que podrían usar Vinzer: su presencia digital, actividad en redes, reseñas en Google
                        y una bitácora de lo que vas encontrando. El puntaje ordena a quién conviene contactar primero.
                    </p>
                </div>
                <button type="button" onClick={() => setCreating(true)}
                    className="px-4 py-2.5 rounded-xl text-sm font-bold bg-primary text-white hover:brightness-110 flex items-center gap-2">
                    <Plus size={16} /> Agregar crematorio
                </button>
            </div>

            {meta && total > 0 && (
                <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => setStatus('')}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold border ${!status ? 'border-primary text-white bg-primary/15' : 'border-white/10 text-white/60 hover:text-white'}`}>
                        Todos · {total}
                    </button>
                    {meta.statuses.filter(s => meta.by_status[s.key]).map(s => (
                        <button key={s.key} type="button" onClick={() => setStatus(status === s.key ? '' : s.key)}
                            className={`px-3 py-1.5 rounded-full text-xs font-bold border ${status === s.key ? 'border-primary bg-primary/15 text-white' : `border-transparent ${STATUS_META[s.key].cls}`}`}>
                            {s.label} · {meta.by_status[s.key]}
                        </button>
                    ))}
                </div>
            )}

            <div className="flex flex-wrap gap-3 items-center">
                <div className="relative flex-1 min-w-[220px]">
                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30" />
                    <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar por nombre, comuna, web o Instagram"
                        className={`${filterCls} w-full pl-9`} />
                </div>
                <select value={region} onChange={e => setRegion(e.target.value)} className={filterCls} aria-label="Región">
                    <option value="">Todas las regiones</option>
                    {meta?.regions.map(r => <option key={r} value={r}>{r}{meta.by_region[r] ? ` (${meta.by_region[r]})` : ''}</option>)}
                </select>
                <select value={responsible} onChange={e => setResponsible(e.target.value)} className={filterCls} aria-label="Responsable">
                    <option value="">Todos los responsables</option>
                    {meta?.responsibles.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
            </div>

            <div className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden">
                {isLoading ? (
                    <div className="p-10 flex justify-center"><Loader2 className="animate-spin text-primary" /></div>
                ) : error ? (
                    <p className="p-6 text-red-300 text-sm">{(error as Error).message}</p>
                ) : !data?.length ? (
                    <div className="p-10 text-center">
                        <p className="text-white/60 text-sm">{filtered ? 'No hay crematorios con estos filtros.' : 'Aún no agregas crematorios al estudio.'}</p>
                        {!filtered && (
                            <button type="button" onClick={() => setCreating(true)} className="mt-3 text-primary text-sm font-bold hover:underline">
                                Agregar el primero
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[960px]">
                            <thead>
                                <tr className="border-b border-white/10">
                                    <th className={thCls}>Crematorio</th>
                                    <th className={thCls}>Potencial</th>
                                    <th className={thCls}>Actividad</th>
                                    <th className={thCls}>Google</th>
                                    <th className={thCls}>Estado</th>
                                    <th className={thCls}>Próxima acción</th>
                                    <th className={thCls}>Archivos</th>
                                    <th className={thCls} />
                                </tr>
                            </thead>
                            <tbody>
                                {data.map(c => {
                                    const overdue = c.next_action_on && c.next_action_on <= today;
                                    return (
                                        <tr key={c.id} className="border-b border-white/5 last:border-0 hover:bg-white/[0.03]">
                                            <td className={tdCls}>
                                                <Link href={`/dashboard/estudio-mercado/${c.id}`} className="font-bold text-white hover:text-primary">{c.name}</Link>
                                                <span className="block text-[11px] text-white/40">
                                                    {[c.commune, c.region].filter(Boolean).join(', ') || 'Sin ubicación'}
                                                    {c.responsible && <> · {c.responsible}</>}
                                                </span>
                                            </td>
                                            <td className={tdCls}>
                                                <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-xs font-black ${SCORE_TONE[c.score.tone]}`} title={c.score.label}>
                                                    {c.score.score}
                                                </span>
                                                <span className="block text-[11px] text-white/40 mt-1">{c.score.label}</span>
                                            </td>
                                            <td className={tdCls}>
                                                <div className="flex flex-col gap-1">
                                                    {c.activity.filter(a => a.state !== 'unknown').length === 0 ? (
                                                        <span className="text-xs text-white/35">Sin revisar</span>
                                                    ) : c.activity.filter(a => a.state !== 'unknown').map(a => (
                                                        <span key={a.channel} className="flex items-center gap-1.5 text-xs" title={`${a.label}: último ${a.channel === 'website' ? 'cambio' : 'post'} ${fmtDate(a.last_activity_on)}`}>
                                                            <span className={`w-2 h-2 rounded-full ${ACTIVITY_META[a.state].dot}`} />
                                                            <span className="text-white/70">{a.label}</span>
                                                            <span className={ACTIVITY_META[a.state].text}>{daysText(a.days_since)}</span>
                                                        </span>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className={tdCls}>
                                                {c.google_rating !== null || c.google_reviews !== null ? (
                                                    <>
                                                        <span className="inline-flex items-center gap-1 font-bold text-white">
                                                            <Star size={13} className="text-amber-300 fill-amber-300" /> {c.google_rating?.toFixed(1) ?? '—'}
                                                        </span>
                                                        <span className="block text-[11px] text-white/40">{c.google_reviews ?? '—'} reseñas · {fmtDate(c.google_measured_on)}</span>
                                                    </>
                                                ) : <span className="text-xs text-white/35">Sin medir</span>}
                                            </td>
                                            <td className={tdCls}>
                                                <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${STATUS_META[c.status as MarketStatus]?.cls ?? ''}`}>
                                                    {STATUS_META[c.status as MarketStatus]?.label ?? c.status}
                                                </span>
                                            </td>
                                            <td className={tdCls}>
                                                {c.next_action ? (
                                                    <>
                                                        <span className="block text-xs text-white/80 max-w-[180px]">{c.next_action}</span>
                                                        {c.next_action_on && (
                                                            <span className={`inline-flex items-center gap-1 text-[11px] mt-0.5 ${overdue ? 'text-amber-300 font-bold' : 'text-white/40'}`}>
                                                                <CalendarClock size={11} /> {fmtDate(c.next_action_on)}{overdue ? ' · pendiente' : ''}
                                                            </span>
                                                        )}
                                                    </>
                                                ) : <span className="text-xs text-white/30">—</span>}
                                            </td>
                                            <td className={tdCls}>
                                                {c.images_count || c.has_improvements ? (
                                                    <button type="button" onClick={() => setFilesOf(c)} title="Ver imágenes y peso"
                                                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/5 text-xs whitespace-nowrap text-white/75 hover:bg-white/10 hover:text-white">
                                                        <Images size={13} /> {c.images_count}
                                                        {c.has_improvements && <FileText size={12} className="text-white/45" />}
                                                        <span className="text-white/45">· {fmtBytes(c.storage_bytes)}</span>
                                                    </button>
                                                ) : <span className="text-xs text-white/30">—</span>}
                                            </td>
                                            <td className={`${tdCls} text-right whitespace-nowrap`}>
                                                <button type="button" onClick={() => setDeleting(c)} title="Eliminar" aria-label={`Eliminar ${c.name}`}
                                                    className="inline-flex p-2 mr-1.5 rounded-lg text-white/40 hover:bg-red-500/10 hover:text-red-300"><Trash2 size={15} /></button>
                                                <Link href={`/dashboard/estudio-mercado/${c.id}`} title="Abrir ficha"
                                                    className="inline-flex p-2 rounded-lg bg-white/5 text-white/60 hover:bg-white/10 hover:text-white"><ArrowUpRight size={15} /></Link>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {meta && (
                <p className="text-[11px] text-white/35">
                    Actividad: <span className="text-emerald-300">activo</span> = publicó hace {meta.thresholds.active_days} días o menos ·{' '}
                    <span className="text-amber-300">poco activo</span> = hasta {meta.thresholds.slow_days} días ·{' '}
                    <span className="text-red-300">inactivo</span> = más de {meta.thresholds.slow_days} días.
                </p>
            )}

            {creating && <NewCrematoryModal meta={meta} onClose={() => setCreating(false)} />}
            {filesOf && <FilesModal row={filesOf} meta={meta} onClose={() => setFilesOf(null)} />}
            {deleting && <DeleteModal row={deleting} onClose={() => setDeleting(null)} />}
        </div>
    );
}
