"use client";

/**
 * Ficha del crematorio → General: aviso cuando su plan incluye WhatsApp automático
 * pero aún no tiene cuenta en EvoAPI (o la cuenta está suspendida / el chip ULTRA desconectado).
 * Lee GET /api/internal/creator/whatsapp/tenants/{slug}?light=true (no llama a EvoAPI).
 */
import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MessageCircle } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { MODE_LABEL, type EvoTenant } from '@/lib/admin/whatsappEvo';

export default function WhatsappSetupNotice({ slug }: { slug: string }) {
    const { data } = useQuery<EvoTenant>({
        queryKey: ['creator-whatsapp-tenant-light', slug],
        queryFn: () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}?light=true`),
        staleTime: 60_000,
        enabled: !!slug,
    });
    if (!data || !data.plan_allows) return null;

    const chipDown = data.mode === 'dedicated_ultra' && data.channel?.status
        && !['connected', 'open'].includes(data.channel.status);
    const text = !data.account_code
        ? `Su plan incluye WhatsApp automático, pero todavía no tiene cuenta. Se sugiere: ${MODE_LABEL[data.suggested_mode]}.`
        : data.status === 'suspended'
            ? 'Su cuenta de WhatsApp automático está suspendida: los avisos salen por wa.me.'
            : chipDown
                ? 'El chip de WhatsApp de este crematorio está desconectado.'
                : null;
    if (!text) return null;

    return (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.07] px-5 py-4 flex flex-wrap items-center gap-4">
            <MessageCircle size={20} className="text-emerald-400 shrink-0" />
            <p className="text-sm text-white/80 flex-1 min-w-[220px]">{text}</p>
            <Link href={`/dashboard/tenants/${slug}/whatsapp`}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-black">
                {!data.account_code ? 'Configurar WhatsApp' : 'Ver WhatsApp'}
            </Link>
        </div>
    );
}
