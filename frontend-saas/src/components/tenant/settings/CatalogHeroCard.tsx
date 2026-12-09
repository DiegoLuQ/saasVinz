"use client";

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, Loader2, Lock, RotateCcw, Save, Sparkles } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { BADGE_ICONS, LAYOUT_META, badgeIcon, type CatalogBadge, type CatalogHero, type CatalogLayout } from '@/lib/catalogThemes';

const BASE = '/api/internal/maintenance/catalog-hero';
const inputCls = 'w-full rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 px-3 py-2.5 text-sm text-slate-800 dark:text-white outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-400/10';

interface Limits { title: number; subtitle: number; badge_title: number; badge_text: number; badges: number }
interface ThemeOption { id: string; name: string; layout: CatalogLayout; landscape_url: string }
interface Payload {
    allowed: boolean; has_theme: boolean; theme_id: string | null; themes: ThemeOption[];
    saved: CatalogHero; defaults: CatalogHero; limits: Limits;
}

const empty = (n: number): CatalogBadge[] => Array.from({ length: n }, () => ({ icon: '', title: '', text: '' }));

/** Lo guardado con lo vacío completado con el texto sugerido (misma regla que hero_of en el backend). */
const withDefaults = (saved: CatalogHero, defaults: CatalogHero): CatalogHero => {
    const badges = saved.badges.length ? saved.badges : empty(defaults.badges.length);
    return {
        title: saved.title || defaults.title,
        subtitle: saved.subtitle || defaults.subtitle,
        badges: defaults.badges.map((d, i) => {
            const b = badges[i] || { icon: '', title: '', text: '' };
            const own = b.title || b.text;
            return { icon: b.icon || d.icon, title: own ? b.title : d.title, text: own ? b.text : d.text };
        }),
    };
};

/**
 * Configuración → Catálogo online (PRO / ULTRA): el crematorio elige el diseño de su catálogo de planes
 * (predeterminado o uno de los temas que crea Vinzer; se guarda al elegir) y edita los textos de la
 * portada: título, frase y 4 sellos. Lo vacío usa el texto sugerido. Backend: services/catalog_themes.py.
 */
