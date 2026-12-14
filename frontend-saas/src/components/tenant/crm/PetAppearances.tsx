'use client';

/**
 * Mascotas → editar: en qué collages del mes y videos de homenaje salió la mascota
 * (GET /api/internal/pets/{id}/appearances, services/pet_appearances.py). Si la familia
 * no autoriza (o retiró) el permiso y ya salió, avisa para retirar esas publicaciones.
 * Los videos anteriores al 2026-12-13 no registraban sus mascotas.
 */
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Clapperboard, LayoutGrid } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';

interface Appearance { kind: 'collage' | 'video'; id: number; at: string | null; template: string | null; label: string; count: number }
interface Data { items: Appearance[]; collages: number; videos: number }

const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

export default function PetAppearances({ petId, consent }: { petId: number; consent: boolean | null | undefined }) {
    const { data } = useQuery<Data>({
        queryKey: ['tenant', 'pet-appearances', petId],
        queryFn: () => apiRequest(`/api/internal/pets/${petId}/appearances`),
        staleTime: 60_000,
    });
    if (!data) return null;
    const total = data.items.length;
    if (!total) {
        return <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1">Aún no sale en ningún collage del mes ni video de homenaje.</p>;
    }
    return (
        <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 p-2.5 space-y-2">
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Salió en {[data.collages && `${data.collages} collage${data.collages === 1 ? '' : 's'}`, data.videos && `${data.videos} video${data.videos === 1 ? '' : 's'}`].filter(Boolean).join(' y ')}
            </p>
            {consent !== true && (
                <p className="flex items-start gap-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                    <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                    Sin autorización de la familia: si ya publicaste estos collages o videos, retíralos de tus redes.
                </p>
            )}
            <ul className="space-y-1 max-h-40 overflow-y-auto">
                {data.items.map((a) => (
                    <li key={`${a.kind}-${a.id}`} className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                        {a.kind === 'collage'
                            ? <LayoutGrid size={13} className="shrink-0 text-fuchsia-500" />
                            : <Clapperboard size={13} className="shrink-0 text-sky-500" />}
                        <span className="flex-1 truncate">
                            {a.kind === 'collage' ? 'Collage' : 'Video'} · {a.label}{a.template ? ` · ${a.template}` : ''} · {a.count} fotos
                        </span>
                        <span className="shrink-0 text-slate-400">{fmt(a.at)}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}
