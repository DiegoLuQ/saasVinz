"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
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
    const stageSize = useMemo(() => stageSizeFor(activeRatio, STAGE_MAX), [activeRatio]);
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

    const btn = 'rounded-lg border border-slate-200 dark:border-white/15 p-1 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-30';
    const label = 'mb-1.5 text-[10px] font-black uppercase tracking-[0.15em] text-slate-500 dark:text-slate-400';

    return createPortal(
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
            <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 shadow-2xl"
                onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 px-5 py-3">
                    <h3 className="flex items-center gap-2 text-base font-black text-slate-900 dark:text-white">
                        <LayoutGrid size={18} className="text-fuchsia-600 dark:text-fuchsia-400" /> Collage de {petName}
                    </h3>
                    <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"><X size={18} /></button>
                </div>

                {isLoading ? (
                    <div className="py-16 flex justify-center"><Loader2 className="animate-spin text-primary" size={26} /></div>
                ) : !order.length ? (
                    <p className="px-5 py-12 text-center text-sm text-slate-500">{petName} no tiene fotos cargadas.</p>
                ) : !templates.length ? (
                    <p className="px-5 py-12 text-center text-sm text-slate-500">Aún no hay plantillas de collage de 1 a 3 fotos. Pídeselas a Vinzer.</p>
                ) : (
                    <div className="flex flex-col md:flex-row gap-5 p-5">
                        <div className="md:w-72 shrink-0 space-y-4">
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

                        <div className="flex-1 flex flex-col items-center gap-3 min-w-0">
                            {template && definition && (
                                <div className="rounded-xl overflow-hidden shadow-lg border border-slate-200 dark:border-white/10" style={{ width: stageSize.width, maxWidth: '100%' }}>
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
                            <button type="button" onClick={download} disabled={exporting || !template}
                                className="flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white hover:bg-primary/90 disabled:opacity-40">
                                {exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Descargar PNG
                            </button>
                            <p className="text-center text-[11px] text-slate-500 dark:text-slate-400 max-w-sm">
                                Se crea en tu equipo y no se guarda en Vinzer: descárgalo y envíaselo a la familia.
                            </p>
                        </div>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
}
