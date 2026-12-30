"use client";

/**
 * Guía «Puesta en marcha» de Configuración: una etapa a la vez, en el orden en que conviene hacerla.
 * Abierta mientras falte algo necesario; cerrada (o completa) queda como un botón para volver a verla.
 * Backend: services/setup_guide.py, GET /api/internal/onboarding/progress.
 */
import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Circle, Loader2, Rocket, Wand2, X } from 'lucide-react';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import { apiRequest } from '@/lib/tenant/api';
import QuickStartModal from './QuickStartModal';
import { missingText, nextStep, stagesOf, type SetupGuide } from '@/lib/tenant/setupGuide';

interface Props {
    data?: SetupGuide;
    onNavigate: (href: string) => void;
}

export function SetupProgressBanner({ data, onNavigate }: Props) {
    const qc = useQueryClient();
    // null = según el avance; true / false = lo que eligió la persona
    const [open, setOpen] = useState<boolean | null>(null);
    const [picked, setPicked] = useState<string | null>(null);
    const [quick, setQuick] = useState(false);
    const { showToast } = useToast();
    const links = useMutation({
        mutationFn: () => apiRequest('/api/internal/onboarding/official-links', { method: 'POST' }) as Promise<{ created: string[] }>,
        onSuccess: (r) => {
            showToast(`Listo: ${r.created.join(', ')}`, 'success');
            qc.invalidateQueries();
        },
        onError: (e) => showToast((e as Error).message || 'No se pudieron crear los enlaces', 'error'),
    });
    const dismiss = useMutation({
        mutationFn: () => apiRequest('/api/internal/onboarding/dismiss', { method: 'POST' }),
        onSuccess: () => qc.setQueryData<SetupGuide>(['onboarding-progress'], d => (d ? { ...d, show: false } : d)),
    });

    if (!data?.available) return null;

    const isOpen = open ?? data.show;
    if (!isOpen) {
        return (
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-bold text-sky-800 hover:bg-sky-100 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200 dark:hover:bg-sky-500/20 cursor-pointer"
            >
                <Rocket size={15} aria-hidden /> Ver guía de puesta en marcha
                <span className="font-semibold opacity-80">{data.complete ? '(completa)' : `(${data.done} de ${data.total})`}</span>
            </button>
        );
    }

    const stages = stagesOf(data);
    const next = nextStep(data);
    const current = stages.find(s => s.key === picked) ?? stages.find(s => s.key === next?.stage) ?? stages[stages.length - 1];
    const pct = data.total ? Math.round((data.done / data.total) * 100) : 100;

    const close = () => {
        setOpen(false);
        // Solo el administrador guarda el cierre; para el SuperAdmin basta con cerrarla en pantalla
        if (data.show) dismiss.mutate();
    };

    return (
        <section
            className="rounded-3xl border border-sky-200 dark:border-sky-900/60 bg-white dark:bg-slate-900/80 shadow-xs overflow-hidden"
            aria-label="Puesta en marcha"
        >
            <div className="flex items-start gap-3 p-4 sm:p-5">
                <div className="w-10 h-10 rounded-2xl bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300 flex items-center justify-center shrink-0">
                    <Rocket size={18} aria-hidden />
                </div>
                <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2">
                        <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">Puesta en marcha</h2>
                        <span className="text-xs font-bold text-sky-700 dark:text-sky-300">{data.done} de {data.total} listos</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                        {next ? `Siguiente paso: ${next.title}` : 'Ya puedes recibir familias. Lo que queda es opcional.'}
                    </p>
                    <div className="mt-2.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden max-w-md">
                        <div className="h-full bg-sky-500 transition-all duration-500" style={{ width: `${pct}%` }} />
                    </div>
                </div>
                <button
                    type="button"
                    onClick={close}
                    title="Cerrar la guía (puedes volver a abrirla aquí)"
                    aria-label="Cerrar la guía"
                    className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 shrink-0 cursor-pointer"
                >
                    <X size={16} />
                </button>
            </div>

            <div className="flex flex-wrap gap-2 border-t border-slate-100 dark:border-slate-800 px-4 pt-4 sm:px-5">
                {stages.map((stage, i) => {
                    const active = stage.key === current.key;
                    return (
                        <button
                            key={stage.key}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setPicked(stage.key)}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${active
                                ? 'border-sky-600 bg-sky-600 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-sky-300 dark:border-white/10 dark:bg-white/5 dark:text-slate-200'}`}
                        >
                            {stage.ready && stage.key !== 'despues'
                                ? <CheckCircle2 size={13} className={active ? 'text-white' : 'text-emerald-600 dark:text-emerald-400'} aria-label="Lista" />
                                : stage.key !== 'despues' && <span aria-hidden>{i + 1}.</span>}
                            {stage.title}
                        </button>
                    );
                })}
            </div>

            <ul className="px-4 py-2 sm:px-5 divide-y divide-slate-100 dark:divide-slate-800">
                {current.steps.map(s => (
                    <li key={s.key} className="flex flex-wrap items-center gap-3 py-3">
                        {s.done
                            ? <CheckCircle2 size={18} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Listo" />
                            : <Circle size={18} className="shrink-0 text-slate-400" aria-label="Pendiente" />}
                        <div className="flex-1 min-w-[200px]">
                            <p className="text-sm font-bold text-slate-900 dark:text-white">
                                {s.title}
                                {s.kind === 'recommended' && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-500/15 dark:text-amber-200">Recomendado</span>}
                            </p>
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{s.description}</p>
                            {!s.done && <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 mt-0.5">{missingText(s)}</p>}
                        </div>
                        {s.action && (
                            <button
                                type="button"
                                disabled={links.isPending}
                                onClick={() => (s.action === 'quick_start' ? setQuick(true) : links.mutate())}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                            >
                                {s.action === 'official_links' && links.isPending ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Wand2 size={13} aria-hidden />}
                                {s.action === 'quick_start' ? 'Partir con un ejemplo' : 'Crear por mí'}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => onNavigate(s.href)}
                            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer ${s.key === next?.key && !s.action
                                ? 'bg-sky-600 text-white hover:bg-sky-700'
                                : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/5'}`}
                        >
                            {s.done ? 'Revisar' : 'Ir'} <ArrowRight size={13} aria-hidden />
                        </button>
                    </li>
                ))}
            </ul>
            {quick && <QuickStartModal onClose={() => setQuick(false)} />}
        </section>
    );
}
