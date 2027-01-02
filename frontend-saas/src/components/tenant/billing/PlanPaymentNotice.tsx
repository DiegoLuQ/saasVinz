'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';

interface Status {
    status: 'created' | 'processing' | 'approved' | 'rejected' | 'review' | 'refunded' | 'cancelled';
    plan: string;
    period_end: string | null;
    starts_at: string | null;
    checkout_url: string | null;
}

const MAX_CHECKS = 20; // ~1 minuto preguntando; después sigue el aviso de Mercado Pago
const date = (iso: string) => new Date(iso).toLocaleDateString('es-CL', { timeZone: 'America/Santiago' });
const TONE = {
    ok: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
    wait: 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300',
    bad: 'border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-300',
};

/** Resultado al volver de Mercado Pago (`?plan_pago=` pago único, `?plan_auto=` cobro automático). Lo dice el servidor. */
export function PlanPaymentNotice({ onApproved }: { onApproved: () => void }) {
    const params = useSearchParams();
    const single = params.get('plan_pago');
    const ref = single || params.get('plan_auto');
    const [waited, setWaited] = useState(false);
    useEffect(() => {
        const t = setTimeout(() => setWaited(true), 10_000);
        return () => clearTimeout(t);
    }, []);
    const { data, error } = useQuery<Status>({
        queryKey: ['tenant', 'plan-payment', ref],
        queryFn: () => apiRequest(`/api/internal/billing/online/${single ? 'payment' : 'subscription'}/${encodeURIComponent(ref!)}`),
        enabled: !!ref,
        refetchInterval: (q) => {
            const s = q.state.data?.status;
            return (s === 'created' || s === 'processing') && q.state.dataUpdateCount < MAX_CHECKS ? 3000 : false;
        },
    });
    const status = data?.status;
    useEffect(() => {
        if (status === 'approved') onApproved();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [status]);

    if (!ref || error) return null;
    const checking = !data || (status === 'created' && !waited);
    const view = checking
        ? { tone: TONE.wait, icon: <Loader2 size={20} className="animate-spin" />, title: 'Confirmando tu pago…', text: 'Estamos preguntando a Mercado Pago. Tarda unos segundos.' }
        : status === 'approved'
            ? {
                tone: TONE.ok, icon: <CheckCircle2 size={20} />,
                title: data.starts_at ? 'Pago automático activado' : `Pago recibido: plan ${data.plan}`,
                text: data.starts_at ? `Hoy no se cobró nada. El primer cobro será el ${date(data.starts_at)}.`
                    : data.period_end ? `Queda pagado hasta el ${date(data.period_end)}. Te enviamos el detalle por correo.` : 'Ya está activo. Te enviamos el detalle por correo.',
            }
            : status === 'processing'
                ? { tone: TONE.wait, icon: <Clock size={20} />, title: 'Tu pago está en proceso', text: 'Mercado Pago aún no lo confirma. Tu plan se activará solo; no pagues otra vez.' }
                : status === 'review'
                    ? { tone: TONE.wait, icon: <Clock size={20} />, title: 'Estamos revisando tu pago', text: 'Lo recibimos, pero el equipo de Vinzer debe confirmarlo. Te avisaremos.' }
                    : status === 'refunded'
                        ? { tone: TONE.wait, icon: <XCircle size={20} />, title: 'Este pago fue devuelto', text: 'Si tienes dudas sobre tu plan, escríbenos.' }
                        : status === 'rejected'
                            ? { tone: TONE.bad, icon: <XCircle size={20} />, title: 'El pago no se completó', text: 'Mercado Pago lo rechazó. Prueba con otra tarjeta u otro medio.' }
                            : status === 'cancelled'
                                ? { tone: TONE.wait, icon: <XCircle size={20} />, title: 'Este pago automático está cancelado', text: 'Puedes activarlo de nuevo cuando quieras.' }
                                : { tone: TONE.wait, icon: <XCircle size={20} />, title: 'No terminaste el pago', text: 'No se cobró nada y tu plan sigue igual.' };
    return (
        <div role="status" className={`flex items-start gap-3 rounded-2xl border p-4 ${view.tone}`}>
            <span className="shrink-0 mt-0.5">{view.icon}</span>
            <div className="text-sm">
                <p className="font-bold">{view.title}</p>
                <p>{view.text}</p>
                {!checking && data?.checkout_url && <a href={data.checkout_url} className="inline-block mt-2 font-bold underline">Continuar con el pago</a>}
            </div>
        </div>
    );
}
