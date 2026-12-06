"use client";

import React, { useEffect, useState } from 'react';
import { Loader2, MessageCircle, Save } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest, getImageUrl } from '@/lib/tenant/api';
import { DEFAULT_CATALOG_INTRO } from '@/lib/catalogDefaults';
import { useSessionBootstrap } from '@/hooks/useSessionBootstrap';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import CatalogHeroCard from '@/components/tenant/settings/CatalogHeroCard';

const labelCls = 'text-[10px] font-bold uppercase tracking-wider text-muted-foreground';
const inputCls = 'w-full bg-black/20 border border-white/10 rounded-2xl py-3 px-4 text-sm outline-none focus:border-primary/50 transition-colors';
const hintCls = 'text-[11px] text-muted-foreground/70';

interface Form { whatsapp: string; tagline: string; intro: string }
interface TenantData {
    name?: string; logo_url?: string | null; social_media?: Record<string, string> | null;
    catalog_tagline?: string | null; catalog_intro?: string | null;
}

/**
 * Configuración → Catálogo online: lo que ven las familias en el catálogo de planes.
 * Arriba los textos de todos los planes (WhatsApp de consultas, lema, introducción; se guardan
 * con PATCH /tenants/me), abajo el diseño del catálogo con tema (PRO / ULTRA, guarda por su cuenta).
 */
export function CatalogOnlineTab() {
    const { data: bootstrap } = useSessionBootstrap();
    const tenant = bootstrap?.tenant as TenantData | undefined;
    const qc = useQueryClient();
    const { showToast } = useToast();

    const [form, setForm] = useState<Form | null>(null);
    const [initial, setInitial] = useState<Form | null>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!tenant || form) return;
        const f = {
            whatsapp: String(tenant.social_media?.whatsapp || '').replace(/\D/g, ''),
            tagline: tenant.catalog_tagline || '',
            intro: tenant.catalog_intro || '',
        };
        setForm(f);
        setInitial(f);
    }, [tenant, form]);

    if (!tenant || !form || !initial) {
        return <div className="flex justify-center py-16"><Loader2 className="animate-spin text-primary" /></div>;
    }

    const dirty = form.whatsapp !== initial.whatsapp || form.tagline !== initial.tagline || form.intro !== initial.intro;
    const set = (patch: Partial<Form>) => setForm(f => (f ? { ...f, ...patch } : f));

    const save = async () => {
        setSaving(true);
        try {
            // Solo los campos del catálogo (PATCH parcial); social_media se envía completo con el WhatsApp nuevo
            await apiRequest('/api/internal/tenants/me', {
                method: 'PATCH',
                body: JSON.stringify({
                    social_media: { ...(tenant.social_media || {}), whatsapp: form.whatsapp },
                    catalog_tagline: form.tagline,
                    catalog_intro: form.intro,
                }),
            });
            setInitial(form);
            qc.invalidateQueries({ queryKey: ['session-bootstrap'] });
            showToast('Catálogo online actualizado', 'success');
        } catch (e) {
            const err = e as { detail?: string; message?: string };
            showToast(err.detail || err.message || 'No se pudo guardar', 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-black">Catálogo online</h2>
                <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
                    Lo que ven las familias en el catálogo de planes que compartes: el WhatsApp de consultas, el lema y la
                    introducción, y el diseño de la portada.
                </p>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <div className="space-y-5">
                    <div className="space-y-1.5">
                        <label htmlFor="catalog-whatsapp" className={`${labelCls} flex items-center gap-1.5`}>
                            <MessageCircle size={12} /> WhatsApp de consultas
                        </label>
                        <input
                            id="catalog-whatsapp"
                            type="text"
                            inputMode="numeric"
                            autoComplete="tel"
                            maxLength={15}
                            value={form.whatsapp}
                            onChange={(e) => set({ whatsapp: e.target.value.replace(/\D/g, '') })}
                            className={`${inputCls} font-medium tracking-wide tabular-nums`}
                            placeholder="56912345678"
                        />
                        <p className={hintCls}>Solo números, con código de país (56). Si lo dejas vacío se usa el teléfono de la empresa.</p>
                    </div>

                    <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                            <label htmlFor="catalog-tagline" className={labelCls}>Lema</label>
                            <span className="text-[10px] text-muted-foreground/50 tabular-nums">{form.tagline.length}/120</span>
                        </div>
                        <input
                            id="catalog-tagline"
                            maxLength={120}
                            value={form.tagline}
                            onChange={(e) => set({ tagline: e.target.value })}
                            className={`${inputCls} italic`}
                            placeholder="Ej: Honramos su amor, cuidamos su recuerdo"
                        />
                    </div>

                    <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                            <label htmlFor="catalog-intro" className={labelCls}>Introducción</label>
                            <span className="text-[10px] text-muted-foreground/50 tabular-nums">{form.intro.length}/600</span>
                        </div>
                        <textarea
                            id="catalog-intro"
                            maxLength={600}
                            rows={5}
                            value={form.intro}
                            onChange={(e) => set({ intro: e.target.value })}
                            className={`${inputCls} leading-relaxed resize-none`}
                            placeholder={DEFAULT_CATALOG_INTRO}
                        />
                        <p className={hintCls}>Si la dejas vacía se muestra el texto de ejemplo.</p>
                    </div>

                    <div className="flex items-center justify-end gap-3">
                        {dirty && <span className="text-[11px] text-amber-500">Cambios sin guardar</span>}
                        <button
                            type="button"
                            onClick={save}
                            disabled={!dirty || saving}
                            className="bg-primary text-primary-foreground font-bold py-3 px-6 rounded-2xl shadow-lg shadow-primary/20 hover:opacity-90 active:scale-[0.98] disabled:opacity-50 transition-all flex items-center"
                        >
                            {saving ? <Loader2 className="animate-spin mr-2" size={18} /> : <Save className="mr-2" size={18} />}
                            Guardar
                        </button>
                    </div>
                </div>

                {/* Vista previa del encabezado del catálogo predeterminado (misma paleta que el catálogo público) */}
                <div className="rounded-2xl bg-[#fbf9f6] px-6 py-8 text-center self-start">
                    <p className="text-[9px] font-semibold uppercase tracking-[0.2em] text-[#8a6428]">Vista previa</p>
                    {tenant.logo_url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                            src={getImageUrl(tenant.logo_url)}
                            alt=""
                            className="mx-auto mt-4 w-16 h-16 rounded-full object-contain bg-white border border-[#ebe3d6] p-2"
                        />
                    )}
                    <p className="mt-3 font-serif text-2xl font-semibold text-[#2b2724]">{tenant.name || 'Tu crematorio'}</p>
                    {form.tagline && <p className="mt-1 font-serif italic text-[15px] text-[#8a6428]">{form.tagline}</p>}
                    <div className="mx-auto my-4 h-px w-10 bg-[#a67c37]/50" />
                    <p className="text-[12px] leading-relaxed text-[#6f665e] whitespace-pre-line">{form.intro || DEFAULT_CATALOG_INTRO}</p>
                </div>
            </div>

            {/* Diseño del catálogo con tema (PRO / ULTRA): guarda por su cuenta */}
            <CatalogHeroCard />
        </div>
    );
}
