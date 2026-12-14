'use client';

/**
 * KPIs del catálogo → detalle del crematorio: órdenes por mes, por especie.
 * Backend: GET /api/internal/creator/catalog-funnel/tenant/{id}/monthly (services/tenant_monthly_orders.py).
 *
 * Gráfico de columnas apiladas (órdenes no canceladas creadas cada mes, partidas por especie),
 * reparto por especie del periodo y tabla por mes (órdenes frente al límite del plan de ese mes).
 * Colores: paleta categórica validada para el fondo oscuro (skill dataviz); cada especie conserva
 * su color en todo el bloque (orden por total del periodo); de la 5.ª en adelante = «Otras», gris.
 */
import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Loader2, Table2 } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';

interface MonthRow {
    month: string; label: string; current: boolean;
    orders: number; delivered: number; cancelled: number; open: number;
    plan: string; limit: number | null; pct: number | null; over: boolean;
}
interface Data {
    months: MonthRow[];
    total: number; average: number; best: string | null; history_since: string | null;
    species: { label: string; count: number }[];
    by_month: Record<string, Record<string, number>>;
}

const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05']; // azul, naranja, aqua, amarillo (modo oscuro)
const OTHER = '#6b7280';
const OTHER_LABEL = 'Otras';
const MAX_SERIES = SERIES.length;
const SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const shortMonth = (key: string) => `${SHORT_MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(2, 4)}`;

function niceMax(v: number): number {
    if (v <= 4) return 4;
    const pow = 10 ** Math.floor(Math.log10(v));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => v / s <= 4) ?? pow * 10;
    return Math.ceil(v / step) * step;
}

