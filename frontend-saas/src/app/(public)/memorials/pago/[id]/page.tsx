import type { Metadata } from 'next';
import PaymentResultClient from './PaymentResultClient';

// Página de regreso de Mercado Pago. Los datos que trae la dirección no se usan: se pregunta al servidor.
export const metadata: Metadata = { title: 'Tu pago · Vinzer Memorial', robots: { index: false, follow: false } };

export default async function PaymentResultPage({ params }: { params: Promise<{ id: string }> }) {
    return <PaymentResultClient id={(await params).id} />;
}
