"use client";

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, LayoutGrid, Loader2 } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { LAYOUT_META, type CatalogHero, type CatalogLayout } from '@/lib/catalogThemes';

interface ThemeOption {
    id: string;
    name: string;
    layout: CatalogLayout;
    portrait_url: string;
    landscape_url: string;
    exclusive: boolean;
}
interface Data { allowed: boolean; theme_id: string | null; themes: ThemeOption[]; hero: CatalogHero }

/**
 * Ficha del crematorio → Marca: tema del catálogo de planes (services/catalog_themes.py).
 * Lo elige el crematorio en Configuración → Catálogo online; aquí el SuperAdmin puede cambiarlo por él.
 */
export default function TenantCatalogThemeCard({ tenantSlug }: { tenantSlug: string }) {
    const base = `/api/internal/creator/config/catalog-themes/tenant/${tenantSlug}`;
    const [data, setData] = useState<Data | null>(null);
    const [saving, setSaving] = useState<string | null>(null);
    const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    useEffect(() => {
        apiRequest(base)
            .then(setData)
            .catch((e) => setMessage({ type: 'error', text: (e as Error).message || 'No se pudo cargar el tema' }));
    }, [base]);

    const choose = async (themeId: string | null) => {
        if (!data || data.theme_id === themeId) return;
        setSaving(themeId ?? '');
        setMessage(null);
        try {
            const r = await apiRequest(base, { method: 'PUT', body: { theme_id: themeId } });
            setData({ ...data, theme_id: r.theme_id });
            setMessage({ type: 'success', text: themeId ? 'Tema asignado' : 'Volvió al diseño de siempre' });
        } catch (e) {
            setMessage({ type: 'error', text: (e as Error).message || 'No se pudo guardar' });
        } finally {
            setSaving(null);
        }
    };

    const options: (ThemeOption | null)[] = [null, ...(data?.themes || [])];

    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl p-6 space-y-4">
            <div>
                <h3 className="text-lg font-bold flex items-center gap-2"><LayoutGrid className="text-primary" size={18} /> Tema del catálogo de planes</h3>
                <p className="text-sm text-white/50 mt-1">
                    Portada y diseño de planes que ven las familias en su catálogo de planes. El crematorio lo elige en Configuración →
                    Catálogo online (junto con el título, la frase y los sellos); desde aquí puedes cambiarlo por él. Los temas se
                    crean en Configuración → Temas de catálogo.
                </p>
            </div>

            {!data ? (
                message ? null : <div className="flex justify-center py-6"><Loader2 className="animate-spin text-primary" /></div>
            ) : (
                <>
                    {!data.allowed && (
                        <div className="flex items-start gap-2 px-4 py-3 rounded-xl text-sm bg-amber-500/10 text-amber-200 border border-amber-500/20">
                            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                            Su plan no incluye «Diseño del catálogo» (por defecto PRO y ULTRA): puedes dejarlo asignado, pero verá el diseño de siempre hasta que lo tenga.
                        </div>
                    )}
                    {data.themes.length === 0 && (
                        <p className="text-sm text-white/40">Aún no hay temas activos disponibles para este crematorio.</p>
                    )}
                    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                        {options.map((t) => {
                            const id = t?.id ?? null;
                            const active = data.theme_id === id || (!data.theme_id && id === null);
                            return (
                                <button key={id ?? 'none'} type="button" onClick={() => choose(id)} disabled={saving !== null}
                                    className={`relative text-left rounded-xl overflow-hidden border transition ${active ? 'border-primary ring-2 ring-primary/40' : 'border-white/10 hover:border-white/30'}`}>
                                    <div className="aspect-video bg-white/10 relative">
                                        {t ? (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img src={t.landscape_url} alt="" className="absolute inset-0 w-full h-full object-cover" />
                                        ) : (
                                            <div className="absolute inset-0 flex items-center justify-center text-[11px] text-white/40 bg-[#f5efe6]/10">Diseño de siempre</div>
                                        )}
                                        {saving === (id ?? '') && (
                                            <div className="absolute inset-0 bg-black/50 flex items-center justify-center"><Loader2 className="animate-spin text-white" /></div>
                                        )}
                                    </div>
                                    <div className="p-2.5">
                                        <p className="text-sm font-bold text-white truncate">{t ? t.name : 'Sin tema'}</p>
                                        <p className="text-[11px] text-white/45 truncate">
                                            {t ? `${LAYOUT_META[t.layout]?.label}${t.exclusive ? ' · exclusivo' : ''}` : 'Filas, fondo crema'}
                                        </p>
                                    </div>
                                    {active && <CheckCircle size={18} className="absolute top-2 right-2 text-primary drop-shadow" />}
                                </button>
                            );
                        })}
                    </div>
                    {data.theme_id && !data.themes.some((t) => t.id === data.theme_id) && (
                        <p className="text-xs text-amber-300/80">El tema asignado ya no está activo: las familias ven el diseño de siempre.</p>
                    )}
                    <p className="text-xs text-white/40">
                        Portada actual: «{data.hero.title}» · «{data.hero.subtitle}»
                    </p>
                </>
            )}

            {message && (
                <div className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold ${message.type === 'success' ? 'bg-emerald-500/10 text-emerald-300' : 'bg-red-500/10 text-red-300'}`}>
                    {message.type === 'success' ? <CheckCircle size={15} /> : <AlertTriangle size={15} />} {message.text}
                </div>
            )}
        </div>
    );
}
