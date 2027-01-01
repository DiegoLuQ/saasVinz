"use client";

import { mutedClass } from './ui';

/** Interruptor con título y explicación, usado en las tarjetas de la gestión familiar. */
export default function SwitchRow({ title, hint, checked, onChange, isDark }: {
    title: string; hint: string; checked: boolean; onChange: (on: boolean) => void; isDark: boolean;
}) {
    return (
        <label className={`mt-4 flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 cursor-pointer ${isDark ? 'border-white/10 bg-white/[0.03]' : 'border-slate-200 bg-slate-50'}`}>
            <span className="min-w-0">
                <span className={`block text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{title}</span>
                <span className={`block text-xs mt-0.5 ${mutedClass(isDark)}`}>{hint}</span>
            </span>
            <span className="relative shrink-0">
                <input
                    type="checkbox"
                    role="switch"
                    aria-checked={checked}
                    checked={checked}
                    onChange={(e) => onChange(e.target.checked)}
                    className="peer sr-only"
                />
                <span className={`block h-6 w-11 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400 ${checked ? 'bg-emerald-500' : isDark ? 'bg-white/15' : 'bg-slate-300'}`} />
                <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
            </span>
        </label>
    );
}
