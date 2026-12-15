/**
 * «Difuminar borde» de las fotos de las plantillas (capa Foto y casillas del Collage):
 * la foto se desvanece hacia afuera siguiendo su forma (círculo, redondeada o rectángulo).
 * Se usa igual en el lienzo (editor, collages, diseños) y en el motor de video.
 *
 * Técnica: una máscara con la forma reducida y su sombra desenfocada (shadowBlur funciona en
 * todos los navegadores, a diferencia de ctx.filter), aplicada con «destination-in».
 */

export type FeatherShape = 'circle' | 'square' | 'rounded';

/** Intensidad por defecto (% del lado menor que ocupa el desvanecido). */
export const DEFAULT_FEATHER = 15;
export const FEATHER_MIN = 3;
export const FEATHER_MAX = 40;

/** Fracción del lado menor que se desvanece (0 = sin difuminado). */
export function featherFrac(layer: { feather?: boolean | null; feather_size?: number | null }): number {
    if (!layer.feather) return 0;
    const v = typeof layer.feather_size === 'number' && Number.isFinite(layer.feather_size) ? layer.feather_size : DEFAULT_FEATHER;
    return Math.max(FEATHER_MIN, Math.min(FEATHER_MAX, v)) / 100;
}

/** Contorno de la forma dentro de la caja (x, y, w, h). */
export function tracePath(ctx: CanvasRenderingContext2D, shape: FeatherShape, x: number, y: number, w: number, h: number, rFrac: number) {
    ctx.beginPath();
    if (shape === 'circle') {
        ctx.ellipse(x + w / 2, y + h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2);
    } else if (shape === 'rounded') {
        const rr = Math.max(0, Math.min(w, h) * rFrac);
        ctx.moveTo(x + rr, y);
        ctx.lineTo(x + w - rr, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
        ctx.lineTo(x + w, y + h - rr);
        ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
        ctx.lineTo(x + rr, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
        ctx.lineTo(x, y + rr);
        ctx.quadraticCurveTo(x, y, x + rr, y);
    } else {
        ctx.rect(x, y, w, h);
    }
    ctx.closePath();
}

function newCanvas(w: number, h: number): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
}

const MASKS = new Map<string, HTMLCanvasElement>();
const MASKS_MAX = 64;

/**
 * Máscara w×h (px enteros): opaca en el centro y transparente en el borde de la forma.
 * `frac` = fracción del lado menor que ocupa el desvanecido.
 */
export function featherMask(w: number, h: number, shape: FeatherShape, rFrac: number, frac: number): HTMLCanvasElement {
    const W = Math.max(1, Math.round(w));
    const H = Math.max(1, Math.round(h));
    const key = `${W}x${H}|${shape}|${rFrac.toFixed(3)}|${frac.toFixed(3)}`;
    const hit = MASKS.get(key);
    if (hit) return hit;
    const c = newCanvas(W, H);
    const ctx = c.getContext('2d');
    if (ctx) {
        // Banda de desvanecido: f px. La forma reducida en f/2 con sombra de desenfoque f/2
        // queda al 50 % a mitad de la banda y casi en 0 en el borde original.
        const f = Math.min(Math.min(W, H) * frac, Math.min(W, H) * 0.45);
        const inset = f / 2;
        const iw = Math.max(1, W - inset * 2);
        const ih = Math.max(1, H - inset * 2);
        // La forma reducida conserva su redondeo en px (el contorno sigue paralelo al original).
        const r = shape === 'rounded' ? Math.max(0, Math.min(W, H) * rFrac - inset) / Math.max(1, Math.min(iw, ih)) : rFrac;
        // Se dibuja la forma fuera del lienzo y solo su sombra cae dentro.
        const off = W + H + f * 4;
        ctx.shadowColor = '#000';
        ctx.shadowBlur = f / 2;
        ctx.shadowOffsetX = off;
        ctx.fillStyle = '#000';
        tracePath(ctx, shape, inset - off, inset, iw, ih, r);
        ctx.fill();
    }
    if (MASKS.size >= MASKS_MAX) MASKS.delete(MASKS.keys().next().value as string);
    MASKS.set(key, c);
    return c;
}

/**
 * Foto recortada «cover» en una caja w×h (px de dibujo) con el borde difuminado.
 * `scale` = resolución extra (el lienzo se exporta a 1080 px). Sin imagen = color de relleno.
 */
export function featheredPhoto(
    img: CanvasImageSource | null, iw: number, ih: number, w: number, h: number,
    shape: FeatherShape, rFrac: number, frac: number,
    opts: { scale?: number; zoom?: number; offsetX?: number; offsetY?: number; placeholder?: string } = {},
): HTMLCanvasElement {
    const s = opts.scale ?? 1;
    const W = Math.max(1, Math.round(w * s));
    const H = Math.max(1, Math.round(h * s));
    const c = newCanvas(W, H);
    const ctx = c.getContext('2d');
    if (!ctx) return c;
    if (img && iw > 0 && ih > 0) {
        const k = Math.max(W / iw, H / ih) * (opts.zoom ?? 1);
        const dw = iw * k;
        const dh = ih * k;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, (W - dw) / 2 + ((opts.offsetX ?? 0) / 100) * W, (H - dh) / 2 + ((opts.offsetY ?? 0) / 100) * H, dw, dh);
    } else {
        ctx.fillStyle = opts.placeholder || '#1f2937';
        ctx.fillRect(0, 0, W, H);
    }
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(featherMask(W, H, shape, rFrac, frac), 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    return c;
}
