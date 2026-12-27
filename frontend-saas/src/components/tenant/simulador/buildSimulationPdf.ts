import { createElement } from 'react';
import { webpUrlToPngDataUri } from '@/lib/tenant/imageToPngBase64';
import type { SimulationPdfProps } from './SimulationPDF';

/** El logo pasa por el proxy de imágenes (otro dominio) y a PNG: react-pdf no lee WebP. */
async function logoPng(url?: string | null): Promise<string | null> {
    if (!url) return null;
    const abs = /^(https?:|data:)/.test(url) ? url : `${process.env.NEXT_PUBLIC_API_URL || ''}${url.startsWith('/') ? '' : '/'}${url}`;
    try {
        return await webpUrlToPngDataUri(abs.startsWith('data:') ? abs : `/api/image-proxy?url=${encodeURIComponent(abs)}`);
    } catch {
        return null; // sin logo, sale el nombre
    }
}

/** Informe PDF de la simulación, armado en el navegador (react-pdf se carga solo al usarlo). */
export async function buildSimulationPdf(p: Omit<SimulationPdfProps, 'logo'> & { logoUrl?: string | null }): Promise<Blob> {
    const { logoUrl, ...props } = p;
    const [{ pdf }, { default: SimulationPDF }, logo] = await Promise.all([
        import('@react-pdf/renderer'), import('./SimulationPDF'), logoPng(logoUrl),
    ]);
    return pdf(createElement(SimulationPDF, { ...props, logo }) as unknown as Parameters<typeof pdf>[0]).toBlob();
}
