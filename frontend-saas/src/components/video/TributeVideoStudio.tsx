"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    AlertTriangle, ArrowLeft, ArrowRight, CalendarDays, Clapperboard, Coins, Download, Film, Images, LayoutGrid,
    Loader2, Music, Pause, Play, RotateCcw, X,
} from 'lucide-react';

import TemplateCanvas, { type Bindings } from '@/components/admin/imageTemplates/TemplateCanvas';
import TemplatePreviewThumb from '@/components/admin/imageTemplates/TemplatePreviewThumb';
import CollageSlidesRenderer from '@/components/video/CollageSlidesRenderer';
import VideoTemplateRenderer from '@/components/video/VideoTemplateRenderer';
import LayerAdjustPanel from '@/components/tenant/redes/LayerAdjustPanel';
import { applyOverrides, geometryPatch, type LayerOverrides } from '@/lib/admin/imageTemplates/overrides';
import { fitsVideoTemplate, type VideoFramePlates } from '@/lib/video/videoTemplate';
import { ASPECT_RATIOS, collageCapacity, firstName } from '@/lib/admin/imageTemplates/constants';
import type { AspectRatio, CollageLayer, CollagePhoto, ImageTemplate, Layer } from '@/lib/admin/imageTemplates/types';
import type { CollageItem } from '@/lib/tenant/imageTemplates';
import { getImageUrl } from '@/lib/tenant/api';
import {
    LOGO_CORNERS, NAME_FONTS, NAME_SIZES, VIDEO_FORMATS, audioSupported, downloadBlob, durationOf, renderVideo,
    startPreview, videoSupported, type LogoCorner, type NameSize, type Slide, type VideoFormat,
} from '@/lib/video/tributeVideo';
import { unitText, videoPrice, type VideoApi, type VideoCharge, type VideoCosts, type VideoKind } from '@/lib/video/api';
import UsedBadge from '@/components/tenant/redes/UsedBadge';
import UnusedToggle from '@/components/tenant/redes/UnusedToggle';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const LAST_OPTIONS = [10, 20, 30, 45, 60, 75, 90];
const PHOTO_SECONDS = [1.5, 2, 2.5, 3];
const LAYOUT_SECONDS = [3, 4, 5, 6];
/** Instagram Reels admite hasta 3 minutos. */
const REELS_MAX_S = 180;
const MOBILE_WARN = 60;

