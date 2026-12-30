"use client";

import React, { useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import { formatChileDateTime } from '@/lib/dates';
import { PAYMENT_METHODS, paymentState, type OrderPayment } from '@/lib/tenant/orderPayment';

interface Props {
    orderId: number;
    payment: OrderPayment;
    total: number;
    canEdit: boolean;
    onSaved: () => void;
}

const clp = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });

/** Registrar el cobro de la orden: con qué pagó la familia (PATCH /cremations/{id}/payment). */
export default function OrderPaymentBox({ orderId, payment, total, canEdit, onSaved }: Props) {
    const { showToast } = useToast();
    const [saving, setSaving] = useState<string | null>(null);
    const [undoing, setUndoing] = useState(false);
    const state = paymentState(payment, total);
    const paid = payment.payment_status === 'paid';

    const save = async (key: string, body: Record<string, unknown>, done: string) => {
        setSaving(key);
        try {
            await apiRequest(`/api/internal/cremations/${orderId}/payment`, { method: 'PATCH', body });
            showToast(done, 'success');
            setUndoing(false);
            onSaved();
        } catch (err: unknown) {
            showToast(err instanceof Error ? err.message : 'No se pudo registrar el pago', 'error');
        } finally {
            setSaving(null);
        }
    };

    return (
        <div className="p-4 rounded-2xl bg-white border border-slate-200 dark:bg-white/5 dark:border-white/10 shadow-2xs text-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                {paid ? (
                    <p className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 size={14} />
                        Pagada: {clp.format(payment.paid_amount ?? total)}
                        <span className="font-medium text-slate-500 dark:text-muted-foreground">
                            {[PAYMENT_METHODS[payment.payment_method || ''], formatChileDateTime(payment.paid_at)].filter(Boolean).join(' · ')}
                        </span>
                    </p>
                ) : (
                    <p className="font-semibold text-slate-600 dark:text-slate-300">
                        {state?.kind === 'pending' ? `Por cobrar: ${clp.format(total)}` : total > 0 ? 'Sin registro de pago' : 'La orden no tiene monto por cobrar'}
                    </p>
                )}
                {paid && canEdit && (undoing ? (
                    <span className="flex items-center gap-1">
                        <button type="button" onClick={() => setUndoing(false)} disabled={!!saving}
                            className="px-2.5 py-1 rounded-lg font-bold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10">Volver</button>
                        <button type="button" onClick={() => save('undo', { paid: false }, 'Pago anulado: la orden quedó por cobrar')} disabled={!!saving}
                            className="px-2.5 py-1 rounded-lg font-bold bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/25">Sí, anular pago</button>
                    </span>
                ) : (
                    <button type="button" onClick={() => setUndoing(true)} className="px-2.5 py-1 rounded-lg font-bold text-slate-500 hover:bg-slate-100 dark:text-muted-foreground dark:hover:bg-white/10">Anular pago</button>
                ))}
            </div>
            {state?.kind === 'difference' && (
                <p className="font-semibold text-amber-700 dark:text-amber-400">El total cambió después del cobro: faltan {clp.format(state.missing)}.</p>
            )}
            {canEdit && total > 0 && (!paid || state?.kind === 'difference') && (
                <div className="space-y-1.5">
                    <p className="text-[11px] text-slate-500 dark:text-muted-foreground">
                        {paid ? 'Registrar la diferencia como cobrada con:' : 'Marcar como pagada con:'}
                    </p>
                    <div className="flex flex-wrap gap-2">
                        {Object.entries(PAYMENT_METHODS).map(([key, label]) => (
                            <button key={key} type="button" disabled={!!saving}
                                onClick={() => save(key, { paid: true, method: key }, 'Pago registrado')}
                                className="px-3 py-1.5 rounded-xl font-bold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 inline-flex items-center gap-1.5 disabled:opacity-50">
                                {saving === key && <Loader2 size={13} className="animate-spin" />}
                                {label}
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
