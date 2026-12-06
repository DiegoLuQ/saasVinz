import type { Metadata } from 'next';
import DiagnosticoClient from '@/components/vinzer/diagnostico/DiagnosticoClient';
import { siteUrl } from '@/lib/vinzer/site';
import { DIAG_FAQS } from '@/lib/vinzer/diagnosticoContent';

const TITLE = 'Diagnóstico gratuito para crematorios de mascotas | Vinzer';
const DESCRIPTION = 'Evalúa cómo gestionas las solicitudes, órdenes, trazabilidad y comunicación con las familias de tu crematorio. Obtén un diagnóstico para identificar oportunidades de mejora.';

const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: DIAG_FAQS.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
};

export const metadata: Metadata = {
    title: TITLE,
    description: DESCRIPTION,
    alternates: { canonical: siteUrl('/diagnostico') },
    openGraph: {
        title: TITLE,
        description: DESCRIPTION,
        url: siteUrl('/diagnostico'),
        images: [{ url: '/images/og-image-vinzer.jpg', width: 1200, height: 630 }],
        type: 'website',
        locale: 'es_CL',
    },
};

export default function DiagnosticoPage() {
    return (
        <>
            <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }} />
            <DiagnosticoClient />
        </>
    );
}
