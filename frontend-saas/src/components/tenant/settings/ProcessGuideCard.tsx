"use client";

/**
 * Configuración → Formulario y Pesos → Bienvenida y avisos: guía «Proceso de cremación».
 * Todos los planes. Apagada por defecto: aunque Vinzer tenga una imagen predeterminada, la
 * familia solo la ve si el crematorio la activa aquí. Se muestra en la pantalla final del
 * formulario (botón → modal), en el tracking y en el correo de confirmación.
 * Guarda aparte (GET/PUT /api/internal/maintenance/process-guide). Backend: services/process_guide.py.
 */
import React, { useEffect, useState } from 'react';
import { Eye, Loader2, Save, Sparkles, Trash2 } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import ProcessImageUploader, { RATIO_CSS } from '@/components/process/ProcessImageUploader';
import ProcessGuideModal from '@/components/public/ProcessGuideModal';

interface GuideConfig {
    enabled: boolean;
    source: 'default' | 'own';
    image_url: string | null;
    ratio: string | null;
    title: string | null;
    intro: string | null;
}
interface Status {
    config: GuideConfig;
    default: { available: boolean; image_url: string | null; ratio: string | null; title: string; intro: string | null };
    limits: { title: number; intro: number };
}

const BASE = '/api/internal/maintenance/process-guide';

