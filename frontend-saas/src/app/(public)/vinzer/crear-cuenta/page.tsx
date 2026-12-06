import type { Metadata } from 'next';
import { siteUrl } from '@/lib/vinzer/site';
import CrearCuentaClient from '@/components/vinzer/CrearCuentaClient';

export const metadata: Metadata = {
    title: 'Crear cuenta para tu crematorio | Vinzer',
    description: 'Crea la cuenta de tu crematorio en Vinzer y comienza a organizar tus solicitudes, órdenes y seguimiento de servicios.',
    alternates: { canonical: siteUrl('/crear-cuenta') },
};

export default function CrearCuentaPage() {
    return <CrearCuentaClient />;
}
