"use client";

/**
 * Admin → Configuración → Personalización para crematorios → «Proceso de cremación».
 * Imagen predeterminada de la guía que ven las familias (services/process_guide.py). Cada
 * crematorio la ACTIVA en su Configuración → Formulario y Pesos → Bienvenida y avisos (puede
 * subir la suya); sin activar no se muestra. API /api/internal/creator/config/process-guide.
 */
import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, Eye, Loader2, Save, Sparkles, Trash2 } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import ProcessImageUploader, { RATIO_CSS } from '@/components/process/ProcessImageUploader';
import ProcessGuideModal from '@/components/public/ProcessGuideModal';

interface DefaultGuide {
    image_url: string | null;
    email_image_url: string | null;
    ratio: string | null;
    title: string | null;
    intro: string | null;
}
interface Payload {
    default: DefaultGuide;
    default_title: string;
    usage: { enabled: number; own_image: number };
    limits: { title: number; intro: number };
}

const BASE = '/api/internal/creator/config/process-guide';

export default function ProcessGuideSettings() {
    const [data, setData] = useState<Payload | null>(null);
    const [title, setTitle] = useState('');
    const [intro, setIntro] = useState('');
    const [saving, setSaving] = useState(false);
    const [preview, setPreview] = useState(false);
    const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    const load = () => apiRequest(BASE).then((d: Payload) => {
        setData(d);
        setTitle(d.default.title || '');
        setIntro(d.default.intro || '');
    });

    useEffect(() => {
        load().catch((e) => setMessage({ type: 'error', text: (e as Error).message || 'No se pudo cargar' }));
    }, []);

    if (!data) {
        return message
            ? <p className="text-sm text-red-300">{message.text}</p>
            : <div className="flex justify-center py-16"><Loader2 className="animate-spin text-primary" /></div>;
    }

    const d = data.default;
    const dirty = title !== (d.title || '') || intro !== (d.intro || '');

    const run = async (fn: () => Promise<unknown>, ok: string) => {
        setSaving(true);
        setMessage(null);
        try {
            await fn();
            await load();
            setMessage({ type: 'success', text: ok });
        } catch (e) {
            setMessage({ type: 'error', text: (e as Error).message || 'No se pudo guardar' });
        } finally {
            setSaving(false);
        }
    };

    const upload = async (file: File) => {
        const fd = new FormData();
        fd.append('file', file);
        await apiRequest(`${BASE}/image`, { method: 'POST', body: fd });
        await load();
        setMessage({ type: 'success', text: 'Imagen predeterminada guardada' });
    };

    return (
        <div className="space-y-6">
            <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
                <h3 className="text-xl font-bold flex items-center gap-2"><Sparkles className="text-primary" size={20} /> Proceso de cremación</h3>
                <p className="text-sm text-white/50 mt-1 max-w-3xl">
                    Infografía que explica a la familia el proceso de cremación (horno, tiempo según el peso, restos, cremulador, cenizas).
                    Es independiente del Flujo Operativo de cada crematorio. Disponible en todos los planes, pero cada crematorio debe
                    activarla en Configuración → Formulario y Pesos → Bienvenida y avisos; puede usar esta imagen o subir la suya.
                    Se muestra al enviar el formulario (botón → modal), en el seguimiento y en el correo de confirmación.
                </p>
                <p className="text-xs text-white/40 mt-3">
                    Activa en <b className="text-white/70">{data.usage.enabled}</b> crematorio(s)
                    {data.usage.own_image > 0 && <> · {data.usage.own_image} con imagen propia</>}.
                </p>
            </div>

            {message && (
                <div className={`flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-bold ${message.type === 'success' ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20' : 'bg-red-500/10 text-red-300 border border-red-500/20'}`}>
                    {message.type === 'success' ? <CheckCircle size={16} /> : <AlertTriangle size={16} />} {message.text}
                </div>
            )}

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
                <div className="space-y-6">
                    <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
                        <p className="font-bold mb-1">{d.image_url ? 'Reemplazar imagen predeterminada' : 'Subir imagen predeterminada'}</p>
                        <p className="text-xs text-white/40 mb-4">
                            Vertical 2:3, cuadrada 1:1 u horizontal 16:9. Se guarda en WebP para la web y una copia JPG para el correo
                            (Outlook no muestra WebP).
                        </p>
                        <ProcessImageUploader dark onUpload={upload} label={d.image_url ? 'Reemplazar imagen' : 'Subir imagen'} />
                        {d.image_url && (
                            <button type="button" disabled={saving}
                                onClick={() => run(() => apiRequest(`${BASE}/image`, { method: 'DELETE' }), 'Imagen predeterminada quitada')}
                                className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-red-300 hover:underline">
                                <Trash2 size={13} /> Quitar imagen (los crematorios sin imagen propia dejan de mostrar la guía)
                            </button>
                        )}
                    </div>

                    <div className="bg-white/5 border border-white/10 rounded-2xl p-6 space-y-4">
                        <p className="font-bold">Textos por defecto</p>
                        <div>
                            <label className="text-xs font-bold uppercase tracking-wider text-white/40">Título</label>
                            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={data.limits.title}
                                placeholder={data.default_title}
                                className="mt-1 w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-primary" />
                        </div>
                        <div>
                            <label className="text-xs font-bold uppercase tracking-wider text-white/40">Introducción (opcional)</label>
                            <textarea value={intro} onChange={(e) => setIntro(e.target.value)} maxLength={data.limits.intro} rows={3}
                                className="mt-1 w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-primary leading-relaxed" />
                            <p className="text-[11px] text-white/30 text-right">{intro.length}/{data.limits.intro}</p>
                        </div>
                        <p className="text-[11px] text-white/40">El crematorio puede escribir los suyos; si los deja vacíos se usan estos.</p>
                        <button type="button" disabled={!dirty || saving}
                            onClick={() => run(() => apiRequest(BASE, { method: 'PUT', body: { title: title.trim() || null, intro: intro.trim() || null } }), 'Textos guardados')}
                            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white font-bold text-sm disabled:opacity-40 disabled:cursor-not-allowed">
                            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Guardar textos
                        </button>
                    </div>
                </div>

                <div className="bg-white/5 border border-white/10 rounded-2xl p-4 h-fit">
                    <p className="text-xs font-bold uppercase tracking-wider text-white/40 mb-3">Imagen actual</p>
                    {d.image_url ? (
                        <>
                            <div className="relative w-full overflow-hidden rounded-xl bg-white" style={{ aspectRatio: RATIO_CSS[d.ratio || '1:1'] }}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={d.image_url} alt="" className="absolute inset-0 w-full h-full object-contain" />
                            </div>
                            <p className="text-[11px] text-white/40 mt-2">Formato {d.ratio}</p>
                            <button type="button" onClick={() => setPreview(true)}
                                className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 hover:underline">
                                <Eye size={13} /> Vista previa del modal
                            </button>
                            <ProcessGuideModal open={preview} onClose={() => setPreview(false)}
                                guide={{ title: title.trim() || data.default_title, intro: intro.trim() || null, image_url: d.image_url, ratio: d.ratio || '1:1' }} />
                        </>
                    ) : (
                        <div className="aspect-[2/3] rounded-xl border-2 border-dashed border-white/10 flex items-center justify-center text-xs text-white/30 text-center p-4">
                            Sin imagen predeterminada
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
