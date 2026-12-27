"use client";

/** Lo vendido (o una tabla vigente), los planes nuevos y la comparación «Antes y ahora». */
import React from 'react';
import { clp, dec, pctChange, signedClp, type PriceTable, type SimConfig, type SimTables, type SoldTable } from '@/lib/tenant/priceSimulator';
import { cellChange, cellText, compareSold, sameTiers } from '@/lib/tenant/simulatorTables';
import { card, inputCls, muted, strong, th } from './ui';

function Grid({ title, table, change, children }: {
    title: string; table: PriceTable; change?: (planId: number | null, i: number) => number | null; children?: React.ReactNode;
}) {
    return (
        <div className={card}>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
                <div>
                    <p className={`font-black ${strong}`}>{title}</p>
                    <p className={`text-xs ${muted}`}>Tabla {table.name} · precios al {new Date(table.at).toLocaleDateString('es-CL')}</p>
                </div>
                {children}
            </div>
            <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                    <thead><tr className="border-b border-slate-200 dark:border-white/10">
                        <th className={`${th} text-left`}>Plan</th>
                        {table.tiers.map(t => <th key={t.id} className={`${th} text-right`}>{t.label || t.range}{t.label && <span className="block font-semibold normal-case">{t.range}</span>}</th>)}
                    </tr></thead>
                    <tbody>{table.rows.map((r, n) => (
                        <tr key={r.plan_id ?? `new-${n}`} className="border-b border-slate-100 last:border-0 dark:border-white/5">
                            <td className={`px-3 py-2.5 font-semibold ${strong}`}>{r.name}{r.group && <span className={`block text-xs font-normal ${muted}`}>{r.group}</span>}</td>
                            {r.cells.map((c, i) => {
                                const pct = change?.(r.plan_id, i) ?? null;
                                return (
                                    <td key={i} className="whitespace-nowrap px-3 py-2.5 text-right align-top tabular-nums">
                                        <span className={c.kind === 'none' ? `text-xs ${muted}` : `font-semibold ${strong}`}>{cellText(c)}</span>
                                        {c.kind === 'base' && <span className={`block text-[11px] ${muted}`}>precio base</span>}
                                        {pct !== null && Math.abs(pct) >= 0.05 && (
                                            <span className={`block text-[11px] font-bold ${pct > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>{pct > 0 ? '+' : ''}{dec(pct)} %</span>
                                        )}
                                    </td>
                                );
                            })}
                        </tr>
                    ))}</tbody>
                </table>
            </div>
        </div>
    );
}

const tone = (d: number) => (Math.abs(d) < 0.5 ? muted : d > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400');
const diffText = (from: number, to: number) => {
    const pct = pctChange(from, to);
    return Math.abs(to - from) < 0.5 ? 'Sin cambio' : `${signedClp(to - from)}${pct === null ? '' : ` (${pct > 0 ? '+' : ''}${dec(pct)} %)`}`;
};

function Sold({ table, period, children }: { table: SoldTable; period: string | null; children: React.ReactNode }) {
    return (
        <div className={card}>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
                <div>
                    <p className={`font-black ${strong}`}>Lo que vendiste</p>
                    <p className={`text-xs ${muted}`}>{period ? `${period} · ` : ''}planes al mes y precio promedio cobrado, con el recargo por peso</p>
                </div>
                {children}
            </div>
            <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                    <thead><tr className="border-b border-slate-200 dark:border-white/10">
                        <th className={`${th} text-left`}>Plan</th>
                        {table.ranges.map(r => <th key={r} className={`${th} text-right !normal-case`}>{r}</th>)}
                    </tr></thead>
                    <tbody>{table.rows.map((r, n) => (
                        <tr key={n} className="border-b border-slate-100 last:border-0 dark:border-white/5">
                            <td className={`px-3 py-2.5 font-semibold ${strong}`}>{r.name}{!r.active && <span className={`block text-xs font-normal ${muted}`}>inactivo hoy</span>}</td>
                            {r.cells.map((c, i) => (
                                <td key={i} className="whitespace-nowrap px-3 py-2.5 text-right align-top tabular-nums">
                                    {c ? <><span className={`font-semibold ${strong}`}>{clp(c.price)}</span><span className={`block text-[11px] ${muted}`}>{dec(c.units)} {c.units === 1 ? 'vendido' : 'vendidos'}</span></>
                                        : <span className={`text-xs ${muted}`}>Sin ventas</span>}
                                </td>
                            ))}
                        </tr>
                    ))}</tbody>
                </table>
            </div>
        </div>
    );
}

function BeforeAfter({ tables, config }: { tables: SimTables; config: SimConfig }) {
    const data = compareSold(tables, config);
    if (!data?.rows.length) return null;
    const num = 'whitespace-nowrap px-3 py-2.5 text-right align-top tabular-nums';
    return (
        <div className={card}>
            <div className="px-4 pt-4">
                <p className={`font-black ${strong}`}>Antes y ahora</p>
                <p className={`text-xs ${muted}`}>Cada plan y peso que vendiste, con el plan y precio que le toca en la tabla {tables.next.name}.</p>
            </div>
            <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                    <thead><tr className="border-b border-slate-200 dark:border-white/10">
                        <th className={`${th} text-left`}>Vendiste</th><th className={`${th} text-right`}>Al mes</th><th className={`${th} text-right`}>Cobraste</th>
                        <th className={`${th} text-left`}>Ahora sería</th><th className={`${th} text-right`}>Precio nuevo</th><th className={`${th} text-right`}>Diferencia</th>
                    </tr></thead>
                    <tbody>
                        {data.rows.map((r, n) => (
                            <tr key={n} className="border-b border-slate-100 dark:border-white/5">
                                <td className={`px-3 py-2.5 align-top font-semibold ${strong}`}>{r.from}<span className={`block text-xs font-normal ${muted}`}>{r.fromSize}</span></td>
                                <td className={num}>{dec(r.units)}</td>
                                <td className={num}>{clp(r.before)}</td>
                                <td className={`px-3 py-2.5 align-top font-semibold ${strong}`}>{r.to}<span className={`block text-xs font-normal ${muted}`}>{r.toSize}</span>
                                    {r.note && <span className="block text-xs font-semibold text-amber-700 dark:text-amber-300">{r.note}</span>}</td>
                                <td className={`${num} font-bold ${strong}`}>{r.after === null ? '—' : clp(r.after)}</td>
                                <td className={`${num} font-bold ${tone((r.after ?? r.before) - r.before)}`}>{r.after === null ? '—' : diffText(r.before, r.after)}</td>
                            </tr>
                        ))}
                        <tr className={`font-bold ${strong}`}>
                            <td className="px-3 py-2.5">Total ventas al mes</td><td className={num}>{dec(data.units)}</td><td className={num}>{clp(data.before)}</td>
                            <td /><td className={num}>{clp(data.after)}</td><td className={`${num} ${tone(data.after - data.before)}`}>{diffText(data.before, data.after)}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <p className={`px-4 pb-4 pt-2 text-xs ${muted}`}>Con las cantidades que vendiste, sin los cambios de cantidad o de plan ni los planes agregados a mano.</p>
        </div>
    );
}

export default function PriceTables({ tables, config, options, busy, onCurrent }: {
    tables: SimTables; config: SimConfig; options: { value: string; name: string }[]; busy: boolean; onCurrent: (value: string) => void;
}) {
    const { current, next } = tables;
    const list = options.some(o => o.value === current.value) ? options : [{ value: current.value, name: current.name }, ...options];
    const sold = tables.view === 'sold' ? tables.sold : null;
    const picker = (
        <label className={`flex items-center gap-2 text-xs font-bold ${muted}`}>Mostrar
            <select value={sold ? 'sold' : current.value} disabled={busy} onChange={e => onCurrent(e.target.value)} className={`${inputCls} !w-auto`}>
                {tables.sold && <option value="sold">Lo que vendiste</option>}
                {list.map(o => <option key={o.value} value={o.value}>Tabla {o.name}</option>)}
            </select>
        </label>
    );
    return (
        <>
            {tables.late && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">Esta simulación se guardó sin sus tablas: abajo ves los precios de hoy. Pulsa «Guardar cambios» para conservarlos.</p>}
            {sold ? <Sold table={sold} period={config.period}>{picker}</Sold> : <Grid title="Precios actuales" table={current}>{picker}</Grid>}
            <Grid title={config.target ? 'Planes nuevos' : 'Precios simulados'} table={next} change={(id, i) => cellChange(tables, id, i)}>
                {!sold && !sameTiers(current, next) && <p className={`max-w-sm text-xs ${muted}`}>Los rangos de peso son distintos: no se puede calcular el cambio celda por celda.</p>}
            </Grid>
            {sold && <BeforeAfter tables={tables} config={config} />}
        </>
    );
}
