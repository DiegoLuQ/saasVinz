"use client";

/**
 * «Recuerdos de {mascota}» en la gestión familiar: lo que el crematorio ya creó para la
 * mascota (backend: services/memorial_keepsakes.py, GET /memorials/{uuid}/manage/keepsakes).
 * - Retrato IA: aparece solo en el memorial; aquí se puede elegir como foto principal y descargar.
 * - Tarjeta de homenaje: descarga.
 * - Collage de la mascota: se arma en el navegador con la plantilla del SuperAdmin y las fotos
 *   del memorial y se descarga a 1080 px (no se guarda en ningún lado).
 * Sin nada de eso, la tarjeta no se muestra.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type Konva from 'konva';
import { Download, Gift, Loader2, Sparkles, Star } from 'lucide-react';
import TemplateCanvas from '@/components/admin/imageTemplates/TemplateCanvas';
import { ASPECT_RATIOS, EXPORT_WIDTH, firstName } from '@/lib/admin/imageTemplates/constants';
import type { AspectRatio, CollagePhoto, TemplateDefinition } from '@/lib/admin/imageTemplates/types';
import { toLocalProxy } from '@/lib/admin/imageTemplates/proxy';
import type { Locale } from '@/lib/translations';
import { cardClass, mutedClass, secondaryBtn, titleClass } from './ui';

type Keepsakes = {
    ai_portrait: string | null;
    portrait_is_main: boolean;
    farewell_card: string | null;
    collage: null | {
        template: { id: number; name: string; definition: TemplateDefinition; supported_ratios: AspectRatio[]; default_phrase?: string | null };
        photos: string[];
        bindings: Record<string, string>;
    };
};

type Props = {
    uuid: string;
    accessKey: string;
    petName: string;
    isDark: boolean;
    locale: Locale;
    /** ¿El retrato es la foto principal? (estado del formulario, se guarda solo). */
    portraitIsMain: boolean;
    onPortraitMain: (value: boolean) => void;
    /** Avisa al padre cuál es el retrato (para mostrarlo como portada en la gestión). */
    onPortrait?: (url: string | null) => void;
};

const PREVIEW_MAX = 150;

const slug = (s: string) => (s || 'mascota').trim().replace(/\s+/g, '-').toLowerCase();

