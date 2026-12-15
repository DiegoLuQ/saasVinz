/**
 * Videos de homenaje en el NAVEGADOR (nunca en el servidor: el VPS tiene 2 núcleos).
 *
 * Cada diapositiva (foto de una mascota o imagen de un collage) dura `secondsPerSlide`;
 * entre una y otra hay un fundido cruzado suave (TRANSITION_S, curva lenta al inicio y
 * al final) que se solapa con su tiempo, así el video no se alarga. Durante cada foto hay
 * un acercamiento leve (ZOOM) y el video empieza desde negro y termina en negro.
 * El logo del crematorio va en una esquina, sobre una pastilla clara para que se lea
 * sobre cualquier foto; sin logo se escribe el nombre del crematorio.
 *
 * Codificación: WebCodecs `VideoEncoder` H.264 + mp4-muxer → MP4 que Instagram acepta.
 * Las imágenes se decodifican de a pocas (la actual y la siguiente) para no llenar la
 * memoria con 90 fotos.
 */
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { toLocalProxy } from '@/lib/admin/imageTemplates/proxy';
import type { FrameGeometry, VideoFramePlates } from '@/lib/video/videoTemplate';
import { blurredCover } from '@/lib/admin/imageTemplates/backdrop';
import { featherMask, tracePath } from '@/lib/admin/imageTemplates/feather';

export const FPS = 30;
export const TRANSITION_S = 0.8;
const FADE_IN_S = 0.6;
const FADE_OUT_S = 0.8;
const ZOOM = 0.03;

export type VideoFormat = '9:16' | '4:5' | '3:4' | '1:1';
export type LogoCorner = 'br' | 'bl' | 'tr' | 'tl';

export const VIDEO_FORMATS: { value: VideoFormat; label: string; hint: string; width: number; height: number }[] = [
    { value: '9:16', label: 'Reels / Historias', hint: '9:16 · 1080×1920', width: 1080, height: 1920 },
    { value: '4:5', label: 'Publicación', hint: '4:5 · 1080×1350', width: 1080, height: 1350 },
    { value: '3:4', label: 'Vertical', hint: '3:4 · 1080×1440', width: 1080, height: 1440 },
    { value: '1:1', label: 'Cuadrado', hint: '1:1 · 1080×1080', width: 1080, height: 1080 },
];

export const LOGO_CORNERS: { value: LogoCorner; label: string }[] = [
    { value: 'br', label: 'Abajo a la derecha' },
    { value: 'bl', label: 'Abajo a la izquierda' },
    { value: 'tr', label: 'Arriba a la derecha' },
    { value: 'tl', label: 'Arriba a la izquierda' },
];

export interface Slide {
    /** URL de la imagen (se pasa por el proxy) o un Blob ya generado (collage). */
    src: string | Blob;
    /** Nombre que se escribe al pie (vacío = sin nombre). */
    name?: string;
    /** Con plantilla de video: su nombre ya dibujado con la letra de la plantilla (transparente). */
    overlay?: Blob | null;
}

export interface Brand {
    show: boolean;
    corner: LogoCorner;
    /** Sin pastilla clara detrás (solo una sombra suave para que se lea). */
    plain?: boolean;
    logoUrl?: string | null;
    name: string;
}

export interface VideoOptions {
    width: number;
    height: number;
    secondsPerSlide: number;
    /** Encuadre de cada diapositiva: cover (fotos) o contain sobre fondo (collages). */
    fit: 'cover' | 'contain';
    brand: Brand;
    /** Melodía de la Biblioteca (la misma de los memoriales); null = sin música. */
    musicUrl?: string | null;
    /** Letra y tamaño del nombre al pie (por defecto Georgia mediana). */
    nameStyle?: NameStyle;
    /** Plantilla de video: fondo y capas ya dibujados + marco donde va cada foto. */
    frame?: VideoFramePlates | null;
}

/** Partes decodificadas de la plantilla de video (se decodifican una vez por video). */
interface TemplateAssets {
    under: ImageBitmap;
    over: ImageBitmap | null;
    overlays: SlideCache | null;
    g: FrameGeometry;
}

