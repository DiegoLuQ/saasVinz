'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { Bindings } from '@/components/admin/imageTemplates/TemplateCanvas';
import { ASPECT_RATIOS, collageCapacity, firstName } from '@/lib/admin/imageTemplates/constants';
import type { AspectRatio, CollageLayer, CollagePhoto, ImageTemplate } from '@/lib/admin/imageTemplates/types';
import { getImageUrl } from '@/lib/tenant/api';
import { getPetCollageDefault, getRenderData, listTenantImageTemplates } from '@/lib/tenant/imageTemplates';

/**
 * Collage de la mascota (orden → Imágenes generadas): hasta 3 fotos de UNA mascota en
 * una plantilla de collage de 1 a 3 casillas. Se arma en el navegador; nada se guarda.
 * Lógica compartida por la tarjeta de la orden y el modal de edición.
 */
export const PET_COLLAGE_MAX = 3;

export function capacityOf(t: ImageTemplate): number {
    const l = t.definition.layers.find((x): x is CollageLayer => x.type === 'collage');
    return l ? collageCapacity(l) : 0;
}

export const fitsPetCollage = (t: ImageTemplate) => { const c = capacityOf(t); return c >= 1 && c <= PET_COLLAGE_MAX; };

/** Plantillas que sirven + la predeterminada del SuperAdmin + datos de la mascota. */
export function usePetCollageData(petId: number | null | undefined, enabled = true) {
    const on = enabled && !!petId;
    const { data: page, isLoading } = useQuery({
        queryKey: ['tenant', 'image-templates', 'collage'],
        queryFn: () => listTenantImageTemplates(1, 60, 'collage'),
        enabled: on,
    });
    const { data: def } = useQuery({ queryKey: ['tenant', 'pet-collage-default'], queryFn: getPetCollageDefault, enabled: on, staleTime: 5 * 60_000 });
    const { data: petData } = useQuery({ queryKey: ['tenant', 'render-data', petId], queryFn: () => getRenderData(petId!), enabled: on });
    const templates = useMemo(() => (page?.items || []).filter(fitsPetCollage), [page]);
    return { templates, defaultId: def?.template_id ?? null, petData, isLoading };
}

/** Plantilla a usar: la elegida, si no la predeterminada, si no la que calza con las fotos. */
export function pickTemplate(templates: ImageTemplate[], chosenId: number | null, defaultId: number | null, photoCount: number): ImageTemplate | null {
    return templates.find(t => t.id === chosenId)
        || templates.find(t => t.id === defaultId)
        || [...templates].sort((a, b) => Math.abs(capacityOf(a) - photoCount) - Math.abs(capacityOf(b) - photoCount))[0]
        || null;
}

/** Fotos sin repetir, como máximo 3 (la principal primero). */
export const petCollagePhotos = (photos: string[]) => [...new Set(photos.filter(Boolean))].slice(0, PET_COLLAGE_MAX);

/** Una sola mascota: su nombre solo en la primera foto (no repetido en cada casilla). */
export const collageItems = (urls: string[], petName: string): CollagePhoto[] =>
    urls.map((u, i) => ({ url: getImageUrl(u), name: i === 0 ? petName : '' }));

export function petCollageBindings(petData: Record<string, string> | undefined, petName: string, count: number, phrase: string, template: ImageTemplate | null): Bindings {
    return {
        ...(petData || {}),
        pet_names: firstName(petName),
        period_label: petName,
        period_count: String(count),
        phrase: phrase || template?.default_phrase || '',
        date: new Date().toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }),
    };
}

export function stageSizeFor(ratio: AspectRatio, max: number) {
    const r = ASPECT_RATIOS.find(a => a.value === ratio) || ASPECT_RATIOS[0];
    return r.w >= r.h
        ? { width: max, height: Math.round((max * r.h) / r.w) }
        : { width: Math.round((max * r.w) / r.h), height: max };
}

export const ratiosOf = (t: ImageTemplate | null) => (t?.supported_ratios?.length ? t.supported_ratios : ['1:1']) as AspectRatio[];

export const petCollageFilename = (petName: string, ratio: string) =>
    `collage-${(petName || 'mascota').replace(/\s+/g, '-').toLowerCase()}-${ratio.replace(':', 'x')}.png`;
