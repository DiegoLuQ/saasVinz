"use client";

/**
 * Simular con otra tabla de precios: a qué plan pasa cada plan vendido y cómo se reparten los
 * rangos antiguos que abarcan varios rangos nuevos. Las ventas ya vienen convertidas del backend.
 */
import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { dec, toQty, type Baseline } from '@/lib/tenant/priceSimulator';
import { inputCls, muted, strong } from './ui';

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const NO_GROUP = 'Sin grupo';

/** Porcentaje que se aplica al salir del campo (cada cambio recalcula el mes en el servidor). */
function PctInput({ value, label, onCommit }: { value: number; label: string; onCommit: (v: number) => void }) {
    const [text, setText] = useState<string | null>(null);
    const commit = () => {
        if (text !== null && text.trim() !== '') onCommit(Math.min(100, toQty(text)));
        setText(null);
    };
    return (
        <input inputMode="decimal" aria-label={label} value={text ?? dec(value)} onBlur={commit}
            onChange={e => setText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 5))}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            className={`${inputCls} !w-20 !px-2 text-right tabular-nums`} />
    );
}

export default function TargetPanel({ data, onMap, onSplit }: {
    data: Baseline;
    onMap: (map: Record<string, number>) => void;
    onSplit: (key: string, pct: Record<string, number>) => void;
}) {
    const sold = data.sold ?? [];
    const splits = data.splits ?? [];
    const precision = data.precision;
    const current = Object.fromEntries(sold.filter(s => s.id && s.to).map(s => [String(s.id), s.to as number]));
    const groups = [...new Set(data.plans.map(p => p.group || NO_GROUP))];
    const label = (p: Baseline['plans'][number]) => `${p.name}${p.group ? ` · ${p.group}` : ''}`;

    /** Pasa cada plan vendido al del mismo nombre en ese grupo; los que no tienen par quedan igual. */
    const toGroup = (group: string) => {
        const next = { ...current };
        sold.forEach(s => {
            const base = norm(s.name.split(' · ')[0]);
            const match = data.plans.find(p => (p.group || NO_GROUP) === group && norm(p.name) === base);
            if (s.id && match) next[String(s.id)] = match.id;
        });
        onMap(next);
    };
    const boxCls = 'rounded-xl border border-slate-200 dark:border-white/10';
    const summary = `flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-bold ${strong}`;

    return (
        <div className="mt-4 space-y-3">
            {precision && (
                <p className={`text-xs ${muted}`}>
                    De {dec(data.units)} planes vendidos: <strong className={strong}>{dec(precision.exact)}</strong> pasaron directo a su rango nuevo
                    {precision.split > 0 && <>, <strong className={strong}>{dec(precision.split)}</strong> se repartieron entre varios</>}
                    {precision.unknown > 0 && <> y <strong className={strong}>{dec(precision.unknown)}</strong> no tienen un peso que calce (conservan su valor)</>}.
                    Los precios incluyen el recargo por peso, si lo hay.
                </p>
            )}

            {splits.length > 0 && (
                <details open className={`group ${boxCls}`}>
                    <summary className={summary}>Rangos que se dividen ({splits.length})<ChevronDown size={16} className="transition-transform group-open:rotate-180" /></summary>
                    <div className="space-y-3 border-t border-slate-200 px-4 py-3 dark:border-white/10">
                        <p className={`text-xs ${muted}`}>No sabemos los kilos exactos de estas mascotas. Las repartimos en partes iguales; corrige los porcentajes si conoces el reparto real.</p>
                        {splits.map(s => (
                            <div key={s.key} className="flex flex-wrap items-center gap-x-5 gap-y-2">
                                <p className={`min-w-[180px] text-sm font-semibold ${strong}`}>{s.from} <span className={`text-xs font-normal ${muted}`}>({dec(s.units)} al mes)</span></p>
                                {s.to.map(t => (
                                    <label key={t.tier_id} className={`flex items-center gap-2 text-xs font-semibold ${muted}`}>
                                        {t.label}
                                        <PctInput value={t.pct} label={`% de ${s.from} que pasa a ${t.label}`} onCommit={v => {
                                            // El resto se reparte entre los demás rangos en su misma proporción
                                            const others = s.to.filter(o => o.tier_id !== t.tier_id);
                                            const sum = others.reduce((a, o) => a + o.pct, 0);
                                            onSplit(s.key, Object.fromEntries([[String(t.tier_id), v],
                                                ...others.map(o => [String(o.tier_id), sum ? (o.pct / sum) * (100 - v) : (100 - v) / others.length])]));
                                        }} /> %
                                    </label>
                                ))}
                            </div>
                        ))}
                    </div>
                </details>
            )}

            {sold.length > 0 && (
                <details className={`group ${boxCls}`}>
                    <summary className={summary}>
                        <span>Qué plan reemplaza a cada uno <span className={`ml-1 text-xs font-normal ${muted}`}>{sold.filter(s => s.to && s.to !== s.id).length} cambian de plan</span></span>
                        <ChevronDown size={16} className="transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="space-y-2 border-t border-slate-200 px-4 py-3 dark:border-white/10">
                        {groups.length > 1 && (
                            <label className={`flex flex-wrap items-center gap-2 text-xs font-bold ${muted}`}>
                                Pasar todos, por nombre, al grupo
                                <select value="" onChange={e => e.target.value && toGroup(e.target.value)} className={`${inputCls} !w-auto`}>
                                    <option value="">Elegir grupo…</option>
                                    {groups.map(g => <option key={g} value={g}>{g}</option>)}
                                </select>
                            </label>
                        )}
                        {sold.map(s => (
                            <div key={s.id} className="grid items-center gap-1.5 sm:grid-cols-2 sm:gap-3">
                                <p className={`text-sm font-semibold ${strong}`}>{s.name} <span className={`text-xs font-normal ${muted}`}>({s.units} {s.units === 1 ? 'vendido' : 'vendidos'}{!s.active && ', inactivo'})</span></p>
                                {s.id === 0 ? <p className={`text-xs ${muted}`}>Plan eliminado: conserva su valor.</p> : (
                                    <select aria-label={`Plan que reemplaza a ${s.name}`} value={s.to ?? s.id} className={inputCls}
                                        onChange={e => onMap({ ...current, [String(s.id)]: Number(e.target.value) })}>
                                        {!data.plans.some(p => p.id === s.id) && <option value={s.id}>{s.name} (igual)</option>}
                                        {data.plans.map(p => <option key={p.id} value={p.id}>{label(p)}{p.id === s.id ? ' (igual)' : ''}</option>)}
                                    </select>
                                )}
                            </div>
                        ))}
                    </div>
                </details>
            )}
        </div>
    );
}
