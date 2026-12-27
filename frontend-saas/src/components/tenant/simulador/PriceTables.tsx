"use client";

/** Tabla de precios actual y la que se prueba, por plan y rango de peso. */
import React from 'react';
import { dec, type PriceTable, type SimTables } from '@/lib/tenant/priceSimulator';
import { cellChange, cellText, sameTiers } from '@/lib/tenant/simulatorTables';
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

export default function PriceTables({ tables, options, busy, onCurrent }: {
    tables: SimTables; options: { value: string; name: string }[]; busy: boolean; onCurrent: (value: string) => void;
}) {
    const { current, next } = tables;
    const list = options.some(o => o.value === current.value) ? options : [{ value: current.value, name: current.name }, ...options];
    return (
        <>
            {tables.late && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">Esta simulación se guardó sin sus tablas: abajo ves los precios de hoy. Pulsa «Guardar cambios» para conservarlos.</p>}
            <Grid title="Precios actuales" table={current}>
                <label className={`flex items-center gap-2 text-xs font-bold ${muted}`}>Tabla actual
                    <select value={current.value} disabled={busy} onChange={e => onCurrent(e.target.value)} className={`${inputCls} !w-auto`}>
                        {list.map(o => <option key={o.value} value={o.value}>{o.name}</option>)}
                    </select>
                </label>
            </Grid>
            <Grid title="Precios simulados" table={next} change={(id, i) => cellChange(tables, id, i)}>
                {!sameTiers(current, next) && <p className={`max-w-sm text-xs ${muted}`}>Los rangos de peso son distintos: no se puede calcular el cambio celda por celda.</p>}
            </Grid>
        </>
    );
}
