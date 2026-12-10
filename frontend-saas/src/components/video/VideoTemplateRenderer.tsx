"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type Konva from 'konva';
import TemplateCanvas, { type Bindings } from '@/components/admin/imageTemplates/TemplateCanvas';
import { waitStage } from '@/components/video/CollageSlidesRenderer';
import type { ImageTemplate, TemplateDefinition } from '@/lib/admin/imageTemplates/types';
import { frameGeometry, splitVideoTemplate, videoFrameLayer, type VideoFramePlates } from '@/lib/video/videoTemplate';

const HIDDEN: React.CSSProperties = { position: 'fixed', left: -10000, top: 0, pointerEvents: 'none' };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Imágenes que la parte necesita (fondo, adornos, logo) para esperar a que estén dibujadas. */
function imageUrls(def: TemplateDefinition, bindings: Bindings): string[] {
    const urls: string[] = [];
    if (def.background?.type === 'image' && def.background.value) urls.push(def.background.value);
    def.layers.forEach(l => {
        if (l.type !== 'sticker') return;
        const u = l.binding ? bindings[l.binding] : l.url;
        if (u) urls.push(u);
    });
    return urls;
}

type Pass = { def: TemplateDefinition; bindings: Bindings; png: boolean };

/**
 * Dibuja fuera de pantalla las partes de una plantilla de video: el fondo (con lo que va
 * bajo el marco), lo que va sobre el marco y el nombre de cada mascota (transparente), para
 * que el motor solo pinte la foto en el marco en cada cuadro. Entrega todo como imágenes.
 */
export default function VideoTemplateRenderer({ template, names, bindings, width, height, pixelRatio, onProgress, onDone, onError, signal }: {
    template: ImageTemplate;
    /** Nombre de cada foto, en orden ('' = sin nombre). */
    names: string[];
    bindings: Bindings;
    width: number;
    height: number;
    pixelRatio: number;
    onProgress?: (p: number) => void;
    onDone: (plates: VideoFramePlates, overlays: (Blob | null)[]) => void;
    onError: (e: Error) => void;
    signal?: AbortSignal;
}) {
    const stageRef = useRef<Konva.Stage>(null);
    const parts = useMemo(() => splitVideoTemplate(template.definition), [template]);
    // Pasadas: fondo, capas de encima y una por cada nombre distinto (los repetidos se reutilizan).
    const uniqueNames = useMemo(() => (parts.names ? [...new Set(names.filter(Boolean))] : []), [parts, names]);
    const passes: Pass[] = useMemo(() => [
        { def: parts.under, bindings, png: false },
        ...(parts.over ? [{ def: parts.over, bindings, png: true }] : []),
        ...uniqueNames.map(n => ({ def: parts.names!, bindings: { ...bindings, pet_name: n }, png: true })),
    ], [parts, bindings, uniqueNames]);
    const [idx, setIdx] = useState(0);
    const out = useRef<Blob[]>([]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                await sleep(60);
                const t0 = Date.now();
                while (!stageRef.current && Date.now() - t0 < 10000) await sleep(100);
                const stage = stageRef.current;
                if (!stage) throw new Error('No se pudo preparar la plantilla');
                const pass = passes[idx];
                await waitStage(stage, imageUrls(pass.def, pass.bindings));
                if (document.fonts?.ready) await document.fonts.ready;
                await sleep(40);
                if (cancelled || signal?.aborted) return;
                const blob = await stage.toBlob(pass.png
                    ? { pixelRatio, mimeType: 'image/png' }
                    : { pixelRatio, mimeType: 'image/jpeg', quality: 0.92 }) as Blob | null;
                if (!blob) throw new Error('No se pudo dibujar la plantilla (alguna imagen no cargó)');
                out.current[idx] = blob;
                onProgress?.((idx + 1) / passes.length);
                if (idx + 1 < passes.length) { setIdx(idx + 1); return; }
                const frame = videoFrameLayer(template);
                if (!frame) throw new Error('La plantilla no tiene el marco «Foto de la mascota»');
                const nameBase = parts.over ? 2 : 1;
                const byName = new Map(uniqueNames.map((n, i) => [n, out.current[nameBase + i]]));
                onDone(
                    { under: out.current[0], over: parts.over ? out.current[1] : null, geometry: frameGeometry(frame) },
                    names.map(n => (n && byName.get(n)) || null),
                );
            } catch (e) {
                if (!cancelled) onError(e as Error);
            }
        })();
        return () => { cancelled = true; };
        // Avanza pasada por pasada; los callbacks son estables durante el trabajo.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [idx]);

    const pass = passes[idx];
    return (
        <div aria-hidden style={{ ...HIDDEN, width, height }}>
            <TemplateCanvas ref={stageRef} width={width} height={height} definition={pass.def} bindings={pass.bindings} />
        </div>
    );
}