async function loadTemplateAssets(opts: VideoOptions, slides: Slide[]): Promise<TemplateAssets | null> {
    if (!opts.frame) return null;
    const under = await createImageBitmap(opts.frame.under);
    const over = opts.frame.over ? await createImageBitmap(opts.frame.over) : null;
    const overlays = slides.some(sl => sl.overlay)
        ? new SlideCache(slides.map(sl => ({ src: sl.overlay || new Blob() })))
        : null;
    return { under, over, overlays, g: opts.frame.geometry };
}

function closeTemplateAssets(a: TemplateAssets | null) {
    if (!a) return;
    a.under.close();
    a.over?.close();
    a.overlays?.close();
}

/** Contorno del marco (misma forma que el editor: círculo, redondeado 18 % o cuadrado). */
function framePath(ctx: CanvasRenderingContext2D, shape: FrameGeometry['shape'], x: number, y: number, w: number, h: number, rFrac: number) {
    tracePath(ctx, shape, x, y, w, h, rFrac);
}

/** Lienzo de trabajo para las fotos difuminadas (uno solo, se reutiliza en cada cuadro). */
let featherScratch: HTMLCanvasElement | null = null;

/** Foto «cover» con acercamiento en la caja fw×fh, desvanecida en el borde con la máscara de la forma. */
function featheredSlide(img: ImageBitmap, fw: number, fh: number, g: FrameGeometry, zoom: number): HTMLCanvasElement | null {
    const W = Math.max(1, Math.round(fw));
    const H = Math.max(1, Math.round(fh));
    featherScratch ??= document.createElement('canvas');
    const c = featherScratch;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const x = c.getContext('2d');
    if (!x) return null;
    x.globalCompositeOperation = 'source-over';
    x.clearRect(0, 0, W, H);
    const scale = Math.max(W / img.width, H / img.height) * zoom;
    const w = img.width * scale;
    const h = img.height * scale;
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(featherMask(W, H, g.shape, g.radius, g.feather), 0, 0);
    x.globalCompositeOperation = 'source-over';
    return c;
}

/** Fondo desenfocado de cada foto (se calcula una vez por foto decodificada). */
const BACKDROPS = new WeakMap<ImageBitmap, HTMLCanvasElement>();

/** Cuadro con plantilla: fondo fijo, la foto dentro del marco (fundido + acercamiento) y lo de encima. */
async function drawTemplateFrame(
    ctx: CanvasRenderingContext2D, W: number, H: number, a: TemplateAssets, cache: SlideCache,
    layers: { i: number; alpha: number; progress: number }[], t: number, D: number, count: number,
) {
    const { g } = a;
    const fx = g.x * W, fy = g.y * H, fw = g.w * W, fh = g.h * H;
    if (g.backdropDim !== null) {
        // Fondo: la misma foto ampliada y desenfocada, con el mismo fundido que la foto del marco.
        for (const l of layers) {
            const img = await cache.get(l.i);
            if (!img) continue;
            let blurred = BACKDROPS.get(img);
            if (!blurred) { blurred = blurredCover(img, img.width, img.height, W, H); BACKDROPS.set(img, blurred); }
            ctx.save();
            ctx.globalAlpha = l.alpha;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(blurred, 0, 0, W, H);
            ctx.restore();
        }
        if (g.backdropDim > 0) {
            ctx.fillStyle = `rgba(0,0,0,${g.backdropDim})`;
            ctx.fillRect(0, 0, W, H);
        }
    }
    ctx.drawImage(a.under, 0, 0, W, H);
    for (const l of layers) {
        const img = await cache.get(l.i);
        if (!img) continue;
        if (g.feather > 0) {
            const soft = featheredSlide(img, fw, fh, g, 1 + ZOOM * l.progress);
            if (!soft) continue;
            ctx.save();
            ctx.globalAlpha = l.alpha;
            ctx.drawImage(soft, fx, fy, fw, fh);
            ctx.restore();
            continue;
        }
        ctx.save();
        ctx.globalAlpha = l.alpha;
        framePath(ctx, g.shape, fx, fy, fw, fh, g.radius);
        ctx.clip();
        const scale = Math.max(fw / img.width, fh / img.height) * (1 + ZOOM * l.progress);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, fx + (fw - w) / 2, fy + (fh - h) / 2, w, h);
        ctx.restore();
    }
    if (g.border > 0 && !g.feather) {
        ctx.save();
        framePath(ctx, g.shape, fx, fy, fw, fh, g.radius);
        ctx.clip();
        ctx.lineWidth = g.border * W * 2;
        ctx.strokeStyle = g.borderColor;
        framePath(ctx, g.shape, fx, fy, fw, fh, g.radius);
        ctx.stroke();
        ctx.restore();
    }
    if (a.over) ctx.drawImage(a.over, 0, 0, W, H);
    if (a.overlays) {
        // El nombre tiene su propio fundido: sale uno y luego entra el otro (nunca encimados).
        for (const i of [layers[0].i - 1, layers[0].i, layers[0].i + 1]) {
            if (i < 0 || i >= count) continue;
            const m = nameMotion(i, t, D, count);
            if (m.alpha <= 0) continue;
            const ov = await a.overlays.get(i);
            if (!ov) continue;
            ctx.save();
            ctx.globalAlpha = m.alpha;
            ctx.drawImage(ov, 0, m.dy * W, W, H);
            ctx.restore();
        }
    }
}