export default function ProcessGuideCard() {
    const { showToast } = useToast();
    const [st, setSt] = useState<Status | null>(null);
    const [title, setTitle] = useState('');
    const [intro, setIntro] = useState('');
    const [saving, setSaving] = useState(false);
    const [preview, setPreview] = useState(false);

    const apply = (d: Status) => {
        setSt(d);
        setTitle(d.config.title || '');
        setIntro(d.config.intro || '');
    };

    useEffect(() => { apiRequest(BASE).then(apply).catch(() => setSt(null)); }, []);

    if (!st) {
        return <div className="p-6 flex justify-center"><Loader2 className="animate-spin text-sky-500" /></div>;
    }

    const cfg = st.config;
    const hasOwn = !!cfg.image_url;
    const useOwn = cfg.source === 'own' && hasOwn;
    const image = useOwn ? cfg.image_url : st.default.image_url;
    const ratio = (useOwn ? cfg.ratio : st.default.ratio) || '1:1';
    const canEnable = !!image;
    const dirty = title !== (cfg.title || '') || intro !== (cfg.intro || '');

    const save = async (body: Partial<GuideConfig>, ok?: string) => {
        setSaving(true);
        try {
            apply(await apiRequest(BASE, { method: 'PUT', body }));
            if (ok) showToast(ok, 'success');
        } catch (e) {
            showToast((e as Error)?.message || 'No se pudo guardar', 'error');
        } finally {
            setSaving(false);
        }
    };

    const upload = async (file: File) => {
        const form = new FormData();
        form.append('file', file);
        apply(await apiRequest(`${BASE}/image`, { method: 'POST', body: form }));
        showToast('Imagen guardada', 'success');
    };

    const removeOwn = async () => {
        setSaving(true);
        try {
            apply(await apiRequest(`${BASE}/image`, { method: 'DELETE' }));
            showToast('Se quitó tu imagen', 'success');
        } catch (e) {
            showToast((e as Error)?.message || 'No se pudo quitar', 'error');
        } finally {
            setSaving(false);
        }
    };

    const option = (active: boolean, disabled = false) => `flex-1 text-left p-3 rounded-2xl border-2 transition-colors ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'} ${active
        ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/30'
        : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'}`;

    return (
        <div className="p-5 sm:p-6 rounded-3xl border border-sky-200 dark:border-sky-500/30 bg-sky-50/40 dark:bg-sky-950/10 space-y-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                    <div className="p-2.5 rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-400"><Sparkles size={18} /></div>
                    <div>
                        <h5 className="font-extrabold text-slate-900 dark:text-white text-sm sm:text-base">Proceso de cremación</h5>
                        <p className="text-xs text-slate-600 dark:text-muted-foreground max-w-xl">
                            Al enviar el formulario, la familia ve un botón «Conoce el proceso de cremación» que abre esta imagen.
                            También va en el correo de confirmación (junto al enlace del seguimiento) y en la página de seguimiento.
                        </p>
                    </div>
                </div>
                <label className={`inline-flex items-center gap-2 shrink-0 ${canEnable ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-200">{cfg.enabled ? 'Activado' : 'Desactivado'}</span>
                    <input
                        type="checkbox"
                        className="sr-only peer"
                        checked={cfg.enabled}
                        disabled={saving || (!cfg.enabled && !canEnable)}
                        onChange={(e) => save({ enabled: e.target.checked }, e.target.checked ? 'Las familias ya verán el proceso' : 'Guía desactivada')}
                    />
                    <span className="relative w-11 h-6 rounded-full bg-slate-300 dark:bg-slate-700 peer-checked:bg-sky-600 transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-5 after:h-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-5" />
                </label>
            </div>

            {!canEnable && (
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                    Vinzer aún no carga una imagen predeterminada: sube la tuya para poder activarlo.
                </p>
            )}

            <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_220px]">
                <div className="space-y-4">
                    <div>
                        <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mb-2">Imagen</p>
                        <div className="flex flex-col sm:flex-row gap-2">
                            <button type="button" disabled={!st.default.available || saving}
                                className={option(!useOwn && st.default.available, !st.default.available)}
                                onClick={() => save({ source: 'default' })}>
                                <span className="block text-sm font-bold text-slate-800 dark:text-white">La de Vinzer</span>
                                <span className="block text-[11px] text-slate-500">{st.default.available ? 'Infografía predeterminada' : 'Aún no disponible'}</span>
                            </button>
                            <button type="button" disabled={!hasOwn || saving}
                                className={option(useOwn, !hasOwn)}
                                onClick={() => save({ source: 'own' })}>
                                <span className="block text-sm font-bold text-slate-800 dark:text-white">La mía</span>
                                <span className="block text-[11px] text-slate-500">{hasOwn ? 'Imagen propia del crematorio' : 'Súbela abajo'}</span>
                            </button>
                        </div>
                    </div>

                    <div className="p-4 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700/60">
                        <p className="text-sm font-bold text-slate-800 dark:text-white mb-1">{hasOwn ? 'Cambiar mi imagen' : 'Subir mi imagen'}</p>
                        <p className="text-[11px] text-slate-500 mb-3">
                            Usa ilustraciones suaves y respetuosas: la familia está viviendo un duelo. Evita fotos reales del horno o de los restos.
                        </p>
                        <ProcessImageUploader onUpload={upload} label={hasOwn ? 'Reemplazar imagen' : 'Subir imagen'} />
                        {hasOwn && (
                            <button type="button" onClick={removeOwn} disabled={saving}
                                className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 hover:underline cursor-pointer">
                                <Trash2 size={13} /> Quitar mi imagen{st.default.available ? ' (vuelve a la de Vinzer)' : ''}
                            </button>
                        )}
                    </div>

                    <div className="space-y-3">
                        <div>
                            <label className="text-[11px] font-black uppercase tracking-wider text-slate-500">Título (opcional)</label>
                            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={st.limits.title}
                                placeholder={st.default.title}
                                className="mt-1 w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white rounded-xl py-2.5 px-4 outline-none focus:border-primary" />
                        </div>
                        <div>
                            <label className="text-[11px] font-black uppercase tracking-wider text-slate-500">Introducción (opcional)</label>
                            <textarea value={intro} onChange={(e) => setIntro(e.target.value)} maxLength={st.limits.intro} rows={3}
                                placeholder={st.default.intro || 'Ej: Queremos que sepas, con total transparencia, cómo cuidamos a tu compañero en cada etapa.'}
                                className="mt-1 w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white rounded-xl py-2.5 px-4 outline-none focus:border-primary leading-relaxed" />
                            <p className="text-[11px] text-slate-500 text-right">{intro.length}/{st.limits.intro}</p>
                        </div>
                        {dirty && (
                            <button type="button" disabled={saving}
                                onClick={() => save({ title: title.trim() || null, intro: intro.trim() || null }, 'Textos guardados')}
                                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold disabled:opacity-60 cursor-pointer">
                                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Guardar textos
                            </button>
                        )}
                    </div>
                </div>

                <div>
                    <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mb-2">Así la verá la familia</p>
                    {image ? (
                        <>
                            <div className="relative w-full overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                                style={{ aspectRatio: RATIO_CSS[ratio] || '1 / 1' }}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={image} alt="" className="absolute inset-0 w-full h-full object-contain" />
                            </div>
                            <button type="button" onClick={() => setPreview(true)}
                                className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer">
                                <Eye size={13} /> Vista previa del modal
                            </button>
                            <ProcessGuideModal
                                open={preview}
                                onClose={() => setPreview(false)}
                                guide={{ title: title.trim() || st.default.title, intro: intro.trim() || st.default.intro, image_url: image, ratio }}
                            />
                        </>
                    ) : (
                        <div className="aspect-[2/3] rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-xs text-slate-400 text-center p-4">
                            Sin imagen
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
