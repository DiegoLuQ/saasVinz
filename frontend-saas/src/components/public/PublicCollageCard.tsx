"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type Konva from 'konva';
import { Download, Images, Loader2 } from 'lucide-react';
import TemplateCanvas from '@/components/admin/imageTemplates/TemplateCanvas';
import { resolveImageUrl } from '@/components/public/PublicAiDesignCard';
import { EXPORT_WIDTH, TEMPLATE_FONTS_URL, firstName } from '@/lib/admin/imageTemplates/constants';
import type { AspectRatio, CollagePhoto, TemplateDefinition } from '@/lib/admin/imageTemplates/types';
import { stageSizeFor } from '@/lib/tenant/petCollage';

/** Collage con las 3 fotos de la mascota (backend: services/pet_collage.public_data). */
export interface PublicPetCollage {
    template: { id: number; definition: TemplateDefinition; supported_ratios: AspectRatio[]; default_phrase?: string | null };
    photos: string[];
    bindings: Record<string, string>;
}

/** Se dibuja en el navegador de la familia y se descarga a 1080 px; no se guarda en ningún lado. */
export default function PublicCollageCard({ collage, petName, isDarkMode, variant = 'compact' }: {
    collage: PublicPetCollage;
    petName: string;
    isDarkMode: boolean;
    variant?: 'central' | 'compact';
}) {
    const isCentral = variant === 'central';
    const stageRef = useRef<Konva.Stage>(null);
    const [error, setError] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const id = 'image-templates-google-fonts-v2';
        if (document.getElementById(id)) return;
        const link = document.createElement('link');
        link.id = id;
        link.rel = 'stylesheet';
        link.href = TEMPLATE_FONTS_URL;
        document.head.appendChild(link);
    }, []);

    // Cabe en el ancho útil de la tarjeta (columna angosta o celular) y no queda más alto que las demás
    const size = useMemo(() => {
        const maxW = isCentral && window.innerWidth >= 640 ? 320 : isCentral ? 240 : 205;
        const maxH = isCentral ? 420 : 270;
        const r = stageSizeFor(collage.template.supported_ratios?.[0] || '1:1', 1000);
        const s = Math.min(maxW / r.width, maxH / r.height);
        return { width: Math.round(r.width * s), height: Math.round(r.height * s) };
    }, [collage, isCentral]);
    const items: CollagePhoto[] = useMemo(
        () => collage.photos.map((u, i) => ({ url: resolveImageUrl(u), name: i === 0 ? petName : '' })),
        [collage, petName],
    );
    const bindings = useMemo(() => ({
        ...collage.bindings,
        pet_names: firstName(petName),
        period_label: petName,
        period_count: String(collage.photos.length),
        phrase: collage.template.default_phrase || '',
        date: new Date().toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }),
    }), [collage, petName]);

    const download = async () => {
        setError(false);
        setBusy(true);
        try {
            const url = stageRef.current!.toDataURL({ pixelRatio: EXPORT_WIDTH / size.width, mimeType: 'image/png' });
            const a = document.createElement('a');
            a.href = url;
            a.download = `collage-${(petName || 'mascota').trim().replace(/\s+/g, '-').toLowerCase()}.png`;
            a.click();
        } catch {
            setError(true);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex flex-col items-center text-center w-full overflow-hidden">
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-sky-500/10 border border-sky-500/20 text-sky-600 dark:text-sky-300 mb-3.5">
                <Images size={14} />
                <span className="text-[11px] font-bold uppercase tracking-wider">Collage de recuerdos</span>
            </div>
            <div className="rounded-2xl overflow-hidden shadow-2xl border border-sky-400/30 my-1" style={{ width: size.width, height: size.height }}>
                <TemplateCanvas ref={stageRef} width={size.width} height={size.height}
                    definition={collage.template.definition} bindings={bindings} collage={items} />
            </div>
            <p className={`italic mt-3 ${isCentral ? 'text-xs max-w-md' : 'text-[11px]'} ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                Los momentos de {petName}, juntos en una imagen.
            </p>
            {error && <p className="mt-2 text-[11px] font-semibold text-red-500">No se pudo generar la descarga.</p>}
            <button type="button" onClick={download} disabled={busy}
                className={`${isCentral ? 'mt-5 px-5' : 'mt-4 px-4'} py-3.5 w-full inline-flex items-center justify-center gap-2 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs uppercase tracking-wider rounded-2xl transition-all shadow-lg shadow-sky-500/20 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 cursor-pointer`}>
                {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
                <span>Descargar collage (HD)</span>
            </button>
        </div>
    );
}