export type NameSize = 's' | 'm' | 'l' | 'xl';
export interface NameStyle { font: string; size: NameSize }

/** Letras para el nombre: las mismas de las plantillas + la clásica del sistema. */
export const NAME_FONTS: { value: string; label: string }[] = [
    { value: 'Georgia', label: 'Georgia (Clásica)' },
    { value: 'Playfair Display', label: 'Playfair (Elegante)' },
    { value: 'Cormorant Garamond', label: 'Cormorant (Editorial)' },
    { value: 'Lora', label: 'Lora (Serif suave)' },
    { value: 'Cinzel', label: 'Cinzel (Placa)' },
    { value: 'Great Vibes', label: 'Great Vibes (Caligráfica)' },
    { value: 'Alex Brush', label: 'Alex Brush (Pincel)' },
    { value: 'Dancing Script', label: 'Dancing Script (Manuscrita)' },
    { value: 'Montserrat', label: 'Montserrat (Moderna)' },
    { value: 'Quicksand', label: 'Quicksand (Redondeada)' },
];

export const NAME_SIZES: { value: NameSize; label: string; scale: number }[] = [
    { value: 's', label: 'Pequeño', scale: 0.05 },
    { value: 'm', label: 'Mediano', scale: 0.07 },
    { value: 'l', label: 'Grande', scale: 0.09 },
    { value: 'xl', label: 'Muy grande', scale: 0.11 },
];

export const DEFAULT_NAME_STYLE: NameStyle = { font: 'Georgia', size: 'm' };

/** Las caligráficas solo existen en peso normal (en negrita se deforman). */
const SCRIPT_FONTS = ['Great Vibes', 'Alex Brush'];
const nameFont = (st: NameStyle, px: number) => {
    const fam = st.font === 'Georgia' ? "Georgia, 'Times New Roman', serif" : `'${st.font}', Georgia, serif`;
    return `${SCRIPT_FONTS.includes(st.font) ? 400 : 700} ${px}px ${fam}`;
};

const FONTS_URL =
    'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700&family=Cormorant+Garamond:wght@700' +
    '&family=Lora:wght@700&family=Cinzel:wght@700&family=Great+Vibes&family=Alex+Brush' +
    '&family=Dancing+Script:wght@700&family=Montserrat:wght@700&family=Quicksand:wght@700&display=swap';

/** Carga la letra elegida antes de dibujar (el canvas no espera a que llegue). */
export async function loadNameFont(st: NameStyle): Promise<void> {
    if (st.font === 'Georgia' || typeof document === 'undefined') return;
    if (!document.getElementById('vz-video-fonts')) {
        const link = document.createElement('link');
        link.id = 'vz-video-fonts';
        link.rel = 'stylesheet';
        link.href = FONTS_URL;
        document.head.appendChild(link);
    }
    try { await document.fonts.load(nameFont(st, 48), 'Ab'); } catch { /* se usa la de respaldo */ }
}

