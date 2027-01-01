'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Heart, Loader2, MessageCircle, RotateCcw } from 'lucide-react';
import PaymentShell, { primaryBtn, secondaryBtn } from '@/components/memorial/payment/PaymentShell';
import { whatsappLink } from '@/lib/memorialLanding';
import { getPaymentStatus, type MemorialPaymentStatus } from '@/lib/memorialPayments';
import { formatPrice } from '@/lib/memorialPlans';

const POLL_MS = 6000;
const MAX_POLLS = 20; // ~2 min; después queda el botón «Revisar de nuevo»

export default function PaymentResultClient({ id }: { id: string }) {
    const [pay, setPay] = useState<MemorialPaymentStatus | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [waiting, setWaiting] = useState(true);
    const polls = useRef(0);
    const [round, setRound] = useState(0);

    const check = useCallback(async () => {
        try {
            const s = await getPaymentStatus(id);
            setPay(s);
            setError(null);
            return s.applied || ['cancelled', 'refunded', 'review'].includes(s.status);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'No pudimos revisar el pago.');
            return false;
        }
    }, [id]);

    useEffect(() => {
        let alive = true;
        let timer: ReturnType<typeof setTimeout>;
        polls.current = 0;
        const tick = async () => {
            const finished = await check();
            if (!alive) return;
            polls.current += 1;
            if (finished || polls.current >= MAX_POLLS) setWaiting(false);
            else timer = setTimeout(tick, POLL_MS);
        };
        tick();
        return () => { alive = false; clearTimeout(timer); };
    }, [check, round]);

    const help = (
        <a href={whatsappLink(`Hola, tengo una consulta por el pago de un memorial${pay ? ` de ${pay.pet_name}` : ''}. Código de pago: ${id}`)}
            target="_blank" rel="noopener noreferrer" className={secondaryBtn}>
            <MessageCircle size={16} /> Escribir por WhatsApp
        </a>
    );
    const manage = pay?.memorial_uuid && (
        <a href={`/memorials/m/${pay.memorial_uuid}/login`} className={secondaryBtn}>Administrar con mi PIN</a>
    );
    const text = 'mb-6 mt-3 text-sm leading-relaxed text-slate-600';

    if (!pay) {
        return error ? (
            <PaymentShell icon={<AlertCircle size={28} />} title="No pudimos revisar el pago">
                <p className={text}>{error} Si ya pagaste, no pagues otra vez: te avisaremos por correo.</p>
                {help}
            </PaymentShell>
        ) : (
            <PaymentShell icon={<Loader2 size={28} className="animate-spin" />} title="Revisando tu pago…">
                <p className={text}>Toma unos segundos.</p>
            </PaymentShell>
        );
    }
    if (pay.applied && pay.status !== 'refunded') {
        return (
            <PaymentShell icon={<CheckCircle2 size={28} />} title={pay.kind === 'new' ? `El memorial de ${pay.pet_name} ya está en línea` : pay.kind === 'renewal' ? `Renovaste el memorial de ${pay.pet_name}` : `El memorial de ${pay.pet_name} ahora es Plan ${pay.plan}`}>
                <p className={text}>
                    Recibimos tu pago de ${formatPrice(pay.amount)}. {pay.kind === 'new' ? 'Te enviamos un correo con el enlace y tu PIN.' : pay.kind === 'renewal' ? 'Su recuerdo sigue completo por 2 años más.' : 'Conserva todo lo que ya tenía y el mismo enlace.'}
                </p>
                {(pay.pets_left ?? 0) > 0 && (
                    <p className={text}>Tu plan incluye {pay.pets_left} mascota{pay.pets_left === 1 ? '' : 's'} más, sin costo adicional: agrégala{pay.pets_left === 1 ? '' : 's'} cuando quieras desde la administración.</p>
                )}
                <div className="space-y-3">
                    {pay.memorial_url && <a href={pay.memorial_url} className={primaryBtn}><Heart size={16} /> Ver el memorial</a>}
                    {manage}
                </div>
            </PaymentShell>
        );
    }
    if (pay.status === 'refunded') {
        return (
            <PaymentShell icon={<RotateCcw size={28} />} title="Este pago fue devuelto">
                <p className={text}>Si tienes dudas, escríbenos y lo revisamos contigo.</p>
                {help}
            </PaymentShell>
        );
    }
    if (pay.status === 'review') {
        return (
            <PaymentShell icon={<Clock size={28} />} title="Recibimos tu pago">
                <p className={text}>Lo estamos revisando para terminar de activar el memorial de {pay.pet_name}. No necesitas pagar otra vez.</p>
                {help}
            </PaymentShell>
        );
    }
    if (pay.status === 'rejected' || pay.status === 'cancelled') {
        return (
            <PaymentShell icon={<AlertCircle size={28} />} title="El pago no se completó">
                <p className={text}>No se hizo ningún cobro. El memorial de {pay.pet_name} sigue guardado: puedes intentarlo otra vez o usar otro medio de pago.</p>
                <div className="space-y-3">
                    {pay.checkout_url && <a href={pay.checkout_url} className={primaryBtn}><RotateCcw size={16} /> Intentar de nuevo</a>}
                    {help}
                </div>
            </PaymentShell>
        );
    }
    const pending = pay.status === 'pending';
    return (
        <PaymentShell
            icon={waiting ? <Loader2 size={28} className="animate-spin" /> : <Clock size={28} />}
            title={pending ? 'Tu pago está en proceso' : waiting ? 'Revisando tu pago…' : 'Aún no vemos tu pago'}
        >
            <p className={text}>
                {pending
                    ? `Mercado Pago lo está confirmando. Puedes cerrar esta página: te avisaremos por correo cuando el memorial de ${pay.pet_name} esté listo.`
                    : 'Si ya pagaste, puede tardar unos minutos: te avisaremos por correo y no necesitas pagar otra vez. Si no alcanzaste a pagar, puedes volver a intentarlo.'}
            </p>
            <div className="space-y-3">
                {!waiting && <button type="button" onClick={() => { setWaiting(true); setRound((n) => n + 1); }} className={primaryBtn}><RotateCcw size={16} /> Revisar de nuevo</button>}
                {!waiting && !pending && pay.checkout_url && <a href={pay.checkout_url} className={secondaryBtn}>Volver a pagar</a>}
                {help}
            </div>
        </PaymentShell>
    );
}
