"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Konva from 'konva';
import { Stage, Layer as KLayer, Rect, Text, Image as KImage, Group, Ellipse, Transformer, Line } from 'react-konva';
import type {
    TemplateDefinition, Layer, TextLayer, PhotoLayer, StickerLayer, PhotoFills, PhotoFill, TextBinding, ImageBinding,
    CollageLayer, CollagePhoto,
} from '@/lib/admin/imageTemplates/types';
import { blurredCover, DEFAULT_BACKDROP_DIM, LAYOUT_RADIUS, radiusFrac } from '@/lib/admin/imageTemplates/backdrop';
import { featheredPhoto, featherFrac } from '@/lib/admin/imageTemplates/feather';
import { TEXT_BG_DEFAULTS } from '@/lib/admin/imageTemplates/types';
import { collageLayoutOf, firstName, sampleCollagePhotos } from '@/lib/admin/imageTemplates/constants';
import { toLocalProxy } from '@/lib/admin/imageTemplates/proxy';

/** Valores de los datos: textos por TextBinding y URLs de imagen por ImageBinding. */
export type Bindings = Partial<Record<TextBinding | ImageBinding, string>>;

interface Props {
    width: number;
    height: number;
    definition: TemplateDefinition;
    bindings: Bindings;
    /** Foto única (compatibilidad): se usa en cualquier hueco sin foto propia en `photos`. */
    photoUrl?: string | null;
    photos?: PhotoFills;
    /** Fotos del collage (sin definir = fotos de ejemplo; [] = sin fotos). */
    collage?: CollagePhoto[];
    stageRef?: React.Ref<Konva.Stage>;
    /** Modo editor del SuperAdmin: capas seleccionables, arrastrables y redimensionables. */
    editable?: boolean;
    selectedId?: string | null;
    onSelect?: (id: string | null) => void;
    onLayerChange?: (id: string, patch: Partial<Layer>) => void;
}

// Tamaño de referencia con el que se diseñaron los grosores en px (bordes,
// resplandor): se escalan con el ancho para verse igual en miniatura y en export.
const REF_WIDTH = 520;

function resolveText(layer: TextLayer, bindings: Bindings): string {
    if (layer.binding === 'static') return layer.static_text || '';
    return bindings[layer.binding] || '';
}


function useImage(src: string | null | undefined): HTMLImageElement | null {
    // Se guarda junto a su src: si cambia la fuente, la imagen anterior deja de devolverse.
    const [loaded, setLoaded] = useState<{ src: string; img: HTMLImageElement } | null>(null);
    useEffect(() => {
        if (!src) return;
        const i = new window.Image();
        i.crossOrigin = 'anonymous';
        i.src = toLocalProxy(src);
        i.onload = () => setLoaded({ src, img: i });
        return () => { i.onload = null; };
    }, [src]);
    return src && loaded?.src === src ? loaded.img : null;
}

/** Rectángulo de dibujo "cover" de una imagen dentro de w×h, con zoom y desplazamiento. */
function coverRect(img: HTMLImageElement, w: number, h: number, zoom = 1, offX = 0, offY = 0) {
    const scale = Math.max(w / img.width, h / img.height) * zoom;
    const dw = img.width * scale;
    const dh = img.height * scale;
    return {
        x: (w - dw) / 2 + (offX / 100) * w,
        y: (h - dh) / 2 + (offY / 100) * h,
        width: dw,
        height: dh,
    };
}

function shapePath(ctx: Konva.Context, shape: PhotoLayer['shape'], w: number, h: number, rFrac = 0.18) {
    ctx.beginPath();
    if (shape === 'circle') {
        ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    } else if (shape === 'rounded') {
        const r = Math.min(w, h) * rFrac;
        ctx.moveTo(r, 0);
        ctx.lineTo(w - r, 0);
        ctx.quadraticCurveTo(w, 0, w, r);
        ctx.lineTo(w, h - r);
        ctx.quadraticCurveTo(w, h, w - r, h);
        ctx.lineTo(r, h);
        ctx.quadraticCurveTo(0, h, 0, h - r);
        ctx.lineTo(0, r);
        ctx.quadraticCurveTo(0, 0, r, 0);
    } else {
        ctx.rect(0, 0, w, h);
    }
    ctx.closePath();
}