export const videoSupported = (): boolean =>
    typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoFrame' in window;

// ---------------------------------------------------------------------------
// Música: melodía de la Biblioteca (≤ 60 s, M4A/AAC) repetida con cruce suave hasta
// cubrir el video, con entrada suave y salida junto al fundido a negro. Se arma con
// OfflineAudioContext y se codifica en AAC con AudioEncoder (Chrome/Edge; si el
// navegador no puede, el video sale sin música y la pantalla lo avisa).
// ---------------------------------------------------------------------------

const SAMPLE_RATE = 48000;
const CHANNELS = 2;
const MUSIC_FADE_IN_S = 1;
const MUSIC_FADE_OUT_S = 2;
const LOOP_CROSSFADE_S = 1.5;
const AAC_CONFIG: AudioEncoderConfig = { codec: 'mp4a.40.2', sampleRate: SAMPLE_RATE, numberOfChannels: CHANNELS, bitrate: 128_000 };

/** ¿El navegador puede agregar música al MP4 (AAC)? */
export async function audioSupported(): Promise<boolean> {
    if (typeof window === 'undefined' || !('AudioEncoder' in window) || !('AudioData' in window)) return false;
    try {
        return !!(await AudioEncoder.isConfigSupported(AAC_CONFIG)).supported;
    } catch {
        return false;
    }
}

/** Pista de música de `seconds` segundos: la melodía en bucle con cruces suaves y fundidos. */
export async function buildMusicTrack(url: string, seconds: number): Promise<AudioBuffer> {
    const res = await fetch(toLocalProxy(url));
    if (!res.ok) throw new Error('No se pudo cargar la melodía');
    const length = Math.max(1, Math.ceil(seconds * SAMPLE_RATE));
    const ctx = new OfflineAudioContext(CHANNELS, length, SAMPLE_RATE);
    const melody = await ctx.decodeAudioData(await res.arrayBuffer());
    const dur = melody.duration;
    if (!(dur > 0.5)) throw new Error('La melodía está vacía');

    const master = ctx.createGain();
    master.connect(ctx.destination);
    master.gain.setValueAtTime(0, 0);
    master.gain.linearRampToValueAtTime(1, Math.min(MUSIC_FADE_IN_S, seconds / 3));
    const outStart = Math.max(0, seconds - MUSIC_FADE_OUT_S);
    master.gain.setValueAtTime(1, outStart);
    master.gain.linearRampToValueAtTime(0, seconds);

    // Cada vuelta empieza antes de que termine la anterior y se cruzan en LOOP_CROSSFADE_S.
    const xf = Math.min(LOOP_CROSSFADE_S, dur / 4);
    const step = dur - xf;
    for (let start = 0, n = 0; start < seconds; start += step, n++) {
        const src = ctx.createBufferSource();
        src.buffer = melody;
        const g = ctx.createGain();
        src.connect(g).connect(master);
        g.gain.setValueAtTime(n === 0 ? 1 : 0, start);
        if (n > 0) g.gain.linearRampToValueAtTime(1, start + xf);
        g.gain.setValueAtTime(1, start + step);
        g.gain.linearRampToValueAtTime(0, start + dur);
        src.start(start);
    }
    return ctx.startRendering();
}

