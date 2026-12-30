"use client";

import React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Rocket, X } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import type { SetupGuide } from '@/lib/tenant/setupGuide';

/**
 * Aviso corto en el inicio (/dashboard) mientras falte algo necesario. Cerrarlo no quita la
 * guía: sigue en Configuración → «Puesta en marcha».
 */
export default function OnboardingChecklist() {
    const qc = useQueryClient();
    const { data } = useQuery<SetupGuide>({
        queryKey: ['onboarding-progress'],
        queryFn: () => apiRequest('/api/internal/onboarding/progress'),
        staleTime: 30_000,
        refetchOnWindowFocus: true,
    });
    const dismiss = useMutation({
        mutationFn: () => apiRequest('/api/internal/onboarding/dismiss', { method: 'POST' }),
        onSuccess: () => qc.setQueryData<SetupGuide>(['onboarding-progress'], (d) => (d ? { ...d, show: false } : d)),
    });

    if (!data?.show) return null;
    const remaining = data.total - data.done;

    return (
        <section
            className="rounded-2xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-500/[0.08] px-4 py-3 flex items-center justify-between gap-3 shadow-xs"
            aria-label="Puesta en marcha"
        >
            <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300 flex items-center justify-center shrink-0">
                    <Rocket size={17} />
                </div>
                <p className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                    Te {remaining === 1 ? 'falta 1 paso' : `faltan ${remaining} pasos`} para terminar de configurar tu crematorio
                    <span className="hidden sm:inline text-slate-500 dark:text-slate-400 font-medium">
                        {' '}({data.done} de {data.total} listos)
                    </span>
                </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
                <Link
                    href="/dashboard/configuracion"
                    className="inline-flex items-center gap-1 rounded-xl bg-sky-600 hover:bg-sky-700 text-white px-3.5 py-2 text-xs font-bold transition-colors"
                >
                    <span>Continuar</span>
                    <ChevronRight size={14} />
                </Link>
                <button
                    type="button"
                    onClick={() => dismiss.mutate()}
                    disabled={dismiss.isPending}
                    title="Ocultar este aviso (la guía sigue en Configuración)"
                    aria-label="Ocultar este aviso"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white/70 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                    <X size={15} />
                </button>
            </div>
        </section>
    );
}
