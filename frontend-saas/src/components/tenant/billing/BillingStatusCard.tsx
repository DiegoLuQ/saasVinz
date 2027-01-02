"use client";

import React, { useState } from 'react';
import { CalendarClock, CreditCard, Gift, Loader2 } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

export interface BillingPricing {
    annual_discount: { pct: number; launch: boolean };
    contracted_price: number | null;
    online_payment: boolean;
    exempt: { label: string; until: string | null } | null;
    grace_days: number;
    mandate: { status: 'authorized' | 'paused'; amount: number; plan: string } | null;
    scheduled: { plan: string; cycle: 'monthly' | 'annual'; at: string; paid: boolean; amount: number | null } | null;
    transfer_info: string[];
}

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const date = (iso: string) => new Date(iso).toLocaleDateString('es-CL', { timeZone: 'America/Santiago' });
/** `next_billing_date` es un día (UTC), no un instante. */
const day = (iso: string) => new Date(iso).toLocaleDateString('es-CL', { timeZone: 'UTC' });
const btn = 'text-sm font-bold underline disabled:opacity-50';

/** Cómo paga hoy el crematorio: gratis, cobro automático o a mano, y el cambio de plan que viene. */
export function BillingStatusCard({ pricing, paidPlan, nextBilling, onPay, onChanged }: {
    pricing: BillingPricing; paidPlan: boolean; nextBilling?: string | null; onPay: () => void; onChanged: () => void;
}) {
    const { showToast } = useToast();
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const { exempt, mandate, scheduled } = pricing;

    const remove = async (path: string, done: string) => {
        setBusy(true);
        try {
            await apiRequest(`/api/internal/billing/${path}`, { method: 'DELETE' });
            showToast(done, 'success');
            setAsking(false);
            onChanged();
        } catch (e) {
            showToast((e as Error).message || 'No se pudo completar', 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="bg-white border border-slate-200 dark:bg-[#1a1f2e] dark:border-white/5 rounded-3xl p-6 space-y-4 text-sm text-slate-700 dark:text-white/80">
            {exempt ? (
                <div className="flex gap-3">
                    <Gift size={20} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <div>
                        <p className="font-bold text-slate-900 dark:text-white">{exempt.label}: plan gratis</p>
                        <p>{exempt.until ? `Sin costo hasta el ${date(exempt.until)}.` : 'Sin costo, para siempre.'}</p>
                    </div>
                </div>
            ) : mandate?.status === 'authorized' ? (
                <div className="flex gap-3">
                    <CreditCard size={20} className="shrink-0 text-primary" />
                    <div className="space-y-2">
                        <p className="font-bold text-slate-900 dark:text-white">Pago automático activo</p>
                        <p>Mercado Pago cobra {clp(mandate.amount)} cada mes{nextBilling ? `. Próximo cobro: ${day(nextBilling)}` : ''}.</p>
                        {asking ? (
                            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                                <p>Ya no se te cobrará más. Conservas tu plan{nextBilling ? ` hasta el ${day(nextBilling)}` : ''}.</p>
                                <div className="flex gap-4">
                                    <button type="button" className={btn} disabled={busy} onClick={() => remove('subscription', 'Pago automático cancelado')}>
                                        {busy ? <Loader2 size={14} className="animate-spin" /> : 'Sí, cancelar'}
                                    </button>
                                    <button type="button" className={btn} disabled={busy} onClick={() => setAsking(false)}>Mantenerlo</button>
                                </div>
                            </div>
                        ) : <button type="button" className={btn} onClick={() => setAsking(true)}>Cancelar pago automático</button>}
                    </div>
                </div>
            ) : (
                <div className="flex gap-3">
                    <CreditCard size={20} className="shrink-0 text-primary" />
                    <div className="space-y-2">
                        <p className="font-bold text-slate-900 dark:text-white">{mandate ? 'No pudimos cobrar tu tarjeta' : paidPlan ? 'Sin pago automático' : 'Plan gratuito'}</p>
                        <p>{mandate ? 'Activa el pago con otra tarjeta o paga el año.'
                            : paidPlan ? `Te avisamos por correo antes del vencimiento. Después tienes ${pricing.grace_days} días para pagar.`
                                : 'Elige un plan de pago cuando necesites más capacidad.'}</p>
                        {paidPlan && <button type="button" onClick={onPay} className="rounded-xl bg-primary px-4 py-2 font-bold text-white">Pagar mi plan</button>}
                    </div>
                </div>
            )}
            {scheduled && (
                <div className="flex gap-3 border-t border-slate-200 pt-4 dark:border-white/10">
                    <CalendarClock size={20} className="shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="space-y-2">
                        <p>El {date(scheduled.at)} pasas al plan <strong>{scheduled.plan}</strong> ({scheduled.cycle === 'annual' ? 'anual' : 'mensual'}){scheduled.paid ? ', ya pagado' : ''}.</p>
                        {!scheduled.paid && <button type="button" className={btn} disabled={busy} onClick={() => remove('schedule', 'Cambio de plan anulado')}>Anular este cambio</button>}
                    </div>
                </div>
            )}
        </div>
    );
}