/** Codifica la pista en AAC y la agrega al MP4. */
async function encodeAudio(buffer: AudioBuffer, muxer: Muxer<ArrayBufferTarget>, signal?: AbortSignal) {
    let failure: Error | null = null;
    const encoder = new AudioEncoder({
        output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        error: (e) => { failure = e as Error; },
    });
    encoder.configure(AAC_CONFIG);
    const frames = 1024 * 8;
    const channels = Array.from({ length: CHANNELS }, (_, c) => buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)));
    try {
        for (let off = 0; off < buffer.length; off += frames) {
            if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
            if (failure) throw failure;
            const n = Math.min(frames, buffer.length - off);
            const data = new Float32Array(n * CHANNELS);
            for (let c = 0; c < CHANNELS; c++) data.set(channels[c].subarray(off, off + n), c * n);
            const audio = new AudioData({
                format: 'f32-planar', sampleRate: SAMPLE_RATE, numberOfFrames: n, numberOfChannels: CHANNELS,
                timestamp: Math.round((off / SAMPLE_RATE) * 1_000_000), data,
            });
            encoder.encode(audio);
            audio.close();
            while (encoder.encodeQueueSize > 16) await new Promise(r => setTimeout(r, 5));
        }
        await encoder.flush();
        if (failure) throw failure;
    } finally {
        if (encoder.state !== 'closed') encoder.close();
    }
}

export const durationOf = (count: number, secondsPerSlide: number) => count * secondsPerSlide;

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

async function decode(src: string | Blob): Promise<ImageBitmap> {
    if (src instanceof Blob) return createImageBitmap(src);
    const res = await fetch(toLocalProxy(src));
    if (!res.ok) throw new Error('No se pudo cargar una foto');
    return createImageBitmap(await res.blob());
}

/** Decodifica bajo demanda y guarda solo las diapositivas cercanas. */
export class SlideCache {
    private items = new Map<number, Promise<ImageBitmap | null>>();
    constructor(private slides: Slide[]) {}
    get(i: number): Promise<ImageBitmap | null> {
        if (i < 0 || i >= this.slides.length) return Promise.resolve(null);
        let p = this.items.get(i);
        if (!p) {
            // Una foto que no carga no frena el video: se salta (queda en negro con su nombre).
            p = decode(this.slides[i].src).catch(() => null);
            this.items.set(i, p);
        }
        return p;
    }
    /** Mantiene i-1..i+2 y libera el resto. */
    async keep(i: number) {
        for (const [k, p] of this.items) {
            if (k < i - 1 || k > i + 2) {
                this.items.delete(k);
                p.then(b => b?.close()).catch(() => { });
            }
        }
        this.get(i + 1);
        this.get(i + 2);
    }
    close() {
        for (const p of this.items.values()) p.then(b => b?.close()).catch(() => { });
        this.items.clear();
    }
}

function drawImage(ctx: CanvasRenderingContext2D, img: ImageBitmap, W: number, H: number, fit: 'cover' | 'contain', zoom: number) {
    const scale = (fit === 'cover' ? Math.max(W / img.width, H / img.height) : Math.min(W / img.width, H / img.height)) * zoom;
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
}

function drawBackdrop(ctx: CanvasRenderingContext2D, img: ImageBitmap, W: number, H: number) {
    // Fondo de los collages que no llenan el formato: la misma imagen ampliada, difuminada y oscurecida.
    ctx.save();
    ctx.filter = 'blur(40px) brightness(0.55)';
    drawImage(ctx, img, W, H, 'cover', 1.15);
    ctx.restore();
}

/** Tiempo (s) del fundido del nombre al salir y al entrar; nunca se ven dos nombres a la vez. */
const NAME_FADE_S = 0.55;
/** Desplazamiento vertical del nombre al entrar/salir, en fracción del ancho. */
const NAME_DRIFT = 0.012;

/**
 * Visibilidad del nombre de la diapositiva `i` en el segundo `t`: el nombre que sale se
 * desvanece subiendo apenas y, cuando ya no se ve, entra el siguiente desde un poco más abajo.
 * Ambos fundidos ocurren durante el cruce de las fotos, centrados en su mitad.
 */
export function nameMotion(i: number, t: number, D: number, count: number): { alpha: number; dy: number } {
    const mid = (k: number) => k * D - TRANSITION_S / 2; // mitad del cruce hacia la diapositiva k
    let alpha = 1;
    let dy = 0;
    if (i > 0) {
        const x = (t - mid(i)) / NAME_FADE_S;
        if (x < 1) { const e = ease(x); alpha = e; dy = (1 - e) * NAME_DRIFT; }
    }
    if (i < count - 1) {
        const x = (t - (mid(i + 1) - NAME_FADE_S)) / NAME_FADE_S;
        if (x > 0) { const e = ease(x); alpha = Math.min(alpha, 1 - e); dy = -e * NAME_DRIFT; }
    }
    return { alpha: Math.max(0, Math.min(1, alpha)), dy };
}

