"use client";

/** «Familia [Gómez]»: nombre público de la familia. Se escribe solo el apellido. */
import { useId, type ReactNode } from 'react';

export const MAX_FAMILY_NAME = 40; // igual que memorial_contracts.MAX_FAMILY_NAME

export default function FamilyNameField({ value, onChange, hint, disabled, isDark, en, children }: {
    value: string; onChange: (v: string) => void; hint: string; disabled?: boolean; isDark?: boolean; en?: boolean; children?: ReactNode;
}) {
    const id = useId();
    return (
        <div>
            <label htmlFor={id} className={`block text-sm font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                {en ? 'Family name (optional)' : 'Nombre de la familia (opcional)'}
            </label>
            <div className="mt-1 flex flex-wrap items-center gap-2">
                <div className={`flex min-h-[44px] min-w-0 flex-1 basis-56 items-center rounded-xl border focus-within:border-amber-500 focus-within:ring-2 focus-within:ring-amber-500/20 ${disabled ? 'opacity-60' : ''} ${isDark ? 'border-slate-600 bg-slate-900 text-slate-100' : 'border-slate-300 bg-white text-slate-800'}`}>
                    <span aria-hidden className={`shrink-0 pl-3 text-base ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{en ? 'Family' : 'Familia'}</span>
                    <input id={id} value={value} disabled={disabled} maxLength={MAX_FAMILY_NAME} autoComplete="off" placeholder="Gómez & Pérez"
                        aria-describedby={`${id}-hint`} onChange={(e) => onChange(e.target.value)}
                        className="min-w-0 flex-1 bg-transparent px-2 py-2.5 text-base outline-none placeholder:text-slate-400" />
                </div>
                {children}
            </div>
            <p id={`${id}-hint`} className={`mt-1 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{hint}</p>
        </div>
    );
}
