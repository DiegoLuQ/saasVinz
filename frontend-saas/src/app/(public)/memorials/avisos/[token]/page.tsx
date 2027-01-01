import type { Metadata } from 'next';
import NoticeSubscriptionClient from './NoticeSubscriptionClient';

// Enlace «No recibir más…» de los correos de memoriales.
export const metadata: Metadata = { title: 'Tus avisos · Vinzer Memorial', robots: { index: false, follow: false } };

export default async function NoticesPage({ params }: { params: Promise<{ token: string }> }) {
    return <NoticeSubscriptionClient token={(await params).token} />;
}