/** Banda oscura al pie para que el nombre se lea (fija: no parpadea entre nombres). */
function drawNameBand(ctx: CanvasRenderingContext2D, W: number, H: number, st: NameStyle) {
    const scale = NAME_SIZES.find(n => n.value === st.size)?.scale ?? 0.07;
    const size = Math.round(W * scale);
    const g = ctx.createLinearGradient(0, H - size * 4.5, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0.62)');
    ctx.fillStyle = g;
    ctx.fillRect(0, H - size * 4.5, W, size * 4.5);
}

function drawName(ctx: CanvasRenderingContext2D, name: string, W: number, H: number, st: NameStyle, alpha = 1, dy = 0) {
    if (alpha <= 0) return;
    const scale = NAME_SIZES.find(n => n.value === st.size)?.scale ?? 0.07;
    const size = Math.round(W * scale);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(0, dy * W);
    ctx.font = nameFont(st, size);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = size * 0.4;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(name, W / 2, H - size * 1.6, W * 0.86);
    ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

/** Pastilla con el logo (o el nombre) ya dibujada, para no recalcularla en cada cuadro. */
async function buildBadge(brand: Brand, W: number): Promise<HTMLCanvasElement | null> {
    if (!brand.show) return null;
    const pad = Math.round(W * 0.018);
    let logo: ImageBitmap | null = null;
    if (brand.logoUrl) {
        try { logo = await decode(brand.logoUrl); } catch { logo = null; }
    }
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    if (logo) {
        const maxW = W * 0.14;
        const maxH = W * 0.1;
        const s = Math.min(maxW / logo.width, maxH / logo.height);
        const w = Math.round(logo.width * s);
        const h = Math.round(logo.height * s);
        c.width = w + pad * 2;
        c.height = h + pad * 2;
        if (brand.plain) {
            // Sin pastilla: sombra suave para que el logo se lea sobre fotos claras u oscuras.
            ctx.shadowColor = 'rgba(0,0,0,0.55)';
            ctx.shadowBlur = pad * 0.9;
        } else {
            ctx.fillStyle = 'rgba(255,255,255,0.85)';
            roundRect(ctx, 0, 0, c.width, c.height, pad * 1.2);
            ctx.fill();
        }
        ctx.drawImage(logo, pad, pad, w, h);
        logo.close();
        return c;
    }
    const text = (brand.name || '').trim();
    if (!text) return null;
    const size = Math.round(W * 0.028);
    ctx.font = `700 ${size}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    const tw = Math.min(ctx.measureText(text).width, W * 0.5);
    c.width = Math.ceil(tw + pad * 2);
    c.height = Math.ceil(size * 1.4 + pad * 1.2);
    if (!brand.plain) {
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        roundRect(ctx, 0, 0, c.width, c.height, c.height / 2);
        ctx.fill();
    } else {
        ctx.shadowColor = 'rgba(0,0,0,0.7)';
        ctx.shadowBlur = size * 0.4;
    }
    ctx.font = `700 ${size}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    ctx.fillStyle = brand.plain ? '#ffffff' : '#0f172a';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, pad, c.height / 2, W * 0.5);
    return c;
}

function drawBadge(ctx: CanvasRenderingContext2D, badge: HTMLCanvasElement, corner: LogoCorner, W: number, H: number) {
    const m = Math.round(W * 0.04);
    const x = corner.endsWith('r') ? W - badge.width - m : m;
    const y = corner.startsWith('b') ? H - badge.height - m : m;
    ctx.drawImage(badge, x, y);
}

