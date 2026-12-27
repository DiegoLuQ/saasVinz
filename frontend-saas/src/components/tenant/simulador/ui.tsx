"use client";

import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { dec, pctChange, signedClp } from '@/lib/tenant/priceSimulator';
import React from 'react';
import { toMoney } from '@/lib/tenant/priceSimulator';

export const card = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/60';
export const inputCls = 'w-full rounded-xl border-2 border-slate-300 dark:border-white/15 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-[#2a78d6] [&>option]:bg-white [&>option]:text-slate-900 dark:[&>option]:bg-slate-900 dark:[&>option]:text-white';
export const primaryBtn = 'inline-flex items-center justify-center gap-2 rounded-xl bg-[#2a78d6] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#2369bd] disabled:opacity-50 disabled:cursor-not-allowed';
export const ghostBtn = 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/15 px-4 py-2.5 text-sm font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 disabled:opacity-50';
export const muted = 'text-slate-500 dark:text-slate-400';
export const strong = 'text-slate-900 dark:text-white';
export const th = `py-2 px-3 text-[11px] font-bold uppercase tracking-wide whitespace-nowrap ${muted}`;

/** Monto en pesos con separador de miles mientras se escribe. */
export function MoneyInput({ value, onChange, label, changed }: { value: number; onChange: (v: number) => void; label: string; changed?: boolean }) {
    return (
        <input inputMode="numeric" aria-label={label} value={value ? value.toLocaleString('es-CL') : ''} placeholder="0"
            onChange={e => onChange(toMoney(e.target.value))}
            className={`${inputCls} text-right tabular-nums ${changed ? '!border-[#2a78d6]' : ''}`} />
    );
}

/** Diferencia con hoy: flecha, monto y %. */
export function Delta({ from, to, money = true }: { from: number; to: number; money?: boolean }) {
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
