import React from 'react';
import type { Metadata } from 'next';
import VinzerTourClient from '@/components/vinzer/VinzerTourClient';
import { SITE_URL, siteUrl } from '@/lib/vinzer/site';
import { fetchTourContent, videoThumbnail } from '@/lib/vinzer/tourContent';
import { fetchPublicPlans } from '@/lib/api/plans';
import { plansOfferSchema } from '@/lib/vinzer/offerSchema';

export const metadata: Metadata = {
    metadataBase: new URL(SITE_URL),
    title: 'Tour de Vinzer | Conoce el software para crematorios de mascotas',
    description: 'Explora el funcionamiento de Vinzer y conoce cómo organizar solicitudes, órdenes, etapas de trabajo, seguimiento para familias y documentos de tu crematorio.',
    robots: "index, follow",
    alternates: {
        canonical: siteUrl('/tour'),
    },
    openGraph: {
        title: 'Tour de Vinzer | Conoce el software para crematorios de mascotas',
        description: 'Explora el funcionamiento de Vinzer: solicitudes, órdenes, etapas con fotos, seguimiento para familias y certificados en PDF.',
        url: siteUrl('/tour'),
        siteName: 'Vinzer',
        locale: 'es_CL',
        type: 'website',
        images: [
            {
                url: '/images/og-image-vinzer.jpg',
                width: 1200,
                height: 630,
                alt: 'Captura general de la plataforma Vinzer para crematorios de mascotas',
            },
        ],
    },
    twitter: {
        card: 'summary_large_image',
        title: 'Tour de Vinzer | Conoce el software para crematorios de mascotas',
        description: 'Explora el funcionamiento de Vinzer: solicitudes, órdenes, etapas con fotos, seguimiento para familias y certificados en PDF.',
        images: ['/images/og-image-vinzer.jpg'],
    },
};

export default async function VinzerTourPage() {
    // Contenido editable en Admin → Configuración → «Tour del software»
    const [content, plans] = await Promise.all([fetchTourContent(), fetchPublicPlans()]);
    const thumb = content.video_url ? videoThumbnail(content.video_url) : null;
    const offers = plansOfferSchema(plans);
    // JSON-LD Structured Data for high-rank Google indexing
    const jsonLd = {
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'BreadcrumbList',
                'itemListElement': [
                    {
                        '@type': 'ListItem',
                        'position': 1,
                        'name': 'Inicio',
                        'item': SITE_URL
                    },
                    {
                        '@type': 'ListItem',
                        'position': 2,
                        'name': 'Tour del Software',
                        'item': siteUrl('/tour')
                    }
                ]
            },
            {
                '@type': 'SoftwareApplication',
                'name': 'Vinzer - Software para Crematorios de Mascotas',
                'applicationCategory': 'BusinessApplication',
                'operatingSystem': 'Web, Cloud, Responsive Mobile & Desktop',
                'description': 'Plataforma SaaS para la gestión operativa, trazabilidad con código único, registro fotográfico por etapas y portal para familias en crematorios de mascotas.',
                ...(offers ? { 'offers': offers } : {}),
            },
            ...(content.video_url ? [{
                '@type': 'VideoObject',
                'name': 'Demostración en Video del Sistema Vinzer',
                'description': 'Paso a paso de cómo opera el sistema Vinzer: desde la admisión en recepción hasta la emisión del certificado de cremación en PDF.',
                ...(thumb ? { 'thumbnailUrl': thumb } : {}),
                'uploadDate': '2026-01-15T08:00:00+00:00',
                'embedUrl': content.video_url
            }] : [])
        ]
    };

    return (
        <>
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
            />
            <VinzerTourClient content={content} />
        </>
    );
}
