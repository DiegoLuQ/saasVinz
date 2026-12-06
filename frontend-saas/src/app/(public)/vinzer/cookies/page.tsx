import type { Metadata } from 'next';
import { siteUrl } from '@/lib/vinzer/site';
import LegalPage, { legalContactEmail } from '@/components/vinzer/LegalPage';
import { cookiesDoc } from '@/lib/vinzer/legal';


export const metadata: Metadata = {
    // Metadata propia (SEO_MASTER_VINZER_V2 §3.12); el texto legal de lib/vinzer/legal.ts no cambia.
    title: 'Política de cookies | Vinzer',
    description: 'Conoce el uso de cookies y tecnologías similares en el sitio web y los servicios de Vinzer.',
    alternates: { canonical: siteUrl('/cookies') },
};

export default async function Page() {
    return <LegalPage doc={cookiesDoc(await legalContactEmail())} />;
}
