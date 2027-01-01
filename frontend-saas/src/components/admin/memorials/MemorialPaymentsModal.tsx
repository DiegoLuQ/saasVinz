'use client';

/** Admin → Memoriales → «Pagos»: memoriales pagados en línea o confirmados a mano (solo lectura). */
import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatPrice } from '@/lib/memorialPlans';

interface Row {
    id: string;
    pet_name: string;
    kind: 'new' | 'upgrade' | 'renewal';
    method: string;
    founder: boolean;
    plan: string;
    from_plan: string | null;
    amount: number;
    status: string;
    status_detail: string | null;
    mp_payment_id: string | null;
    live_mode: boolean | null;
    refunded_amount: number;
    duplicates: string[];
    created_at: string;
    paid_at: string | null;
}

const STATUS: Record<string, [string, string]> = {
    approved: ['Pagado', 'bg-emerald-500/15 text-emerald-300'],
    pending: ['En proceso', 'bg-sky-500/15 text-sky-300'],
    rejected: ['Rechazado', 'bg-white/10 text-white/60'],
    cancelled: ['Cancelado', 'bg-white/10 text-white/60'],
    refunded: ['Devuelto', 'bg-violet-500/15 text-violet-300'],
    review: ['Revisar', 'bg-rose-500/20 text-rose-300'],
};
const fmt = (d: string) => new Date(d).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

export default function MemorialPaymentsModal({ onClose }: { onClose: () => void }) {
    const [data, setData] = useState<{ enabled: boolean; items: Row[] } | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        apiRequest('/api/internal/creator/memorials/payments').then(setData).catch((e) => setError(e.message));
    }, []);

    return (
        <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm sm:items-center" onClick={onClose}>
            <div role="dialog" aria-modal="true" aria-label="Pagos de memoriales" onClick={(e) => e.stopPropagation()}
                className="w-full max-w-3xl rounded-3xl border border-white/10 bg-[#070b14] p-5 text-white shadow-2xl sm:p-7">
                <div className="mb-5 flex items-start justify-between gap-4">
                    <div>
                        <h2 className="text-lg font-black sm:text-xl">Pagos de memoriales</h2>
                        <p className="mt-1 text-xs text-white/50 sm:text-sm">Pagados en línea o confirmados por ti. Las devoluciones se hacen en Mercado Pago y aparecen aquí.</p>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full p-2 text-white/50 hover:bg-white/10 hover:text-white"><X size={18} /></button>
                </div>
                {error && <p className="rounded-xl bg-rose-500/10 px-4 py-3 text-sm text-rose-300">{error}</p>}
                {!data && !error && <Loader2 className="mx-auto my-10 animate-spin text-white/40" />}
                {data && !data.enabled && (
                    <p className="mb-4 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-200">Mercado Pago no está configurado en este servidor: los memoriales se cobran por WhatsApp.</p>
                )}
                {data && !data.items.length && <p className="py-8 text-center text-sm text-white/40">Todavía no hay pagos.</p>}
                <ul className="max-h-[60vh] divide-y divide-white/5 overflow-y-auto">
                    {data?.items.map((r) => {
                        const [label, cls] = STATUS[r.status] || [r.status, 'bg-white/10 text-white/60'];
                        return (
                            <li key={r.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3">
                                <div className="min-w-0">
                                    <p className="text-sm font-bold">{r.pet_name} <span className="font-medium text-white/50">· {r.kind === 'upgrade' ? `${r.from_plan} → ${r.plan}` : r.kind === 'renewal' ? `Renovación ${r.plan}` : `Plan ${r.plan}`}{r.founder && ' · fundador'}</span></p>
                                    <p className="text-xs text-white/40">
                                        {fmt(r.paid_at || r.created_at)}
                                        {r.method === 'manual' && ' · confirmado a mano'}
                                        {r.mp_payment_id && ` · Nº ${r.mp_payment_id}`}
                                        {r.live_mode === false && ' · prueba'}
                                    </p>
                                    {r.status === 'review' && r.status_detail && <p className="mt-1 text-xs text-rose-300">{r.status_detail}</p>}
                                    {r.duplicates.length > 0 && <p className="mt-1 text-xs text-rose-300">Pagó más de una vez. Devolver: {r.duplicates.join(', ')}</p>}
                                    {r.refunded_amount > 0 && <p className="mt-1 text-xs text-violet-300">Devuelto: ${formatPrice(r.refunded_amount)}</p>}
                                </div>
                                <div className="text-right">
                                    <p className="text-sm font-bold tabular-nums">${formatPrice(r.amount)}</p>
                                    <span className={`mt-1 inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${cls}`}>{label}</span>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </div>
        </div>
    );
}
