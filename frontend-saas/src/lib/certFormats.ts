/**
 * Formatos del certificado con imagen de fondo (`sections_config.aspect_ratio`).
 * - Pantalla: 16:9 / 4:3 / 3:4 (se imprimen en A4 ajustados).
 * - Papel: Carta 216×279 mm, Oficio 216×330 mm (oficio chileno 8,5"×13"), A4 210×297 mm,
 *   vertical u horizontal: el diseño tiene la proporción exacta de la hoja y se imprime y
 *   descarga a ese tamaño. Espejo en backend/app/utils/certificates.py (`CERT_FORMATS`).
 */

export type CertPaper = 'carta' | 'oficio' | 'a4';
export type CertOrientation = 'v' | 'h';

export interface CertFormat {
    id: string;
    label: string;
    w: number;
    h: number;
    paper?: { key: CertPaper; name: string; wMm: number; hMm: number };
}

const PAPERS: Record<CertPaper, { name: string; short: number; long: number }> = {
    carta: { name: 'Carta', short: 216, long: 279 },
    oficio: { name: 'Oficio', short: 216, long: 330 },
    a4: { name: 'A4', short: 210, long: 297 },
};

export const SCREEN_FORMATS: CertFormat[] = [
    { id: '16:9', label: '16:9', w: 16, h: 9 },
    { id: '4:3', label: '4:3', w: 4, h: 3 },
    { id: '3:4', label: '3:4', w: 3, h: 4 },
];

export const PAPER_KEYS = Object.keys(PAPERS) as CertPaper[];

export function paperFormatId(paper: CertPaper, o: CertOrientation): string {
    return `${paper}-${o}`;
}

export function certFormat(id: string | null | undefined): CertFormat {
    const screen = SCREEN_FORMATS.find(f => f.id === id);
    if (screen) return screen;
    const m = /^(carta|oficio|a4)-(v|h)$/.exec(id ?? '');
    if (m) {
        const p = PAPERS[m[1] as CertPaper];
        const v = m[2] === 'v';
        const [wMm, hMm] = v ? [p.short, p.long] : [p.long, p.short];
        return {
            id: id!, label: `${p.name} ${v ? 'vertical' : 'horizontal'}`, w: wMm, h: hMm,
            paper: { key: m[1] as CertPaper, name: p.name, wMm, hMm },
        };
    }
    return SCREEN_FORMATS[0];
}

/** padding-bottom (%) del lienzo: alto / ancho × 100. */
export const certPadding = (id: string | null | undefined) => { const f = certFormat(id); return (f.h / f.w) * 100; };
/** ancho / alto (para el recortador). */
export const certRatio = (id: string | null | undefined) => { const f = certFormat(id); return f.w / f.h; };
