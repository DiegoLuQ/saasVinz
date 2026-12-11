"use client";

/**
 * «Estado de EvoAPI»: ¿el gateway está ON? Llama a GET /api/internal/creator/whatsapp/status
 * (= GET /v1/health con la conexión guardada, mide cuánto tarda). Solo al abrir y con el botón.
 */
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Loader2, Power } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatChileTime } from '@/lib/dates';
import { EvoHelpButton, EvoHelpPanel } from './EvoHelp';

interface EvoStatus {
    state: 'on' | 'off' | 'error' | 'not_configured' | 'disabled';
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
    disabled: { label: 'DESACTIVADA', dot: 'bg-white/30', pill: 'bg-white/5 text-white/60 border-white/15', text: 'Conexión desactivada a propósito: Vinzer no llama a EvoAPI (avisos por wa.me, sin Moon ni alertas a grupos)' },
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
    const qc = useQueryClient();
    const conn = useQuery<{ enabled: boolean; enabled_at: string | null }>({
        queryKey: ['creator-whatsapp-connection'],
        queryFn: () => apiRequest('/api/internal/creator/whatsapp/connection'),
    });
    const isOn = conn.data?.enabled !== false;
    const [confirming, setConfirming] = useState(false);
    const [switching, setSwitching] = useState(false);
    const [switchErr, setSwitchErr] = useState<string | null>(null);
    const toggle = async () => {
        if (isOn && !confirming) { setConfirming(true); return; }
        setSwitching(true); setSwitchErr(null);
        try {
            const r = await apiRequest('/api/internal/creator/whatsapp/connection/enabled', { method: 'PUT', body: { enabled: !isOn } });
            qc.setQueryData(['creator-whatsapp-connection'], r);
            qc.invalidateQueries({ queryKey: ['creator-whatsapp-overview'] });
            setConfirming(false);
            refetch();
        } catch (e) { setSwitchErr((e as Error).message || 'No se pudo cambiar'); }
        finally { setSwitching(false); }
    };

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
                        {data && data.state !== 'not_configured' && data.state !== 'disabled' && (
                            <p className="text-[11px] text-white/30 mt-0.5">
                                Verificado a las {formatChileTime(data.checked_at)}
                                {data.ms != null ? ` · ${data.ms} ms` : ''}
                                {data.active_shared_channel ? ` · número compartido: ${data.active_shared_channel}` : ''}
                            </p>
                        )}
                    </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                    {conn.data && (
                        <button type="button" onClick={toggle} disabled={switching}
                            title={isOn ? 'Desconectar Vinzer de EvoAPI (las claves se mantienen)' : 'Volver a conectar Vinzer con EvoAPI'}
                            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold disabled:opacity-50 ${confirming ? 'bg-rose-500 text-white'
                                : isOn ? 'bg-white/10 hover:bg-white/15 text-white/80' : 'bg-emerald-500 hover:bg-emerald-400 text-black'}`}>
                            {switching ? <Loader2 size={15} className="animate-spin" /> : <Power size={15} />}
                            {confirming ? 'Confirmar desconexión' : isOn ? 'Desactivar conexión' : 'Activar conexión'}
                        </button>
                    )}
                    {confirming && <button type="button" onClick={() => setConfirming(false)} className="text-xs text-white/40 hover:text-white/70">Cancelar</button>}
                    <EvoHelpButton open={helpOpen} onToggle={() => setHelpOpen(o => !o)} />
                    <button type="button" onClick={() => refetch()} disabled={isFetching}
                        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-white text-sm font-bold hover:opacity-90 disabled:opacity-50">
                        <Activity size={15} /> Verificar ahora
                    </button>
                </div>
            </div>
            {confirming && (
                <p className="mt-3 text-xs text-rose-200">
                    Al desactivar, Vinzer deja de llamar a EvoAPI: los avisos a familias vuelven a wa.me manual, no se ofrece Moon en el formulario,
                    no salen alertas a grupos ni se vigila el gateway. Las claves y la configuración de cada crematorio se mantienen.
                </p>
            )}
            {!isOn && conn.data?.enabled_at && (
                <p className="mt-3 text-xs text-amber-200">Desactivada desde el {new Date(conn.data.enabled_at).toLocaleString('es-CL')}. Pulsa «Activar conexión» para volver a usar EvoAPI.</p>
            )}
            {switchErr && <p className="mt-3 text-xs text-rose-300">{switchErr}</p>}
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
