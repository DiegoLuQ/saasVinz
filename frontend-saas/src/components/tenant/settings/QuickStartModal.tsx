"use client";

/**
 * «Partir con un ejemplo» de la guía Puesta en marcha: el crematorio elige planes y rangos de peso,
 * les cambia el nombre y escribe sus precios. Backend: services/quick_start.py.
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, X } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

interface Options {
    can_plans: boolean;
    can_tiers: boolean;
    max_plans: number;
    plans: { key: string; name: string; base: string; description: string; extras: string[] }[];
    extras: { key: string; name: string }[];
    tiers: { label: string; min_weight: number; max_weight: number | null; examples: string }[];
}
interface PlanDraft { on: boolean; name: string; price: string; extras: string[] }

const API = '/api/internal/onboarding/quick-start';
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 9);
const money = (v: string) => (v ? Number(v).toLocaleString('es-CL') : '');
const input = 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-800 dark:text-white';

function PriceInput({ value, onChange, label, placeholder }: { value: string; onChange: (v: string) => void; label: string; placeholder: string }) {
    return (
        <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-500 dark:text-slate-400" aria-hidden>$</span>
            <input inputMode="numeric" aria-label={label} placeholder={placeholder} value={money(value)} onChange={e => onChange(digits(e.target.value))} className={`${input} w-36 pl-7 tabular-nums`} />
        </div>
    );
}

export default function QuickStartModal({ onClose }: { onClose: () => void }) {
    const { data } = useQuery<Options>({ queryKey: ['quick-start'], queryFn: () => apiRequest(API), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });

    useEffect(() => {
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', esc);
        return () => window.removeEventListener('keydown', esc);
    }, [onClose]);

    return createPortal(
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="quick-title">
            <div className="flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-white">
                <div className="flex items-start gap-3 border-b border-slate-200 p-5 dark:border-white/10">
                    <div className="flex-1">
                        <h2 id="quick-title" className="text-lg font-black">Parte con un ejemplo</h2>
                        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Quédate con lo que uses y escribe tus precios. Después puedes cambiarlo todo.</p>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"><X size={18} /></button>
                </div>
                {data ? <QuickStartForm data={data} onClose={onClose} /> : <div className="flex justify-center p-12"><Loader2 className="animate-spin text-sky-600" /></div>}
            </div>
        </div>,
        document.body,
    );
}

function QuickStartForm({ data, onClose }: { data: Options; onClose: () => void }) {
    const qc = useQueryClient();
    const { showToast } = useToast();
    const [plans, setPlans] = useState<PlanDraft[]>(() => data.plans.map((p, i) => ({ on: i < data.max_plans, name: p.name, price: '', extras: p.extras })));
    const [useTiers, setUseTiers] = useState(data.can_tiers);
    const [surcharges, setSurcharges] = useState<string[]>(() => data.tiers.map(() => ''));
    const [error, setError] = useState<string | null>(null);

    const patch = (i: number, change: Partial<PlanDraft>) => setPlans(list => list.map((p, n) => (n === i ? { ...p, ...change } : p)));
    const chosen = data.can_plans ? plans.map((p, i) => ({ ...p, key: data.plans[i].key })).filter(p => p.on) : [];
    const tiers = data.can_tiers && useTiers ? data.tiers.map((t, i) => ({ ...t, price: Number(surcharges[i] || 0) })) : [];

    const save = useMutation({
        mutationFn: () => apiRequest(API, {
            method: 'POST',
            body: { plans: chosen.map(p => ({ key: p.key, name: p.name.trim(), price: Number(p.price), extras: p.extras })), tiers },
        }),
        onSuccess: () => {
            showToast('Listo: ya puedes revisarlo y ajustarlo', 'success');
            qc.invalidateQueries();
            onClose();
        },
        onError: (e) => setError((e as Error).message || 'No se pudo crear. Inténtalo de nuevo.'),
    });

    const submit = () => {
        if (!chosen.length && !tiers.length) return setError('Elige al menos un plan o los rangos de peso.');
        if (chosen.some(p => p.name.trim().length < 2)) return setError('Escribe el nombre de cada plan.');
        const noPrice = chosen.find(p => !Number(p.price));
        if (noPrice) return setError(`Escribe el precio de «${noPrice.name.trim()}» o desmárcalo.`);
        setError(null);
        save.mutate();
    };

    return (
        <>
            <div className="flex-1 space-y-6 overflow-y-auto p-5">
                {data.can_plans && (
                    <section>
                        <h3 className="text-sm font-black">Tus planes</h3>
                        {data.max_plans < data.plans.length && (
                            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">Tu plan de Vinzer permite {data.max_plans} {data.max_plans === 1 ? 'plan' : 'planes'}.</p>
                        )}
                        <ul className="mt-3 space-y-3">
                            {data.plans.map((sample, i) => {
                                const p = plans[i];
                                const full = !p.on && chosen.length >= data.max_plans;
                                return (
                                    <li key={sample.key} className={`rounded-2xl border p-4 ${p.on ? 'border-sky-400 dark:border-sky-500/60' : 'border-slate-200 dark:border-white/10'}`}>
                                        <div className="flex flex-wrap items-center gap-3">
                                            <input type="checkbox" checked={p.on} disabled={full} onChange={e => patch(i, { on: e.target.checked })} aria-label={`Crear ${sample.name}`} className="h-5 w-5 accent-sky-600" />
                                            <input value={p.name} maxLength={60} disabled={!p.on} onChange={e => patch(i, { name: e.target.value })} aria-label={`Nombre de ${sample.name}`} className={`${input} min-w-[160px] flex-1 font-bold disabled:opacity-60`} />
                                            {p.on && <PriceInput value={p.price} onChange={price => patch(i, { price })} label={`Precio de ${sample.name}`} placeholder="Tu precio" />}
                                        </div>
                                        <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{sample.description}</p>
                                        {p.on && (
                                            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
                                                {data.extras.map(x => (
                                                    <label key={x.key} className="flex cursor-pointer items-center gap-1.5 text-xs">
                                                        <input type="checkbox" checked={p.extras.includes(x.key)} onChange={e => patch(i, { extras: e.target.checked ? [...p.extras, x.key] : p.extras.filter(k => k !== x.key) })} className="h-4 w-4 accent-sky-600" />
                                                        {x.name}
                                                    </label>
                                                ))}
                                            </div>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                )}
                {data.can_tiers && (
                    <section>
                        <label className="flex cursor-pointer items-center gap-2 text-sm font-black">
                            <input type="checkbox" checked={useTiers} onChange={e => setUseTiers(e.target.checked)} className="h-5 w-5 accent-sky-600" /> Rangos de peso
                        </label>
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Lo que se suma al precio del plan según el tamaño. Vacío = sin recargo.</p>
                        {useTiers && (
                            <ul className="mt-3 space-y-2">
                                {data.tiers.map((t, i) => (
                                    <li key={t.label} className="flex flex-wrap items-center gap-3">
                                        <div className="min-w-[180px] flex-1">
                                            <p className="text-sm font-bold">{t.label} <span className="font-medium text-slate-600 dark:text-slate-300">
                                                {t.max_weight === null ? `desde ${t.min_weight.toLocaleString('es-CL')} kg` : `${t.min_weight.toLocaleString('es-CL')} – ${t.max_weight} kg`}
                                            </span></p>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">{t.examples}</p>
                                        </div>
                                        <PriceInput value={surcharges[i]} onChange={v => setSurcharges(s => s.map((x, n) => (n === i ? v : x)))} label={`Recargo ${t.label}`} placeholder="Sin recargo" />
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                )}
                {!data.can_plans && !data.can_tiers && <p className="text-sm">Ya tienes planes y rangos de peso. Edítalos cuando quieras.</p>}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 p-4 dark:border-white/10">
                {error && <p role="alert" className="flex-1 text-sm font-semibold text-red-700 dark:text-red-300">{error}</p>}
                <button type="button" onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10">Cancelar</button>
                <button type="button" onClick={submit} disabled={save.isPending || (!data.can_plans && !data.can_tiers)} className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-sky-700 disabled:opacity-60">
                    {save.isPending && <Loader2 size={15} className="animate-spin" aria-hidden />} Crear
                </button>
            </div>
        </>
    );
}
