"use client";

import React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Rocket, X } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { useCanOpen } from '@/hooks/useCanOpen';

interface Step { key: string; title: string; description: string; href: string; done: boolean }
interface Progress { show: boolean; steps: Step[]; done: number; total: number }

/**
 * Aviso corto en el inicio (/dashboard): reemplaza las dos guías extensas.
 * Lleva al Centro de Configuración donde vive la cabecera «Puesta en marcha».
 */
export default function OnboardingChecklist() {
    const qc = useQueryClient();
    const { data } = useQuery<Progress>({
        queryKey: ['onboarding-progress'],
        queryFn: () => apiRequest('/api/internal/onboarding/progress'),
        staleTime: 30_000,
        refetchOnWindowFocus: true,
    });
    const dismiss = useMutation({
        mutationFn: () => apiRequest('/api/internal/onboarding/dismiss', { method: 'POST' }),
        onSuccess: () => qc.setQueryData<Progress>(['onboarding-progress'], (d) => (d ? { ...d, show: false } : d)),
    });

    const { canOpen, ready } = useCanOpen();

    if (!data?.show || !ready) return null;
    const available = data.steps.filter((s) => canOpen(s.href));
    const done = available.filter((s) => s.done).length;
    const remaining = available.length - done;
    if (available.length === 0 || remaining <= 0) return null;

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
                        {' '}({done} de {available.length} listos)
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
                    title="Ocultar este aviso"
                    aria-label="Ocultar este aviso"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white/70 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                    <X size={15} />
                </button>
            </div>
        </section>
    );
}
