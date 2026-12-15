import { DEFAULT_BACKDROP_DIM, radiusFrac } from '@/lib/admin/imageTemplates/backdrop';
import { featherFrac } from '@/lib/admin/imageTemplates/feather';
import type { AspectRatio, ImageTemplate, Layer, PhotoLayer, TemplateDefinition, TextBinding } from '@/lib/admin/imageTemplates/types';

/**
 * Plantillas de video (kind 'video'): fondo, adornos y datos fijos + UN marco «Foto de la
 * mascota». El video de fotos pasa cada foto por ese marco. Para no redibujar la plantilla
 * en cada cuadro se separa en partes que se dibujan una sola vez:
 *  - under: fondo + capas bajo el marco (incluye el resplandor del marco),
 *  - over:  capas sobre el marco (transparente),
 *  - names: capas que cambian con cada mascota (su nombre), una imagen transparente por foto.
 */

/** Datos que cambian en cada foto del video. */
export const PER_SLIDE_BINDINGS: TextBinding[] = ['pet_name'];

/** Datos que puede usar una plantilla de video. */
export const VIDEO_BINDINGS: TextBinding[] = [
    'pet_name', 'period_label', 'period_count', 'date', 'phrase', 'static',
    'tenant_name', 'tenant_rut', 'tenant_phone', 'tenant_email', 'tenant_address', 'tenant_city', 'tenant_legal_rep',
    'tenant_instagram', 'tenant_facebook', 'tenant_tiktok', 'tenant_youtube', 'tenant_website', 'tenant_whatsapp',
];

/** Formatos de video que una plantilla de video puede usar. */
export const VIDEO_TEMPLATE_RATIOS: AspectRatio[] = ['9:16', '4:5', '3:4', '1:1'];

/** Ancho de referencia del lienzo de plantillas (TemplateCanvasImpl): grosores en px a ese ancho. */
const REF_WIDTH = 520;

const isPerSlide = (l: Layer) => l.type === 'text' && PER_SLIDE_BINDINGS.includes(l.binding);

/** Marco «Foto de la mascota»: la única capa de foto (null si no hay o hay más de una). */
export function videoFrameLayer(t: Pick<ImageTemplate, 'definition'> | null | undefined): PhotoLayer | null {
    const photos = (t?.definition?.layers || []).filter((l): l is PhotoLayer => l.type === 'photo');
    return photos.length === 1 ? photos[0] : null;
}

/** ¿Sirve como plantilla de video? Tipo video, activa, con un solo marco y algún formato de video. */
export function fitsVideoTemplate(t: ImageTemplate): boolean {
    return (t.kind === 'video') && t.is_active && !!videoFrameLayer(t)
        && (t.supported_ratios || []).some(r => VIDEO_TEMPLATE_RATIOS.includes(r));
}

export interface FrameGeometry {
    /** Caja del marco en fracciones del lienzo (0..1). */
    x: number; y: number; w: number; h: number;
    shape: PhotoLayer['shape'];
    /** Redondeo (fracción del lado menor) de la forma «Redondeada». */
    radius: number;
    /** Fondo = la foto de cada mascota ampliada y desenfocada, con este oscurecido (0–1). null = fondo de la plantilla. */
    backdropDim: number | null;
    /** Grosor del borde en fracción del ancho del lienzo. */
    border: number;
    borderColor: string;
    /** Difuminar borde: fracción del lado menor que se desvanece (0 = borde nítido). */
    feather: number;
}

export function frameGeometry(layer: PhotoLayer): FrameGeometry {
    const w = layer.width / 100;
    const h = layer.height / 100;
    return {
        x: layer.x / 100 - w / 2, y: layer.y / 100 - h / 2, w, h,
        shape: layer.shape,
        radius: radiusFrac(layer),
        backdropDim: layer.backdrop ? Math.max(0, Math.min(90, layer.backdrop_dim ?? DEFAULT_BACKDROP_DIM)) / 100 : null,
        border: (layer.border_width || 0) / REF_WIDTH,
        borderColor: layer.border_color || '#ffffff',
        feather: featherFrac(layer),
    };
}

const TRANSPARENT = { type: 'color' as const, value: 'rgba(0,0,0,0)', opacity: 0 };

/** Separa la plantilla en las partes que se dibujan una sola vez y la que cambia por foto. */
export function splitVideoTemplate(def: TemplateDefinition): { under: TemplateDefinition; over: TemplateDefinition | null; names: TemplateDefinition | null } {
    const idx = def.layers.findIndex(l => l.type === 'photo');
    const below = def.layers.slice(0, Math.max(idx, 0)).filter(l => !isPerSlide(l));
    const above = idx < 0 ? [] : def.layers.slice(idx + 1).filter(l => !isPerSlide(l) && l.type !== 'photo');
    const names = def.layers.filter(isPerSlide);
    // El marco va en «under» sin foto: dibuja su resplandor; la foto se pinta encima en cada cuadro.
    // Difuminado: sin resplandor y su relleno vacío se vería a través del desvanecido, así que no va.
    const frameLayer = idx >= 0 ? def.layers[idx] : null;
    const frame = frameLayer && !(frameLayer.type === 'photo' && featherFrac(frameLayer) > 0) ? [frameLayer] : [];
    return {
        under: { background: def.background, layers: [...below, ...frame] },
        over: above.length ? { background: TRANSPARENT, layers: above } : null,
        names: names.length ? { background: TRANSPARENT, layers: names } : null,
    };
}

/** ¿El fondo es la foto desenfocada? (la parte de abajo entonces es transparente). */
export const hasPhotoBackdrop = (def: TemplateDefinition) => def.layers.some(l => l.type === 'photo' && !!l.backdrop);

/** Partes ya dibujadas de una plantilla de video, listas para el motor. */
export interface VideoFramePlates {
    under: Blob;
    over: Blob | null;
    geometry: FrameGeometry;
}
