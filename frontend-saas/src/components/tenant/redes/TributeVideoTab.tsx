"use client";

import React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clapperboard, Loader2, Lock, Sparkles } from 'lucide-react';

import TributeVideoStudio from '@/components/video/TributeVideoStudio';
import { getRenderData, listTenantImageTemplates } from '@/lib/tenant/imageTemplates';
import { getVideoConfig, tenantVideoApi } from '@/lib/video/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import { useCanOpen } from '@/hooks/useCanOpen';

/** Pestaña «Video de homenaje» de Diseños para Redes (planes con certificados:video_homenaje). */
export default function TributeVideoTab({ enabled }: { enabled: boolean }) {
    if (!enabled) return <LockedVideoCard />;
    return <VideoTab />;
}

function VideoTab() {
    const { showToast } = useToast();
    const qc = useQueryClient();
    const { canOpen } = useCanOpen();
    const { data: config, isLoading, error } = useQuery({ queryKey: ['video-config'], queryFn: getVideoConfig });
    const { data: templatesPage } = useQuery({
        queryKey: ['tenant', 'image-templates', 'collage'],
        queryFn: () => listTenantImageTemplates(1, 60, 'collage'),
    });
    const { data: videoTplPage } = useQuery({
        queryKey: ['tenant', 'image-templates', 'video'],
        queryFn: () => listTenantImageTemplates(1, 60, 'video'),
    });
    const { data: bindings } = useQuery({ queryKey: ['tenant', 'render-data', 'none'], queryFn: () => getRenderData(null) });

    if (isLoading) return <div className="py-20 flex justify-center"><Loader2 className="animate-spin text-primary" size={28} /></div>;
    if (error || !config) {
        const status = (error as { status?: number } | null)?.status;
        if (status === 403) return <LockedVideoCard />;
        return <p className="text-sm text-red-500">{(error as Error)?.message || 'No se pudo cargar'}</p>;
    }

    return (
        <TributeVideoStudio
            api={tenantVideoApi} scope="tenant" costs={config.costs} credits={config.credits.available}
            tenant={config.tenant} templates={templatesPage?.items || []} videoTemplates={videoTplPage?.items || []} bindingsBase={bindings || {}}
            buyHref={canOpen('/dashboard/configuracion?tab=creditos') ? '/dashboard/configuracion?tab=creditos' : undefined}
            onToast={showToast}
            onCharged={() => qc.invalidateQueries({ queryKey: ['video-config'] })}
        />
    );
}

/** Sin la función en el plan: muestra lo que es y «Ver planes» (solo quien puede cambiar el plan). */
function LockedVideoCard() {
    const { canOpen } = useCanOpen();
    const canUpgrade = canOpen('/dashboard/configuracion?tab=facturacion');
    return (
        <div className="max-w-2xl mx-auto rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/40 overflow-hidden">
            <div className="relative h-48 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 flex items-center justify-center gap-3 overflow-hidden">
                {[0, 1, 2].map(i => (
                    <div key={i} className="w-24 h-36 rounded-xl bg-white/10 border border-white/15 flex items-end justify-center pb-2"
                        style={{ transform: `rotate(${(i - 1) * 6}deg) translateY(${i === 1 ? -6 : 4}px)`, opacity: i === 1 ? 1 : 0.6 }}>
                        <span className="h-1.5 w-12 rounded-full bg-white/50" />
                    </div>
                ))}
                <Clapperboard className="absolute bottom-3 right-4 text-white/40" size={28} />
            </div>
            <div className="p-6 space-y-3">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 dark:bg-white/10 px-3 py-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    <Lock size={11} /> No incluida en tu plan
                </span>
                <h2 className="text-xl font-black text-slate-900 dark:text-white">Videos de homenaje</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                    Un video para redes con la foto de cada mascota que despediste, o con tus collages, con transiciones
                    suaves y tu logo en una esquina. Listo para Reels e Historias, en pocos clics.
                </p>
                <ul className="text-sm text-slate-600 dark:text-slate-300 space-y-1">
                    <li className="flex gap-2"><Sparkles size={14} className="mt-0.5 text-primary shrink-0" /> Solo fotos que las familias autorizaron.</li>
                    <li className="flex gap-2"><Sparkles size={14} className="mt-0.5 text-primary shrink-0" /> Se paga con créditos, solo cuando creas un video.</li>
                </ul>
                {canUpgrade && (
                    <Link href="/dashboard/configuracion?tab=facturacion"
                        className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white hover:bg-primary/90">
                        Ver planes
                    </Link>
                )}
            </div>
        </div>
    );
}
