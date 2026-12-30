"use client";

/**
 * Ficha del crematorio → General: qué le falta para recibir a su primera familia.
 * Lo mismo que ve el crematorio en su guía «Puesta en marcha» (backend services/setup_guide.py).
 */
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Circle, Rocket } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { missingText, stagesOf, type SetupProgress } from '@/lib/tenant/setupGuide';

export default function TenantSetupCard({ slug }: { slug: string }) {
    const { data } = useQuery<SetupProgress>({
        queryKey: ['creator-tenant-setup', slug],
        queryFn: () => apiRequest(`/api/internal/creator/tenants/${slug}/setup`),
        enabled: !!slug,
    });
    if (!data) return null;

    return (
        <details open={!data.complete} className="rounded-2xl border border-white/10 bg-white/5 px-5 py-4">
            <summary className="flex cursor-pointer flex-wrap items-center gap-3 text-sm font-bold text-white">
                <Rocket size={18} className={data.complete ? 'text-emerald-400' : 'text-amber-300'} aria-hidden />
                Puesta en marcha
                <span className={`text-xs ${data.complete ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {data.complete ? 'Completa' : `${data.done} de ${data.total} pasos necesarios`}
                </span>
            </summary>
            <div className="mt-4 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {stagesOf(data).map(stage => (
                    <div key={stage.key}>
                        <p className="mb-2 text-xs font-bold text-white/60">{stage.title}{stage.key === 'despues' && ' (opcional)'}</p>
                        <ul className="space-y-2">
                            {stage.steps.map(s => (
                                <li key={s.key} className="flex items-start gap-2 text-xs">
                                    {s.done
                                        ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-400" aria-label="Listo" />
                                        : <Circle size={14} className={`mt-0.5 shrink-0 ${s.kind === 'required' ? 'text-amber-300' : 'text-white/40'}`} aria-label="Pendiente" />}
                                    <span className="text-white/85">
                                        {s.title}{s.kind === 'recommended' && <span className="text-white/50"> · recomendado</span>}
                                        {!s.done && <span className="block text-white/55">{missingText(s)}</span>}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </div>
                ))}
            </div>
        </details>
    );
}