const fmtDuration = (sec: number) => { const s = Math.round(sec); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const cardCls = 'bg-white dark:bg-slate-900/40 border border-slate-200 dark:border-white/[0.06] rounded-2xl p-4 space-y-3';
const labelCls = 'block text-[10px] font-black uppercase tracking-[0.15em] text-slate-500 dark:text-slate-400 mb-1.5';
const inputCls = 'w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-white/20 rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-white outline-none focus:border-primary dark:[color-scheme:dark] disabled:opacity-50';
const segCls = (on: boolean) => `flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold ${on ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white' : 'text-slate-500 dark:text-slate-400'}`;

function recentMonths(): { value: string; label: string }[] {
    const now = new Date();
    return Array.from({ length: 12 }, (_, i) => {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const m = d.getMonth();
        return { value: `${d.getFullYear()}-${String(m + 1).padStart(2, '0')}`, label: `${MONTHS[m][0].toUpperCase()}${MONTHS[m].slice(1)} ${d.getFullYear()}` };
    });
}

function joinNames(names: string[]): string {
    if (names.length <= 1) return names[0] || '';
    return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function capacityOf(t: ImageTemplate | null): number {
    const l = t?.definition.layers.find((x): x is CollageLayer => x.type === 'collage');
    return l ? collageCapacity(l) : 0;
}

/** ¿La plantilla ya dibuja el logo del crematorio? (entonces no se agrega otro encima). */
function templateHasLogo(t: ImageTemplate | null): boolean {
    return !!t?.definition.layers.some((l: Layer) => (l as { binding?: string }).binding === 'tenant_logo');
}

const isMobile = () => typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

type Step = 'idle' | 'collages' | 'template' | 'encoding';

/**
 * Video de homenaje: la foto principal de cada mascota entregada (2 s c/u) o los collages
 * de una plantilla (4 s c/u), con fundido suave entre cada una y el logo del crematorio en
 * una esquina. Se crea en el navegador y se descarga como MP4; no se guarda en la nube.
 * Lo usa el crematorio (paga en créditos) y el SuperAdmin (gratis), con su `api`.
 */
export default function TributeVideoStudio({ api, scope, costs, credits, tenant, templates, videoTemplates = [], bindingsBase, buyHref, onToast, onCharged }: {
    api: VideoApi;
    /** Clave de caché: «tenant» o «admin-<id>». */
    scope: string;
    /** null = sin cobro (SuperAdmin). */
    costs: VideoCosts | null;
    credits: number | null;
    tenant: { name: string; logo_url: string | null };
    templates: ImageTemplate[];
    /** Plantillas de video (kind 'video'): diseño con marco para el video de fotos. */
    videoTemplates?: ImageTemplate[];
    bindingsBase: Record<string, string>;
    buyHref?: string;
    onToast: (msg: string, kind: 'success' | 'error') => void;
    onCharged?: (c: VideoCharge) => void;
}) {
    const qc = useQueryClient();
    const months = useMemo(recentMonths, []);
    const supported = useMemo(videoSupported, []);

    const [kind, setKind] = useState<VideoKind>('photos');
    const [templateId, setTemplateId] = useState<number | null>(null);
    const template = templates.find(t => t.id === templateId) || templates[0] || null;
    const capacity = kind === 'layouts' ? capacityOf(template) : 0;

    const [mode, setMode] = useState<'month' | 'last'>('last');
    const [month, setMonth] = useState(months[0].value);
    const [last, setLast] = useState(30);
    const [offset, setOffset] = useState(0);
    // «Solo fotos sin usar»: no repetir mascotas que ya salieron en un collage o video.
    const [onlyUnused, setOnlyUnused] = useState(false);
    const [removed, setRemoved] = useState<number[]>([]);
    const [order, setOrder] = useState<number[] | null>(null);

    const [formatPick, setFormat] = useState<VideoFormat>('9:16');
    // Diseño del video de fotos: null = sin plantilla (foto a pantalla completa).
    const usableVideoTpls = useMemo(() => videoTemplates.filter(fitsVideoTemplate), [videoTemplates]);
    const [videoTplId, setVideoTplId] = useState<number | null>(null);
    const baseVideoTpl = kind === 'photos' ? usableVideoTpls.find(t => t.id === videoTplId) || null : null;
    // «Ajustar elementos»: mover, achicar u ocultar capas solo en este video (la plantilla no cambia).
    const [overrides, setOverrides] = useState<LayerOverrides>({});
    const [adjusting, setAdjusting] = useState(false);
    const [adjustSel, setAdjustSel] = useState<string | null>(null);
    const [adjustTplId, setAdjustTplId] = useState<number | null>(null);
    if ((baseVideoTpl?.id ?? null) !== adjustTplId) {
        setAdjustTplId(baseVideoTpl?.id ?? null);
        setOverrides({});
        setAdjusting(false);
        setAdjustSel(null);
    }
    const videoTpl = useMemo(() => (baseVideoTpl ? { ...baseVideoTpl, definition: applyOverrides(baseVideoTpl.definition, overrides) } : null),
        [baseVideoTpl, overrides]);
    /** El marco nunca se oculta: sin él no hay dónde poner las fotos. */
    const setVideoOverrides = (next: LayerOverrides) => {
        const out: LayerOverrides = {};
        for (const [id, o] of Object.entries(next)) {
            const isFrame = baseVideoTpl?.definition.layers.some(l => l.id === id && l.type === 'photo');
            const { hidden, ...geo } = o;
            out[id] = isFrame || !hidden ? geo : o;
        }
        setOverrides(out);
    };
    // Con plantilla solo se ofrecen sus formatos.
    const formatOptions = videoTpl ? VIDEO_FORMATS.filter(f => videoTpl.supported_ratios.includes(f.value as AspectRatio)) : VIDEO_FORMATS;
    const format: VideoFormat = formatOptions.some(f => f.value === formatPick) ? formatPick : (formatOptions[0]?.value || '9:16');
    const [videoJob, setVideoJob] = useState<{ names: string[] } | null>(null);
    const [previewPlates, setPreviewPlates] = useState<{ key: string; plates: VideoFramePlates; overlays: (Blob | null)[] } | null>(null);
    const [secs, setSecs] = useState<Record<VideoKind, number>>({ photos: 2, layouts: 4 });
    const [showNames, setShowNames] = useState(true);
    const [showLogo, setShowLogo] = useState(true);
    const [corner, setCorner] = useState<LogoCorner>('tr');
    const [logoPlain, setLogoPlain] = useState(true);
    const [nameFontV, setNameFont] = useState('Georgia');
    const [nameSize, setNameSize] = useState<NameSize>('m');
    const [phrase, setPhrase] = useState('');
    // Música: melodías de la Biblioteca (las mismas de los memoriales).
    const [melodyId, setMelodyId] = useState<number | null>(null);
    const [canMusic, setCanMusic] = useState<boolean | null>(null);
    // Melodía que se está escuchando (puede ser otra que la elegida).
    const [playingId, setPlayingId] = useState<number | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);

    const [confirm, setConfirm] = useState(false);
    const [noCredits, setNoCredits] = useState<string | null>(null);
    const [step, setStep] = useState<Step>('idle');
    const [progress, setProgress] = useState(0);
    const [job, setJob] = useState<{ groups: CollagePhoto[][]; width: number; height: number; fit: 'cover' | 'contain' } | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const previewRef = useRef<HTMLCanvasElement>(null);

    const periodKey = (mode === 'month' ? `m:${month}` : `l:${last}:${offset}`) + (onlyUnused ? ':u' : '');
    const { data, isFetching, error } = useQuery({
        queryKey: ['video-photos', scope, periodKey],
        queryFn: () => api.photos({ ...(mode === 'month' ? { month } : { last, offset }), unused: onlyUnused })
            .then(d => ({ ...d, photos: d.photos.map(p => ({ ...p, url: getImageUrl(p.url) })) })),
        placeholderData: (prev) => prev,
    });
    const { data: melodies } = useQuery({ queryKey: ['video-melodies', scope], queryFn: () => api.melodies() });
    const melody = melodies?.find(m => m.id === melodyId) || null;
    useEffect(() => { audioSupported().then(setCanMusic); }, []);
    // Escuchar: la melodía tocada en bucle (se detiene al tocar otra, pausar o salir).
    const playing = melodies?.find(m => m.id === playingId) || null;
    useEffect(() => {
        audioRef.current?.pause();
        audioRef.current = null;
        if (!playing) return;
        const a = new Audio(playing.url);
        a.loop = true;
        a.play().catch(() => setPlayingId(null));
        audioRef.current = a;
        return () => a.pause();
    }, [playing]);

    const { data: history } = useQuery({ queryKey: ['video-history', scope], queryFn: () => api.history() });

    const [seenKey, setSeenKey] = useState(periodKey);
    if (seenKey !== periodKey) {
        setSeenKey(periodKey);
        setRemoved([]);
        setOrder(null);
    }

    const ordered = useMemo(() => {
        const list = (data?.photos || []).filter(p => !removed.includes(p.pet_id));
        if (!order) return list;
        const pos = (id: number) => { const i = order.indexOf(id); return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
        return [...list].sort((a, b) => pos(a.pet_id) - pos(b.pet_id));
    }, [data, removed, order]);

    // Collages: grupos del tamaño de la plantilla (el último puede quedar incompleto).
    const groups: CollageItem[][] = useMemo(() => {
        if (kind !== 'layouts' || !capacity) return [];
        const out: CollageItem[][] = [];
        for (let i = 0; i < ordered.length; i += capacity) out.push(ordered.slice(i, i + capacity));
        return out;
    }, [kind, capacity, ordered]);

    const slidesCount = kind === 'photos' ? ordered.length : groups.length;
    const seconds = secs[kind];
    const duration = durationOf(slidesCount, seconds);
    const units = kind === 'photos' ? ordered.length : groups.length;
    const priceInfo = costs ? videoPrice(costs[kind], units) : null;
    const cost = priceInfo?.total ?? 0;
    // Cuántas unidades quitar para bajar al precio base (solo si se pasó del límite).
    const toBase = costs && priceInfo && priceInfo.extra > 0 ? priceInfo.extra : 0;
    const fmt = VIDEO_FORMATS.find(f => f.value === format)!;
    const label = mode === 'month' ? (months.find(m => m.value === month)?.label || '') : (data?.label || '');
    const logoInTemplate = (kind === 'layouts' && templateHasLogo(template)) || templateHasLogo(videoTpl);
    const brand = { show: showLogo && !logoInTemplate, corner, plain: logoPlain, logoUrl: tenant.logo_url, name: tenant.name };
    const nameStyle = useMemo(() => ({ font: nameFontV, size: nameSize }), [nameFontV, nameSize]);

    // Ratio del collage: el del formato si la plantilla lo admite; si no, su primero (centrado sobre fondo).
    const tplRatios = (template?.supported_ratios?.length ? template.supported_ratios : ['1:1']) as AspectRatio[];
    const collageRatio: AspectRatio = tplRatios.includes(format as AspectRatio) ? (format as AspectRatio) : tplRatios[0];
    const collageStage = useMemo(() => {
        const r = ASPECT_RATIOS.find(a => a.value === collageRatio) || ASPECT_RATIOS[0];
        return { width: 540, height: Math.round((540 * r.h) / r.w) };
    }, [collageRatio]);

    const bindingsFor = (group: CollagePhoto[]): Bindings => ({
        ...bindingsBase,
        period_label: label,
        period_count: String(group.length),
        pet_names: joinNames(group.map(p => firstName(p.name))),
        phrase: phrase || template?.default_phrase || '',
        date: new Date().toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }),
    });

    const videoBindings: Bindings = useMemo(() => ({
        ...bindingsBase,
        period_label: label,
        period_count: String(ordered.length),
        phrase: phrase || videoTpl?.default_phrase || '',
        date: new Date().toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }),
    }), [bindingsBase, label, ordered.length, phrase, videoTpl]);
    const slideNames = useMemo(() => ordered.map(p => (showNames ? firstName(p.pet_name) : '')), [ordered, showNames]);
    const previewNames = useMemo(() => slideNames.slice(0, 12), [slideNames]);
    const previewKey = videoTpl ? `${videoTpl.id}|${format}|${previewNames.join(',')}|${JSON.stringify(videoBindings)}|${JSON.stringify(overrides)}` : '';
    const previewReady = !videoTpl || previewPlates?.key === previewKey;

    const photoSlides: Slide[] = useMemo(
        () => ordered.map(p => ({ src: p.url, name: showNames ? firstName(p.pet_name) : '' })),
        [ordered, showNames],
    );

    // Vista previa en vivo del video de fotos (sin codificar).
    useEffect(() => {
        if (kind !== 'photos' || !previewRef.current || !photoSlides.length || step !== 'idle') return;
        if (videoTpl && !previewReady) return;
        const frame = videoTpl && previewPlates ? previewPlates.plates : null;
        const slides = photoSlides.slice(0, 12).map((sl, i) => (frame ? { ...sl, overlay: previewPlates!.overlays[i] } : sl));
        return startPreview(previewRef.current, slides,
            { width: fmt.width / 2, height: fmt.height / 2, secondsPerSlide: seconds, fit: 'cover', brand, nameStyle, frame });
        // brand se arma en cada render: se comparan sus valores.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kind, photoSlides, seconds, fmt.width, fmt.height, step, brand.show, brand.corner, brand.plain, brand.logoUrl, brand.name, nameStyle, videoTpl, previewReady, previewPlates]);

    useEffect(() => {
        if (!templateId && templates[0]) setTemplateId(templates[0].id);
    }, [templateId, templates]);

    const move = (petId: number, dir: -1 | 1) => {
        const ids = ordered.map(p => p.pet_id);
        const i = ids.indexOf(petId);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        setOrder(ids);
    };

    const filename = () => `video-homenaje-${kind === 'photos' ? 'fotos' : 'collages'}-${(label || 'mascotas').replace(/\s+/g, '-').toLowerCase()}.mp4`;

    const encode = async (slides: Slide[], fit: 'cover' | 'contain', from: number, frame: VideoFramePlates | null = null) => {
        setStep('encoding');
        setPlayingId(null);
        const musicUrl = canMusic && melody ? melody.url : null;
        const { blob, music } = await renderVideo(slides, { width: fmt.width, height: fmt.height, secondsPerSlide: seconds, fit, brand, musicUrl, nameStyle, frame }, {
            signal: abortRef.current?.signal,
            onProgress: (p) => setProgress(from + p * (1 - from)),
        });
        downloadBlob(blob, filename());
        const mb = (blob.size / 1024 / 1024).toFixed(1);
        if (musicUrl && !music) onToast(`Video descargado (${mb} MB) sin música: no se pudo agregar la melodía.`, 'error');
        else onToast(`Video descargado (${mb} MB)`, 'success');
        finish();
    };

    const finish = () => {
        setStep('idle');
        setJob(null);
        setVideoJob(null);
        setProgress(0);
        abortRef.current = null;
    };

    const fail = (e: unknown) => {
        const err = e as Error & { name?: string };
        if (err?.name === 'AbortError') onToast('Video cancelado. Puedes volver a crearlo sin costo durante 24 horas.', 'success');
        else onToast(err?.message || 'No se pudo crear el video', 'error');
        finish();
    };

    const create = async () => {
        setConfirm(false);
        setAdjusting(false);
        setAdjustSel(null);
        setNoCredits(null);
        const ids = kind === 'photos' ? ordered.map(p => p.pet_id) : groups.flat().map(p => p.pet_id);
        let charge: VideoCharge;
        try {
            charge = await api.charge({ kind, template_id: kind === 'layouts' ? template?.id : (videoTpl?.id ?? null), pet_ids: ids, label });
        } catch (e) {
            const err = e as { message?: string; data?: { detail?: { code?: string; message?: string } } };
            if (err?.data?.detail?.code === 'no_ai_credits') setNoCredits(err.data.detail.message || 'No tienes créditos suficientes.');
            else onToast(err?.message || 'No se pudo iniciar el video', 'error');
            return;
        }
        onCharged?.(charge);
        qc.invalidateQueries({ queryKey: ['video-history', scope] });
        abortRef.current = new AbortController();
        setProgress(0);
        if (kind === 'photos' && videoTpl) {
            // Primero se dibujan las partes de la plantilla (fondo, encima y cada nombre) y luego se codifica.
            setStep('template');
            setVideoJob({ names: slideNames });
            return;
        }
        if (kind === 'photos') {
            encode(photoSlides, 'cover', 0).catch(fail);
            return;
        }
        // Layouts: primero se dibujan los collages (fuera de pantalla) y luego se codifica.
        setStep('collages');
        const fit = collageRatio === format ? 'cover' : 'contain';
        setJob({
            groups: groups.map(g => g.map(p => ({ url: p.url, name: p.pet_name }))),
            width: collageStage.width, height: collageStage.height, fit,
        });
    };

    if (!supported) {
        return (
            <div className="rounded-2xl border border-amber-200 dark:border-amber-500/20 bg-amber-50 dark:bg-amber-500/10 p-6 text-sm text-amber-900 dark:text-amber-200 flex gap-3">
                <AlertTriangle className="shrink-0" size={20} />
                {typeof window !== 'undefined' && !window.isSecureContext
                    ? <p>Los videos solo se pueden crear con conexión segura (https). Abre el panel desde su dirección con <b>https://</b>.</p>
                    : <p>Tu navegador no puede crear videos. Usa un navegador actualizado, de preferencia <b>Google Chrome</b> (en computador es más rápido).</p>}
            </div>
        );
    }

    const pending = data?.pending || [];
    const tooLong = duration > REELS_MAX_S;
    const busy = step !== 'idle';
    const canCreate = !busy && slidesCount > 0 && (kind === 'photos' || !!template);

    return (
        <div className="flex flex-col xl:flex-row gap-6 items-start">
            <div className="w-full xl:w-[420px] shrink-0 space-y-4">
                {/* Tipo */}
                <div className={cardCls}>
                    <label className={labelCls}>Tipo de video</label>
                    <div className="grid grid-cols-2 gap-1 bg-slate-100 dark:bg-white/5 p-1 rounded-xl">
                        <button type="button" disabled={busy} onClick={() => setKind('photos')} className={segCls(kind === 'photos')}>
                            <Images size={13} /> Fotos{costs ? ` · desde ${costs.photos.base} cr.` : ''}
                        </button>
                        <button type="button" disabled={busy} onClick={() => setKind('layouts')} className={segCls(kind === 'layouts')}>
                            <LayoutGrid size={13} /> Collages{costs ? ` · desde ${costs.layouts.base} cr.` : ''}
                        </button>
                    </div>
                    <p className="text-[11px] text-slate-500">
                        {kind === 'photos'
                            ? 'Una foto por cada mascota despedida, con su nombre y un fundido suave entre cada una.'
                            : 'Las fotos se juntan en collages con la plantilla que elijas; cada collage aparece con un fundido suave.'}
                    </p>
                    {kind === 'photos' && usableVideoTpls.length > 0 && (
                        <div>
                            <label className={labelCls}>Diseño</label>
                            <div className="grid grid-cols-3 gap-2">
                                <button type="button" disabled={busy} onClick={() => setVideoTplId(null)}
                                    className={`rounded-xl border-2 transition flex flex-col items-center justify-center gap-1 h-[104px] text-[10px] font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-white/5 ${!videoTpl ? 'border-primary' : 'border-transparent hover:border-slate-300 dark:hover:border-white/20'}`}>
                                    <Film size={18} /> Foto completa
                                </button>
                                {usableVideoTpls.map(t => (
                                    <button key={t.id} type="button" disabled={busy} onClick={() => setVideoTplId(t.id)} title={t.name}
                                        className={`rounded-xl overflow-hidden border-2 transition ${videoTpl?.id === t.id ? 'border-primary' : 'border-transparent hover:border-slate-300 dark:hover:border-white/20'}`}>
                                        <TemplatePreviewThumb template={t} className="h-20 w-full" />
                                        <span className="block truncate px-1 py-1 text-[10px] font-bold text-slate-600 dark:text-slate-300">{t.name}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    {kind === 'layouts' && (templates.length === 0 ? (
                        <p className="text-xs text-slate-500">Aún no hay plantillas de collage disponibles.</p>
                    ) : (
                        <div className="grid grid-cols-3 gap-2">
                            {templates.map(t => (
                                <button key={t.id} type="button" disabled={busy} onClick={() => setTemplateId(t.id)} title={t.name}
                                    className={`rounded-xl overflow-hidden border-2 transition ${template?.id === t.id ? 'border-primary' : 'border-transparent hover:border-slate-300 dark:hover:border-white/20'}`}>
                                    <TemplatePreviewThumb template={t} className="h-20 w-full" />
                                    <span className="block truncate px-1 py-1 text-[10px] font-bold text-slate-600 dark:text-slate-300">{t.name}</span>
                                </button>
                            ))}
                        </div>
                    ))}
                    {kind === 'layouts' && capacity > 0 && (
                        <p className="text-[11px] text-slate-500"><b>{capacity}</b> fotos por collage · {groups.length} collage{groups.length === 1 ? '' : 's'}.</p>
                    )}
                </div>

                {/* Periodo */}
                <div className={cardCls}>
                    <label className={labelCls}>Fotos</label>
                    <div className="grid grid-cols-2 gap-1 bg-slate-100 dark:bg-white/5 p-1 rounded-xl">
                        <button type="button" disabled={busy} onClick={() => setMode('last')} className={segCls(mode === 'last')}><Images size={13} /> Últimas</button>
                        <button type="button" disabled={busy} onClick={() => setMode('month')} className={segCls(mode === 'month')}><CalendarDays size={13} /> Por mes</button>
                    </div>
                    {mode === 'month' ? (
                        <select value={month} disabled={busy} onChange={(e) => setMonth(e.target.value)} className={inputCls}>
                            {months.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                        </select>
                    ) : (
                        <>
                            <select value={last} disabled={busy} onChange={(e) => { setLast(Number(e.target.value)); setOffset(0); }} className={inputCls}>
                                {LAST_OPTIONS.map(n => <option key={n} value={n}>Últimas {n} mascotas</option>)}
                            </select>
                            {(data?.total || 0) > last && (
                                <select value={offset} disabled={busy} onChange={(e) => setOffset(Number(e.target.value))} className={inputCls}>
                                    {Array.from({ length: Math.ceil((data?.total || 0) / last) }, (_, i) => (
                                        <option key={i} value={i * last}>
                                            {i * last + 1} a {Math.min((i + 1) * last, data?.total || 0)}{i === 0 ? ' (las más recientes)' : ''}
                                        </option>
                                    ))}
                                </select>
                            )}
                        </>
                    )}
                    <UnusedToggle checked={onlyUnused} disabled={busy} onChange={(v) => { setOnlyUnused(v); setOffset(0); }}
                        skipped={data?.unused ? data.skipped_used : 0} />
                    {(kind === 'layouts' || (videoTpl && videoTpl.definition.layers.some(l => l.type === 'text' && l.binding === 'phrase'))) && (
                        <div>
                            <label className={labelCls}>Frase (opcional)</label>
                            <input value={phrase} maxLength={160} disabled={busy} onChange={(e) => setPhrase(e.target.value)}
                                placeholder={(kind === 'layouts' ? template : videoTpl)?.default_phrase || 'Siempre en nuestro corazón'} className={inputCls} />
                        </div>
                    )}
                </div>

                {/* Lista de fotos */}
                <div className={cardCls}>
                    <div className="flex items-center justify-between">
                        <label className={labelCls}>{ordered.length} fotos</label>
                        {(removed.length > 0 || order) && (
                            <button type="button" onClick={() => { setRemoved([]); setOrder(null); }}
                                className="flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-primary">
                                <RotateCcw size={11} /> Restablecer
                            </button>
                        )}
                    </div>
                    {isFetching && !data ? (
                        <div className="py-6 flex justify-center"><Loader2 className="animate-spin text-primary" size={20} /></div>
                    ) : error ? (
                        <p className="text-xs text-red-500">{(error as Error).message}</p>
                    ) : ordered.length === 0 ? (
                        <p className="text-xs text-slate-500">{onlyUnused
                            ? 'No quedan fotos sin usar en este periodo: todas ya salieron en un collage o video.'
                            : 'No hay fotos autorizadas de mascotas entregadas en este periodo.'}</p>
                    ) : (
                        <div className="grid grid-cols-5 gap-1.5 max-h-72 overflow-y-auto pr-1">
                            {ordered.map(p => (
                                <div key={p.pet_id} className="relative group rounded-lg overflow-hidden aspect-square border border-slate-200 dark:border-white/10">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={p.url} alt={p.pet_name} className="w-full h-full object-cover" loading="lazy" />
                                    <span className="absolute inset-x-0 bottom-0 bg-black/55 text-white text-[8px] font-bold px-1 truncate">{p.pet_name}</span>
                                    <UsedBadge used={p.used} small />
                                    {!busy && (
                                        <div className="absolute inset-0 flex items-start justify-between p-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition">
                                            <div className="flex gap-0.5">
                                                <button type="button" aria-label={`Mover ${p.pet_name} antes`} onClick={() => move(p.pet_id, -1)} className="p-0.5 rounded bg-white/90 text-slate-700"><ArrowLeft size={10} /></button>
                                                <button type="button" aria-label={`Mover ${p.pet_name} después`} onClick={() => move(p.pet_id, 1)} className="p-0.5 rounded bg-white/90 text-slate-700"><ArrowRight size={10} /></button>
                                            </div>
                                            <button type="button" aria-label={`Quitar ${p.pet_name}`} onClick={() => setRemoved(r => [...r, p.pet_id])} className="p-0.5 rounded bg-white/90 text-red-600"><X size={10} /></button>
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                    {(pending.length > 0 || (data?.declined || 0) > 0) && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">
                            Solo se usan fotos con autorización de la familia.
                            {pending.length > 0 && ` ${pending.length} sin respuesta: autorízalas en «Collage del mes» si tienes el permiso.`}
                        </p>
                    )}
                </div>

                {/* Diseño */}
                <div className={cardCls}>
                    <label className={labelCls}>Formato</label>
                    <div className={`grid ${formatOptions.length >= 4 ? 'grid-cols-4' : formatOptions.length === 3 ? 'grid-cols-3' : formatOptions.length === 2 ? 'grid-cols-2' : 'grid-cols-1'} gap-1 bg-slate-100 dark:bg-white/5 p-1 rounded-xl`}>
                        {formatOptions.map(f => (
                            <button key={f.value} type="button" disabled={busy} onClick={() => setFormat(f.value)} className={`${segCls(format === f.value)} flex-col !gap-0`} title={f.hint}>
                                {f.label}<span className="text-[9px] font-semibold opacity-70">{f.value}</span>
                            </button>
                        ))}
                    </div>
                    <div>
                        <label className={labelCls}>Segundos por {kind === 'photos' ? 'foto' : 'collage'}</label>
                        <div className="grid grid-cols-4 gap-1 bg-slate-100 dark:bg-white/5 p-1 rounded-xl">
                            {(kind === 'photos' ? PHOTO_SECONDS : LAYOUT_SECONDS).map(s => (
                                <button key={s} type="button" disabled={busy} onClick={() => setSecs(v => ({ ...v, [kind]: s }))} className={segCls(seconds === s)}>
                                    {String(s).replace('.', ',')} s
                                </button>
                            ))}
                        </div>
                    </div>
                    {kind === 'photos' && (
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                            <input type="checkbox" checked={showNames} disabled={busy} onChange={(e) => setShowNames(e.target.checked)} className="accent-primary" />
                            Nombre de cada mascota al pie
                        </label>
                    )}
                    {kind === 'photos' && showNames && videoTpl && (
                        <p className="text-[11px] text-slate-500">La letra y la posición del nombre las define el diseño.</p>
                    )}
                    {kind === 'photos' && showNames && !videoTpl && (
                        <div className="grid grid-cols-2 gap-2">
                            <select value={nameFontV} disabled={busy} onChange={(e) => setNameFont(e.target.value)} className={inputCls} aria-label="Tipo de letra del nombre">
                                {NAME_FONTS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                            </select>
                            <select value={nameSize} disabled={busy} onChange={(e) => setNameSize(e.target.value as NameSize)} className={inputCls} aria-label="Tamaño del nombre">
                                {NAME_SIZES.map(n => <option key={n.value} value={n.value}>{n.label}</option>)}
                            </select>
                        </div>
                    )}
                    <div className="space-y-2">
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                            <input type="checkbox" checked={showLogo && !logoInTemplate} disabled={busy || logoInTemplate} onChange={(e) => setShowLogo(e.target.checked)} className="accent-primary" />
                            Logo del crematorio en una esquina
                        </label>
                        {logoInTemplate && <p className="text-[11px] text-slate-500">Esta plantilla ya incluye el logo: no se agrega otro.</p>}
                        {showLogo && !logoInTemplate && (
                            <>
                                <select value={corner} disabled={busy} onChange={(e) => setCorner(e.target.value as LogoCorner)} className={inputCls}>
                                    {LOGO_CORNERS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                                </select>
                                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                                    <input type="checkbox" checked={!logoPlain} disabled={busy} onChange={(e) => setLogoPlain(!e.target.checked)} className="accent-primary" />
                                    Fondo claro detrás del logo
                                </label>
                            </>
                        )}
                        {showLogo && !logoInTemplate && !tenant.logo_url && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                Sin logo cargado se muestra el nombre «{tenant.name}». {api.paid && <>Sube tu logo en <Link href="/dashboard/configuracion" className="underline font-bold">Configuración → General</Link>.</>}
                            </p>
                        )}
                    </div>
                </div>

                {/* Música */}
                <div className={cardCls}>
                    <label className={labelCls}>Música</label>
                    {canMusic === false ? (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">
                            Tu navegador no permite agregar música al video: saldrá sin música. Usa <b>Google Chrome</b> actualizado para incluirla.
                        </p>
                    ) : !melodies?.length ? (
                        <p className="text-[11px] text-slate-500">Aún no hay melodías disponibles.</p>
                    ) : (
                        <>
                            <div role="radiogroup" aria-label="Música del video" className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                                {[null, ...melodies].map(m => {
                                    const id = m?.id ?? null;
                                    const on = melodyId === id;
                                    const isPlaying = m != null && playingId === m.id;
                                    return (
                                        <div key={id ?? 'none'} className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors ${on
                                            ? 'border-primary bg-primary/10 dark:bg-primary/15'
                                            : 'border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] hover:border-slate-300 dark:hover:border-white/25'}`}>
                                            <button type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => setMelodyId(id)}
                                                className="flex flex-1 items-center gap-2.5 min-w-0 text-left disabled:opacity-50">
                                                <span className={`h-4 w-4 shrink-0 rounded-full border-2 flex items-center justify-center ${on ? 'border-primary' : 'border-slate-300 dark:border-slate-500'}`}>
                                                    {on && <span className="h-2 w-2 rounded-full bg-primary" />}
                                                </span>
                                                <span className={`truncate text-sm ${on ? 'font-bold text-slate-900 dark:text-white' : 'text-slate-700 dark:text-slate-200'}`}>
                                                    {m ? m.name : 'Sin música'}
                                                </span>
                                                {m?.duration ? <span className="ml-auto shrink-0 text-[11px] text-slate-500 dark:text-slate-400">{fmtDuration(m.duration)}</span> : null}
                                            </button>
                                            {m && (
                                                <button type="button" disabled={busy} onClick={() => setPlayingId(isPlaying ? null : m.id)}
                                                    aria-label={isPlaying ? `Detener ${m.name}` : `Escuchar ${m.name}`} title={isPlaying ? 'Detener' : 'Escuchar'}
                                                    className={`shrink-0 h-8 w-8 rounded-full flex items-center justify-center transition-colors disabled:opacity-40 ${isPlaying
                                                        ? 'bg-primary text-white'
                                                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-white dark:hover:bg-white/20'}`}>
                                                    {isPlaying ? <Pause size={14} /> : <Play size={14} className="ml-0.5" />}
                                                </button>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                            <p className="flex gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                <Music size={12} className="mt-0.5 shrink-0" />
                                {melody
                                    ? 'Se repite con un cruce suave hasta el final, entra suave y se apaga con el cierre del video.'
                                    : 'Las mismas melodías de los memoriales. Toca ▶ para escucharlas.'}
                            </p>
                        </>
                    )}
                </div>
            </div>

            {/* Vista previa y creación */}
            <div className="flex-1 flex flex-col items-center gap-4 min-w-0 w-full">
                <div className="rounded-2xl overflow-hidden shadow-xl border border-slate-200 dark:border-white/10 bg-black"
                    style={{ width: format === '9:16' ? 300 : 400, aspectRatio: `${fmt.width} / ${fmt.height}`, maxWidth: '100%' }}>
                    {kind === 'photos' && adjusting && videoTpl && ordered[0] ? (
                        <TemplateCanvas width={format === '9:16' ? 300 : 400} height={(format === '9:16' ? 300 : 400) * fmt.height / fmt.width}
                            definition={videoTpl.definition} bindings={{ ...videoBindings, pet_name: slideNames[0] || '' }}
                            photoUrl={ordered[0].url}
                            editable selectedId={adjustSel} onSelect={setAdjustSel}
                            onLayerChange={(id, patch) => setVideoOverrides({ ...overrides, [id]: { ...overrides[id], ...geometryPatch(patch) } })} />
                    ) : kind === 'photos' ? (
                        ordered.length > 0
                            ? (previewReady
                                ? <canvas ref={previewRef} className="w-full h-full" />
                                : <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400 text-xs"><Loader2 className="animate-spin" size={22} /> Preparando el diseño…</div>)
                            : <div className="w-full h-full flex items-center justify-center text-slate-500"><Film size={40} /></div>
                    ) : template && groups[0] ? (
                        <div className="w-full h-full flex items-center justify-center">
                            <div style={{ width: '100%', aspectRatio: `${collageStage.width} / ${collageStage.height}` }} className="overflow-hidden">
                                <div style={{ transform: `scale(${(format === '9:16' ? 300 : 400) / collageStage.width})`, transformOrigin: 'top left', width: collageStage.width }}>
                                    <TemplateCanvas width={collageStage.width} height={collageStage.height} definition={template.definition}
                                        bindings={bindingsFor(groups[0].map(p => ({ url: p.url, name: p.pet_name })))}
                                        collage={groups[0].map(p => ({ url: p.url, name: p.pet_name }))} />
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-500"><LayoutGrid size={40} /></div>
                    )}
                </div>
                {baseVideoTpl && !busy && ordered.length > 0 && (
                    <LayerAdjustPanel layers={baseVideoTpl.definition.layers} overrides={overrides} onChange={setVideoOverrides}
                        active={adjusting} onToggle={(on) => { setAdjusting(on); if (!on) setAdjustSel(null); }}
                        selectedId={adjustSel} onSelect={setAdjustSel}
                        noHide={baseVideoTpl.definition.layers.filter(l => l.type === 'photo').map(l => l.id)} />
                )}
                <p className="text-[11px] text-slate-500 text-center">
                    {kind === 'photos' && adjusting ? 'Arrastra los elementos sobre la primera foto; al terminar, apaga «Ajustar elementos» para ver el video.' : kind === 'photos' ? 'Vista previa de las primeras fotos.' : 'Vista previa del primer collage.'}
                    {' '}Duración: <b>{mmss(duration)}</b> · {slidesCount} {kind === 'photos' ? 'fotos' : 'collages'} · {fmt.hint}
                </p>
                {tooLong && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 text-center max-w-md">
                        Supera los 3 minutos que admite Instagram Reels: quita fotos o baja los segundos.
                    </p>
                )}
                {kind === 'photos' && ordered.length > MOBILE_WARN && isMobile() && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 text-center max-w-md">
                        Con más de {MOBILE_WARN} fotos el celular puede tardar o quedarse sin memoria: es mejor crearlo desde un computador.
                    </p>
                )}

                {busy ? (
                    <div className="w-full max-w-md space-y-2">
                        <div className="h-2.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                            <div className="h-full bg-primary transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
                        </div>
                        <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                            <span className="flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" />
                                {step === 'collages' ? 'Preparando los collages…' : step === 'template' ? 'Preparando el diseño…' : 'Creando el video…'} {Math.round(progress * 100)} %
                            </span>
                            <button type="button" onClick={() => abortRef.current?.abort()} className="font-bold text-red-600 hover:underline">Cancelar</button>
                        </div>
                        <p className="text-[11px] text-slate-500">No cierres esta pestaña. El video se crea en tu equipo y no se guarda en la nube.</p>
                    </div>
                ) : (
                    <button type="button" disabled={!canCreate} onClick={() => (costs ? setConfirm(true) : create())}
                        className="flex items-center gap-2 bg-primary hover:bg-primary/90 text-white px-6 py-3 rounded-xl text-sm font-bold disabled:opacity-40">
                        <Clapperboard size={16} /> Crear video{costs ? ` · ${cost} crédito${cost === 1 ? '' : 's'}` : ' (sin costo)'}
                    </button>
                )}
                {costs && priceInfo && units > 0 && !busy && (
                    <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] px-3 py-2 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                        <div className="flex justify-between gap-3">
                            <span>Hasta {unitText(kind, costs[kind].included)}</span>
                            <b className="text-slate-800 dark:text-white">{priceInfo.base} cr.</b>
                        </div>
                        {priceInfo.extra > 0 && (
                            <div className="flex justify-between gap-3">
                                <span>+ {unitText(kind, priceInfo.extra)} extra ({priceInfo.blocks} × {costs[kind].step_cost} cr. cada {costs[kind].step})</span>
                                <b className="text-slate-800 dark:text-white">+{priceInfo.extra_cost} cr.</b>
                            </div>
                        )}
                        {toBase > 0 ? (
                            <p className="text-[11px] text-amber-700 dark:text-amber-300">Quita {unitText(kind, toBase)} y vuelve a {priceInfo.base} crédito{priceInfo.base === 1 ? '' : 's'}.</p>
                        ) : costs[kind].step_cost > 0 && (
                            <p className="text-[11px] text-slate-500">Desde {unitText(kind, costs[kind].included + 1)} se suman {costs[kind].step_cost} cr. por cada {costs[kind].step} más.</p>
                        )}
                    </div>
                )}
                <p className="text-[11px] text-slate-500 text-center max-w-md">
                    Para una mejor experiencia usa un navegador actualizado, de preferencia <b>Google Chrome</b>, y crea el video desde un computador.
                </p>

                {noCredits && (
                    <div className="w-full max-w-md rounded-xl border border-amber-200 dark:border-amber-500/20 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3">
                        <span>{noCredits}</span>
                        {buyHref && <Link href={buyHref} className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 font-bold text-white">Comprar créditos</Link>}
                    </div>
                )}

                {/* Historial */}
                {(history?.items?.length || 0) > 0 && (
                    <div className="w-full max-w-md">
                        <p className={labelCls}>Videos creados</p>
                        <ul className="divide-y divide-slate-100 dark:divide-white/5 text-xs">
                            {history!.items.slice(0, 6).map(v => (
                                <li key={v.id} className="py-1.5 flex items-center justify-between gap-2 text-slate-600 dark:text-slate-300">
                                    <span className="truncate">{v.kind_label} · {v.label || `${v.photos_count} fotos`}</span>
                                    <span className="shrink-0 text-slate-400">
                                        {new Date(v.created_at).toLocaleDateString('es-CL')} · {v.by_creator ? 'regalo Vinzer' : `${v.credits} cr.`}
                                    </span>
                                </li>
                            ))}
                        </ul>
                        <p className="mt-1 text-[11px] text-slate-500">El mismo video se puede volver a crear sin costo durante 24 horas.</p>
                    </div>
                )}
            </div>

            {/* Confirmación de cobro */}
            {confirm && costs && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setConfirm(false)}>
                    <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 p-5 space-y-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                        <h3 className="flex items-center gap-2 text-base font-black text-slate-900 dark:text-white"><Coins size={18} className="text-primary" /> Crear video de homenaje</h3>
                        <p className="text-sm text-slate-600 dark:text-slate-300">
                            {kind === 'photos' ? 'Video de fotos' : `Video de ${unitText('layouts', groups.length)}`} de {mmss(duration)} con {ordered.length} fotos.
                            {priceInfo && priceInfo.extra > 0 && <> Incluye {unitText(kind, priceInfo.included)} por {priceInfo.base} cr. + {unitText(kind, priceInfo.extra)} extra por {priceInfo.extra_cost} cr.</>}
                        </p>
                        <p className="text-sm text-slate-700 dark:text-slate-200">
                            Usará <b>{cost} crédito{cost === 1 ? '' : 's'}</b>
                            {credits !== null && <>: tienes {credits} y te quedarán {Math.max(credits - cost, 0)}</>}.
                            {' '}Si se corta, lo puedes volver a crear sin costo durante 24 horas.
                        </p>
                        {credits !== null && credits < cost && (
                            <p className="text-xs text-amber-700 dark:text-amber-300">No te alcanzan los créditos.</p>
                        )}
                        <div className="flex justify-end gap-2 pt-1">
                            <button type="button" onClick={() => setConfirm(false)} className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5">Cancelar</button>
                            <button type="button" onClick={create} className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white hover:bg-primary/90">
                                <Download size={14} /> Crear y descargar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Vista previa con diseño: partes de la plantilla a la mitad del tamaño. */}
            {videoTpl && !previewReady && !adjusting && step === 'idle' && ordered.length > 0 && (
                <VideoTemplateRenderer key={previewKey}
                    template={videoTpl} names={previewNames} bindings={videoBindings}
                    width={fmt.width / 2} height={fmt.height / 2} pixelRatio={1}
                    onError={() => setPreviewPlates(null)}
                    onDone={(plates, overlays) => setPreviewPlates({ key: previewKey, plates, overlays })}
                />
            )}
            {videoJob && videoTpl && step === 'template' && (
                <VideoTemplateRenderer
                    template={videoTpl} names={videoJob.names} bindings={videoBindings}
                    width={fmt.width / 2} height={fmt.height / 2} pixelRatio={2}
                    signal={abortRef.current?.signal}
                    onProgress={(p) => setProgress(p * 0.15)}
                    onError={fail}
                    onDone={(plates, overlays) => {
                        if (abortRef.current?.signal.aborted) { fail(new DOMException('Cancelado', 'AbortError')); return; }
                        encode(photoSlides.map((sl, i) => ({ ...sl, overlay: overlays[i] })), 'cover', 0.15, plates).catch(fail);
                    }}
                />
            )}
            {job && template && step === 'collages' && (
                <CollageSlidesRenderer
                    template={template} groups={job.groups} bindingsFor={(g) => bindingsFor(g)}
                    width={job.width} height={job.height} pixelRatio={1080 / job.width}
                    signal={abortRef.current?.signal}
                    onSlide={(i) => setProgress(((i + 1) / job.groups.length) * 0.3)}
                    onError={fail}
                    onDone={(blobs) => {
                        if (abortRef.current?.signal.aborted) { fail(new DOMException('Cancelado', 'AbortError')); return; }
                        encode(blobs.map(b => ({ src: b })), job.fit, 0.3).catch(fail);
                    }}
                />
            )}
        </div>
    );
}
