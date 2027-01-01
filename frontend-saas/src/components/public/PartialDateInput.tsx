"use client";

import React, { useState } from 'react';
import { MIN_PET_YEAR, MONTHS_ES, PRECISION_LABELS, THIS_YEAR, partialPrecision, todayLocal, validYear, type DatePrecision } from '@/lib/petDates';

interface Props {
    /** «2015» · «2015-03» · «2015-03-12» · '' */
    value: string;
    onChange: (value: string) => void;
    /** Clases del campo (input-emotional + error). */
    className?: string;
    ariaLabel?: string;
    /** Colores de los botones: según el tema de la página (por defecto) o fijos. */
    tone?: 'auto' | 'light' | 'dark';
    en?: boolean;
}

const ON = { light: 'bg-slate-900 text-white border-slate-900', dark: 'bg-white text-slate-900 border-white',
    auto: 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white' };
const OFF = { light: 'bg-white/60 text-slate-600 border-slate-300 hover:border-slate-500', dark: 'bg-white/5 text-slate-300 border-white/25 hover:border-white/50',
    auto: 'bg-white/60 text-slate-600 border-slate-300 hover:border-slate-500 dark:bg-white/5 dark:text-slate-300 dark:border-white/15' };
const LABELS_EN: Record<DatePrecision, string> = { day: 'Full date', month: 'Month and year', year: 'Year only' };
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const MODES: DatePrecision[] = ['day', 'month', 'year'];

/**
 * Fecha del formulario de la familia: completa, mes y año o solo el año
 * (muchas familias no recuerdan el día). Se envía como texto parcial y el
 * backend guarda la precisión en la ficha (utils/partial_dates.py).
 */
export default function PartialDateInput({ value, onChange, className = '', ariaLabel, tone = 'auto', en = false }: Props) {
    const [mode, setMode] = useState<DatePrecision>(partialPrecision(value));
    const [year, setYear] = useState(value.slice(0, 4));
    const [month, setMonth] = useState(value.length >= 7 ? value.slice(5, 7) : '');
    // Si el valor cambia desde afuera (borrador recuperado), se sincroniza al renderizar
    const [prevValue, setPrevValue] = useState(value);
    if (value !== prevValue) {
        setPrevValue(value);
        if (value) {
            setMode(partialPrecision(value));
            setYear(value.slice(0, 4));
            if (value.length >= 7) setMonth(value.slice(5, 7));
        }
    }

    const emit = (m: DatePrecision, y: string, mo: string) => {
        if (m === 'year') onChange(validYear(y) ? y : '');
        else if (m === 'month') onChange(validYear(y) && mo ? `${y}-${mo}` : '');
    };
    const switchMode = (m: DatePrecision) => {
        setMode(m);
        if (m === 'day') onChange('');
        else emit(m, year, month);
    };
    const today = todayLocal();
    const partial = mode !== 'day' && year !== '' && !validYear(year);

    const yearInput = (
        <input type="text" inputMode="numeric" maxLength={4} placeholder={mode === 'month' ? (en ? 'Year' : 'Año') : (en ? `Year (e.g. ${THIS_YEAR - 8})` : `Año (ej: ${THIS_YEAR - 8})`)}
            aria-label={ariaLabel ? `${ariaLabel} (año)` : 'Año'} value={year}
            onChange={(e) => { const y = e.target.value.replace(/\D/g, '').slice(0, 4); setYear(y); emit(mode, y, month); }}
            className={className} />
    );

    return (
        <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={ariaLabel}>
                {MODES.map((m) => (
                    <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => switchMode(m)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${mode === m ? ON[tone] : OFF[tone]}`}>
                        {(en ? LABELS_EN : PRECISION_LABELS)[m]}
                    </button>
                ))}
            </div>
            {mode === 'day' ? (
                <input type="date" value={/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''} min={`${MIN_PET_YEAR}-01-01`} max={today}
                    aria-label={ariaLabel} onChange={(e) => onChange(e.target.value)} className={className} />
            ) : mode === 'month' ? (
                <div className="grid grid-cols-[1.3fr_1fr] gap-2">
                    <select value={month} aria-label={ariaLabel ? `${ariaLabel} (mes)` : 'Mes'}
                        onChange={(e) => { setMonth(e.target.value); emit('month', year, e.target.value); }}
                        className={className}>
                        <option value="">{en ? 'Month' : 'Mes'}</option>
                        {(en ? MONTHS_EN : MONTHS_ES).map((name, i) => (
                            <option key={name} value={String(i + 1).padStart(2, '0')}>{name[0].toUpperCase() + name.slice(1)}</option>
                        ))}
                    </select>
                    {yearInput}
                </div>
            ) : yearInput}
            {partial && <p className="text-xs text-amber-600">{en ? 'Write the 4-digit year.' : 'Escribe el año con 4 dígitos.'}</p>}
            {!partial && mode === 'month' && !!year !== !!month && (
                <p className="text-xs text-amber-600">{en ? 'Choose the month and write the year.' : 'Elige el mes y escribe el año.'}</p>
            )}
        </div>
    );
}
