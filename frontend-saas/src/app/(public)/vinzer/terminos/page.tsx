import type { Metadata } from 'next';
import { siteUrl } from '@/lib/vinzer/site';
import LegalPage, { legalContactEmail } from '@/components/vinzer/LegalPage';
import { termsDoc } from '@/lib/vinzer/legal';


export const metadata: Metadata = {
    // Metadata propia (SEO_MASTER_VINZER_V2 §3.12); el texto legal de lib/vinzer/legal.ts no cambia.
    title: 'Términos del servicio | Vinzer',
    description: 'Consulta las condiciones de uso de la plataforma Vinzer y las responsabilidades de sus usuarios.',
    alternates: { canonical: siteUrl('/terminos') },
};

export default async function Page() {
    return <LegalPage doc={termsDoc(await legalContactEmail())} />;
}