/** Resolución extra de las fotos difuminadas: el lienzo se exporta a 1080 px de ancho. */
const featherScale = (stageWidth: number) => Math.min(4, Math.max(2, 1080 / Math.max(1, stageWidth)));

/** Foto con el borde difuminado (lienzo propio con la máscara aplicada). */
function FeatheredImage({ image, w, h, shape, rFrac, frac, scale, zoom, offsetX, offsetY, placeholder }: {
    image: HTMLImageElement | null; w: number; h: number; shape: PhotoLayer['shape']; rFrac: number; frac: number;
    scale: number; zoom?: number; offsetX?: number; offsetY?: number; placeholder?: string;
}) {
    const canvas = useMemo(
        () => featheredPhoto(image, image?.width ?? 0, image?.height ?? 0, w, h, shape, rFrac, frac, { scale, zoom, offsetX, offsetY, placeholder }),
        [image, w, h, shape, rFrac, frac, scale, zoom, offsetX, offsetY, placeholder],
    );
    return <KImage image={canvas} width={w} height={h} />;
}

type NodeCommon = {
    width: number;
    height: number;
    editable: boolean;
    onSelect?: (id: string) => void;
    onLayerChange?: (id: string, patch: Partial<Layer>) => void;
    /** Guías de centro visibles mientras se arrastra (null = ninguna). */
    onGuides?: (g: Guides | null) => void;
};

type Guides = { v: boolean; h: boolean };
/** Distancia (px de pantalla) a la que una capa arrastrada se pega al centro del lienzo. */
const SNAP_PX = 8;

/** Grupo centrado en (x,y) %, arrastrable en modo editor. Al arrastrar cerca del
 * centro del lienzo (horizontal o vertical) se pega a él y muestra la guía;
 * con Alt presionado no se pega. */
function LayerGroup({
    layer, w, h, rotation = 0, width, height, editable, onSelect, onLayerChange, onGuides, children,
}: NodeCommon & { layer: Layer; w: number; h: number; rotation?: number; children: React.ReactNode }) {
    return (
        <Group
            id={layer.id}
            x={(layer.x / 100) * width}
            y={(layer.y / 100) * height}
            offsetX={w / 2}
            offsetY={h / 2}
            rotation={rotation}
            draggable={editable}
            onMouseDown={editable ? () => onSelect?.(layer.id) : undefined}
            onTap={editable ? () => onSelect?.(layer.id) : undefined}
            onDragMove={editable ? (e) => {
                const n = e.target;
                if ((e.evt as MouseEvent).altKey) { onGuides?.(null); return; }
                const v = Math.abs(n.x() - width / 2) <= SNAP_PX;
                const hz = Math.abs(n.y() - height / 2) <= SNAP_PX;
                if (v) n.x(width / 2);
                if (hz) n.y(height / 2);
                onGuides?.(v || hz ? { v, h: hz } : null);
            } : undefined}
            onDragEnd={(e) => {
                const n = e.target;
                onGuides?.(null);
                onLayerChange?.(layer.id, {
                    x: Math.round((n.x() / width) * 1000) / 10,
                    y: Math.round((n.y() / height) * 1000) / 10,
                });
            }}
        >
            {children}
        </Group>
    );
}

