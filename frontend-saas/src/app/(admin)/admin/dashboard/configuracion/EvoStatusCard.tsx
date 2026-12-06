"use client";

/**
 * «Estado de EvoAPI»: ¿el gateway está ON? Llama a GET /api/internal/creator/whatsapp/status
 * (= GET /v1/health con la conexión guardada, mide cuánto tarda). Solo al abrir y con el botón.
 */
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Loader2 } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatChileTime } from '@/lib/dates';
import { EvoHelpButton, EvoHelpPanel } from './EvoHelp';

interface EvoStatus {
    state: 'on' | 'off' | 'error' | 'not_configured';
    checked_at: string;
    ms?: number;
    error?: string;
    http_status?: number | null;
    active_shared_channel?: string | null;
    channels?: { name: string; state?: string }[];
}

const LOOK: Record<EvoStatus['state'], { label: string; dot: string; pill: string; text: string }> = {
    on: { label: 'ON', dot: 'bg-emerald-400', pill: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', text: 'EvoAPI responde con normalidad' },
    off: { label: 'OFF', dot: 'bg-rose-400', pill: 'bg-rose-500/15 text-rose-300 border-rose-500/30', text: 'EvoAPI no responde (servidor caído o sin red)' },
    error: { label: 'ERROR', dot: 'bg-amber-400', pill: 'bg-amber-500/15 text-amber-300 border-amber-500/30', text: 'EvoAPI responde, pero rechazó la consulta' },
    not_configured: { label: 'SIN CONFIGURAR', dot: 'bg-white/30', pill: 'bg-white/5 text-white/50 border-white/10', text: 'Falta guardar la URL y la API Key' },
};

export default function EvoStatusCard() {
    const [helpOpen, setHelpOpen] = useState(false);
    const { data, isFetching, refetch, error } = useQuery<EvoStatus>({
        queryKey: ['creator-whatsapp-status'],
        queryFn: () => apiRequest('/api/internal/creator/whatsapp/status'),
        staleTime: 0,
        refetchOnWindowFocus: false,
    });
    const look = data ? LOOK[data.state] : null;

    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
            <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-4">
                    <div className={`flex items-center gap-2 px-4 py-2 rounded-xl border font-black tracking-wider ${look?.pill ?? 'bg-white/5 text-white/40 border-white/10'}`}>
                        {isFetching ? <Loader2 size={14} className="animate-spin" /> : (
                            <span className="relative flex h-2.5 w-2.5">
                                {data?.state === 'on' && <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-ping" />}
                                <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${look?.dot ?? 'bg-white/30'}`} />
                            </span>
                        )}
                        {isFetching ? 'VERIFICANDO' : (look?.label ?? '—')}
                    </div>
                    <div>
                        <h3 className="font-bold">Estado de EvoAPI</h3>
                        <p className="text-xs text-white/50 mt-0.5">
                            {error ? (error as Error).message : look?.text}
                            {data?.state === 'error' && data.error ? ` · ${data.error}` : ''}
                        </p>
                        {data && data.state !== 'not_configured' && (
                            <p className="text-[11px] text-white/30 mt-0.5">
                                Verificado a las {formatChileTime(data.checked_at)}
                                {data.ms != null ? ` · ${data.ms} ms` : ''}
                                {data.active_shared_channel ? ` · número compartido: ${data.active_shared_channel}` : ''}
                            </p>
                        )}
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <EvoHelpButton open={helpOpen} onToggle={() => setHelpOpen(o => !o)} />
                    <button type="button" onClick={() => refetch()} disabled={isFetching}
                        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-white text-sm font-bold hover:opacity-90 disabled:opacity-50">
                        <Activity size={15} /> Verificar ahora
                    </button>
                </div>
            </div>
            {helpOpen && <div className="mt-4"><EvoHelpPanel id="status" onClose={() => setHelpOpen(false)} /></div>}
            {data?.state === 'on' && !!data.channels?.length && (
                <div className="flex flex-wrap gap-2 mt-4">
                    {data.channels.map(c => (
                        <span key={c.name} className="text-[11px] px-2 py-1 rounded-lg bg-white/5 text-white/60">
                            {c.name}: <b className={['open', 'connected'].includes(c.state || '') ? 'text-emerald-300' : 'text-rose-300'}>{c.state || '—'}</b>
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
}
