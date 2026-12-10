"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type Konva from 'konva';
import TemplateCanvas, { type Bindings } from '@/components/admin/imageTemplates/TemplateCanvas';
import { waitStage } from '@/components/video/CollageSlidesRenderer';
import type { ImageTemplate, TemplateDefinition } from '@/lib/admin/imageTemplates/types';
import { frameGeometry, hasPhotoBackdrop, splitVideoTemplate, videoFrameLayer, type VideoFramePlates } from '@/lib/video/videoTemplate';

const HIDDEN: React.CSSProperties = { position: 'fixed', left: -10000, top: 0, pointerEvents: 'none' };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** Nombres que se dibujan a la vez (cada uno en su lienzo oculto): las esperas se comparten. */
const NAME_BATCH = 8;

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
 * que el motor solo pinte la foto en el marco en cada cuadro. Los nombres se dibujan en
 * tandas de NAME_BATCH lienzos a la vez. Entrega todo como imágenes.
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
    const parts = useMemo(() => splitVideoTemplate(template.definition), [template]);
    const uniqueNames = useMemo(() => (parts.names ? [...new Set(names.filter(Boolean))] : []), [parts, names]);
    // Tandas: [fondo], [encima], luego los nombres de a NAME_BATCH.
    const batches: Pass[][] = useMemo(() => {
        // Con fondo de foto desenfocada la parte de abajo lleva transparencia (PNG).
        const out: Pass[][] = [[{ def: parts.under, bindings, png: hasPhotoBackdrop(template.definition) }]];
        if (parts.over) out.push([{ def: parts.over, bindings, png: true }]);
        for (let i = 0; i < uniqueNames.length; i += NAME_BATCH) {
            out.push(uniqueNames.slice(i, i + NAME_BATCH).map(n => ({ def: parts.names!, bindings: { ...bindings, pet_name: n }, png: true })));
        }
        return out;
    }, [parts, bindings, uniqueNames, template]);
    const total = batches.reduce((n, b) => n + b.length, 0);
    const [idx, setIdx] = useState(0);
    const stageRefs = useRef<(Konva.Stage | null)[]>([]);
    const out = useRef<Blob[]>([]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const batch = batches[idx];
                await sleep(30);
                const t0 = Date.now();
                while (batch.some((_, i) => !stageRefs.current[i]) && Date.now() - t0 < 10000) await sleep(50);
                const stages = batch.map((_, i) => stageRefs.current[i]);
                if (stages.some(s => !s)) throw new Error('No se pudo preparar la plantilla');
                await Promise.all(batch.map((p, i) => waitStage(stages[i]!, imageUrls(p.def, p.bindings))));
                if (document.fonts?.ready) await document.fonts.ready;
                await sleep(30);
                if (cancelled || signal?.aborted) return;
                const blobs = await Promise.all(batch.map((p, i) => stages[i]!.toBlob(p.png
                    ? { pixelRatio, mimeType: 'image/png' }
                    : { pixelRatio, mimeType: 'image/jpeg', quality: 0.92 }) as Promise<Blob | null>));
                if (blobs.some(b => !b)) throw new Error('No se pudo dibujar la plantilla (alguna imagen no cargó)');
                out.current.push(...(blobs as Blob[]));
                onProgress?.(out.current.length / total);
                if (idx + 1 < batches.length) { setIdx(idx + 1); return; }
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
        // Avanza tanda por tanda; los callbacks son estables durante el trabajo.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [idx]);

    return (
        <div aria-hidden style={{ ...HIDDEN, width, height }}>
            {batches[idx].map((p, i) => (
                <TemplateCanvas key={`${idx}-${i}`} ref={(s) => { stageRefs.current[i] = s; }}
                    width={width} height={height} definition={p.def} bindings={p.bindings} />
            ))}
        </div>
    );
}