function PhotoNode({ layer, fill, ...common }: NodeCommon & { layer: PhotoLayer; fill: PhotoFill | undefined }) {
    const isAi = layer.source === 'ai';
    const { width, height } = common;
    const image = useImage(fill?.url);
    const k = width / REF_WIDTH;
    const w = (layer.width / 100) * width;
    const h = (layer.height / 100) * height;
    const glow = (layer.glow_blur || 0) * k;
    const border = (layer.border_width || 0) * k;
    const isCircle = layer.shape === 'circle';
    const rFrac = radiusFrac(layer);
    const radius = layer.shape === 'rounded' ? Math.min(w, h) * rFrac : 0;
    const frac = featherFrac(layer);

    if (frac > 0) {
        // Difuminado: la foto se desvanece hacia afuera; borde y resplandor no se dibujan.
        return (
            <LayerGroup layer={layer} w={w} h={h} {...common}>
                <FeatheredImage image={image} w={w} h={h} shape={layer.shape} rFrac={rFrac} frac={frac} scale={featherScale(width)}
                    zoom={fill?.zoom} offsetX={fill?.offset_x} offsetY={fill?.offset_y} placeholder={isAi ? '#3b1d5c' : '#1f2937'} />
                {!image && isAi && (
                    <Text width={w} height={h} align="center" verticalAlign="middle" text={'✨ Ilustración IA'}
                        fill="#e9d5ff" fontStyle="bold" fontSize={Math.max(10, Math.min(w, h) * 0.09)} listening={false} />
                )}
            </LayerGroup>
        );
    }

    return (
        <LayerGroup layer={layer} w={w} h={h} {...common}>
            {glow > 0 && (
                isCircle ? (
                    <Ellipse x={w / 2} y={h / 2} radiusX={w / 2} radiusY={h / 2}
                        stroke={layer.glow_color || '#ffffff'} strokeWidth={Math.max(border, 2 * k)}
                        shadowColor={layer.glow_color || '#ffffff'} shadowBlur={glow} shadowOpacity={1} />
                ) : (
                    <Rect width={w} height={h} cornerRadius={radius}
                        stroke={layer.glow_color || '#ffffff'} strokeWidth={Math.max(border, 2 * k)}
                        shadowColor={layer.glow_color || '#ffffff'} shadowBlur={glow} shadowOpacity={1} />
                )
            )}
            <Group clipFunc={(ctx: Konva.Context) => shapePath(ctx, layer.shape, w, h, rFrac)}>
                {image ? (
                    <KImage image={image} {...coverRect(image, w, h, fill?.zoom, fill?.offset_x, fill?.offset_y)} />
                ) : (
                    <>
                        <Rect width={w} height={h} fill={isAi ? '#3b1d5c' : '#1f2937'} />
                        {isAi && (
                            <Text width={w} height={h} align="center" verticalAlign="middle" text={'✨ Ilustración IA'}
                                fill="#e9d5ff" fontStyle="bold" fontSize={Math.max(10, Math.min(w, h) * 0.09)} listening={false} />
                        )}
                    </>
                )}
                {border > 0 && (
                    isCircle ? (
                        <Ellipse x={w / 2} y={h / 2} radiusX={w / 2} radiusY={h / 2}
                            stroke={layer.border_color} strokeWidth={border * 2} />
                    ) : (
                        <Rect width={w} height={h} cornerRadius={radius} stroke={layer.border_color} strokeWidth={border * 2} />
                    )
                )}
            </Group>
        </LayerGroup>
    );
}

let measureCtx: CanvasRenderingContext2D | null = null;

/**
 * Tamaño de letra para que el nombre quepa en `maxW` sin cortarse: achica hasta
 * el 65 % del tamaño del diseño; solo si aun así no cabe, Konva pone «…».
 */
function fitNameSize(text: string, font: string, size: number, maxW: number): number {
    if (typeof document === 'undefined' || !text || maxW <= 0) return size;
    measureCtx ??= document.createElement('canvas').getContext('2d');
    if (!measureCtx) return size;
    measureCtx.font = `600 ${size}px ${font || 'sans-serif'}`;
    const w = measureCtx.measureText(text).width;
    return w <= maxW ? size : Math.max(size * 0.65, (size * maxW) / w);
}