/** Dibuja el cuadro del segundo `t` del video (también se usa en la vista previa). */
export async function drawFrame(
    ctx: CanvasRenderingContext2D, t: number, slides: Slide[], cache: SlideCache, opts: VideoOptions,
    badge: HTMLCanvasElement | null, tpl: TemplateAssets | null = null,
) {
    const { width: W, height: H, secondsPerSlide: D, fit } = opts;
    const total = slides.length * D;
    const idx = Math.min(slides.length - 1, Math.floor(t / D));
    const local = t - idx * D;

    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    if (tpl) {
        const visibleT = D + TRANSITION_S;
        const layers = [{ i: idx, alpha: 1, progress: Math.min(1, (local + (idx > 0 ? TRANSITION_S : 0)) / visibleT) }];
        const start = D - TRANSITION_S;
        if (idx < slides.length - 1 && local > start) {
            layers.push({ i: idx + 1, alpha: ease((local - start) / TRANSITION_S), progress: (local - start) / visibleT });
        }
        await drawTemplateFrame(ctx, W, H, tpl, cache, layers, t, D, slides.length);
        if (badge) drawBadge(ctx, badge, opts.brand.corner, W, H);
        const fadeT = t < FADE_IN_S ? 1 - ease(t / FADE_IN_S) : t > total - FADE_OUT_S ? ease((t - (total - FADE_OUT_S)) / FADE_OUT_S) : 0;
        if (fadeT > 0) {
            ctx.fillStyle = `rgba(0,0,0,${fadeT})`;
            ctx.fillRect(0, 0, W, H);
        }
        return;
    }

    const paint = async (i: number, alpha: number, progress: number) => {
        const img = await cache.get(i);
        ctx.save();
        ctx.globalAlpha = alpha;
        if (img) {
            if (fit === 'contain') drawBackdrop(ctx, img, W, H);
            drawImage(ctx, img, W, H, fit, 1 + ZOOM * progress);
        }
        ctx.restore();
    };

    // Progreso del acercamiento: abarca todo el tiempo visible de la diapositiva (con su fundido).
    const visible = D + TRANSITION_S;
    await paint(idx, 1, Math.min(1, (local + (idx > 0 ? TRANSITION_S : 0)) / visible));
    const tStart = D - TRANSITION_S;
    if (idx < slides.length - 1 && local > tStart) {
        await paint(idx + 1, ease((local - tStart) / TRANSITION_S), (local - tStart) / visible);
    }

    // Nombres: banda fija y el texto con su propio fundido (sale uno, luego entra el otro).
    if (slides.some(sl => sl.name)) {
        const st = opts.nameStyle || DEFAULT_NAME_STYLE;
        drawNameBand(ctx, W, H, st);
        for (const i of [idx - 1, idx, idx + 1]) {
            const name = slides[i]?.name;
            if (!name) continue;
            const m = nameMotion(i, t, D, slides.length);
            drawName(ctx, name, W, H, st, m.alpha, m.dy);
        }
    }

    if (badge) drawBadge(ctx, badge, opts.brand.corner, W, H);

    // Inicio desde negro y final a negro.
    const fade = t < FADE_IN_S ? 1 - ease(t / FADE_IN_S) : t > total - FADE_OUT_S ? ease((t - (total - FADE_OUT_S)) / FADE_OUT_S) : 0;
    if (fade > 0) {
        ctx.fillStyle = `rgba(0,0,0,${fade})`;
        ctx.fillRect(0, 0, W, H);
    }
}

/** Vista previa en vivo (sin codificar): dibuja en un canvas visible siguiendo el reloj. */
export function startPreview(canvas: HTMLCanvasElement, slides: Slide[], opts: VideoOptions): () => void {
    const ctx = canvas.getContext('2d')!;
    const cache = new SlideCache(slides);
    let stop = false;
    let badge: HTMLCanvasElement | null = null;
    const total = durationOf(slides.length, opts.secondsPerSlide);
    buildBadge(opts.brand, opts.width).then(b => { badge = b; });
    if (opts.nameStyle) loadNameFont(opts.nameStyle).catch(() => { });
    let tpl: TemplateAssets | null = null;
    let tplReady = !opts.frame;
    loadTemplateAssets(opts, slides).then(a => { if (stop) closeTemplateAssets(a); else tpl = a; }).catch(() => { }).finally(() => { tplReady = true; });
    const t0 = performance.now();
    const loop = async () => {
        if (stop) return;
        const t = ((performance.now() - t0) / 1000) % Math.max(total, 0.1);
        if (tplReady) {
            const i = Math.floor(t / opts.secondsPerSlide);
            await cache.keep(i);
            await tpl?.overlays?.keep(i);
            await drawFrame(ctx, t, slides, cache, opts, badge, tpl);
        }
        if (!stop) requestAnimationFrame(loop);
    };
    canvas.width = opts.width;
    canvas.height = opts.height;
    requestAnimationFrame(loop);
    return () => { stop = true; cache.close(); closeTemplateAssets(tpl); };
}

const CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.640033'];

async function pickCodec(width: number, height: number): Promise<VideoEncoderConfig> {
    for (const codec of CODECS) {
        const config: VideoEncoderConfig = {
            codec, width, height, framerate: FPS,
            bitrate: width * height >= 1080 * 1920 ? 6_000_000 : 4_500_000,
            avc: { format: 'avc' },
        };
        try {
            const { supported } = await VideoEncoder.isConfigSupported(config);
            if (supported) return config;
        } catch { /* siguiente */ }
    }
    throw new Error('Tu navegador no puede crear videos MP4. Usa Chrome, Edge o Safari actualizado.');
}

/** Crea el MP4 completo. `onProgress` de 0 a 1; cancelar con `signal`. */
export async function renderVideo(
    slides: Slide[], opts: VideoOptions,
    { onProgress, signal }: { onProgress?: (p: number) => void; signal?: AbortSignal } = {},
): Promise<{ blob: Blob; music: boolean }> {
    if (!videoSupported()) throw new Error('Tu navegador no puede crear videos. Usa Chrome, Edge o Safari actualizado.');
    if (!slides.length) throw new Error('No hay fotos para el video.');
    const { width: W, height: H } = opts;
    const config = await pickCodec(W, H);

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    const cache = new SlideCache(slides);
    const badge = await buildBadge(opts.brand, W);
    if (opts.nameStyle) await loadNameFont(opts.nameStyle);
    const tpl = await loadTemplateAssets(opts, slides);
    const seconds = durationOf(slides.length, opts.secondsPerSlide);
    // Música: si el navegador no puede codificarla o la melodía falla, el video sale sin música.
    let music: AudioBuffer | null = null;
    if (opts.musicUrl && await audioSupported()) {
        try { music = await buildMusicTrack(opts.musicUrl, seconds); } catch { music = null; }
    }

    const muxer = new Muxer({
        target: new ArrayBufferTarget(),
        video: { codec: 'avc', width: W, height: H, frameRate: FPS },
        ...(music ? { audio: { codec: 'aac' as const, numberOfChannels: CHANNELS, sampleRate: SAMPLE_RATE } } : {}),
        fastStart: 'in-memory',
    });
    if (music) await encodeAudio(music, muxer, signal);
    let failure: Error | null = null;
    const encoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (e) => { failure = e as Error; },
    });
    encoder.configure(config);

    const totalFrames = Math.round(seconds * FPS);
    const frameUs = Math.round(1_000_000 / FPS);
    try {
        for (let f = 0; f < totalFrames; f++) {
            if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
            if (failure) throw failure;
            const t = f / FPS;
            const slideI = Math.floor(t / opts.secondsPerSlide);
            await cache.keep(slideI);
            await tpl?.overlays?.keep(slideI);
            await drawFrame(ctx, t, slides, cache, opts, badge, tpl);
            const frame = new VideoFrame(canvas, { timestamp: f * frameUs, duration: frameUs });
            encoder.encode(frame, { keyFrame: f % (FPS * 2) === 0 });
            frame.close();
            // No acumular cuadros: el codificador avanza a su ritmo.
            while (encoder.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 5));
            if (f % 15 === 0) onProgress?.(f / totalFrames);
        }
        await encoder.flush();
        if (failure) throw failure;
        muxer.finalize();
        onProgress?.(1);
        return { blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), music: !!music };
    } finally {
        if (encoder.state !== 'closed') encoder.close();
        cache.close();
        closeTemplateAssets(tpl);
    }
}

export function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
