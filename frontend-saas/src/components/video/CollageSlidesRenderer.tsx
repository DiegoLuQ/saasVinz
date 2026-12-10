"use client";

import React, { useEffect, useRef, useState } from 'react';
import type Konva from 'konva';
import TemplateCanvas, { type Bindings } from '@/components/admin/imageTemplates/TemplateCanvas';
import type { CollagePhoto, ImageTemplate } from '@/lib/admin/imageTemplates/types';
import { toLocalProxy } from '@/lib/admin/imageTemplates/proxy';

/** Contenedor fuera de pantalla: se dibuja a tamaño real pero no se ve. */
const HIDDEN: React.CSSProperties = { position: 'fixed', left: -10000, top: 0, pointerEvents: 'none' };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Espera a que el lienzo tenga dibujada cada foto del grupo (se comparan las URL). */
export async function waitStage(stage: Konva.Stage, urls: string[], timeoutMs = 15000) {
    const start = Date.now();
    const wanted = urls.map(u => toLocalProxy(u));
    while (Date.now() - start < timeoutMs) {
        const loaded = stage.find('Image').map(n => ((n as Konva.Image).image() as HTMLImageElement | undefined)?.src || '');
        if (wanted.every(w => loaded.some(src => src.endsWith(w)))) {
            await sleep(80); // un cuadro más para que Konva termine de pintar
            return;
        }
        await sleep(120);
    }
}

/**
 * Dibuja cada grupo de fotos con la plantilla de collage (mismo dibujo que «Collage del mes»)
 * y entrega cada imagen como JPEG, una por una, para armar el video de layouts.
 */
export default function CollageSlidesRenderer({ template, groups, bindingsFor, width, height, pixelRatio, onSlide, onDone, onError, signal }: {
    template: ImageTemplate;
    groups: CollagePhoto[][];
    bindingsFor: (group: CollagePhoto[], index: number) => Bindings;
    width: number;
    height: number;
    pixelRatio: number;
    onSlide: (index: number) => void;
    onDone: (blobs: Blob[]) => void;
    onError: (e: Error) => void;
    signal?: AbortSignal;
}) {
    const stageRef = useRef<Konva.Stage>(null);
    const [idx, setIdx] = useState(0);
    const blobs = useRef<Blob[]>([]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                await sleep(60);
                // El lienzo se carga aparte (Konva solo en el navegador): esperar a que exista.
                const t0 = Date.now();
                while (!stageRef.current && Date.now() - t0 < 10000) await sleep(100);
                const stage = stageRef.current;
                if (!stage) throw new Error('No se pudo preparar el collage');
                await waitStage(stage, groups[idx].map(p => p.url));
                if (document.fonts?.ready) await document.fonts.ready;
                if (cancelled || signal?.aborted) return;
                const blob = await stage.toBlob({ pixelRatio, mimeType: 'image/jpeg', quality: 0.92 }) as Blob | null;
                if (!blob) throw new Error('No se pudo dibujar el collage (alguna foto no cargó)');
                blobs.current[idx] = blob;
                onSlide(idx);
                if (idx + 1 < groups.length) setIdx(idx + 1);
                else onDone(blobs.current.slice());
            } catch (e) {
                if (!cancelled) onError(e as Error);
            }
        })();
        return () => { cancelled = true; };
        // Avanza grupo por grupo; los callbacks son estables durante el trabajo.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [idx]);

    const group = groups[idx] || [];
    return (
        <div aria-hidden style={{ ...HIDDEN, width, height }}>
            <TemplateCanvas ref={stageRef} width={width} height={height} definition={template.definition}
                bindings={bindingsFor(group, idx)} collage={group} />
        </div>
    );
}