/** Una casilla del collage: foto recortada con la forma, borde y resplandor de la capa. */
function CollageCell({ layer, photo, x, y, w, h, nameH, nameW, k, width, rFrac = 0.18, overlayName = false }: {
    layer: CollageLayer; photo: CollagePhoto | null; x: number; y: number; w: number; h: number;
    nameH: number; k: number; width: number;
    /** Ancho disponible para el nombre bajo la foto (la columna completa, no solo la foto). */
    nameW?: number;
    /** Redondeo de las esquinas (fracción del lado menor). */
    rFrac?: number;
    /** Nombre sobre la foto (diseños tipo Layout, sin espacio debajo). */
    overlayName?: boolean;
}) {
    const image = useImage(photo?.url);
    const frac = featherFrac(layer);
    // Con difuminado no hay borde ni resplandor (se verían cortando el desvanecido).
    const glow = frac > 0 ? 0 : (layer.glow_blur || 0) * k;
    const border = frac > 0 ? 0 : (layer.border_width || 0) * k;
    const isCircle = layer.shape === 'circle';
    const radius = layer.shape === 'rounded' ? Math.min(w, h) * rFrac : 0;
    const fontSize = (layer.name_size / 100) * width;
    const name = firstName(photo?.name);
    const underW = Math.max(w, nameW ?? w);
    const underSize = fitNameSize(name, layer.name_font, fontSize, underW - 4);
    const overSize = fitNameSize(name, layer.name_font, fontSize, w - 8);
    const bg = layer.name_bg ?? 'band';
    return (
        <Group x={x} y={y}>
            {glow > 0 && (
                isCircle ? (
                    <Ellipse x={w / 2} y={h / 2} radiusX={w / 2} radiusY={h / 2}
                        stroke={layer.glow_color || '#ffffff'} strokeWidth={Math.max(border, 2 * k)}
                        shadowColor={layer.glow_color || '#ffffff'} shadowBlur={glow} shadowOpacity={1} />
                ) : (
                    <Rect width={w} height={h} cornerRadius={radius}
                        stroke={layer.glow_color || '#ffffff'} strokeWidth={Math.max(border, 2 * k)}
                        shadowColor={layer.glow_color || '#ffffff'} shadowBlur={glow} shadowOpacity={1} />
                )
            )}
            <Group clipFunc={(ctx: Konva.Context) => shapePath(ctx, layer.shape, w, h, rFrac)}>
                {image ? (
                    frac > 0
                        ? <FeatheredImage image={image} w={w} h={h} shape={layer.shape} rFrac={rFrac} frac={frac} scale={featherScale(width)} />
                        : <KImage image={image} {...coverRect(image, w, h)} />
                ) : (
                    <>
                        <Rect width={w} height={h} fill="#ffffff" opacity={0.12} />
                        {!photo && (
                            <Text width={w} height={h} align="center" verticalAlign="middle" text="♥"
                                fill={layer.border_color || '#ffffff'} opacity={0.5} fontSize={Math.min(w, h) * 0.28} listening={false} />
                        )}
                    </>
                )}
                {overlayName && layer.show_names && photo?.name && (
                    <>
                        {bg === 'band' && (
                            <Rect y={h - fontSize * 2} width={w} height={fontSize * 2} fill="#000000" opacity={0.35} listening={false} />
                        )}
                        {bg === 'gradient' && (
                            <Rect y={Math.max(0, h - fontSize * 4.5)} width={w} height={Math.min(h, fontSize * 4.5)} listening={false}
                                fillLinearGradientStartPoint={{ x: 0, y: 0 }}
                                fillLinearGradientEndPoint={{ x: 0, y: Math.min(h, fontSize * 4.5) }}
                                fillLinearGradientColorStops={[0, 'rgba(0,0,0,0)', 0.55, 'rgba(0,0,0,0.28)', 1, 'rgba(0,0,0,0.62)']} />
                        )}
                        <Text y={h - fontSize * 2} width={w} height={fontSize * 2} align="center" verticalAlign="middle" padding={4}
                            text={name} ellipsis wrap="none" fontFamily={layer.name_font} fontSize={overSize}
                            fontStyle="600" fill={layer.name_color} listening={false}
                            {...(bg === 'band' ? {} : {
                                shadowColor: '#000000', shadowBlur: overSize * 0.45, shadowOpacity: bg === 'none' ? 0.9 : 0.7,
                                shadowOffset: { x: 0, y: overSize * 0.05 },
                            })} />
                    </>
                )}
                {border > 0 && (
                    isCircle ? (
                        <Ellipse x={w / 2} y={h / 2} radiusX={w / 2} radiusY={h / 2}
                            stroke={layer.border_color} strokeWidth={border * 2} />
                    ) : (
                        <Rect width={w} height={h} cornerRadius={radius} stroke={layer.border_color} strokeWidth={border * 2} />
                    )
                )}
            </Group>
            {layer.show_names && photo?.name && nameH > 0 && (
                <Text x={(w - underW) / 2} y={h + nameH * 0.12} width={underW} height={nameH} align="center" verticalAlign="middle"
                    text={name} ellipsis wrap="none" fontFamily={layer.name_font} fontSize={underSize}
                    fontStyle="600" fill={layer.name_color} listening={false} />
            )}
        </Group>
    );
}