/** Descarga una imagen de otro dominio (R2) pasando por el proxy del mismo origen. */
async function downloadUrl(url: string, filename: string) {
    const res = await fetch(toLocalProxy(url));
    if (!res.ok) throw new Error('download');
    const blob = await res.blob();
    const ext = (blob.type.split('/')[1] || 'webp').replace('jpeg', 'jpg');
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = `${filename}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
}

function stageSize(ratio: AspectRatio, max: number) {
    const r = ASPECT_RATIOS.find(a => a.value === ratio) || ASPECT_RATIOS[0];
    return r.w >= r.h
        ? { width: max, height: Math.round((max * r.h) / r.w) }
        : { width: Math.round((max * r.w) / r.h), height: max };
}

export default function KeepsakesCard({ uuid, accessKey, petName, isDark, locale, portraitIsMain, onPortraitMain, onPortrait }: Props) {
    const es = locale === 'es';
    const [data, setData] = useState<Keepsakes | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const stageRef = useRef<Konva.Stage>(null);

    useEffect(() => {
        let alive = true;
        fetch(`/api/internal/memorials/${uuid}/manage/keepsakes`, { headers: { 'access-key': accessKey } })
            .then(r => (r.ok ? r.json() : null))
            .then((d: Keepsakes | null) => {
                if (!alive || !d) return;
                setData(d);
                onPortrait?.(d.ai_portrait);
            })
            .catch(() => { });
        return () => { alive = false; };
        // Se carga una vez por memorial; onPortrait es estable para el padre.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [uuid, accessKey]);

    const collage = data?.collage || null;
    const ratio = (collage?.template.supported_ratios?.[0] || '1:1') as AspectRatio;
    const size = useMemo(() => stageSize(ratio, PREVIEW_MAX), [ratio]);
    const items: CollagePhoto[] = useMemo(
        () => (collage?.photos || []).map((url, i) => ({ url, name: i === 0 ? petName : '' })),
        [collage, petName],
    );
    const bindings = useMemo(() => ({
        ...(collage?.bindings || {}),
        pet_names: firstName(petName),
        period_label: petName,
        period_count: String(items.length),
        phrase: collage?.template.default_phrase || '',
        date: new Date().toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }),
    }), [collage, petName, items.length]);

    if (!data || (!data.ai_portrait && !data.farewell_card && !collage)) return null;

    const run = async (key: string, fn: () => Promise<void>) => {
        setBusy(key);
        setError(null);
        try {
            await fn();
        } catch {
            setError(es ? 'No se pudo descargar. Inténtalo de nuevo.' : 'Could not download. Please try again.');
        } finally {
            setBusy(null);
        }
    };

    const downloadCollage = () => run('collage', async () => {
        const stage = stageRef.current;
        if (!stage) throw new Error('stage');
        const url = stage.toDataURL({ pixelRatio: EXPORT_WIDTH / size.width, mimeType: 'image/png' });
        const a = document.createElement('a');
        a.href = url;
        a.download = `collage-${slug(petName)}.png`;
        a.click();
    });

    const btn = (key: string, label: string, onClick: () => void) => (
        <button type="button" disabled={busy !== null} onClick={onClick} className={`${secondaryBtn(isDark)} w-full`}>
            {busy === key ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} {label}
        </button>
    );

    const tile = `rounded-2xl border p-3 flex gap-3 items-center ${isDark ? 'border-slate-700 bg-slate-900/40' : 'border-slate-200 bg-slate-50/60'}`;

    return (
        <section className={cardClass(isDark)}>
            <div className="flex items-center gap-2">
                <Gift size={18} className={isDark ? 'text-amber-300' : 'text-amber-600'} />
                <h2 className={titleClass(isDark)}>{es ? `Recuerdos de ${petName}` : `Keepsakes of ${petName}`}</h2>
            </div>
            <p className={`mt-1 text-sm ${mutedClass(isDark)}`}>
                {es ? 'Lo que el crematorio preparó con cariño para ustedes. Pueden descargarlo cuando quieran.'
                    : 'What the crematorium lovingly prepared for you. Download it whenever you like.'}
            </p>

            <div className="mt-4 space-y-3">
                {data.ai_portrait && (
                    <div className={tile}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={data.ai_portrait} alt={es ? `Retrato de ${petName}` : `Portrait of ${petName}`}
                            className="w-24 h-24 rounded-2xl object-cover shrink-0" />
                        <div className="min-w-0 flex-1 space-y-2">
                            <p className={`flex items-center gap-1.5 text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                                <Sparkles size={14} className="text-amber-500" /> {es ? 'Retrato artístico' : 'Artistic portrait'}
                            </p>
                            <p className={`text-xs ${mutedClass(isDark)}`}>
                                {es ? 'Se muestra en el memorial junto a sus fotos.' : 'Shown on the memorial with the photos.'}
                            </p>
                            <label className="flex items-center gap-2 text-sm cursor-pointer">
                                <input type="checkbox" checked={portraitIsMain} onChange={(e) => onPortraitMain(e.target.checked)}
                                    className="w-4 h-4 accent-amber-500" />
                                <span className={isDark ? 'text-slate-200' : 'text-slate-700'}>
                                    <Star size={12} className="inline -mt-0.5 mr-1 text-amber-500" />
                                    {es ? 'Usar el retrato como foto principal' : 'Use the portrait as the main photo'}
                                </span>
                            </label>
                            {btn('portrait', es ? 'Descargar retrato' : 'Download portrait',
                                () => run('portrait', () => downloadUrl(data.ai_portrait!, `retrato-${slug(petName)}`)))}
                        </div>
                    </div>
                )}

                {data.farewell_card && (
                    <div className={tile}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={data.farewell_card} alt={es ? 'Tarjeta de homenaje' : 'Tribute card'}
                            className="w-24 h-24 rounded-2xl object-cover shrink-0" />
                        <div className="min-w-0 flex-1 space-y-2">
                            <p className={`text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                                {es ? 'Tarjeta de homenaje' : 'Tribute card'}
                            </p>
                            {btn('card', es ? 'Descargar tarjeta' : 'Download card',
                                () => run('card', () => downloadUrl(data.farewell_card!, `tarjeta-${slug(petName)}`)))}
                        </div>
                    </div>
                )}

                {collage && (
                    <div className={tile}>
                        <div className="shrink-0 overflow-hidden rounded-xl" style={{ width: size.width, height: size.height }}>
                            <TemplateCanvas ref={stageRef} width={size.width} height={size.height}
                                definition={collage.template.definition} bindings={bindings} collage={items} />
                        </div>
                        <div className="min-w-0 flex-1 space-y-2">
                            <p className={`text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                                {es ? 'Collage de fotos' : 'Photo collage'}
                            </p>
                            <p className={`text-xs ${mutedClass(isDark)}`}>
                                {es ? 'Hecho con las fotos del memorial.' : 'Made with the memorial photos.'}
                            </p>
                            {btn('collage', es ? 'Descargar collage' : 'Download collage', downloadCollage)}
                        </div>
                    </div>
                )}
            </div>
            {error && <p className="mt-3 text-xs text-red-500">{error}</p>}
        </section>
    );
}
