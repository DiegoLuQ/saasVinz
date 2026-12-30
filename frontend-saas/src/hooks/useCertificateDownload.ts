import { useState } from 'react';
import { apiRequest } from '@/lib/tenant/api';
import { downloadHtmlAsPdf, pdfFileName } from '@/lib/certPdf';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

/** Descarga en PDF un certificado ya emitido. `downloading` = id en curso. */
export function useCertificateDownload() {
    const { showToast } = useToast();
    const [downloading, setDownloading] = useState<number | null>(null);
    const download = async (cert: { id: number; number: string }, petName: string) => {
        if (downloading) return;
        setDownloading(cert.id);
        try {
            const res = await apiRequest(`/api/internal/ops-records/certificates/${cert.id}/content`);
            await downloadHtmlAsPdf(res.html_content, pdfFileName(`certificado_${petName}_${cert.number}`));
        } catch (err: unknown) {
            showToast(err instanceof Error ? err.message : 'No se pudo descargar el certificado', 'error');
        } finally {
            setDownloading(null);
        }
    };
    return { download, downloading };
}