/** Grilla de fotos del collage, centrada en su caja. Casillas de igual tamaño. */
function CollageNode({ layer, photos, ...common }: NodeCommon & { layer: CollageLayer; photos: CollagePhoto[] }) {
    const { width, height } = common;
    const k = width / REF_WIDTH;
    const boxW = (layer.width / 100) * width;
    const boxH = (layer.height / 100) * height;
    const pick = (i: number): CollagePhoto | null => {
        if (i < photos.length) return photos[i];
        return layer.fill === 'repeat' && photos.length ? photos[i % photos.length] : null;
    };

    // Diseño tipo «Layout» de Instagram: casillas de distinto tamaño que llenan toda la caja.
    const lay = collageLayoutOf(layer);
    if (lay) {
        const half = ((layer.gap / 100) * boxW) / 2;
        const cellLayer = layer.shape === 'circle' ? { ...layer, shape: 'rounded' as const } : layer;
        return (
            <LayerGroup layer={layer} w={boxW} h={boxH} {...common}>
                {common.editable && <Rect width={boxW} height={boxH} stroke="#ffffff40" dash={[4, 4]} />}
                {lay.cells.map((c, i) => {
                    const x0 = c.x * boxW + (c.x > 0.001 ? half : 0);
                    const x1 = (c.x + c.w) * boxW - (c.x + c.w < 0.999 ? half : 0);
                    const y0 = c.y * boxH + (c.y > 0.001 ? half : 0);
                    const y1 = (c.y + c.h) * boxH - (c.y + c.h < 0.999 ? half : 0);
                    return <CollageCell key={i} layer={cellLayer} photo={pick(i)} x={x0} y={y0} w={Math.max(4, x1 - x0)} h={Math.max(4, y1 - y0)}
                        nameH={0} k={k} width={width} rFrac={radiusFrac(layer, LAYOUT_RADIUS)} overlayName />;
                })}
            </LayerGroup>
        );
    }

    const cols = Math.max(1, layer.cols);
    const rows = Math.max(1, layer.rows);
    const gap = (layer.gap / 100) * boxW;
    const nameH = layer.show_names ? (layer.name_size / 100) * width * 1.5 : 0;
    const cellW = (boxW - gap * (cols - 1)) / cols;
    const cellH = (boxH - gap * (rows - 1)) / rows - nameH;
    // Casillas cuadradas (o la forma que quepa): mismo lado, centradas en su espacio.
    const side = Math.max(4, Math.min(cellW, cellH));
    const slots = cols * rows;
    const list: (CollagePhoto | null)[] = Array.from({ length: slots }, (_, i) => pick(i));
    return (
        <LayerGroup layer={layer} w={boxW} h={boxH} {...common}>
            {common.editable && <Rect width={boxW} height={boxH} stroke="#ffffff40" dash={[4, 4]} />}
            {list.map((p, i) => {
                const c = i % cols;
                const r = Math.floor(i / cols);
                const x = c * (cellW + gap) + (cellW - side) / 2;
                const y = r * (cellH + nameH + gap) + (cellH - side) / 2;
                return <CollageCell key={i} layer={layer} photo={p} x={x} y={y} w={side} h={side} nameH={nameH} nameW={cellW + gap * 0.85} k={k} width={width} rFrac={radiusFrac(layer)} />;
            })}
        </LayerGroup>
    );
}

