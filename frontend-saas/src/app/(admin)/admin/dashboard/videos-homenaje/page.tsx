"use client";

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Clapperboard, Loader2, Search, X } from 'lucide-react';

import TributeVideoStudio from '@/components/video/TributeVideoStudio';
import VideoCostsCard from '@/components/admin/videos/VideoCostsCard';
import { listImageTemplates } from '@/lib/admin/imageTemplates/api';
import { adminVideoApi, getAdminTenantConfig, listVideoTenants, type AdminVideoTenant } from '@/lib/video/api';

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function TenantAvatar({ t, size = 36 }: { t: Pick<AdminVideoTenant, 'name' | 'logo_url'>; size?: number }) {
    return t.logo_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={t.logo_url} alt="" style={{ width: size, height: size }} className="shrink-0 rounded-lg bg-white object-contain p-0.5" />
    ) : (
        <span style={{ width: size, height: size }} className="shrink-0 rounded-lg bg-primary/20 text-primary font-black flex items-center justify-center text-sm">
            {t.name.trim().charAt(0).toUpperCase()}
        </span>
    );
}

/**
 * SuperAdmin: crea videos de homenaje para un crematorio cuyo plan los incluye, sin costo
 * (regalos, demos), y fija cuántos créditos le cobra cada video a los crematorios.
 */
export default function AdminTributeVideosPage() {
    const [tenantId, setTenantId] = useState<number | null>(null);
    const [q, setQ] = useState('');
    const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
    const flash = (text: string, type: 'success' | 'error' = 'success') => {
        setToast({ text, type });
        setTimeout(() => setToast(null), 4000);
    };

    const { data: tenants, isLoading } = useQuery({ queryKey: ['admin', 'video-tenants'], queryFn: listVideoTenants });
    const { data: config, isFetching: loadingConfig } = useQuery({
        queryKey: ['admin', 'video-tenant-config', tenantId],
        queryFn: () => getAdminTenantConfig(tenantId!),
        enabled: !!tenantId,
    });
    const { data: allTemplates } = useQuery({ queryKey: ['admin', 'image-templates'], queryFn: listImageTemplates });
    const templates = useMemo(() => (allTemplates || []).filter(t =>
        t.kind === 'collage' && t.is_active && (t.tenant_id == null || t.tenant_id === tenantId)), [allTemplates, tenantId]);
    const videoTemplates = useMemo(() => (allTemplates || []).filter(t =>
        t.kind === 'video' && t.is_active && (t.tenant_id == null || t.tenant_id === tenantId)), [allTemplates, tenantId]);
    const api = useMemo(() => (tenantId ? adminVideoApi(tenantId) : null), [tenantId]);

    const items = useMemo(() => tenants?.items || [], [tenants]);
    const selected = items.find(t => t.id === tenantId) || null;
    const filtered = useMemo(() => {
        const words = norm(q).split(/\s+/).filter(Boolean);
        return items.filter(t => words.every(w => norm(`${t.name} ${t.slug}`).includes(w)));
    }, [items, q]);

    return (
        <div className="p-8 max-w-7xl mx-auto space-y-6 pb-16">
            <header>
                <h1 className="flex items-center gap-2 text-2xl font-black text-white"><Clapperboard size={24} className="text-primary" /> Videos de homenaje</h1>
                <p className="text-sm text-white/60 mt-1 max-w-3xl">
                    Crea el video de un crematorio sin costo (queda en su historial como regalo de Vinzer) y define cuántos créditos
                    cobra cada video. El resumen de uso está en <Link href="/dashboard/creditos-ia" className="underline text-white/80 hover:text-white">Créditos → Resumen</Link>.
                </p>
            </header>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] items-start">
                {/* 1. Crematorio */}
                <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                        <h2 className="flex items-center gap-2 text-white font-bold">
                            <span className="h-6 w-6 rounded-full bg-primary text-white text-xs font-black flex items-center justify-center">1</span>
                            Elige el crematorio
                        </h2>
                        <span className="text-xs text-white/50">{items.length} con videos en su plan</span>
                    </div>

                    {selected ? (
                        <div className="flex items-center gap-3 rounded-xl border border-primary bg-primary/10 p-3">
                            <TenantAvatar t={selected} size={44} />
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-base font-bold text-white">{selected.name}</p>
                                <p className="truncate text-xs text-white/60">{selected.slug}</p>
                            </div>
                            <button type="button" onClick={() => setTenantId(null)}
                                className="flex items-center gap-1.5 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/10">
                                <X size={13} /> Cambiar
                            </button>
                        </div>
                    ) : isLoading ? (
                        <Loader2 className="animate-spin text-primary" size={20} />
                    ) : items.length === 0 ? (
                        <p className="text-sm text-white/50">Ningún crematorio activo tiene videos de homenaje en su plan.</p>
                    ) : (
                        <>
                            {items.length > 6 && (
                                <div className="relative">
                                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar crematorio…"
                                        className="w-full rounded-lg border border-white/15 bg-slate-900 py-2 pl-9 pr-3 text-sm text-white placeholder:text-white/40 outline-none focus:border-primary" />
                                </div>
                            )}
                            <div className="grid gap-2 sm:grid-cols-2 max-h-80 overflow-y-auto pr-1">
                                {filtered.map(t => (
                                    <button key={t.id} type="button" onClick={() => setTenantId(t.id)}
                                        className="flex items-center gap-3 rounded-xl border border-white/10 bg-slate-900/60 p-3 text-left transition-colors hover:border-primary/60 hover:bg-primary/10">
                                        <TenantAvatar t={t} />
                                        <span className="min-w-0">
                                            <span className="block truncate text-sm font-bold text-white">{t.name}</span>
                                            <span className="block truncate text-[11px] text-white/50">{t.slug}</span>
                                        </span>
                                    </button>
                                ))}
                                {filtered.length === 0 && <p className="text-sm text-white/50">Sin resultados.</p>}
                            </div>
                        </>
                    )}
                </section>

                {/* Precio para los crematorios */}
                <VideoCostsCard flash={flash} compact />
            </div>

            {/* 2. Video */}
            {selected && (
                <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-5">
                    <h2 className="flex items-center gap-2 text-white font-bold">
                        <span className="h-6 w-6 rounded-full bg-primary text-white text-xs font-black flex items-center justify-center">2</span>
                        Crea el video de {selected.name}
                        <span className="ml-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300">Sin costo</span>
                    </h2>
                    {!api || !config || loadingConfig ? (
                        <Loader2 className="animate-spin text-primary" size={20} />
                    ) : (
                        // El estudio usa las variantes dark: de Tailwind; el panel admin siempre es oscuro.
                        <div data-mode="dark">
                            <TributeVideoStudio key={tenantId} api={api} scope={`admin-${tenantId}`} costs={null} credits={null}
                                tenant={config.tenant} templates={templates} videoTemplates={videoTemplates} bindingsBase={config.bindings} onToast={flash} />
                        </div>
                    )}
                </section>
            )}

            {toast && (
                <div className={`fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-bold shadow-xl ${toast.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'}`}>
                    {toast.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />} {toast.text}
                </div>
            )}
        </div>
    );
}
