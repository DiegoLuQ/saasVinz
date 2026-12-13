"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type Konva from 'konva';
import { ArrowLeft, ArrowRight, Download, LayoutGrid, Loader2, Star, X } from 'lucide-react';

import TemplateCanvas from '@/components/admin/imageTemplates/TemplateCanvas';
import TemplatePreviewThumb from '@/components/admin/imageTemplates/TemplatePreviewThumb';
import LayerAdjustPanel from '@/components/tenant/redes/LayerAdjustPanel';
import { EXPORT_WIDTH } from '@/lib/admin/imageTemplates/constants';
import { applyOverrides, geometryPatch, type LayerOverrides } from '@/lib/admin/imageTemplates/overrides';
import type { AspectRatio } from '@/lib/admin/imageTemplates/types';
import { getImageUrl } from '@/lib/tenant/api';
import { registerTemplateUse } from '@/lib/tenant/imageTemplates';
import {
    capacityOf, collageItems, petCollageBindings, petCollageFilename, petCollagePhotos, pickTemplate, ratiosOf,
    stageSizeFor, usePetCollageData,
} from '@/lib/tenant/petCollage';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

const STAGE_MAX = 440;
/** En pantallas bajas la vista previa no pasa de este % del alto, para ver los controles. */
const STAGE_MAX_VH = 0.55;

/**
 * Ancho disponible del contenedor de la vista previa. El lienzo (Konva) tiene tamaño fijo
 * en píxeles: si no se achica, en un celular de 375 px se corta por la derecha.
 */
function useBoxWidth<T extends HTMLElement>() {
    // Ref de callback: la vista previa aparece recién cuando cargan las plantillas.
    const [el, setEl] = useState<T | null>(null);
    const [width, setWidth] = useState(0);
    useLayoutEffect(() => {
        if (!el) return;
        const read = () => setWidth(Math.floor(el.clientWidth));
        read();
        const ro = new ResizeObserver(read);
        ro.observe(el);
        return () => ro.disconnect();
    }, [el]);
    return [setEl, width] as const;
}

/**
 * Collage de UNA mascota para entregar a la familia: hasta 3 de sus fotos en una
 * plantilla de collage de 1 a 3 casillas, con su nombre. Se puede cambiar plantilla,
 * fotos, formato y frase, y mover / ocultar elementos («Ajustar elementos»). Se arma en
 * el navegador y se descarga como PNG: no se guarda nada en el servidor.
 */
