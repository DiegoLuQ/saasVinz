'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, CreditCard, Loader2, Lock, MessageCircle } from 'lucide-react';
import PayButton from '@/components/memorial/payment/PayButton';
import PaymentShell, { primaryBtn, secondaryBtn } from '@/components/memorial/payment/PaymentShell';
import { whatsappLink } from '@/lib/memorialLanding';
import { getPendingCharge, payPending, type PendingCharge } from '@/lib/memorialPayments';
import { formatPrice, renewalText } from '@/lib/memorialPlans';

export default function PayMemorialClient({ uuid }: { uuid: string }) {
    const [charge, setCharge] = useState<PendingCharge | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        getPendingCharge(uuid).then(setCharge).catch((e) => setError(e.message));
    }, [uuid]);

    const whatsapp = (
        <a
            href={whatsappLink(`Hola, quiero coordinar el pago del memorial${charge?.pet_name ? ` de ${charge.pet_name}` : ''}. ID del memorial: ${uuid}`)}
            target="_blank" rel="noopener noreferrer" className={secondaryBtn}
        >
            <MessageCircle size={16} /> Prefiero hacerlo por WhatsApp
        </a>
    );

    if (error) {
        return (
            <PaymentShell icon={<CreditCard size={28} />} title="No pudimos abrir este pago">
                <p className="mb-6 mt-3 text-sm leading-relaxed text-slate-600">{error}</p>
                {whatsapp}
            </PaymentShell>
        );
    }
    if (!charge) {
        return (
            <PaymentShell icon={<Loader2 size={28} className="animate-spin" />} title="Un momento…">
                <p className="mt-3 text-sm text-slate-600">Buscando el memorial.</p>
            </PaymentShell>
        );
    }
    if (!charge.pending) {
        return (
            <PaymentShell icon={<CheckCircle2 size={28} />} title={`El memorial de ${charge.pet_name} ya está pagado`}>
                <p className="mb-6 mt-3 text-sm leading-relaxed text-slate-600">No tienes nada pendiente. Entra con tu PIN para cuidar cada detalle.</p>
                <a href={`/memorials/m/${uuid}/login`} className={primaryBtn}>Administrar con mi PIN</a>
            </PaymentShell>
        );
    }
    if (charge.in_process) {
        return (
            <PaymentShell icon={<Loader2 size={28} className="animate-spin" />} title="Tu pago está en proceso">
                <p className="mb-6 mt-3 text-sm leading-relaxed text-slate-600">
                    Mercado Pago lo está confirmando. No hace falta que pagues otra vez: te avisaremos por correo cuando el memorial de {charge.pet_name} esté listo.
                </p>
                <div className="space-y-3">
                    <a href={`/memorials/pago/${charge.in_process}`} className={primaryBtn}>Ver el estado del pago</a>
                    <a
                        href={whatsappLink(`Hola, tengo una consulta sobre el pago en proceso del memorial de ${charge.pet_name}. ID del memorial: ${uuid}`)}
                        target="_blank" rel="noopener noreferrer" className={secondaryBtn}
                    >
                        <MessageCircle size={16} /> Escribir por WhatsApp
                    </a>
                </div>
            </PaymentShell>
        );
    }
    return (
        <PaymentShell icon={<CreditCard size={28} />} title={`El memorial de ${charge.pet_name}`}>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">Ya está creado. Se publica solo en cuanto se confirme el pago.</p>
            <div className="my-6 rounded-2xl bg-stone-50 px-5 py-4">
                <p className="text-xs font-semibold text-slate-500">Plan {charge.plan}</p>
                {charge.founder && (charge.normal_price || 0) > (charge.amount || 0) && (
                    <p className="mt-1 text-xs text-slate-500">
                        <span className="line-through">${formatPrice(charge.normal_price!)}</span>{' '}
                        <b className="text-emerald-700">Precio fundador: ahorras ${formatPrice(charge.normal_price! - (charge.amount || 0))}</b>
                    </p>
                )}
                <p className="mt-1 text-3xl font-extrabold tabular-nums text-slate-900">${formatPrice(charge.amount || 0)}</p>
                <p className="mt-1 text-xs text-slate-500">
                    {charge.renewal_price ? `IVA incluido. Cubre 2 años; después renuevas por ${renewalText(charge.renewal_price, 'CLP')}, sin cobros automáticos.` : 'Un solo pago, IVA incluido. Sin vencimiento.'}
                </p>
                {charge.founder && charge.online && <p className="mt-1 text-xs text-slate-500">Al abrir el pago te guardamos el cupo por una hora.</p>}
            </div>
            <div className="space-y-3">
                {charge.online && <div><PayButton onPay={() => payPending(uuid, charge.amount)} /></div>}
                {whatsapp}
            </div>
            {charge.online && (
                <p className="mt-5 flex items-center justify-center gap-1.5 text-xs text-slate-500">
                    <Lock size={12} /> Pagas en la página segura de Mercado Pago.
                </p>
            )}
        </PaymentShell>
    );
}
