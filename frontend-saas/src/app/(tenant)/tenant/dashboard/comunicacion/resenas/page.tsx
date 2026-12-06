'use client';

/**
 * Comunicación con familias → «Reseñas de Google»: seguimiento de las invitaciones a reseña
 * (programadas, enviadas, con clic, con error, canceladas). La configuración (enlace, días,
 * activar) sigue en Configuración → Reseñas en Google. Característica de plan
 * `configuracion:resena_google` (sin valor = no incluida). Lista: ReviewEmailsList
 * (GET /api/internal/operations/review-emails).
 */
import React from 'react';
import Link from 'next/link';
import { Settings, Star } from 'lucide-react';
import { ReviewEmailsList } from '@/components/tenant/settings/ReviewEmailsList';
import { useSessionBootstrap } from '@/hooks/useSessionBootstrap';

export default function ReviewsPage() {
    const { data } = useSessionBootstrap();
    const role = (data?.user?.role || '').toLowerCase();
    const canConfigure = role === 'admin' || role === 'creator';
    return (
        <div className="max-w-5xl w-full mx-auto space-y-6 pb-20 px-3 sm:px-4 md:px-8 animate-fade-in">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-black tracking-tight flex items-center gap-2">
                        <Star className="text-amber-500" /> Reseñas de Google
                    </h1>
                    <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
                        Las invitaciones a dejar una reseña que reciben las familias después de la entrega: cuáles están programadas,
                        cuáles salieron, quién abrió Google y cuáles tuvieron un error.
                    </p>
                </div>
                {canConfigure && (
                    <Link href="/dashboard/configuracion?tab=resenas"
                        className="shrink-0 inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-white/10 text-sm font-bold hover:bg-slate-50 dark:hover:bg-white/5">
                        <Settings size={15} /> Configurar
                    </Link>
                )}
            </div>
            <ReviewEmailsList />
        </div>
    );
}
