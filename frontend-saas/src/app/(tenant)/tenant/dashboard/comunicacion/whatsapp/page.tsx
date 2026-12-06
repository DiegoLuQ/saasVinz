'use client';

/**
 * Operaciones → «WhatsApp familias»: qué familias aceptaron los avisos por WhatsApp con Moon,
 * cuáles no y por dónde llegaron. Característica de plan `operaciones:whatsapp_familias`
 * (ModuleRouteGuard muestra «no incluida en tu plan»); roles admin / recepción.
 * API GET /api/internal/operations/whatsapp-families (services/whatsapp_families.py).
 */
import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronLeft, ChevronRight, ExternalLink, Info, Loader2, MessageCircle, Search } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { formatPhone } from '@/lib/admin/whatsappEvo';
import {
    minutesText, pct, rangeFor, SOURCE_LABEL, STATE_HELP, STATE_LABEL, STATE_TONE,
    type ActivationSource, type FamilyState, type MoonTenantReport,
} from '@/lib/whatsappFamilies';

const box = 'rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm dark:border-white/10 dark:bg-white/[0.03] dark:shadow-none';
const RANGES = [7, 30, 90] as const;
const TABS: (FamilyState | 'all')[] = ['all', 'activated', 'clicked', 'pending', 'declined', 'expired', 'opted_out'];