function StickerNode({ layer, bindings, ...common }: NodeCommon & { layer: StickerLayer; bindings: Bindings }) {
    const src = layer.binding ? bindings[layer.binding] : layer.url;
    const image = useImage(src);
    const w = (layer.width / 100) * common.width;
    const h = image ? (w * image.height) / image.width : w;
    return (
        <LayerGroup layer={layer} w={w} h={h} rotation={layer.rotation || 0} {...common}>
            {image ? (
                <KImage image={image} width={w} height={h} opacity={layer.opacity ?? 1} />
            ) : common.editable ? (
                <>
                    <Rect width={w} height={h} stroke="#ffffff55" dash={[6, 4]} />
                    {layer.binding === 'tenant_logo' && (
                        <Text width={w} height={h} align="center" verticalAlign="middle" text="Logo"
                            fill="#ffffff99" fontSize={Math.max(10, w * 0.14)} listening={false} />
                    )}
                </>
            ) : null}
        </LayerGroup>
    );
}

function TextNode({ layer, value, ...common }: NodeCommon & { layer: TextLayer; value: string }) {
    const { width, height } = common;
    const baseSize = (layer.font_size / 100) * width;
    const maxWidth = (layer.width / 100) * width;
    const boxH = layer.height ? (layer.height / 100) * height : null;
    const fontStyle = `${layer.italic ? 'italic ' : ''}${layer.font_weight || '400'}`.trim();
    const lineHeight = layer.line_height || 1.25;
    const shown = value || (common.editable ? `[${layer.binding}]` : '');

    // Auto-ajuste: con alto máximo definido, se achica la letra hasta que el texto quepa.
    const fontSize = useMemo(() => {
        if (!boxH || !shown) return baseSize;
        let fs = baseSize;
        const probe = new Konva.Text({
            text: shown, width: maxWidth, fontFamily: layer.font_family, fontStyle,
            letterSpacing: layer.letter_spacing || 0, lineHeight, wrap: 'word',
        });
        for (let i = 0; i < 40 && fs > 6; i++) {
            probe.fontSize(fs);
            if (probe.height() <= boxH) break;
            fs *= 0.94;
        }
        probe.destroy();
        return fs;
    }, [boxH, shown, baseSize, maxWidth, layer.font_family, fontStyle, layer.letter_spacing, lineHeight]);

    // Fondo detrás del texto: medir el bloque real (ancho de la línea más larga y alto).
    const bg = useMemo(() => {
        if (!layer.bg_enabled || !shown) return null;
        const probe = new Konva.Text({
            text: shown, width: maxWidth, fontFamily: layer.font_family, fontStyle, fontSize,
            letterSpacing: layer.letter_spacing || 0, lineHeight, wrap: 'word',
        });
        const textW = Math.min(maxWidth, probe.getTextWidth());
        const textH = probe.height();
        probe.destroy();
        const pad = (layer.bg_padding ?? TEXT_BG_DEFAULTS.bg_padding) * fontSize;
        const fitBox = (layer.bg_fit ?? TEXT_BG_DEFAULTS.bg_fit) === 'box';
        const w = fitBox ? maxWidth : textW;
        const h = fitBox && boxH ? boxH : Math.min(textH, boxH ?? textH);
        const x = fitBox || layer.align === 'left' ? 0 : layer.align === 'right' ? maxWidth - w : (maxWidth - w) / 2;
        const y = boxH && !(fitBox && boxH) ? (boxH - h) / 2 : 0;
        const rw = w + pad * 2, rh = h + pad * 2;
        const radius = ((layer.bg_radius ?? TEXT_BG_DEFAULTS.bg_radius) / 100) * Math.min(rw, rh) / 2;
        return { x: x - pad, y: y - pad, w: rw, h: rh, radius };
    }, [layer.bg_enabled, layer.bg_padding, layer.bg_fit, layer.bg_radius, layer.align, layer.font_family, layer.letter_spacing,
        shown, maxWidth, fontStyle, fontSize, lineHeight, boxH]);

    // Sin alto fijo se mantiene el anclaje histórico: la primera línea centrada en y.
    const groupH = boxH ?? fontSize;
    return (
        <LayerGroup layer={layer} w={maxWidth} h={groupH} {...common}>
            {bg && (
                <Rect x={bg.x} y={bg.y} width={bg.w} height={bg.h} cornerRadius={bg.radius}
                    fill={layer.bg_color || TEXT_BG_DEFAULTS.bg_color}
                    opacity={(layer.bg_opacity ?? TEXT_BG_DEFAULTS.bg_opacity) / 100} />
            )}
            <Text
                width={maxWidth}
                height={boxH ?? undefined}
                verticalAlign={boxH ? 'middle' : 'top'}
                text={shown}
                align={layer.align}
                fontFamily={layer.font_family}
                fontSize={fontSize}
                fontStyle={fontStyle}
                fill={layer.color}
                letterSpacing={layer.letter_spacing || 0}
                lineHeight={lineHeight}
                shadowColor={layer.shadow ? 'rgba(0,0,0,0.6)' : undefined}
                shadowBlur={layer.shadow ? 8 : 0}
                shadowOffset={layer.shadow ? { x: 0, y: 2 } : undefined}
                shadowOpacity={layer.shadow ? 1 : 0}
                wrap="word"
            />
            {common.editable && boxH && <Rect width={maxWidth} height={boxH} stroke="#ffffff40" dash={[4, 4]} listening={false} />}
        </LayerGroup>
    );
}

