import React from 'react';
import type { Metadata } from 'next';
import VinzerLandingClient from '@/components/vinzer/VinzerLandingClient';
import { fetchPlanHighlights, fetchPublicPlans, type PublicPlan } from '@/lib/api/plans';
import { plansOfferSchema } from '@/lib/vinzer/offerSchema';
import { VINZER_FAQS } from '@/lib/vinzer-faqs';
import { DEFAULT_OG_IMAGE, HOME_DESCRIPTION, HOME_TITLE, SITE_URL } from '@/lib/vinzer/site';

/** Configuración editable de la landing (imágenes, video, galería, WhatsApp, imagen al compartir). */
async function fetchLandingConfig(): Promise<{ seo?: { ogImage?: string }; [key: string]: unknown } | null> {
    try {
        const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const response = await fetch(`${baseUrl}/api/public/landing-config`, { next: { tags: ['landing-config'] } });
        if (!response.ok) return null;
        return (await response.json()).config ?? null;
    } catch (error) {
        console.error('Error fetching landing config on root domain page:', error);
        return null;
    }
}

// Título, descripción y canonical salen del código (lib/vinzer/site.ts); de la base solo la imagen al compartir.
export async function generateMetadata(): Promise<Metadata> {
    const config = await fetchLandingConfig();
    const ogImage = config?.seo?.ogImage || undefined;
    return {
        metadataBase: new URL(SITE_URL),
        title: HOME_TITLE,
        description: HOME_DESCRIPTION,
        robots: 'index, follow',
        openGraph: {
            title: HOME_TITLE,
            description: HOME_DESCRIPTION,
            images: ogImage
                ? [{ url: ogImage }]
                : [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: 'Panel de gestión de Vinzer' }],
            url: SITE_URL,
            siteName: 'Vinzer',
            locale: 'es_CL',
            type: 'website',
        },
        twitter: {
            card: 'summary_large_image',
            title: HOME_TITLE,
            description: HOME_DESCRIPTION,
            images: [ogImage || DEFAULT_OG_IMAGE],
        },
        alternates: { canonical: SITE_URL },
    };
}

export default async function VinzerLandingPage() {
    // Los planes se leen en el servidor para que los precios queden en el HTML
    // (SEO) y salgan de la misma tabla que aplica los topes en el backend.
    const [plans, highlights] = await Promise.all([fetchPublicPlans(), fetchPlanHighlights()]);

    const config = await fetchLandingConfig();

    return (
        <>
            {/* Structured Schema JSON-LD can be here */}
            <VinzerLandingPageSchema plans={plans} />
            <VinzerLandingClient initialConfig={config} initialPlans={plans} initialHighlights={highlights} />
        </>
    );
}

function VinzerLandingPageSchema({ plans }: { plans: PublicPlan[] | null }) {
    // SoftwareApplication. El precio sale de los planes de la base (plansOfferSchema). Sin valoraciones:
    // solo se podrán agregar cuando existan reseñas reales y visibles en la página (política de Google).
    const offers = plansOfferSchema(plans);
    const softwareSchema = {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        'name': 'Vinzer',
        'url': SITE_URL,
        'operatingSystem': 'Web',
        'applicationCategory': 'BusinessApplication',
        'description': HOME_DESCRIPTION,
        ...(offers ? { offers } : {}),
    };

    // Definición de Esquema JSON-LD para FAQPage (Rich Snippets).
    // Se genera desde VINZER_FAQS, la misma fuente que alimenta el acordeón:
    // duplicar el texto aquí hacía que el schema y la página se desincronizaran.
    const faqSchema = {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        'mainEntity': VINZER_FAQS.map((faq) => ({
            '@type': 'Question',
            'name': faq.q,
            'acceptedAnswer': {
                '@type': 'Answer',
                'text': faq.a,
            },
        })),
    };

    return (
        <>
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(softwareSchema) }}
            />
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
            />
        </>
    );
}