export default function TenantMonthlySpecies({ tenantId }: { tenantId: string | number }) {
    const [months, setMonths] = useState(12);
    const [view, setView] = useState<'chart' | 'table'>('chart');
    const [hover, setHover] = useState<string | null>(null);

    const { data, isLoading, error } = useQuery<Data>({
        queryKey: ['admin', 'tenant-monthly', String(tenantId), months],
        queryFn: () => apiRequest(`/api/internal/creator/catalog-funnel/tenant/${tenantId}/monthly?months=${months}`),
    });

    // Especies con color propio (las 4 con más órdenes del periodo) + «Otras»
    const series = useMemo(() => {
        const list = data?.species ?? [];
        const named = list.slice(0, MAX_SERIES).map((s, i) => ({ label: s.label, color: SERIES[i], count: s.count }));
        const rest = list.slice(MAX_SERIES).reduce((a, s) => a + s.count, 0);
        return rest > 0 ? [...named, { label: OTHER_LABEL, color: OTHER, count: rest }] : named;
    }, [data]);

    const columns = useMemo(() => {
        if (!data) return [];
        const named = new Set(series.filter((s) => s.label !== OTHER_LABEL).map((s) => s.label));
        return [...data.months].reverse().map((m) => {
            const counts = data.by_month[m.month] ?? {};
            const parts = series.map((s) => ({
                ...s,
                value: s.label === OTHER_LABEL
                    ? Object.entries(counts).filter(([k]) => !named.has(k)).reduce((a, [, v]) => a + v, 0)
                    : counts[s.label] ?? 0,
            }));
            return { ...m, parts, total: parts.reduce((a, p) => a + p.value, 0) };
        });
    }, [data, series]);

    const top = niceMax(Math.max(0, ...columns.map((c) => c.total)));
    const grand = series.reduce((a, s) => a + s.count, 0);
    const busiest = columns.reduce<string | null>((best, c) => (c.total > 0 && (!best || c.total > (columns.find((x) => x.month === best)?.total ?? 0)) ? c.month : best), null);
    const hovered = columns.find((c) => c.month === hover);

    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h2 className="text-white font-bold flex items-center gap-2"><BarChart3 size={15} className="text-sky-400" /> Órdenes por mes y especie</h2>
                    <p className="text-[11px] text-white/40 mt-1">
                        Órdenes creadas cada mes (hora de Chile), sin las canceladas, según la especie de la mascota. No depende del rango de fechas de arriba.
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <div className="flex rounded-xl border border-white/15 p-0.5">
                        {[6, 12, 24].map((n) => (
                            <button key={n} type="button" onClick={() => setMonths(n)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${months === n ? 'bg-white/15 text-white' : 'text-white/50 hover:text-white'}`}>{n} meses</button>
                        ))}
                    </div>
                    <button type="button" onClick={() => setView(view === 'chart' ? 'table' : 'chart')}
                        className="flex items-center gap-1.5 rounded-xl border border-white/15 px-3 py-2 text-xs font-bold text-white/70 hover:bg-white/10">
                        {view === 'chart' ? <><Table2 size={13} /> Ver tabla</> : <><BarChart3 size={13} /> Ver gráfico</>}
                    </button>
                </div>
            </div>

            {isLoading ? (
                <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-white/40" /></div>
            ) : error || !data ? (
                <p className="text-sm text-rose-300">No se pudo cargar el historial por mes.</p>
            ) : view === 'table' ? (
                <MonthTable data={data} />
            ) : grand === 0 ? (
                <p className="py-10 text-center text-sm text-white/40">Sin órdenes en estos meses.</p>
            ) : (
                <div className="grid lg:grid-cols-[1fr_260px] gap-6">
                    <div className="min-w-0">
                        {/* Leyenda (la identidad nunca va solo por color: también en el tooltip y en el reparto) */}
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5 mb-3">
                            {series.map((s) => (
                                <span key={s.label} className="inline-flex items-center gap-1.5 text-xs text-white/70">
                                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />{s.label}
                                </span>
                            ))}
                        </div>
                        <div className="relative">
                            {/* Grilla y eje Y */}
                            <div className="absolute inset-0 bottom-6 pointer-events-none">
                                {[1, 0.75, 0.5, 0.25, 0].map((f) => (
                                    <div key={f} className="absolute left-0 right-0 border-t border-white/[0.07]" style={{ bottom: `${f * 100}%` }}>
                                        <span className="absolute -top-2 left-0 text-[10px] text-white/30 font-mono">{Math.round(top * f)}</span>
                                    </div>
                                ))}
                            </div>
                            <div className="relative h-56 pl-7 flex items-end gap-1 sm:gap-2" onMouseLeave={() => setHover(null)}>
                                {columns.map((c) => (
                                    <div key={c.month} className="relative flex-1 h-full flex flex-col items-center cursor-default outline-none"
                                        onMouseEnter={() => setHover(c.month)} onFocus={() => setHover(c.month)} onBlur={() => setHover(null)} tabIndex={0}
                                        aria-label={`${c.label}: ${c.total} órdenes`}>
                                        {/* Área de la barra = alto del gráfico menos la fila de meses (h-6), igual que la grilla */}
                                        <div className="relative flex-1 w-full flex items-end justify-center">
                                            <div className="relative w-full max-w-[38px] flex flex-col-reverse gap-[2px] transition-opacity"
                                                style={{ height: `${(c.total / top) * 100}%`, opacity: hover && hover !== c.month ? 0.45 : 1 }}>
                                                {(c.month === busiest || c.current) && c.total > 0 && (
                                                    <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-[10px] font-bold text-white/70 font-mono">{c.total}</span>
                                                )}
                                                {c.parts.filter((p) => p.value > 0).map((p, i, arr) => (
                                                    <div key={p.label} style={{ flexGrow: p.value, flexBasis: 0, background: p.color, minHeight: 2 }}
                                                        className={i === arr.length - 1 ? 'rounded-t' : ''} />
                                                ))}
                                            </div>
                                        </div>
                                        <div className="h-6 flex items-end">
                                            <span className={`text-[10px] whitespace-nowrap ${c.current ? 'text-primary font-bold' : 'text-white/40'}`}>{shortMonth(c.month)}</span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                            {hovered && (
                                <div className="pointer-events-none absolute top-0 right-0 z-10 min-w-[180px] rounded-xl border border-white/15 bg-[#0b1626] px-3 py-2 shadow-xl">
                                    <p className="text-xs font-bold text-white">{hovered.label}</p>
                                    <p className="text-[11px] text-white/50 mb-1.5">{hovered.total} órdenes · {hovered.delivered} entregadas</p>
                                    {hovered.parts.filter((p) => p.value > 0).map((p) => (
                                        <div key={p.label} className="flex items-center justify-between gap-4 text-[11px] text-white/80">
                                            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: p.color }} />{p.label}</span>
                                            <span className="font-mono">{p.value}</span>
                                        </div>
                                    ))}
                                    {hovered.total === 0 && <p className="text-[11px] text-white/40">Sin órdenes</p>}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Reparto por especie en el periodo */}
                    <div>
                        <p className="text-[10px] uppercase tracking-widest font-bold text-white/40 mb-2">Especies · {months} meses</p>
                        <div className="space-y-2.5">
                            {data.species.slice(0, 8).map((s) => {
                                const color = series.find((x) => x.label === s.label)?.color ?? OTHER;
                                const pct = grand ? (s.count / grand) * 100 : 0;
                                return (
                                    <div key={s.label}>
                                        <div className="flex items-center justify-between text-xs">
                                            <span className="text-white/80 truncate">{s.label}</span>
                                            <span className="text-white/50 font-mono shrink-0">{s.count} <span className="text-white/30">· {pct.toFixed(0)}%</span></span>
                                        </div>
                                        <div className="mt-1 h-1.5 rounded-full bg-white/5 overflow-hidden">
                                            <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
                                        </div>
                                    </div>
                                );
                            })}
                            {data.species.length > 8 && (
                                <p className="text-[11px] text-white/40">+{data.species.length - 8} especies más (dentro de «Otras»)</p>
                            )}
                        </div>
                        <div className="mt-4 grid grid-cols-2 gap-2 text-center">
                            <div className="rounded-xl bg-white/5 p-2"><div className="text-[10px] uppercase font-bold text-white/30">Total</div><div className="text-lg font-black text-white">{grand}</div></div>
                            <div className="rounded-xl bg-white/5 p-2"><div className="text-[10px] uppercase font-bold text-white/30">Promedio / mes</div><div className="text-lg font-black text-white">{(grand / Math.max(columns.length, 1)).toFixed(1)}</div></div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

function MonthTable({ data }: { data: Data }) {
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-sm">
                <thead>
                    <tr className="text-[10px] uppercase tracking-widest text-white/30 text-left">
                        <th className="px-3 py-2 font-bold">Mes</th>
                        <th className="px-3 py-2 font-bold">Plan</th>
                        <th className="px-3 py-2 font-bold text-right" title="Todas las creadas, como las cuenta el límite del plan (canceladas incluidas)">Órdenes / límite</th>
                        <th className="px-3 py-2 font-bold text-right">Entregadas</th>
                        <th className="px-3 py-2 font-bold text-right">En curso</th>
                        <th className="px-3 py-2 font-bold text-right">Canceladas</th>
                        <th className="px-3 py-2 font-bold">Especies</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                    {data.months.map((m) => {
                        const species = Object.entries(data.by_month[m.month] ?? {}).sort((a, b) => b[1] - a[1]);
                        return (
                            <tr key={m.month} className={m.current ? 'bg-primary/[0.06]' : ''}>
                                <td className="px-3 py-2.5 whitespace-nowrap font-bold text-white">{m.label}{m.current && <span className="ml-2 text-[10px] uppercase text-primary">En curso</span>}</td>
                                <td className="px-3 py-2.5 text-white/60 whitespace-nowrap">{m.plan}</td>
                                <td className="px-3 py-2.5 text-right font-mono text-xs whitespace-nowrap">
                                    <span className={m.over ? 'text-rose-300 font-bold' : 'text-white'}>{m.orders}</span>
                                    <span className="text-white/30"> / {m.limit ?? '∞'}</span>
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono text-xs text-white/70">{m.delivered}</td>
                                <td className="px-3 py-2.5 text-right font-mono text-xs text-white/70">{m.open}</td>
                                <td className="px-3 py-2.5 text-right font-mono text-xs text-white/70">{m.cancelled}</td>
                                <td className="px-3 py-2.5 text-xs text-white/60">{species.length ? species.map(([k, v]) => `${k} ${v}`).join(' · ') : '—'}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            <p className="pt-3 text-[11px] text-white/30">
                «Órdenes / límite» cuenta todas las creadas en el mes (también las canceladas), igual que el límite del plan.
                El límite es el del plan que tenía al cerrar cada mes{data.history_since ? '' : ' (sin cambios de plan registrados: se usa el plan actual)'}.
            </p>
        </div>
    );
}
