import { createElement } from 'react';
import { apiRequest } from '@/lib/admin/api';
import { MARKET_API, fmtDate, type CrematoryFull, type Improvements, type MarketMeta } from '@/lib/admin/marketStudy';
import { imageAsPng } from '@/components/diagnostics/buildDiagnosticPdf';
import type { ReportImage, ReportOptions } from './MarketReportPDF';

export const PDF_MAX_IMAGES = 24;

async function asDataUrl(url: string): Promise<string | null> {
    try {
        const r = await fetch(url, { credentials: 'include' });
        if (!r.ok) return null;
        const blob = await r.blob();
        return await new Promise(res => {
            const fr = new FileReader();
            fr.onload = () => res(fr.result as string);
            fr.onerror = () => res(null);
            fr.readAsDataURL(blob);
        });
    } catch {
        return null;
    }
}

/** Informe PDF del crematorio, armado en el navegador (react-pdf se carga solo al usarlo).
 *  Las imágenes llegan como JPEG desde `/images/{id}/preview` (react-pdf no lee WebP). */
export async function buildMarketPdf(c: CrematoryFull, meta: MarketMeta | undefined, options: ReportOptions): Promise<Blob> {
    const label = (list: { key: string; label: string }[] | undefined, k: string) => list?.find(x => x.key === k)?.label ?? k;

    const imgs = options.images ? c.images.slice(0, PDF_MAX_IMAGES) : [];
    const [{ pdf }, { default: MarketReportPDF }, logo, improvements, sources] = await Promise.all([
        import('@react-pdf/renderer'),
        import('./MarketReportPDF'),
        imageAsPng('/logo-vinzer.webp'),
        options.improvements && c.improvements
            ? apiRequest(`${MARKET_API}/${c.id}/improvements`).then((r: Improvements) => r.text).catch(() => '')
            : Promise.resolve(''),
        Promise.all(imgs.map(i => asDataUrl(`${MARKET_API}/${c.id}/images/${i.id}/preview?w=900`))),
    ]);

    const images: ReportImage[] = imgs.flatMap((i, n) => sources[n] ? [{
        src: sources[n]!,
        caption: label(meta?.image_kinds, i.kind) + (i.caption ? ` · ${i.caption}` : ''),
        meta: [label(meta?.image_sources, i.source), i.taken_on ? fmtDate(i.taken_on) : null].filter(Boolean).join(' · '),
    }] : []);

    const el = createElement(MarketReportPDF, { c, meta, logo, images, improvements, options });
    return pdf(el as unknown as Parameters<typeof pdf>[0]).toBlob();
}
