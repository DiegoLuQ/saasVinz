/** Redondeo y fondo desenfocado de las fotos de las plantillas (lienzo, editor y video). */

/** Redondeo por defecto de la forma «Redondeada» (% del lado menor). */
export const DEFAULT_RADIUS = 18;
/** Redondeo por defecto de las casillas de los collages tipo Diseño. */
export const LAYOUT_RADIUS = 6;
/** Oscurecido por defecto del fondo con la foto desenfocada (%). */
export const DEFAULT_BACKDROP_DIM = 35;

/** Redondeo de una capa como fracción del lado menor (0 a 0,5). */
export function radiusFrac(layer: { radius?: number | null }, fallback = DEFAULT_RADIUS): number {
    const v = typeof layer.radius === 'number' && Number.isFinite(layer.radius) ? layer.radius : fallback;
    return Math.max(0, Math.min(50, v)) / 100;
}

/**
 * La foto recortada para cubrir un lienzo W×H, muy reducida y desenfocada: al ampliarla
 * queda un fondo suave. Se calcula una vez por foto (es barata de dibujar en cada cuadro).
 */
export function blurredCover(img: CanvasImageSource, iw: number, ih: number, W: number, H: number): HTMLCanvasElement {
    const w = 48;
    const h = Math.max(1, Math.round((w * H) / W));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d');
    if (x && iw > 0 && ih > 0) {
        const s = Math.max(w / iw, h / ih) * 1.12;
        x.filter = 'blur(2px)';
        x.drawImage(img, (w - iw * s) / 2, (h - ih * s) / 2, iw * s, ih * s);
    }
    return c;
}