function fmtDate(iso: string | null | undefined) {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function Tile({ value, label, sub, cls = '' }: { value: React.ReactNode; label: string; sub?: React.ReactNode; cls?: string }) {
    return (
        <div className="rounded-2xl border border-slate-200 dark:border-white/10 p-4">
            <div className={`text-2xl font-black tabular-nums ${cls}`}>{value}</div>
            <div className="text-xs font-semibold mt-1">{label}</div>
            {sub && <div className="text-[11px] text-muted-foreground mt-0.5">{sub}</div>}
        </div>
    );
}

function FunnelBar({ label, value, base, help }: { label: string; value: number; base: number; help?: string }) {
    const w = base ? Math.max(2, Math.round((value * 100) / base)) : 0;
    return (
        <div>
            <div className="flex items-baseline justify-between text-sm">
                <span className="font-semibold">{label}</span>
                <span className="tabular-nums"><b>{value}</b> <span className="text-muted-foreground text-xs">{base ? `${Math.round((value * 100) / base)} %` : ''}</span></span>
            </div>
            <div className="mt-1.5 h-2.5 rounded-full bg-slate-100 dark:bg-white/5 overflow-hidden">
                <div className="h-full rounded-full bg-emerald-500" style={{ width: `${w}%` }} />
            </div>
            {help && <div className="text-[11px] text-muted-foreground mt-1">{help}</div>}
        </div>
    );
}

export default function WhatsappFamiliesPage() {
    const [days, setDays] = useState<number>(30);
    const [tab, setTab] = useState<FamilyState | 'all'>('all');
    const [q, setQ] = useState('');
    const [page, setPage] = useState(1);
    const range = useMemo(() => rangeFor(days), [days]);

    const { data, isLoading, isFetching, error } = useQuery<MoonTenantReport>({
        queryKey: ['whatsapp-families', range.from, range.to, tab, q, page],
        queryFn: () => {
            const p = new URLSearchParams({ date_from: range.from, date_to: range.to, page: String(page), page_size: '25' });
            if (tab !== 'all') p.set('state', tab);
            if (q.trim()) p.set('q', q.trim());
            return apiRequest(`/api/internal/operations/whatsapp-families?${p}`);
        },
        placeholderData: keepPreviousData,
        staleTime: 30_000,
    });

    const f = data?.funnel;
    const maxSeries = Math.max(1, ...(data?.series || []).map(s => s.offered));
    const pages = data?.total_rows ? Math.ceil(data.total_rows / (data.page_size || 25)) : 1;

    return (
        <div className="max-w-6xl w-full mx-auto space-y-6 pb-20 px-3 sm:px-4 md:px-8 animate-fade-in">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-black tracking-tight flex items-center gap-2">
                        <MessageCircle className="text-emerald-500" /> WhatsApp familias
                    </h1>
                    <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
                        Quiénes aceptaron recibir los avisos de cada etapa por WhatsApp con Moon, quiénes no y por dónde llegaron.
                        Se cuenta cada registro web al que se le ofreció Moon, según la fecha del registro.
                    </p>
                </div>
                <div className="flex gap-1.5 shrink-0">
                    {RANGES.map(d => (
                        <button key={d} type="button" onClick={() => { setDays(d); setPage(1); }}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${days === d
                                ? 'bg-emerald-500 text-white border-emerald-500'
                                : 'border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5'}`}>
                            {d} días
                        </button>
                    ))}
                </div>
            </div>

            {isLoading && <div className="flex items-center gap-2 text-muted-foreground"><Loader2 size={16} className="animate-spin" /> Cargando…</div>}
            {error && <div className={`${box} text-rose-600`}>{(error as Error).message || 'No se pudo cargar'}</div>}

            {data && f && (
                <>
                    {!data.whatsapp_active && (
                        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] px-4 py-3 text-sm text-amber-800 dark:text-amber-200 flex gap-2">
                            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                            <span>
                                El WhatsApp automático no está activo ahora, así que a las familias nuevas no se les ofrece Moon.
                                Lo de abajo es lo que ya pasó. <Link href="/dashboard/configuracion/whatsapp" className="underline font-semibold">Ver estado</Link>
                            </span>
                        </div>
                    )}

                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                        <Tile value={f.offered} label="Se les ofreció Moon" sub="Registros web del período" />
                        <Tile value={pct(f.activation_pct)} label="Activaron" sub={`${f.activated} familias`} cls="text-emerald-600 dark:text-emerald-400" />
                        <Tile value={pct(f.decline_pct)} label="No, gracias" sub={`${f.declined} familias`} />
                        <Tile value={pct(f.read_pct)} label="Leen los avisos" sub={`${f.read} de ${f.received} que recibieron`} />
                        <Tile value={f.opted_out} label="Se dieron de baja" sub={f.opted_out ? `${pct(f.opt_out_pct)} de los que activaron` : 'Escribieron BAJA'} />
                        <Tile value={minutesText(f.median_minutes_to_activate)} label="Tiempo típico" sub="Del registro a escribir a Moon" />
                    </div>

                    <div className="grid lg:grid-cols-5 gap-4">
                        <div className={`${box} lg:col-span-3 space-y-4`}>
                            <h2 className="font-bold">Del formulario a los avisos</h2>
                            <FunnelBar label="Se les ofreció Moon" value={f.offered} base={f.offered} />
                            <FunnelBar label="Tocaron «Activar los avisos»" value={f.clicked} base={f.offered}
                                help="Botón de la pantalla final, el QR o el botón del correo. Incluye a quienes activaron." />
                            <FunnelBar label="Escribieron su código a Moon" value={f.activated} base={f.offered} />
                            <FunnelBar label="Recibieron al menos un aviso" value={f.received} base={f.offered} />
                            <FunnelBar label="Leyeron al menos un aviso" value={f.read} base={f.offered} />
                        </div>
                        <div className={`${box} lg:col-span-2 space-y-3`}>
                            <h2 className="font-bold">Por dónde activaron</h2>
                            {(['screen', 'qr', 'email', 'none'] as ActivationSource[]).map(s => (
                                <div key={s} className="flex items-center justify-between text-sm py-1 border-b border-slate-100 dark:border-white/5 last:border-0">
                                    <span>{SOURCE_LABEL[s]}</span>
                                    <b className="tabular-nums">{f.activation_sources[s] || 0}</b>
                                </div>
                            ))}
                            <p className="text-[11px] text-muted-foreground">
                                «Sin clic registrado» = escribió sin pasar por un botón contado (por ejemplo copió el mensaje o escaneó el QR antes de esta medición).
                            </p>
                            {data.not_offered_orders > 0 && (
                                <div className="rounded-xl bg-slate-50 dark:bg-white/[0.04] px-3 py-2.5 text-xs flex gap-2">
                                    <Info size={14} className="shrink-0 mt-0.5 text-sky-500" />
                                    <span><b>{data.not_offered_orders}</b> órdenes del período no pasaron por el formulario web (se crearon en el panel): a esas familias nunca se les ofreció Moon.</span>
                                </div>
                            )}
                        </div>
                    </div>

                    {data.series.length > 1 && (
                        <div className={box}>
                            <div className="flex items-center justify-between mb-3">
                                <h2 className="font-bold">{data.series[0]?.label_week ? 'Por semana' : 'Por día'}</h2>
                                <div className="flex gap-3 text-[11px] text-muted-foreground">
                                    <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-slate-300 dark:bg-white/20" /> Ofrecidos</span>
                                    <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Activaron</span>
                                </div>
                            </div>
                            <div className="flex items-end gap-[3px] h-28">
                                {data.series.map(s => (
                                    <div key={s.date} className="flex-1 h-full flex flex-col justify-end relative group" title={`${s.date}: ${s.offered} ofrecidos · ${s.activated} activaron`}>
                                        <div className="w-full rounded-t bg-slate-200 dark:bg-white/10 relative" style={{ height: `${(s.offered / maxSeries) * 100}%` }}>
                                            <div className="absolute bottom-0 inset-x-0 rounded-t bg-emerald-500" style={{ height: s.offered ? `${(s.activated / s.offered) * 100}%` : 0 }} />
                                        </div>
                                    </div>
                                ))}
                            </div>
                            <div className="flex justify-between text-[10px] text-muted-foreground mt-1">
                                <span>{data.series[0]?.date}</span><span>{data.series[data.series.length - 1]?.date}</span>
                            </div>
                        </div>
                    )}

                    <div className={`${box} space-y-4`}>
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                            <div className="flex flex-wrap gap-1.5">
                                {TABS.map(t => {
                                    const n = t === 'all' ? f.offered : data.counts[t] || 0;
                                    return (
                                        <button key={t} type="button" onClick={() => { setTab(t); setPage(1); }}
                                            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${tab === t
                                                ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                                                : 'border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5'}`}>
                                            {t === 'all' ? 'Todas' : STATE_LABEL[t]} <span className="opacity-60">{n}</span>
                                        </button>
                                    );
                                })}
                            </div>
                            <label className="relative">
                                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                                <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder="Mascota, familia, teléfono…"
                                    className="pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-white/10 bg-transparent text-sm w-full md:w-64 outline-none focus:border-emerald-500" />
                            </label>
                        </div>
                        {tab !== 'all' && <p className="text-xs text-muted-foreground">{STATE_HELP[tab]}</p>}

                        <div className={`overflow-x-auto ${isFetching ? 'opacity-60' : ''}`}>
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b border-slate-100 dark:border-white/5">
                                        <th className="py-2 pr-3">Mascota / familia</th>
                                        <th className="py-2 pr-3">Registro</th>
                                        <th className="py-2 pr-3">Estado</th>
                                        <th className="py-2 pr-3">Origen</th>
                                        <th className="py-2 pr-3">Avisos</th>
                                        <th className="py-2">Orden</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {(data.rows || []).map(r => (
                                        <tr key={r.submission_id} className="border-b border-slate-100 dark:border-white/5 last:border-0 align-top">
                                            <td className="py-2.5 pr-3">
                                                <div className="font-semibold">{r.pet_name || '—'}</div>
                                                <div className="text-xs text-muted-foreground">{r.owner_name || '—'}{r.phone ? ` · ${formatPhone(r.phone)}` : ''}</div>
                                            </td>
                                            <td className="py-2.5 pr-3 text-xs whitespace-nowrap">{fmtDate(r.created_at)}</td>
                                            <td className="py-2.5 pr-3">
                                                <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${STATE_TONE[r.state]}`}>{STATE_LABEL[r.state]}</span>
                                                {r.activated_at && <div className="text-[11px] text-muted-foreground mt-0.5">{fmtDate(r.activated_at)}{r.minutes_to_activate !== null ? ` · a los ${minutesText(r.minutes_to_activate)}` : ''}</div>}
                                                {r.welcome_error && <div className="text-[11px] text-amber-600 mt-0.5">Bienvenida no enviada</div>}
                                            </td>
                                            <td className="py-2.5 pr-3 text-xs">{r.source ? SOURCE_LABEL[r.source] : (Object.keys(r.clicks).length ? Object.keys(r.clicks).map(k => SOURCE_LABEL[k as ActivationSource]).join(', ') : '—')}</td>
                                            <td className="py-2.5 pr-3 text-xs tabular-nums whitespace-nowrap">
                                                {r.notices.sent ? <>{r.notices.sent} enviados · {r.notices.read} leídos{r.notices.failed ? <span className="text-rose-500"> · {r.notices.failed} fallaron</span> : null}</> : '—'}
                                            </td>
                                            <td className="py-2.5 text-xs whitespace-nowrap">
                                                {r.order
                                                    ? <Link href={`/dashboard/recepcion-pedidos?orden=${r.order.id}`} className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline">OC {r.order.number ?? r.order.id} <ExternalLink size={11} /></Link>
                                                    : <span className="text-muted-foreground">Sin orden</span>}
                                            </td>
                                        </tr>
                                    ))}
                                    {(data.rows || []).length === 0 && (
                                        <tr><td colSpan={6} className="py-8 text-center text-muted-foreground text-sm">No hay familias en este grupo para el período.</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>

                        {pages > 1 && (
                            <div className="flex items-center justify-end gap-2 text-sm">
                                <button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 disabled:opacity-40"><ChevronLeft size={15} /></button>
                                <span className="tabular-nums text-xs">{page} / {pages}</span>
                                <button type="button" disabled={page >= pages} onClick={() => setPage(p => p + 1)} className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 disabled:opacity-40"><ChevronRight size={15} /></button>
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
