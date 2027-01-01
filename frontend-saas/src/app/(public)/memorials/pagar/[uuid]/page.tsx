import type { Metadata } from 'next';
import PayMemorialClient from './PayMemorialClient';

// Enlace del correo «Recibimos el memorial»: pagar un memorial pendiente.
export const metadata: Metadata = { title: 'Pagar el memorial · Vinzer Memorial', robots: { index: false, follow: false } };

export default async function PayMemorialPage({ params }: { params: Promise<{ uuid: string }> }) {
    return <PayMemorialClient uuid={(await params).uuid} />;
}