/** Fondo de las plantillas de video con «foto desenfocada»: la foto del marco, ampliada y oscurecida. */
function PhotoBackdrop({ url, dim, width, height }: { url: string | null | undefined; dim: number; width: number; height: number }) {
    const image = useImage(url);
    const blurred = useMemo(() => (image ? blurredCover(image, image.width, image.height, width, height) : null), [image, width, height]);
    // Sin foto (las partes fijas del video) queda transparente: el video pone la foto de cada mascota.
    if (!blurred) return null;
    return (
        <>
            <KImage name="bg" image={blurred} width={width} height={height} />
            <Rect name="bg" width={width} height={height} fill="#000000" opacity={dim / 100} />
        </>
    );
}

function Background({ definition, width, height, backdropUrl }: { definition: TemplateDefinition; width: number; height: number; backdropUrl?: string | null }) {
    const bg = definition.background;
    const image = useImage(bg?.type === 'image' ? bg.value : null);
    const frame = definition.layers.find((l): l is PhotoLayer => l.type === 'photo' && !!l.backdrop);
    if (frame) {
        return <PhotoBackdrop url={backdropUrl} dim={frame.backdrop_dim ?? DEFAULT_BACKDROP_DIM} width={width} height={height} />;
    }
    if (bg?.type === 'image') {
        return (
            <>
                <Rect name="bg" width={width} height={height} fill="#0f172a" />
                {image && <KImage name="bg" image={image} opacity={bg.opacity ?? 1} {...coverRect(image, width, height)} />}
            </>
        );
    }
    return <Rect name="bg" width={width} height={height} fill={bg?.value || '#0f172a'} opacity={bg?.opacity ?? 1} />;
}

