"use client";

import React, { useState } from 'react';
import { clp, monthName, monthShort, type SeriesMonth } from '@/lib/admin/expenses';

// Par validado para daltonismo y contraste sobre el fondo oscuro del panel.
const INCOME = '#3987e5';
const EXPENSE = '#d95926';

/** Ingresos y gastos pagados de 12 meses, un solo eje. Clic en un mes = verlo. */
export default function IncomeExpenseChart({ series, selected, onSelect }: {
    series: SeriesMonth[]; selected: string; onSelect: (month: string) => void;
}) {
    const [hover, setHover] = useState<string | null>(null);
    const max = Math.max(1, ...series.flatMap(m => [m.paid, m.income]));
    const shown = series.find(m => m.month === (hover ?? selected)) ?? series[series.length - 1];

    return (
        <div>
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <h2 className="text-white font-bold">Últimos 12 meses</h2>
                <div className="flex gap-4 text-xs text-white/60">
                    <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: INCOME }} /> Ingresos</span>
                    <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: EXPENSE }} /> Gastos pagados</span>
                </div>
            </div>
            <p className="mt-2 text-xs text-white/60 tabular-nums min-h-4" aria-live="polite">
                <strong className="text-white capitalize">{monthName(shown.month)}</strong>: ingresos {clp(shown.income)} · gastos {clp(shown.paid)} · resultado {clp(shown.income - shown.paid)}
            </p>
            <div className="mt-3 flex h-44" onMouseLeave={() => setHover(null)}>
                {series.map(m => (
                    <button key={m.month} type="button" onClick={() => onSelect(m.month)} onMouseEnter={() => setHover(m.month)}
                        onFocus={() => setHover(m.month)} onBlur={() => setHover(null)} aria-pressed={m.month === selected}
                        aria-label={`${monthName(m.month)}: ingresos ${clp(m.income)}, gastos ${clp(m.paid)}`}
                        className={`flex-1 min-w-0 flex flex-col rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-primary ${m.month === selected ? 'bg-white/10' : 'hover:bg-white/5'}`}>
                        <span className="flex-1 w-full flex items-end justify-center gap-0.5 px-0.5 pt-2 border-b border-white/15">
                            {[[m.income, INCOME], [m.paid, EXPENSE]].map(([v, color]) => (
                                <span key={color} className="w-full max-w-4 rounded-t" style={{ background: color as string, height: `${((v as number) / max) * 100}%`, minHeight: v ? 3 : 0 }} />
                            ))}
                        </span>
                        <span className="py-1.5 text-[9px] sm:text-[11px] leading-tight text-white/50">{monthShort(m.month).split(' ').map((t, i) => <span key={i} className="block sm:inline">{i ? ` ${t}` : t}</span>)}</span>
                    </button>
                ))}
            </div>
        </div>
    );
}
