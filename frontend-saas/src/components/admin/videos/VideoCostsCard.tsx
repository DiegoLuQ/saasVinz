'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clapperboard, Images, LayoutGrid, Loader2, Save } from 'lucide-react';

import {
    getVideoCostSettings, saveVideoCostSettings, unitText, videoPrice,
    type PriceRule, type VideoCosts, type VideoKind,
} from '@/lib/video/api';

type Draft = Record<VideoKind, Record<keyof PriceRule, string>>;

const LIMITS: Record<keyof PriceRule, [number, number]> = { base: [0, 100], included: [1, 90], step: [1, 90], step_cost: [0, 100] };
/** Ejemplos que se muestran bajo cada regla (fotos o collages). */
const EXAMPLES: Record<VideoKind, number[]> = { photos: [20, 40, 60, 80, 90], layouts: [5, 10, 15, 20] };

const toDraft = (c: VideoCosts): Draft => ({
    photos: { base: String(c.photos.base), included: String(c.photos.included), step: String(c.photos.step), step_cost: String(c.photos.step_cost) },
    layouts: { base: String(c.layouts.base), included: String(c.layouts.included), step: String(c.layouts.step), step_cost: String(c.layouts.step_cost) },
});
const validField = (k: keyof PriceRule, v: string) => /^\d{1,3}$/.test(v) && Number(v) >= LIMITS[k][0] && Number(v) <= LIMITS[k][1];
const toRule = (d: Record<keyof PriceRule, string>): PriceRule | null =>
    (Object.keys(LIMITS) as (keyof PriceRule)[]).every(k => validField(k, d[k]))
        ? { base: Number(d.base), included: Number(d.included), step: Number(d.step), step_cost: Number(d.step_cost) }
        : null;

/**
 * Créditos que cobra cada video de homenaje a los crematorios: precio base hasta cierta
 * cantidad de fotos (o collages) y créditos extra por cada bloque adicional.
 * Se usa en Créditos → Configuración y en Videos de homenaje.
 */
export default function VideoCostsCard({ flash, compact = false }: {
    flash: (t: string, type?: 'success' | 'error') => void;
    compact?: boolean;
}) {
    const qc = useQueryClient();
    const { data } = useQuery<VideoCosts>({ queryKey: ['admin', 'video-costs'], queryFn: getVideoCostSettings });
    const [draft, setDraft] = useState<Draft | null>(null);
    const value = draft ?? (data ? toDraft(data) : null);
    const rules = value ? { photos: toRule(value.photos), layouts: toRule(value.layouts) } : null;
    const mutation = useMutation({
        mutationFn: () => saveVideoCostSettings({ photos: rules!.photos!, layouts: rules!.layouts! }),
        onSuccess: () => {
            flash('Créditos por video guardados', 'success');
            setDraft(null);
            qc.invalidateQueries({ queryKey: ['admin', 'video-costs'] });
        },
        onError: (e: Error) => flash(e.message || 'No se pudo guardar', 'error'),
    });

    const num = (kind: VideoKind, key: keyof PriceRule) => {
        const v = value?.[kind][key] ?? '';
        return (
            <input value={v} inputMode="numeric" disabled={!value} aria-label={key}
                onChange={(e) => value && setDraft({ ...value, [kind]: { ...value[kind], [key]: e.target.value.replace(/\D/g, '').slice(0, 3) } })}
                className={`mx-1 w-12 rounded-md border bg-slate-900 px-1 py-0.5 text-center text-sm font-black text-white outline-none focus:border-primary ${value && !validField(key, v) ? 'border-red-500' : 'border-white/20'}`} />
        );
    };

    const rule = (kind: VideoKind, Icon: typeof Images, label: string) => {
        const r = rules?.[kind];
        const [one, many] = kind === 'photos' ? ['foto', 'fotos'] : ['collage', 'collages'];
        return (
            <div className="rounded-xl border border-white/10 bg-slate-950/40 p-3 space-y-2.5">
                <p className="flex items-center gap-2 text-sm font-bold text-white">
                    <span className="h-7 w-7 shrink-0 rounded-lg bg-primary/15 text-primary flex items-center justify-center"><Icon size={15} /></span>
                    {label}
                </p>
                <p className="text-[13px] leading-8 text-white/70">
                    {num(kind, 'base')} créditos hasta {num(kind, 'included')} {many}, y
                    +{num(kind, 'step_cost')} créditos por cada {num(kind, 'step')} {many} más (o fracción).
                </p>
                {r ? (
                    <div className="flex flex-wrap gap-1.5">
                        {EXAMPLES[kind].map(n => (
                            <span key={n} className="rounded-md bg-white/5 px-2 py-1 text-[11px] text-white/60">
                                {unitText(kind, n)} → <b className="text-white">{videoPrice(r, n).total}</b>
                            </span>
                        ))}
                    </div>
                ) : (
                    <p className="text-[11px] text-red-400">Revisa los valores: créditos 0–100, {many} 1–90.</p>
                )}
                {kind === 'layouts' && <p className="text-[11px] text-white/40">Se cuentan collages, no fotos: cada {one} junta las fotos que caben en la plantilla.</p>}
            </div>
        );
    };

    return (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-4">
            <div>
                <h3 className="flex items-center gap-2 text-white font-bold"><Clapperboard size={17} className="text-primary" /> Créditos por video de homenaje</h3>
                <p className="text-white/50 text-xs mt-1">
                    Lo que paga el crematorio por cada video. {compact ? '' : 'Se cobra al crear el video; el mismo video se puede volver a crear sin costo durante 24 horas. Solo planes con «Videos de homenaje». '}
                    0 créditos = gratis. Los videos ya creados no cambian.
                </p>
            </div>
            {rule('photos', Images, 'Video de fotos')}
            {rule('layouts', LayoutGrid, 'Video de collages')}
            <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] text-white/40">Los videos que crea Vinzer desde «Videos de homenaje» no cobran créditos.</p>
                <button onClick={() => mutation.mutate()} disabled={mutation.isPending || !draft || !rules?.photos || !rules?.layouts}
                    className="flex shrink-0 items-center gap-2 bg-primary hover:bg-primary/90 text-white px-4 py-2 rounded-lg text-sm font-bold disabled:opacity-40">
                    {mutation.isPending ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Guardar
                </button>
            </div>
        </div>
    );
}
