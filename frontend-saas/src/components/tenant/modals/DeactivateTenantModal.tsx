"use client";

import React, { useState } from 'react';
import { CalendarCheck, CreditCard, Loader2, RefreshCcw, X } from 'lucide-react';

interface Props {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => Promise<void>;
}

const POINTS = [
    { icon: CreditCard, text: 'No se te cobrará más. Si tienes pago automático con tarjeta, también se cancela.' },
    { icon: CalendarCheck, text: 'Conservas tu plan completo hasta el último día pagado. Después tienes 7 días de plazo antes de que se bloqueen los módulos. No se borra nada.' },
    { icon: RefreshCcw, text: 'Puedes volver cuando quieras, pagando desde Plan y pagos.' },
];

/** Confirma que el plan no se renueve. */
export default function DeactivateTenantModal({ isOpen, onClose, onConfirm }: Props) {
    const [busy, setBusy] = useState(false);
    if (!isOpen) return null;

    const confirm = async () => {
        setBusy(true);
        try {
            await onConfirm();
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={() => !busy && onClose()}>
            <div role="dialog" aria-modal="true" aria-labelledby="deactivate-title" onClick={(e) => e.stopPropagation()}
                className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl dark:border-white/10 dark:bg-[#0B1121] dark:text-white">
                <div className="flex items-start justify-between gap-4">
                    <h3 id="deactivate-title" className="text-2xl font-black">¿Desactivar la renovación?</h3>
                    <button type="button" onClick={onClose} disabled={busy} aria-label="Cerrar" className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-white/10"><X size={20} /></button>
                </div>
                <ul className="my-6 space-y-4">
                    {POINTS.map(({ icon: Icon, text }) => (
                        <li key={text} className="flex gap-3 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                            <Icon size={20} className="mt-0.5 shrink-0 text-primary" /> {text}
                        </li>
                    ))}
                </ul>
                <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                    <button type="button" onClick={onClose} disabled={busy}
                        className="rounded-2xl border border-slate-300 px-5 py-3 text-sm font-bold hover:bg-slate-50 dark:border-white/15 dark:hover:bg-white/5">Mantener mi plan</button>
                    <button type="button" onClick={confirm} disabled={busy}
                        className="flex items-center justify-center gap-2 rounded-2xl bg-red-600 px-5 py-3 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-60">
                        {busy && <Loader2 size={16} className="animate-spin" />} Desactivar renovación
                    </button>
                </div>
            </div>
        </div>
    );
}
