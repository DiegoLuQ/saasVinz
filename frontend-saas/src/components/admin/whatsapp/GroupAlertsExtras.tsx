"use client";

/**
 * Piezas de «Alertas al grupo del equipo» (GroupAlertsCard): semáforo de conexión con el grupo,
 * vista previa del JSON que Vinzer enviaría a EvoAPI y el historial de envíos.
 * Backend: app/services/whatsapp_group_alerts.py (route_health, preview, history).
 */
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Loader2, X } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatChileDate, formatChileTime } from '@/lib/dates';
import {
    GROUP_BLOCK_LABEL, GROUP_DELIVERY_LABEL, GROUP_HEALTH_LABEL,
    type GroupAlertLast, type GroupHealth, type GroupPreview,
} from '@/lib/admin/whatsappEvo';
import { JsonBlock } from './SentDataModal';

const at = (d?: string | null) => (d ? `${formatChileDate(d)} ${formatChileTime(d)}` : '');

const DOT: Record<GroupHealth['state'], string> = {
    ok: 'bg-emerald-400', warn: 'bg-amber-400', bad: 'bg-rose-500', unknown: 'bg-white/30', none: 'bg-white/15',
};

export function HealthBadge({ health }: { health: GroupHealth | undefined }) {
    if (!health || health.state === 'none') return null;
    const text = health.state === 'ok' ? 'Conectado al grupo' : (GROUP_HEALTH_LABEL[health.reason || ''] || health.reason);
    const tone = { ok: 'text-emerald-300', warn: 'text-amber-200', bad: 'text-rose-300', unknown: 'text-white/40', none: '' }[health.state];
    return (
        <span className={`flex items-center gap-1.5 text-[11px] ${tone}`} title={health.error || undefined}>
            <span className={`w-2 h-2 rounded-full shrink-0 ${DOT[health.state]}`} />
            {text}{health.error && health.state !== 'ok' ? ` (${health.error})` : ''}
        </span>
    );
}

export function PreviewModal({ slug, event, onClose }: { slug: string; event: string; onClose: () => void }) {
    const { data, isLoading, error } = useQuery<GroupPreview>({
        queryKey: ['creator-whatsapp-group-preview', slug, event],
        queryFn: () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/group-alerts/preview?event=${encodeURIComponent(event)}`),
        staleTime: 0,
    });
    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={onClose}>
            <div role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}
                className="bg-[#112240] text-white w-full max-w-2xl max-h-[90vh] flex flex-col rounded-3xl border border-white/10 shadow-2xl overflow-hidden">
                <div className="flex items-start justify-between gap-4 p-5 border-b border-white/10">
                    <div>
                        <h3 className="text-lg font-black">Vista previa{data ? `: ${data.name}` : ''}</h3>
                        <p className="text-xs text-white/40 mt-0.5">
                            Lo que Vinzer enviaría a EvoAPI. No publica nada ni muestra las claves.
                        </p>
                    </div>
                    <button onClick={onClose} className="p-1.5 rounded-full hover:bg-white/10 text-white/60" aria-label="Cerrar"><X size={18} /></button>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 [scrollbar-width:thin]">
                    {isLoading && <div className="py-10 text-center text-white/40"><Loader2 className="inline animate-spin" /></div>}
                    {error && <p className="text-sm text-rose-300">{(error as Error).message || 'No se pudo cargar'}</p>}
                    {data && (
                        <>
                            <p className="text-xs text-white/60">
                                {data.source === 'latest'
                                    ? <>Con los datos del último formulario recibido{data.ref?.code ? ` (${data.ref.code})` : ''}{data.ref?.at ? `, ${at(data.ref.at)}` : ''}.</>
                                    : data.status === 'soon'
                                        ? 'Datos de ejemplo: Vinzer aún no dispara este evento.'
                                        : 'Datos de ejemplo: este crematorio aún no recibe formularios.'}
                            </p>
                            <p className={`text-xs ${data.blocked ? 'text-amber-200' : 'text-emerald-300'}`}>
                                {data.blocked ? `Hoy no saldría solo: ${GROUP_BLOCK_LABEL[data.blocked]}` : 'Saldría automáticamente al ocurrir el evento.'}
                            </p>
                            <div className="text-[11px] font-mono text-white/50 space-y-0.5">
                                <p className="text-white/80">{data.method} {data.endpoint}</p>
                                {data.headers.map(h => <p key={h}>{h}</p>)}
                            </div>
                            <JsonBlock value={data.payload} />
                            <p className="text-[11px] text-white/35">
                                La tarjeta PNG la dibuja EvoAPI con <code>json_payload</code>: título, subtítulo y cada campo como una fila.
                            </p>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

export function HistoryList({ history, names }: { history: GroupAlertLast[]; names: Record<string, string> }) {
    const [open, setOpen] = useState(false);
    if (!history.length) return null;
    return (
        <div className="rounded-xl border border-white/10">
            <button type="button" onClick={() => setOpen(!open)}
                className="w-full px-4 py-2.5 flex items-center justify-between text-xs uppercase font-bold text-white/40 hover:text-white/60">
                Historial de envíos ({history.length})
                <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <div className="divide-y divide-white/5 border-t border-white/10">
                    {history.map((h, i) => {
                        const delivery = h.delivery || (h.ok ? 'accepted' : 'failed');
                        return (
                            <div key={`${h.at}-${i}`} className="px-4 py-2 text-xs flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                <span className="text-white/50 w-32 shrink-0">{at(h.at)}</span>
                                <span className="font-bold">{names[h.event] || h.event}{h.test ? ' · prueba' : ''}</span>
                                {h.group && <span className="font-mono text-white/35">{h.group}</span>}
                                <span className={delivery === 'failed' ? 'text-rose-300' : delivery === 'accepted' ? 'text-white/60' : 'text-emerald-300'}>
                                    {GROUP_DELIVERY_LABEL[delivery]}{delivery === 'failed' && h.error ? `: ${h.error}` : ''}
                                </span>
                                {h.attempts && h.attempts > 1 ? <span className="text-white/35">{h.attempts} intentos</span> : null}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
