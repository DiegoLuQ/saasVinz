"use client";

import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, ChevronDown, Lock, Rocket, X } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { useCanOpen } from '@/hooks/useCanOpen';

export interface OnboardingStep {
    key: string;
    section?: string | null;
    title: string;
    description: string;
    href: string;
    done: boolean;
}

export interface OnboardingProgressData {
    show: boolean;
    steps: OnboardingStep[];
    done: number;
    total: number;
    missing_official_links?: string[];
}

interface SetupProgressBannerProps {
    data?: OnboardingProgressData;
    onNavigate: (href: string) => void;
}

/**
 * Cabecera «Puesta en marcha» del Centro de Configuración.
 * Reúne el progreso real de configuración inicial (datos, precios por peso,
 * enlaces oficiales, flujo, formulario, orden y equipo) con acceso directo.
 */
export function SetupProgressBanner({ data, onNavigate }: SetupProgressBannerProps) {
    const qc = useQueryClient();
    const [open, setOpen] = useState(true);
    const { canOpen, ready } = useCanOpen();

    const dismiss = useMutation({
        mutationFn: () => apiRequest('/api/internal/onboarding/dismiss', { method: 'POST' }),
        onSuccess: () => qc.setQueryData<OnboardingProgressData>(['onboarding-progress'], d => (d ? { ...d, show: false } : d)),
    });

    if (!data?.show || !ready) return null;

    const steps = data.steps.map(s => ({ ...s, locked: !canOpen(s.href) }));
    const available = steps.filter(s => !s.locked);
    const done = available.filter(s => s.done).length;
    if (available.length === 0 || done === available.length) return null;

    const pct = Math.round((done / available.length) * 100);
    const next = available.find(s => !s.done);

    return (
        <section
            className="rounded-3xl border border-sky-200 dark:border-sky-900/60 bg-white dark:bg-slate-900/80 shadow-xs overflow-hidden"
            aria-label="Puesta en marcha"
        >
            <div className="flex items-start gap-3 p-4 sm:p-5">
                <div className="w-10 h-10 rounded-2xl bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300 flex items-center justify-center shrink-0">
                    <Rocket size={18} />
                </div>
                <button
                    type="button"
                    onClick={() => setOpen(v => !v)}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                    aria-expanded={open}
                >
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                            Puesta en marcha
                        </h2>
                        <span className="text-xs font-bold text-sky-700 dark:text-sky-300">
                            {done} de {available.length} listos
                        </span>
                        <ChevronDown size={15} className={`text-slate-400 transition-transform ${open ? '' : '-rotate-90'}`} />
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {next ? `Siguiente paso: ${next.title}` : '¡Todo listo!'}
                    </p>
                    <div className="mt-2.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden max-w-md">
                        <div className="h-full bg-sky-500 transition-all duration-500" style={{ width: `${pct}%` }} />
                    </div>
                </button>
                <button
                    type="button"
                    onClick={() => dismiss.mutate()}
                    disabled={dismiss.isPending}
                    title="Ocultar esta guía"
                    aria-label="Ocultar esta guía"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200 shrink-0 cursor-pointer"
                >
                    <X size={16} />
                </button>
            </div>

            {open && (
                <div className="border-t border-slate-100 dark:border-slate-800 px-4 py-3 sm:px-5 flex flex-wrap gap-2">
                    {steps.map(s => (
                        <button
                            key={s.key}
                            type="button"
                            disabled={s.locked}
                            onClick={() => onNavigate(s.href)}
                            title={s.locked ? 'No incluido en tu plan' : s.description}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-bold transition-all ${
                                s.locked
                                    ? 'opacity-55 border-amber-200 bg-amber-50/50 text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/5 dark:text-amber-300 cursor-not-allowed'
                                    : s.done
                                        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300 cursor-pointer hover:opacity-90'
                                        : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 cursor-pointer hover:border-sky-300 hover:bg-sky-50/70 dark:hover:bg-sky-500/10'
                            }`}
                        >
                            {s.locked ? (
                                <Lock size={12} />
                            ) : s.done ? (
                                <CheckCircle2 size={13} />
                            ) : (
                                <Circle size={13} className="text-slate-400" />
                            )}
                            <span className={s.done ? 'line-through opacity-80' : ''}>{s.title}</span>
                        </button>
                    ))}
                </div>
            )}
        </section>
    );
}
