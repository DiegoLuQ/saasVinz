"use client";

/** Resultado del simulador: hoy vs. simulado (totales, participación por plan, especie). */
import React, { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Info, Minus } from 'lucide-react';
import { clp, dec, pctChange, signedClp, type Pair, type SimResult } from '@/lib/tenant/priceSimulator';
import { card, muted, strong, th } from './ui';

// «Hoy» = gris de contexto; «Simulado» = azul (mismo tono que Indicadores).
const BASE_BAR = 'bg-slate-400 dark:bg-slate-500';
const SIM_BAR = 'bg-[#2a78d6] dark:bg-[#3987e5]';

function Delta({ from, to, money = true }: { from: number; to: number; money?: boolean }) {
    const d = to - from;
    const flat = Math.abs(d) < (money ? 0.5 : 0.05);
    const Icon = flat ? Minus : d > 0 ? ArrowUpRight : ArrowDownRight;
    const change = pctChange(from, to);
    return (
        <span className={`inline-flex items-center gap-1 whitespace-nowrap text-xs font-bold tabular-nums ${flat ? muted : d > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
            <Icon size={13} aria-hidden />
            {flat ? 'Sin cambio' : <>{money ? signedClp(d) : `${d > 0 ? '+' : ''}${dec(d)}`}{change !== null && ` (${change > 0 ? '+' : ''}${dec(change)} %)`}</>}
        </span>
    );
}

function Tile({ label, from, to, money = true }: { label: string; from: number; to: number; money?: boolean }) {
    const f = money ? clp : dec;
    return (
        <div className={`${card} p-4`}>
            <p className={`text-xs font-bold ${muted}`}>{label}</p>
            <p className={`mt-1 text-2xl font-black ${strong}`}>{f(to)}</p>
            <p className={`text-xs ${muted}`}>Hoy: {f(from)}</p>
            <div className="mt-1.5"><Delta from={from} to={to} money={money} /></div>
        </div>
    );
}

type Metric = 'pct_sales' | 'pct_units';

function ShareChart({ rows }: { rows: (Pair & { key: string; name: string; is_new?: boolean })[] }) {
    const [metric, setMetric] = useState<Metric>('pct_sales');
    const [hover, setHover] = useState<string | null>(null);
    const max = Math.max(1, ...rows.flatMap(r => [r.base[metric], r.sim[metric]]));
    return (
        <div className={`${card} p-4 sm:p-5`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className={`font-black ${strong}`}>Participación de cada plan en el mes</p>
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-white/10 dark:bg-white/5">
                    {([['pct_sales', '% de ventas'], ['pct_units', '% de planes']] as const).map(([k, l]) => (
                        <button key={k} onClick={() => setMetric(k)} aria-pressed={metric === k}
                            className={`rounded-md px-2.5 py-1 text-xs font-bold ${metric === k ? `bg-white shadow-sm dark:bg-slate-800 ${strong}` : muted}`}>{l}</button>
                    ))}
                </div>
            </div>
            <div className={`mt-2 flex gap-4 text-xs font-semibold ${muted}`}>
                <span className="flex items-center gap-1.5"><i className={`h-2.5 w-2.5 rounded-sm ${BASE_BAR}`} /> Hoy</span>
                <span className="flex items-center gap-1.5"><i className={`h-2.5 w-2.5 rounded-sm ${SIM_BAR}`} /> Simulado</span>
            </div>
            <ul className="mt-4 space-y-4">
                {rows.map(r => (
                    <li key={r.key} className="relative" tabIndex={0} onMouseEnter={() => setHover(r.key)} onMouseLeave={() => setHover(null)}
                        onFocus={() => setHover(r.key)} onBlur={() => setHover(null)}>
                        <p className={`text-sm font-semibold ${strong}`}>{r.name}{r.is_new && <span className={`ml-1.5 text-xs font-bold ${muted}`}>(nuevo)</span>}</p>
                        <div className="mt-1 space-y-[2px]">
                            {([['base', BASE_BAR], ['sim', SIM_BAR]] as const).map(([side, color]) => (
                                <div key={side} className="flex items-center gap-2">
                                    <div className="h-3 flex-1">
                                        <div className={`h-3 rounded-r-[4px] ${color}`} style={{ width: `${(r[side][metric] / max) * 100}%` }} />
                                    </div>
                                    <span className={`w-14 text-right text-xs font-bold tabular-nums ${side === 'sim' ? strong : muted}`}>{dec(r[side][metric])} %</span>
                                </div>
                            ))}
                        </div>
                        {hover === r.key && (
                            <div className="pointer-events-none absolute right-16 top-0 z-10 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white shadow-lg dark:bg-white dark:text-slate-900">
                                <p>Hoy: {dec(r.base.units)} planes · {clp(r.base.sales)}</p>
                                <p>Simulado: {dec(r.sim.units)} planes · {clp(r.sim.sales)}</p>
                            </div>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    );
}

function PairTable({ title, head, rows, note }: { title: string; head: string; rows: (Pair & { label: string })[]; note?: string }) {
    const td = 'py-2.5 px-3 text-right tabular-nums whitespace-nowrap';
    return (
        <div className={`${card} overflow-x-auto`}>
            <p className={`px-4 pt-4 font-black ${strong}`}>{title}</p>
            <table className="mt-2 w-full min-w-[560px] text-sm">
                <thead>
                    <tr className="border-b border-slate-200 dark:border-white/10">
                        <th className={`${th} text-left`}>{head}</th><th className={`${th} text-right`}>Planes hoy → sim.</th>
                        <th className={`${th} text-right`}>Ventas hoy</th><th className={`${th} text-right`}>Ventas sim.</th><th className={`${th} text-right`}>Diferencia</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(s => (
                        <tr key={s.label} className="border-b border-slate-100 last:border-0 dark:border-white/5">
                            <td className={`py-2.5 px-3 font-semibold ${strong}`}>{s.label}</td>
                            <td className={td}>{dec(s.base.units)} → {dec(s.sim.units)}</td>
                            <td className={td}>{clp(s.base.sales)}</td><td className={`${td} font-bold ${strong}`}>{clp(s.sim.sales)}</td>
                            <td className={td}><Delta from={s.base.sales} to={s.sim.sales} /></td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {note && <p className={`px-4 py-3 text-xs ${muted}`}>{note}</p>}
        </div>
    );
}

export default function SimulationResults({ result }: { result: SimResult }) {
    const { base, sim } = result.totals;
    const be = result.breakeven;
    const td = 'py-2.5 px-3 text-right tabular-nums whitespace-nowrap';
    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Tile label="Ventas de planes al mes" from={base.sales} to={sim.sales} />
                {base.margin !== null && sim.margin !== null
                    ? <Tile label="Ganancia al mes" from={base.margin} to={sim.margin} />
                    : (
                        <div className={`${card} p-4`}>
                            <p className={`text-xs font-bold ${muted}`}>Ganancia al mes</p>
                            <p className={`mt-1 text-sm font-bold ${strong}`}>Falta el costo</p>
                            <p className={`text-xs ${muted}`}>Escribe el costo de: {result.missing_cost.slice(0, 4).join(', ')}{result.missing_cost.length > 4 && ` y ${result.missing_cost.length - 4} más`}.</p>
                        </div>
                    )}
                <Tile label="Precio promedio por plan" from={base.avg_price} to={sim.avg_price} />
                <Tile label="Planes al mes" from={base.units} to={sim.units} money={false} />
            </div>

            {be && (
                <div className="flex gap-3 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-100">
                    <Info size={18} className="mt-0.5 shrink-0" />
                    <p>
                        <strong>Punto de equilibrio:</strong> con estos precios necesitas <strong>{dec(be.units)} planes al mes</strong> para {be.metric === 'margin' ? 'ganar' : 'vender'} lo mismo que hoy.{' '}
                        {be.loss_pct >= 0.05
                            ? <>Simulaste {dec(be.simulated_units)}: podrías perder hasta un <strong>{dec(be.loss_pct)} %</strong> sin quedar peor.</>
                            : be.loss_pct <= -0.05
                                ? <>Simulaste {dec(be.simulated_units)}: tendrías que vender un <strong>{dec(-be.loss_pct)} %</strong> más.</>
                                : <>Es justo lo que simulaste.</>}
                    </p>
                </div>
            )}

            <ShareChart rows={result.plans} />

            <div className={`${card} overflow-x-auto`}>
                <table className="w-full min-w-[820px] text-sm">
                    <thead>
                        <tr className="border-b border-slate-200 dark:border-white/10">
                            <th className={`${th} text-left`}>Plan</th>
                            <th className={`${th} text-right`}>Planes hoy → sim.</th><th className={`${th} text-right`}>Precio hoy → sim.</th>
                            <th className={`${th} text-right`}>Ventas hoy</th><th className={`${th} text-right`}>Ventas sim.</th>
                            <th className={`${th} text-right`}>% ventas hoy → sim.</th><th className={`${th} text-right`}>Diferencia</th>
                        </tr>
                    </thead>
                    <tbody>
                        {result.plans.map(p => (
                            <tr key={p.key} className="border-b border-slate-100 dark:border-white/5">
                                <td className={`py-2.5 px-3 font-semibold ${strong}`}>{p.name}{p.is_new && <span className={`ml-1.5 text-xs ${muted}`}>(nuevo)</span>}</td>
                                <td className={td}>{dec(p.base.units)} → {dec(p.sim.units)}</td>
                                <td className={td}>{p.is_new ? '—' : clp(p.base.avg_price)} → {clp(p.sim.avg_price)}</td>
                                <td className={td}>{clp(p.base.sales)}</td>
                                <td className={`${td} font-bold ${strong}`}>{clp(p.sim.sales)}</td>
                                <td className={td}>{dec(p.base.pct_sales)} % → {dec(p.sim.pct_sales)} %</td>
                                <td className={td}><Delta from={p.base.sales} to={p.sim.sales} /></td>
                            </tr>
                        ))}
                        <tr className={`bg-slate-50 font-black dark:bg-white/5 ${strong}`}>
                            <td className="py-2.5 px-3">Total</td>
                            <td className={td}>{dec(base.units)} → {dec(sim.units)}</td>
                            <td className={td}>{clp(base.avg_price)} → {clp(sim.avg_price)}</td>
                            <td className={td}>{clp(base.sales)}</td><td className={td}>{clp(sim.sales)}</td><td className={td}>100 %</td>
                            <td className={td}><Delta from={base.sales} to={sim.sales} /></td>
                        </tr>
                    </tbody>
                </table>
            </div>

            {!!result.sizes?.length && <PairTable title="Por rango de peso" head="Rango" rows={result.sizes} />}
            <PairTable title="Por tipo de mascota" head="Mascota" rows={result.species}
                note="Cada plan mantiene su reparto actual de mascotas; un plan nuevo toma el del plan del que sale, o el general." />
        </div>
    );
}
