"use client";

import React, { useMemo, useRef, useState } from 'react';
import type Konva from 'konva';
import { Download, LayoutGrid, Loader2, Pencil } from 'lucide-react';

import TemplateCanvas from '@/components/admin/imageTemplates/TemplateCanvas';
import { EXPORT_WIDTH } from '@/lib/admin/imageTemplates/constants';
import { registerTemplateUse } from '@/lib/tenant/imageTemplates';
import {
    capacityOf, collageItems, petCollageBindings, petCollageFilename, petCollagePhotos, pickTemplate, ratiosOf,
    stageSizeFor, usePetCollageData,
} from '@/lib/tenant/petCollage';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

const CARD_MAX = 170;

/**
 * Collage de la mascota ya armado en la orden (plantilla predeterminada del SuperAdmin +
 * fotos de la mascota). Se dibuja al abrir la orden y se descarga a 1080 px; no se guarda.
 * «Editar» abre el modal para cambiar plantilla, fotos, frase o ajustar elementos.
 */
export default function PetCollageCard({ petId, petName, photos, onEdit }: {
    petId: number;
    petName: string;
    photos: string[];
    onEdit: () => void;
}) {
    const { showToast } = useToast();
    const stageRef = useRef<Konva.Stage>(null);
    const { templates, defaultId, petData, isLoading } = usePetCollageData(petId);
    const urls = useMemo(() => petCollagePhotos(photos), [photos]);
    const template = pickTemplate(templates, null, defaultId, urls.length);
    const shown = template ? urls.slice(0, capacityOf(template)) : urls;
    const ratio = ratiosOf(template)[0];
    const size = useMemo(() => stageSizeFor(ratio, CARD_MAX), [ratio]);
    const collage = useMemo(() => collageItems(shown, petName), [shown, petName]);
    const bindings = useMemo(() => petCollageBindings(petData, petName, shown.length, '', template), [petData, petName, shown.length, template]);
    const [exporting, setExporting] = useState(false);

    if (isLoading) {
        return <div className="flex h-24 items-center justify-center"><Loader2 size={16} className="animate-spin text-muted-foreground" /></div>;
    }
    if (!template) return null; // sin plantillas de 1 a 3 fotos: el botón del encabezado lo explica

    const download = () => {
        const stage = stageRef.current;
        if (!stage) return;
        setExporting(true);
        try {
            const url = stage.toDataURL({ pixelRatio: EXPORT_WIDTH / size.width, mimeType: 'image/png' });
            registerTemplateUse(template.id).catch(() => { });
            const a = document.createElement('a');
            a.href = url;
            a.download = petCollageFilename(petName, ratio);
            a.click();
            showToast('Collage descargado', 'success');
        } catch {
            showToast('No se pudo exportar el collage (alguna foto no cargó)', 'error');
        } finally {
            setExporting(false);
        }
    };

    return (
        <div className="flex items-center gap-3 rounded-xl border border-fuchsia-500/25 bg-fuchsia-500/[0.04] p-2.5">
            <button type="button" onClick={onEdit} title="Editar collage"
                className="shrink-0 overflow-hidden rounded-lg ring-1 ring-slate-200 dark:ring-white/10" style={{ width: size.width, height: size.height }}>
                <TemplateCanvas ref={stageRef} width={size.width} height={size.height}
                    definition={template.definition} bindings={bindings} collage={collage} />
            </button>
            <div className="min-w-0 flex-1 space-y-2">
                <div>
                    <p className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                        <LayoutGrid size={13} className="text-fuchsia-600 dark:text-fuchsia-400" /> Collage de {petName}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                        {shown.length} foto{shown.length === 1 ? '' : 's'} · listo para entregar a la familia. No se guarda en Vinzer.
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={download} disabled={exporting}
                        className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white hover:bg-primary/90 disabled:opacity-40">
                        {exporting ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />} Descargar
                    </button>
                    <button type="button" onClick={onEdit}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/15 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-white hover:bg-slate-100 dark:hover:bg-white/10">
                        <Pencil size={12} /> Editar
                    </button>
                </div>
            </div>
        </div>
    );
}
