"use client";

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Check, Copy, CreditCard, Landmark, Loader2, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

export type Cycle = 'monthly' | 'annual';
export interface PayPlan { id: number; name: string; code?: string | null; monthly_price: number; annual_price: number | null }

interface Quote {
    action: 'pay' | 'subscribe' | 'schedule' | 'blocked';
    message: string;
    amount: number;
    /** 0 cuando el primer cobro automático es más adelante. */
    due_now: number;
}

interface Props {
    plan: PayPlan;
    cycle: Cycle;
    online: boolean;
    transferInfo: string[];
    /** Correo con que entró a Vinzer: se propone para pagar y se puede cambiar. */
    accountEmail: string;
    onClose: () => void;
    onChanged: () => void;
}

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;

/** Elegir o pagar un plan. Qué se puede hacer y cuánto cuesta lo decide el servidor (`/billing/quote`). */
export function PlanPayModal({ plan, cycle: initial, online, transferInfo, accountEmail, onClose, onChanged }: Props) {
    const { showToast } = useToast();
    const hasAnnual = !!plan.annual_price && plan.annual_price > 0;
    const [cycle, setCycle] = useState<Cycle>(initial === 'annual' && !hasAnnual ? 'monthly' : initial);
    const [email, setEmail] = useState(accountEmail);
    const [copied, setCopied] = useState(false);
    const [busy, setBusy] = useState<'online' | 'transfer' | 'schedule' | null>(null);
    const { data: q, error, isFetching, refetch } = useQuery<Quote>({
        queryKey: ['tenant', 'plan-quote', plan.id, cycle],
        queryFn: () => apiRequest(`/api/internal/billing/quote?plan_id=${plan.id}&billing_cycle=${cycle}`),
        staleTime: 0,
        gcTime: 0,
    });

    const copyEmail = async () => {
        try {
            await navigator.clipboard.writeText(email.trim());
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
        } catch {
            showToast('No se pudo copiar. Selecciona el correo y cópialo a mano.', 'error');
        }
    };

    const run = async (kind: 'online' | 'transfer' | 'schedule', fn: () => Promise<void>) => {
        setBusy(kind);
        try {
            await fn();
        } catch (e) {
            showToast((e as Error).message || 'No se pudo completar', 'error');
            refetch(); // el precio o la situación pudo cambiar
            setBusy(null);
        }
    };
    const body = { plan_id: plan.id, billing_cycle: cycle };

    const payOnline = () => run('online', async () => {
        const r = await apiRequest('/api/internal/billing/checkout', {
            method: 'POST',
            body: JSON.stringify({ ...body, amount: q!.amount, payer_email: q!.action === 'subscribe' ? email.trim() : undefined }),
        });
        if (r.url) { window.location.href = r.url; return; }
        showToast('Tu pago anterior ya estaba confirmado: no hace falta pagar de nuevo.', 'success');
        onChanged();
        onClose();
    });
    const schedule = () => run('schedule', async () => {
        await apiRequest('/api/internal/billing/schedule', { method: 'POST', body: JSON.stringify(body) });
        showToast(`Listo: el cambio a ${plan.name} quedó programado.`, 'success');
        onChanged();
        onClose();
    });
    const transfer = () => run('transfer', async () => {
        const r = await apiRequest('/api/internal/billing/change-plan-request', { method: 'POST', body: JSON.stringify(body) });
        showToast(r.message?.startsWith('Ya existe') ? r.message : 'Solicitud enviada. Activaremos tu plan al confirmar la transferencia.', 'success');
        onChanged();
        onClose();
    });

    const payable = q?.action === 'pay' || q?.action === 'subscribe';
    const fullPrice = cycle === 'annual' ? plan.annual_price ?? plan.monthly_price * 12 : plan.monthly_price;

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={() => !busy && onClose()}>
            <div role="dialog" aria-modal="true" aria-labelledby="plan-pay-title" onClick={(e) => e.stopPropagation()}
                className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-white/10 dark:bg-[#0B1121] dark:text-white">
                <div className="flex items-start justify-between gap-4 p-6 pb-4">
                    <div>
                        <p className="text-sm text-slate-500 dark:text-white/60">Tu plan</p>
                        <h3 id="plan-pay-title" className="text-2xl font-black">{plan.name}</h3>
                    </div>
                    <button type="button" onClick={onClose} disabled={!!busy} aria-label="Cerrar" className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-white/10"><X size={20} /></button>
                </div>

                <div className="px-6 pb-6 space-y-5">
                    {hasAnnual && (
                        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Forma de pago">
                            {(['monthly', 'annual'] as const).map((c) => (
                                <button key={c} type="button" role="radio" aria-checked={cycle === c} disabled={!!busy} onClick={() => setCycle(c)}
                                    className={`rounded-2xl border p-3 text-left transition-colors ${cycle === c
                                        ? 'border-primary bg-primary/10' : 'border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/25'}`}>
                                    <span className="block text-sm font-bold">{c === 'monthly' ? 'Mensual automático' : 'Anual, un solo pago'}</span>
                                    <span className="block text-sm text-slate-600 dark:text-white/70">{c === 'monthly' ? `${clp(plan.monthly_price)} al mes` : `${clp(plan.annual_price!)} al año`}</span>
                                </button>
                            ))}
                        </div>
                    )}

                    {error ? <p role="alert" className="text-sm text-red-600 dark:text-red-300">{(error as Error).message}</p>
                        : !q || isFetching ? <div className="flex items-center gap-2 py-4 text-sm text-slate-500 dark:text-white/60"><Loader2 size={16} className="animate-spin" /> Calculando…</div>
                        : (
                            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-white/5">
                                {payable && (
                                    <div className="flex items-baseline justify-between gap-3 mb-2">
                                        <span className="text-sm font-semibold">Hoy pagas</span>
                                        <span className="text-2xl font-black tabular-nums">{clp(q.due_now)}</span>
                                    </div>
                                )}
                                <p className="text-sm leading-relaxed text-slate-700 dark:text-white/80">{q.message}</p>
                            </div>
                        )}

                    {q?.action === 'schedule' && (
                        <button type="button" onClick={schedule} disabled={!!busy || isFetching} className="w-full flex items-center justify-center gap-2 rounded-2xl bg-primary py-3.5 font-bold text-white disabled:opacity-60">
                            {busy === 'schedule' ? <Loader2 size={18} className="animate-spin" /> : <CalendarClock size={18} />} Programar el cambio
                        </button>
                    )}

                    {payable && online && (
                        <div className="space-y-3">
                            {q.action === 'subscribe' && (
                                <div>
                                    <label htmlFor="payer-email" className="text-sm font-semibold">Correo para pagar en Mercado Pago</label>
                                    <div className="mt-1 flex gap-2">
                                    <input id="payer-email" type="email" autoComplete="email" placeholder="tu@correo.cl" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!!busy}
                                        className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-primary dark:border-white/15 dark:bg-black/20" />
                                        <button type="button" onClick={copyEmail} disabled={!email.trim()} aria-live="polite"
                                            className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-bold hover:bg-slate-50 disabled:opacity-50 dark:border-white/15 dark:hover:bg-white/10">
                                            {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Copiado' : 'Copiar'}
                                        </button>
                                    </div>
                                    <p className="mt-2 text-sm text-slate-600 dark:text-white/70">Copia este correo y úsalo en Mercado Pago. Si tu cuenta de Mercado Pago tiene otro, escríbelo aquí.</p>
                                </div>
                            )}
                            <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Inicia sesión en tu cuenta de Mercado Pago antes de confirmar: así es menos probable que rechace el pago por seguridad.</p>
                            <button type="button" onClick={payOnline} disabled={!!busy || isFetching || (q.action === 'subscribe' && !/^\S+@\S+\.\S+$/.test(email.trim()))}
                                className="w-full flex items-center justify-center gap-2 rounded-2xl bg-primary py-3.5 font-bold text-white disabled:opacity-60">
                                {busy === 'online' ? <Loader2 size={18} className="animate-spin" /> : <CreditCard size={18} />}
                                {q.action === 'subscribe' ? 'Activar pago automático' : `Pagar ${clp(q.amount)}`}
                            </button>
                            <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500 dark:text-white/60"><ShieldCheck size={14} /> Pagas en la página de Mercado Pago. Vinzer no ve tu tarjeta.</p>
                        </div>
                    )}

                    {payable && (
                        <details className="rounded-2xl border border-slate-200 p-4 dark:border-white/10" open={!online}>
                            <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold"><Landmark size={16} /> Pagar por transferencia</summary>
                            <div className="mt-3 space-y-3 text-sm text-slate-700 dark:text-white/80">
                                <p>Transfiere {clp(fullPrice)} ({cycle === 'annual' ? 'un año' : 'un mes'} completo) y envíanos la solicitud. Activamos tu plan al confirmar el pago.</p>
                                {transferInfo.length > 0 && <p className="whitespace-pre-line rounded-xl bg-slate-50 p-3 dark:bg-white/5">{transferInfo.join('\n')}</p>}
                                <button type="button" onClick={transfer} disabled={!!busy} className="w-full flex items-center justify-center gap-2 rounded-xl border border-slate-300 py-2.5 font-bold hover:bg-slate-50 disabled:opacity-60 dark:border-white/15 dark:hover:bg-white/5">
                                    {busy === 'transfer' && <Loader2 size={16} className="animate-spin" />} Enviar solicitud
                                </button>
                            </div>
                        </details>
                    )}
                </div>
            </div>
        </div>
    );
}
