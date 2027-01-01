'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';

interface PaymentStatus {
    status: 'created' | 'processing' | 'approved' | 'rejected' | 'review' | 'refunded' | 'cancelled';
    quantity: number;
    checkout_url: string | null;
}

const MAX_CHECKS = 20; // ~1 minuto preguntando; después sigue el aviso de Mercado Pago

const TONE = {
    ok: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    wait: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    bad: 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300',
};

/** Resultado al volver de Mercado Pago (`?pago=<ref>`). El estado lo dice el servidor, nunca la dirección. */
export function CreditPaymentNotice() {
    const ref = useSearchParams().get('pago');
    const qc = useQueryClient();
    const [waited, setWaited] = useState(false);
    useEffect(() => {
        const t = setTimeout(() => setWaited(true), 10_000);
        return () => clearTimeout(t);
    }, []);
    const { data, error } = useQuery<PaymentStatus>({
        queryKey: ['tenant', 'credit-payment', ref],
        queryFn: () => apiRequest(`/api/internal/ai-credits/payments/${encodeURIComponent(ref!)}`),
        enabled: !!ref,
        refetchInterval: (q) => {
            const s = q.state.data?.status;
            return (s === 'created' || s === 'processing') && q.state.dataUpdateCount < MAX_CHECKS ? 3000 : false;
        },
    });

    const status = data?.status;
    // La tarjeta queda bajo los planes: se lleva la vista al resultado
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const t = setTimeout(() => box.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 600);
        return () => clearTimeout(t);
    }, [status]);

    useEffect(() => {
        if (status !== 'approved') return;
        qc.invalidateQueries({ queryKey: ['tenant', 'ai-credits'] });
        qc.invalidateQueries({ queryKey: ['tenant', 'image-templates', 'ai-usage'] });
    }, [status, qc]);

    if (!ref || error) return null;

    // Recién llegado de pagar, el aviso puede tardar unos segundos
    const checking = !data || (status === 'created' && !waited);
    const view = checking
        ? { tone: TONE.wait, icon: <Loader2 size={20} className="animate-spin" />, title: 'Confirmando tu pago…', text: 'Estamos preguntando a Mercado Pago. Tarda unos segundos.' }
        : status === 'approved'
            ? { tone: TONE.ok, icon: <CheckCircle2 size={20} />, title: `Pago recibido: se sumaron ${data.quantity} créditos`, text: 'Ya puedes usarlos. Te enviamos el detalle por correo.' }
            : status === 'processing'
                ? { tone: TONE.wait, icon: <Clock size={20} />, title: 'Tu pago está en proceso', text: 'Mercado Pago aún no lo confirma. Los créditos se sumarán solos; no pagues otra vez.' }
                : status === 'review'
                    ? { tone: TONE.wait, icon: <Clock size={20} />, title: 'Estamos revisando tu pago', text: 'Lo recibimos, pero el equipo de Vinzer debe confirmarlo. Te avisaremos.' }
                    : status === 'refunded'
                        ? { tone: TONE.wait, icon: <XCircle size={20} />, title: 'Este pago fue devuelto', text: 'Los créditos de esa compra se descontaron de tu saldo.' }
                        : status === 'rejected'
                            ? { tone: TONE.bad, icon: <XCircle size={20} />, title: 'El pago no se completó', text: 'Mercado Pago lo rechazó y no se sumaron créditos. Prueba con otra tarjeta u otro medio.' }
                            : { tone: TONE.wait, icon: <XCircle size={20} />, title: 'No terminaste el pago', text: 'No se sumaron créditos. Puedes retomarlo cuando quieras.' };

    return (
        <div ref={box} role="status" className={`flex items-start gap-3 rounded-2xl border p-4 ${view.tone}`}>
            <span className="shrink-0 mt-0.5">{view.icon}</span>
            <div className="text-sm">
                <p className="font-bold">{view.title}</p>
                <p className="opacity-90">{view.text}</p>
                {!checking && data?.checkout_url && (
                    <a href={data.checkout_url} className="inline-block mt-2 font-bold underline">Volver a intentar el pago</a>
                )}
            </div>
        </div>
    );
}
