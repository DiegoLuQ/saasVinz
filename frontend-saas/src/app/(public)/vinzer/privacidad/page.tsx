import type { Metadata } from 'next';
import { siteUrl } from '@/lib/vinzer/site';
import LegalPage, { legalContactEmail } from '@/components/vinzer/LegalPage';
import { privacyDoc } from '@/lib/vinzer/legal';


export const metadata: Metadata = {
    // Metadata propia (SEO_MASTER_VINZER_V2 §3.12); el texto legal de lib/vinzer/legal.ts no cambia.
    title: 'Política de privacidad | Vinzer',
    description: 'Conoce cómo Vinzer trata y protege los datos personales asociados al uso de sus servicios.',
    alternates: { canonical: siteUrl('/privacidad') },
};

export default async function Page() {
    return <LegalPage doc={privacyDoc(await legalContactEmail())} />;
}