export default function CatalogHeroCard() {
    const [data, setData] = useState<Payload | null>(null);
    const [form, setForm] = useState<CatalogHero | null>(null);
    const [saved, setSaved] = useState('');
    const [saving, setSaving] = useState(false);
    const [themeSaving, setThemeSaving] = useState(false);
    const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    useEffect(() => {
        apiRequest(BASE).then((d: Payload) => {
            // Los campos vienen precargados con el texto sugerido; el crematorio solo cambia lo que quiera
            const initial = withDefaults(d.saved, d.defaults);
            setData(d);
            setForm(initial);
            setSaved(JSON.stringify(initial));
        }).catch(() => setData(null));
    }, []);

    if (!data || !form) return null;
    const { limits, defaults } = data;
    const dirty = JSON.stringify(form) !== saved;

    const setBadge = (i: number, p: Partial<CatalogBadge>) =>
        setForm(f => f && ({ ...f, badges: f.badges.map((b, j) => (j === i ? { ...b, ...p } : b)) }));

    const chooseTheme = async (themeId: string) => {
        if (!data) return;
        setThemeSaving(true);
        setMessage(null);
        try {
            const r = await apiRequest('/api/internal/maintenance/catalog-theme', { method: 'PUT', body: { theme_id: themeId || null } });
            setData({ ...data, theme_id: r.theme_id, has_theme: !!r.theme_id });
            setMessage({ type: 'success', text: r.theme_id ? 'Diseño del catálogo actualizado' : 'Tu catálogo volvió al diseño predeterminado' });
        } catch (e) {
            setMessage({ type: 'error', text: (e as Error).message || 'No se pudo cambiar el diseño' });
        } finally {
            setThemeSaving(false);
        }
    };
    const currentTheme = data.themes.find(t => t.id === data.theme_id) || null;

    const save = async () => {
        setSaving(true);
        setMessage(null);
        try {
            const r = await apiRequest(BASE, { method: 'PUT', body: form });
            const next = withDefaults(r.saved, defaults);
            setForm(next);
            setSaved(JSON.stringify(next));
            setMessage({ type: 'success', text: 'Textos de la portada guardados' });
        } catch (e) {
            setMessage({ type: 'error', text: (e as Error).message || 'No se pudo guardar' });
        } finally {
            setSaving(false);
        }
    };

    // Lo que verá la familia: lo escrito o, si está vacío, el texto por defecto
    const shown: CatalogHero = withDefaults(form, defaults);

    const counter = (v: string, max: number) => (
        <span className={`text-[11px] tabular-nums ${v.length >= max ? 'text-amber-600' : 'text-slate-400'}`}>{v.length}/{max}</span>
    );

    return (
        <section className="mt-6 rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/60 p-5 sm:p-7 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                    <h3 className="text-lg font-bold text-slate-800 dark:text-white flex items-center gap-2">
                        <Sparkles size={18} className="text-sky-500" /> Diseño del catálogo
                    </h3>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
                        Elige cómo se ve tu catálogo de planes y escribe el título, la frase y los sellos de la portada.
                        Vienen con un texto sugerido: cámbialo si quieres (lo que dejes vacío usa el sugerido).
                    </p>
                </div>
                {data.allowed && (
                    <button type="button" onClick={save} disabled={!dirty || saving}
                        className="shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40">
                        {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Guardar textos
                    </button>
                )}
            </div>

            {!data.allowed ? (
                <div className="flex items-start gap-2 rounded-2xl bg-slate-50 dark:bg-white/5 px-4 py-3 text-sm text-slate-600 dark:text-slate-300">
                    <Lock size={16} className="mt-0.5 shrink-0" /> El diseño del catálogo está disponible en los planes PRO y ULTRA.
                </div>
            ) : (
                <>
                    {/* Diseño: predeterminado o uno de los temas de Vinzer (se guarda al elegir) */}
                    <div className="grid md:grid-cols-[minmax(0,1fr)_220px] gap-4 items-start rounded-2xl bg-slate-50 dark:bg-white/5 p-4">
                        <label className="block space-y-1.5">
                            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Diseño</span>
                            <div className="relative">
                                <select
                                    className={inputCls}
                                    value={data.theme_id || ''}
                                    disabled={themeSaving}
                                    onChange={(e) => chooseTheme(e.target.value)}
                                >
                                    <option value="">Predeterminado (fondo claro, planes en filas)</option>
                                    {data.themes.map(t => (
                                        <option key={t.id} value={t.id}>{t.name} · {LAYOUT_META[t.layout]?.label}</option>
                                    ))}
                                </select>
                                {themeSaving && <Loader2 size={15} className="absolute right-9 top-1/2 -translate-y-1/2 animate-spin text-sky-500" />}
                            </div>
                            <span className="block text-[12px] leading-snug text-slate-500 dark:text-slate-400">
                                {currentTheme
                                    ? LAYOUT_META[currentTheme.layout]?.hint
                                    : 'El diseño de siempre. La portada con imagen, título y sellos se ve solo al elegir otro diseño.'}
                            </span>
                            {data.themes.length === 0 && (
                                <span className="block text-[12px] text-slate-400">Pronto habrá más diseños disponibles.</span>
                            )}
                        </label>
                        <div className="aspect-video rounded-xl overflow-hidden border border-slate-200 dark:border-white/10 bg-[#fbf9f6] relative">
                            {currentTheme ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={currentTheme.landscape_url} alt="" className="absolute inset-0 w-full h-full object-cover" />
                            ) : (
                                <div className="absolute inset-0 p-3 flex flex-col gap-1.5">
                                    <div className="h-2 w-1/2 rounded bg-[#2b2724]/30" />
                                    {[0, 1, 2].map(k => <div key={k} className="h-4 rounded bg-white border border-[#ebe3d6]" />)}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="grid lg:grid-cols-2 gap-4">
                        <label className="block space-y-1.5">
                            <span className="flex justify-between text-xs font-bold uppercase tracking-wider text-slate-500">Título {counter(form.title, limits.title)}</span>
                            <input className={inputCls} maxLength={limits.title} value={form.title} placeholder={defaults.title}
                                onChange={(e) => setForm({ ...form, title: e.target.value })} />
                        </label>
                        <label className="block space-y-1.5">
                            <span className="flex justify-between text-xs font-bold uppercase tracking-wider text-slate-500">Frase {counter(form.subtitle, limits.subtitle)}</span>
                            <input className={`${inputCls} italic`} maxLength={limits.subtitle} value={form.subtitle} placeholder={defaults.subtitle}
                                onChange={(e) => setForm({ ...form, subtitle: e.target.value })} />
                        </label>
                    </div>

                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Sellos de confianza</p>
                        <div className="grid sm:grid-cols-2 gap-3">
                            {(form.badges.length ? form.badges : empty(limits.badges)).map((b, i) => {
                                const d = defaults.badges[i];
                                const current = b.icon || d.icon;
                                return (
                                    <div key={i} className="rounded-2xl border border-slate-200 dark:border-white/10 p-3 space-y-2">
                                        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={`Ícono del sello ${i + 1}`}>
                                            {Object.entries(BADGE_ICONS).map(([key, meta]) => {
                                                const Icon = meta.icon;
                                                const on = current === key;
                                                return (
                                                    <button key={key} type="button" role="radio" aria-checked={on} title={meta.label}
                                                        onClick={() => setBadge(i, { icon: key })}
                                                        className={`h-8 w-8 rounded-lg flex items-center justify-center border ${on ? 'border-sky-400 bg-sky-50 text-sky-600 dark:bg-sky-500/15' : 'border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5'}`}>
                                                        <Icon size={16} />
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        <div className="relative">
                                            <input className={`${inputCls} pr-14 font-semibold`} maxLength={limits.badge_title} value={b.title} placeholder={d.title}
                                                onChange={(e) => setBadge(i, { title: e.target.value })} aria-label={`Sello ${i + 1}: título`} />
                                            <span className="absolute right-3 top-1/2 -translate-y-1/2">{counter(b.title, limits.badge_title)}</span>
                                        </div>
                                        <div className="relative">
                                            <input className={`${inputCls} pr-14`} maxLength={limits.badge_text} value={b.text} placeholder={d.text}
                                                onChange={(e) => setBadge(i, { text: e.target.value })} aria-label={`Sello ${i + 1}: segunda línea`} />
                                            <span className="absolute right-3 top-1/2 -translate-y-1/2">{counter(b.text, limits.badge_text)}</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                        <button type="button" onClick={() => setForm(withDefaults({ title: '', subtitle: '', badges: [] }, defaults))}
                            className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-700 dark:hover:text-white">
                            <RotateCcw size={13} /> Usar los textos sugeridos
                        </button>
                    </div>

                    {!data.has_theme && (
                        <div className="flex items-start gap-2 rounded-2xl bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
                            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                            Con el diseño predeterminado la portada no se muestra; puedes dejar listos los textos para cuando elijas otro diseño.
                        </div>
                    )}

                    {/* Vista previa simple de lo que verá la familia */}
                    <div className="rounded-2xl bg-gradient-to-br from-sky-100 via-indigo-50 to-amber-50 p-5 sm:p-6">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-500">Vista previa</p>
                        <p className="mt-2 font-serif text-2xl sm:text-3xl font-semibold text-[#1b2a4e]">{shown.title}</p>
                        <p className="font-serif italic text-lg text-[#1b2a4e]/80">{shown.subtitle}</p>
                        <ul className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-2">
                            {shown.badges.map((b, i) => {
                                const Icon = badgeIcon(b.icon);
                                return (
                                    <li key={i} className="flex items-start gap-2 rounded-xl bg-white/75 px-3 py-2.5">
                                        <Icon size={16} className="mt-0.5 shrink-0 text-sky-600" />
                                        <span className="text-[12px] leading-snug">
                                            <span className="block font-bold text-[#1b2a4e]">{b.title}</span>
                                            <span className="text-slate-500">{b.text}</span>
                                        </span>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                </>
            )}

            {message && (
                <div className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold ${message.type === 'success' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300'}`}>
                    {message.type === 'success' ? <CheckCircle size={15} /> : <AlertTriangle size={15} />} {message.text}
                </div>
            )}
        </section>
    );
}