export default function PetCollageModal({ petId, petName, photos, onClose }: {
    petId: number;
    petName: string;
    photos: string[];
    onClose: () => void;
}) {
    const { showToast } = useToast();
    const stageRef = useRef<Konva.Stage>(null);
    const { templates, defaultId, petData, isLoading } = usePetCollageData(petId);

    const [order, setOrder] = useState<string[]>(() => petCollagePhotos(photos));
    const [removed, setRemoved] = useState<string[]>([]);
    const used = order.filter(u => !removed.includes(u));

    const [templateId, setTemplateId] = useState<number | null>(null);
    const template = pickTemplate(templates, templateId, defaultId, used.length);
    const capacity = template ? capacityOf(template) : 0;
    const shown = capacity ? used.slice(0, capacity) : used;

    const [ratio, setRatio] = useState<AspectRatio | null>(null);
    const [phrase, setPhrase] = useState('');
    const [exporting, setExporting] = useState(false);
    // «Ajustar elementos»: solo para este collage; la plantilla no cambia.
    const [overrides, setOverrides] = useState<LayerOverrides>({});
    const [adjusting, setAdjusting] = useState(false);
    const [adjustSel, setAdjustSel] = useState<string | null>(null);

    const ratios = ratiosOf(template);
    const activeRatio = ratio && ratios.includes(ratio) ? ratio : ratios[0];
    const [previewRef, previewWidth] = useBoxWidth<HTMLDivElement>();
    const [viewportH, setViewportH] = useState(() => (typeof window === 'undefined' ? 900 : window.innerHeight));
    useEffect(() => {
        const onResize = () => setViewportH(window.innerHeight);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    // Cabe en el ancho del contenedor y en ~55 % del alto de la pantalla (máx. 440 px).
    // La descarga usa pixelRatio = EXPORT_WIDTH / ancho, así que el PNG sale igual de grande.
    const stageSize = useMemo(() => {
        const base = stageSizeFor(activeRatio, STAGE_MAX);
        const maxW = previewWidth || base.width;
        const maxH = Math.max(260, viewportH * STAGE_MAX_VH);
        const k = Math.min(1, maxW / base.width, maxH / base.height);
        return { width: Math.floor(base.width * k), height: Math.floor(base.height * k) };
    }, [activeRatio, previewWidth, viewportH]);
    const definition = useMemo(() => (template ? applyOverrides(template.definition, overrides) : null), [template, overrides]);
    const collage = useMemo(() => collageItems(shown, petName), [shown, petName]);
    const bindings = useMemo(() => petCollageBindings(petData, petName, shown.length, phrase, template), [petData, petName, shown.length, phrase, template]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const chooseTemplate = (id: number) => {
        if (id === template?.id) return;
        setTemplateId(id);
        setOverrides({}); // los ajustes son por capa de la plantilla
        setAdjustSel(null);
    };

    const move = (url: string, dir: -1 | 1) => {
        const ids = [...order];
        const i = ids.indexOf(url);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        setOrder(ids);
    };

    const download = async () => {
        if (!template) return;
        setExporting(true);
        if (adjusting) {
            // Sin marcos ni guías de edición en la imagen descargada.
            setAdjusting(false);
            setAdjustSel(null);
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        }
        const stage = stageRef.current;
        try {
            if (!stage) throw new Error('stage');
            const url = stage.toDataURL({ pixelRatio: EXPORT_WIDTH / stageSize.width, mimeType: 'image/png' });
            registerTemplateUse(template.id).catch(() => { }); // solo suma el contador de uso
            const a = document.createElement('a');
            a.href = url;
            a.download = petCollageFilename(petName, activeRatio);
            a.click();
            showToast('Collage descargado', 'success');
        } catch {
            showToast('No se pudo exportar el collage (alguna foto no cargó)', 'error');
        } finally {
            setExporting(false);
        }
    };

    const btn = 'rounded-lg border border-slate-200 dark:border-white/15 p-2 md:p-1 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-30';
    const label = 'mb-1.5 text-[10px] font-black uppercase tracking-[0.15em] text-slate-500 dark:text-slate-400';

    return createPortal(
        <div className="fixed inset-0 z-[140] flex items-end sm:items-center justify-center bg-black/60 sm:p-4" onClick={onClose}>
            {/* Celular: hoja a pantalla completa con cabecera y botón de descarga fijos; solo el centro se desplaza. */}
            <div className="w-full max-w-4xl h-[100dvh] sm:h-auto sm:max-h-[92vh] flex flex-col overflow-hidden sm:rounded-2xl bg-white dark:bg-slate-900 sm:border border-slate-200 dark:border-white/10 shadow-2xl"
                onClick={(e) => e.stopPropagation()}>
                <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 px-4 sm:px-5 py-3">
                    <h3 className="flex min-w-0 items-center gap-2 text-base font-black text-slate-900 dark:text-white">
                        <LayoutGrid size={18} className="shrink-0 text-fuchsia-600 dark:text-fuchsia-400" /> <span className="truncate">Collage de {petName}</span>
                    </h3>
                    <button type="button" onClick={onClose} aria-label="Cerrar" className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"><X size={18} /></button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
                {isLoading ? (
                    <div className="py-16 flex justify-center"><Loader2 className="animate-spin text-primary" size={26} /></div>
                ) : !order.length ? (
                    <p className="px-5 py-12 text-center text-sm text-slate-500">{petName} no tiene fotos cargadas.</p>
                ) : !templates.length ? (
                    <p className="px-5 py-12 text-center text-sm text-slate-500">Aún no hay plantillas de collage de 1 a 3 fotos. Pídeselas a Vinzer.</p>
                ) : (
                    <div className="flex flex-col md:flex-row gap-5 p-4 sm:p-5">
                        <div className="order-2 md:order-1 md:w-72 shrink-0 space-y-4">
                            <div>
                                <p className={label}>Fotos ({shown.length} de {order.length})</p>
                                <div className="space-y-1.5">
                                    {order.map((u, i) => {
                                        const off = removed.includes(u);
                                        const outOfTemplate = !off && !shown.includes(u);
                                        return (
                                            <div key={u} className={`flex items-center gap-2 rounded-xl border p-1.5 ${off ? 'opacity-50 border-dashed border-slate-300 dark:border-white/15' : 'border-slate-200 dark:border-white/10'}`}>
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img src={getImageUrl(u)} alt="" className="h-12 w-12 rounded-lg object-cover" />
                                                <span className="flex-1 text-xs text-slate-600 dark:text-slate-300">
                                                    Foto {i + 1}{i === 0 && ' · principal'}
                                                    {outOfTemplate && <span className="block text-[10px] text-amber-600 dark:text-amber-300">No cabe en esta plantilla</span>}
                                                </span>
                                                <button type="button" className={btn} disabled={i === 0} onClick={() => move(u, -1)} aria-label="Subir"><ArrowLeft size={13} className="rotate-90" /></button>
                                                <button type="button" className={btn} disabled={i === order.length - 1} onClick={() => move(u, 1)} aria-label="Bajar"><ArrowRight size={13} className="rotate-90" /></button>
                                                <button type="button" className={btn} disabled={!off && used.length === 1}
                                                    onClick={() => setRemoved(r => off ? r.filter(x => x !== u) : [...r, u])}
                                                    aria-label={off ? 'Volver a usar' : 'Quitar'} title={off ? 'Volver a usar' : 'Quitar'}>
                                                    {off ? <span className="px-0.5 text-[10px] font-bold">Usar</span> : <X size={13} />}
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            <div>
                                <p className={label}>Plantilla</p>
                                <div className="grid grid-cols-3 gap-2">
                                    {templates.map(t => (
                                        <button key={t.id} type="button" onClick={() => chooseTemplate(t.id)} title={t.name}
                                            className={`relative rounded-xl overflow-hidden border-2 transition ${template?.id === t.id ? 'border-primary' : 'border-transparent hover:border-slate-300 dark:hover:border-white/20'}`}>
                                            <TemplatePreviewThumb template={t} className="h-20 w-full" />
                                            {t.id === defaultId && (
                                                <span className="absolute top-1 right-1 rounded-full bg-amber-400 p-0.5 text-white" title="Predeterminada"><Star size={10} fill="currentColor" /></span>
                                            )}
                                            <span className="block truncate px-1 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300">{capacityOf(t)} foto{capacityOf(t) === 1 ? '' : 's'}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {ratios.length > 1 && (
                                <div className="flex gap-1 rounded-xl bg-slate-100 dark:bg-white/5 p-1">
                                    {ratios.map(r => (
                                        <button key={r} type="button" onClick={() => setRatio(r)}
                                            className={`flex-1 rounded-lg py-1.5 text-xs font-bold ${activeRatio === r ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white' : 'text-slate-500 dark:text-slate-400'}`}>{r}</button>
                                    ))}
                                </div>
                            )}

                            <div>
                                <p className={label}>Frase (opcional)</p>
                                <input value={phrase} maxLength={120} onChange={(e) => setPhrase(e.target.value)}
                                    placeholder={template?.default_phrase || 'Siempre en nuestro corazón'}
                                    className="w-full rounded-xl border border-slate-200 dark:border-white/20 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-800 dark:text-white outline-none focus:border-primary" />
                            </div>
                        </div>

                        {/* Celular: la vista previa va primero, para ver el resultado sin bajar. */}
                        <div ref={previewRef} className="order-1 md:order-2 flex-1 flex flex-col items-center gap-3 min-w-0 w-full">
                            {template && definition && (
                                <div className="rounded-xl overflow-hidden shadow-lg border border-slate-200 dark:border-white/10" style={{ width: stageSize.width, height: stageSize.height }}>
                                    <TemplateCanvas ref={stageRef} width={stageSize.width} height={stageSize.height}
                                        definition={definition} bindings={bindings} collage={collage}
                                        editable={adjusting} selectedId={adjustSel} onSelect={setAdjustSel}
                                        onLayerChange={(id, patch) => setOverrides(prev => ({ ...prev, [id]: { ...prev[id], ...geometryPatch(patch) } }))} />
                                </div>
                            )}
                            {template && (
                                <LayerAdjustPanel layers={template.definition.layers} overrides={overrides} onChange={setOverrides}
                                    active={adjusting} onToggle={(on) => { setAdjusting(on); if (!on) setAdjustSel(null); }}
                                    selectedId={adjustSel} onSelect={setAdjustSel} />
                            )}
                        </div>
                    </div>
                )}
                </div>

                {template && order.length > 0 && !isLoading && (
                    <div className="shrink-0 border-t border-slate-200 dark:border-white/10 px-4 sm:px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col sm:flex-row items-center justify-between gap-2">
                        <p className="text-center sm:text-left text-[11px] text-slate-500 dark:text-slate-400">
                            Se crea en tu equipo y no se guarda en Vinzer: descárgalo y envíaselo a la familia.
                        </p>
                        <button type="button" onClick={download} disabled={exporting}
                            className="w-full sm:w-auto shrink-0 flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 sm:py-2.5 text-sm font-bold text-white hover:bg-primary/90 disabled:opacity-40">
                            {exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Descargar PNG
                        </button>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
}