export default function TemplateCanvasImpl({
    width, height, definition, bindings, photoUrl, photos, collage, stageRef, editable = false, selectedId, onSelect, onLayerChange,
}: Props) {
    const collagePhotos = useMemo(() => collage ?? sampleCollagePhotos(), [collage]);
    const trRef = useRef<Konva.Transformer>(null);
    const layerRef = useRef<Konva.Layer>(null);
    const [guides, setGuides] = useState<Guides | null>(null);

    const selected = editable ? definition.layers.find(l => l.id === selectedId) : undefined;

    useEffect(() => {
        const tr = trRef.current;
        if (!tr) return;
        const node = selected ? layerRef.current?.findOne(`#${selected.id}`) : null;
        tr.nodes(node ? [node] : []);
        tr.getLayer()?.batchDraw();
    }, [selected, definition]);

    if (!width || !height) return null;

    const common: NodeCommon = {
        width, height, editable,
        onSelect: editable ? (id) => onSelect?.(id) : undefined,
        onLayerChange,
        onGuides: editable ? setGuides : undefined,
    };

    const fillFor = (layer: PhotoLayer): PhotoFill | undefined => {
        const key = layer.source === 'ai' ? 'ai' : (layer.slot || 'photo_1');
        if (photos?.[key]?.url) return photos[key];
        if (layer.source === 'ai') return undefined;
        return photoUrl ? { url: photoUrl, zoom: 1, offset_x: 0, offset_y: 0 } : undefined;
    };

    const handleTransformEnd = () => {
        const node = trRef.current?.nodes()[0];
        if (!node || !selected) return;
        const sx = node.scaleX();
        const sy = node.scaleY();
        node.scaleX(1);
        node.scaleY(1);
        const pct = (v: number, total: number) => Math.round((v / total) * 1000) / 10;
        const x = pct(node.x(), width);
        const y = pct(node.y(), height);
        if (selected.type === 'photo' || selected.type === 'collage') {
            onLayerChange?.(selected.id, {
                x, y,
                width: Math.max(5, pct((selected.width / 100) * width * sx, width)),
                height: Math.max(5, pct((selected.height / 100) * height * sy, height)),
            });
        } else if (selected.type === 'sticker') {
            onLayerChange?.(selected.id, {
                x, y, rotation: Math.round(node.rotation()),
                width: Math.max(2, pct((selected.width / 100) * width * sx, width)),
            });
        } else {
            onLayerChange?.(selected.id, {
                x, y,
                width: Math.min(100, Math.max(5, pct((selected.width / 100) * width * sx, width))),
                ...(selected.height ? { height: Math.max(3, pct((selected.height / 100) * height * sy, height)) } : {}),
            });
        }
    };

    return (
        <Stage
            width={width}
            height={height}
            ref={stageRef as React.Ref<Konva.Stage>}
            onMouseDown={editable ? (e) => {
                const t = e.target;
                if (t === t.getStage() || t.name() === 'bg') onSelect?.(null);
            } : undefined}
        >
            <KLayer ref={layerRef}>
                <Background definition={definition} width={width} height={height}
                    backdropUrl={(() => { const f = definition.layers.find((l): l is PhotoLayer => l.type === 'photo' && !!l.backdrop); return f ? fillFor(f)?.url : null; })()} />
                {definition.layers.map((layer: Layer) => {
                    if (layer.type === 'photo') {
                        return <PhotoNode key={layer.id} layer={layer} fill={fillFor(layer)} {...common} />;
                    }
                    if (layer.type === 'sticker') {
                        return <StickerNode key={layer.id} layer={layer} bindings={bindings} {...common} />;
                    }
                    if (layer.type === 'collage') {
                        return <CollageNode key={layer.id} layer={layer} photos={collagePhotos} {...common} />;
                    }
                    return <TextNode key={layer.id} layer={layer} value={resolveText(layer, bindings)} {...common} />;
                })}
                {editable && guides?.v && (
                    <Line points={[width / 2, 0, width / 2, height]} stroke="#f43f5e" strokeWidth={1} dash={[6, 4]} listening={false} />
                )}
                {editable && guides?.h && (
                    <Line points={[0, height / 2, width, height / 2]} stroke="#f43f5e" strokeWidth={1} dash={[6, 4]} listening={false} />
                )}
                {editable && (
                    <Transformer
                        ref={trRef}
                        rotateEnabled={selected?.type === 'sticker'}
                        keepRatio={selected?.type === 'sticker'}
                        enabledAnchors={
                            selected?.type === 'text' && !selected.height
                                ? ['middle-left', 'middle-right']
                                : undefined
                        }
                        onTransformEnd={handleTransformEnd}
                        borderStroke="#10b981"
                        anchorStroke="#10b981"
                        anchorSize={9}
                    />
                )}
            </KLayer>
        </Stage>
    );
}
