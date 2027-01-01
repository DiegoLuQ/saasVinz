import { Clock, KeyRound, MessageCircle } from 'lucide-react';
import PaymentShell, { primaryBtn, secondaryBtn } from '@/components/memorial/payment/PaymentShell';
import { whatsappLink } from '@/lib/memorialLanding';
import { payPath } from '@/lib/memorialPayments';

/** Lo único que se ve de un memorial sin pagar: el servidor no entrega sus fotos ni sus textos. */
export default function PendingMemorial({ uuid, petName, payable, locale = 'es' }: {
    uuid: string;
    petName?: string | null;
    payable: boolean;
    locale?: 'es' | 'en';
}) {
    const en = locale === 'en';
    const name = petName || (en ? 'your pet' : 'tu mascota');
    return (
        <PaymentShell icon={<Clock size={28} />} title={en ? `${name}’s memorial is almost ready` : `El memorial de ${name} está casi listo`}>
            <p className="mb-6 mt-3 text-sm leading-relaxed text-slate-600">
                {en
                    ? 'It is saved and will be published as soon as the payment is confirmed. Until then nobody can see it.'
                    : 'Está guardado y se publicará en cuanto se confirme el pago. Mientras tanto, nadie puede verlo.'}
            </p>
            <div className="space-y-3">
                {payable ? (
                    <a href={payPath(uuid)} className={primaryBtn}>{en ? 'Complete the payment' : 'Completar el pago'}</a>
                ) : (
                    <a href={whatsappLink(`Hola, quiero publicar el memorial de ${name}. ID del memorial: ${uuid}`)}
                        target="_blank" rel="noopener noreferrer" className={primaryBtn}>
                        <MessageCircle size={16} /> {en ? 'Write on WhatsApp' : 'Escribir por WhatsApp'}
                    </a>
                )}
                <a href={`/memorials/m/${uuid}/login`} className={secondaryBtn}>
                    <KeyRound size={16} /> {en ? 'Manage with my PIN' : 'Administrar con mi PIN'}
                </a>
            </div>
        </PaymentShell>
    );
}
