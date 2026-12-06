"use client";

import React, { useEffect, useState } from 'react';
import { Check, Cloud, Image as ImageIcon, Loader2, Lock, Save } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

interface Bg {
    id: string;
    name: string;
    portrait_url: string;
    landscape_url: string;
    accent: 'gold' | 'sky' | 'none';
    veil: number;
    exclusive: boolean;
}
interface Payload { allowed: boolean; backgrounds: Bg[]; choices: Record<string, string | null> }

const BASE = '/api/internal/maintenance/form-background';
const SKY = 'sky';
const SAME = '';

/** Miniatura de un fondo (o del cielo animado) para elegir. */
function Swatch({ bg, selected, label, onClick }: { bg: Bg | null; selected: boolean; label: string; onClick: () => void }) {
    return (
        <button type="button" onClick={onClick} title={label}
            className={`group relative w-28 shrink-0 rounded-2xl overflow-hidden border-2 transition-all text-left cursor-pointer ${selected ? 'border-sky-500 shadow-lg shadow-sky-500/20' : 'border-transparent hover:border-slate-300 dark:hover:border-slate-600'}`}>
            <div className="relative aspect-[9/16] bg-gradient-to-b from-sky-100 via-rose-50 to-amber-50 dark:from-slate-800 dark:via-slate-900 dark:to-slate-950">
                {bg ? (
                    <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={bg.portrait_url} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
                        <div className="absolute inset-0 bg-white" style={{ opacity: bg.veil / 100 }} />
                    </>
                ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-sky-400"><Cloud size={28} /></div>
                )}
                {selected && (
                    <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-sky-500 text-white flex items-center justify-center shadow"><Check size={14} /></span>
                )}
            </div>
            <p className="px-2 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 truncate bg-white dark:bg-slate-900">{label}</p>
        </button>
    );
}

/**
 * Configuración → Formulario y Pesos → Bienvenida y avisos: fondo del formulario de las familias.
 * Se elige entre los fondos que crea Vinzer (Admin → Configuración → Fondos del formulario); solo
 * planes con `configuracion:fondo_formulario` (por defecto ULTRA). Uno para el formulario
 * principal y, si se quiere, otro por formulario personalizado. Guarda aparte
 * (PUT /maintenance/form-background). Backend: services/form_backgrounds.py.
 */
export default function FormBackgroundPicker({ forms }: { forms: { id: string; name: string }[] }) {
    const { showToast } = useToast();
    const [data, setData] = useState<Payload | null>(null);
    const [main, setMain] = useState<string>(SKY);
    const [perForm, setPerForm] = useState<Record<string, string>>({});
    const [savedKey, setSavedKey] = useState('');
    const [saving, setSaving] = useState(false);

    const apply = (d: Payload) => {
        const ch = d.choices || {};
        const m = ch.main || SKY;
        const pf: Record<string, string> = {};
        Object.entries(ch).forEach(([k, v]) => { if (k !== 'main' && v) pf[k] = v; });
        setMain(m);
        setPerForm(pf);
        setSavedKey(JSON.stringify({ m, pf }));
    };

    useEffect(() => {
        apiRequest(BASE).then((d: Payload) => { setData(d); apply(d); }).catch(() => setData({ allowed: false, backgrounds: [], choices: {} }));
    }, []);

    if (!data) {
        return <div className="p-6 flex justify-center"><Loader2 className="animate-spin text-sky-500" /></div>;
    }

    const header = (
        <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-400"><ImageIcon size={18} /></div>
            <div>
                <h5 className="font-extrabold text-slate-900 dark:text-white text-sm sm:text-base">Fondo del formulario</h5>
                <p className="text-xs text-slate-600 dark:text-muted-foreground">
                    La imagen que ve la familia detrás del formulario. Sin elegir, se muestra el cielo animado.
                </p>
            </div>
        </div>
    );

    if (!data.allowed) {
        return (
            <div className="p-5 sm:p-6 rounded-3xl border border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-slate-900/30 space-y-3">
                {header}
                <p className="flex items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                    <Lock size={14} /> Elegir el fondo está disponible en el plan ULTRA. Tu formulario usa el cielo animado.
                </p>
            </div>
        );
    }

    const bgs = data.backgrounds;
    const dirty = JSON.stringify({ m: main, pf: perForm }) !== savedKey;
    const nameOf = (id: string) => (id === SKY ? 'Cielo animado' : bgs.find((b) => b.id === id)?.name || 'Fondo no disponible');

    const save = async () => {
        setSaving(true);
        try {
            const formsBody: Record<string, string | null> = {};
            forms.forEach((f) => { formsBody[f.id] = perForm[f.id] || null; });
            const d = await apiRequest(BASE, { method: 'PUT', body: { main: main === SKY ? null : main, forms: formsBody } });
            apply({ ...data, choices: d.choices });
            showToast('Fondo del formulario guardado', 'success');
        } catch (e) {
            showToast((e as Error).message || 'No se pudo guardar el fondo', 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="p-5 sm:p-6 rounded-3xl border border-sky-200 dark:border-sky-500/30 bg-sky-50/40 dark:bg-sky-950/20 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                {header}
                <button type="button" onClick={save} disabled={!dirty || saving}
                    className="self-end sm:self-auto px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer">
                    {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Guardar fondo
                </button>
            </div>

            {bgs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">Vinzer aún no ha publicado fondos. Tu formulario usa el cielo animado.</p>
            ) : (
                <>
                    <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">Formulario principal</p>
                        <div className="flex gap-3 overflow-x-auto pb-2 no-scrollbar">
                            <Swatch bg={null} label="Cielo animado" selected={main === SKY} onClick={() => setMain(SKY)} />
                            {bgs.map((b) => (
                                <Swatch key={b.id} bg={b} label={b.exclusive ? `${b.name} ★` : b.name} selected={main === b.id} onClick={() => setMain(b.id)} />
                            ))}
                        </div>
                        {main !== SKY && !bgs.some((b) => b.id === main) && (
                            <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">El fondo elegido ya no está disponible: se muestra el cielo animado.</p>
                        )}
                    </div>

                    {forms.length > 0 && (
                        <div className="space-y-2">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Formularios personalizados</p>
                            {forms.map((f) => {
                                const v = perForm[f.id] || SAME;
                                return (
                                    <div key={f.id} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 p-3 rounded-2xl bg-white/70 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-700/50">
                                        <span className="flex-1 min-w-0 text-sm font-bold text-slate-800 dark:text-slate-100 truncate">{f.name}</span>
                                        <select value={v}
                                            onChange={(e) => setPerForm((prev) => {
                                                const next = { ...prev };
                                                if (e.target.value) next[f.id] = e.target.value; else delete next[f.id];
                                                return next;
                                            })}
                                            className="sm:w-64 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-100">
                                            <option value={SAME}>Igual que el principal ({nameOf(main)})</option>
                                            <option value={SKY}>Cielo animado</option>
                                            {bgs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                                        </select>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        En celulares se usa la versión vertical de la imagen y en computador la horizontal. ★ = exclusivo de tu crematorio.
                    </p>
                </>
            )}
        </div>
    );
}
