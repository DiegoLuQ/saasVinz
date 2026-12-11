"use client";

/**
 * Piezas de «Alertas al grupo del equipo» (GroupAlertsCard): semáforo de conexión con el grupo,
 * vista previa del JSON que Vinzer enviaría a EvoAPI y el historial de envíos.
 * Backend: app/services/whatsapp_group_alerts.py (route_health, preview, history).
 */
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, Loader2, RefreshCw, X } from 'lucide-react';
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

type Member = {
    phone: string | null; role: 'superadmin' | 'admin' | 'member'; name: string;
    tenant: { account_code?: string; external_ref?: string; tenant_name?: string } | null;
    is_chip: boolean; is_official: boolean; is_this_tenant: boolean;
};
type Members = {
    subject: string; count: number; announce_only: boolean; participants: Member[]; can_publish: boolean; managed: boolean;
    chip: { phone: string | null; in_group: boolean; role: string | null };
    official: { phone: string | null; in_group: boolean; role: string | null };
};

const ROLE_LABEL: Record<string, string> = { superadmin: 'Creador del grupo', admin: 'Admin', member: 'Miembro' };
const fmt = (p?: string | null) => (p ? `+${p.replace(/^(56)(9)(\d{4})(\d{4})$/, '$1 $2 $3 $4')}` : '—');

/** Miembros en vivo de un grupo (EvoAPI GET /v1/broadcast/groups/{code}/participants), con el
 *  chip que publica las alertas y el teléfono oficial del crematorio marcados. */
export function GroupMembers({ slug, group }: { slug: string; group: string }) {
    const q = useQuery<Members>({
        queryKey: ['creator-whatsapp-group-members', slug, group],
        queryFn: () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/groups/members?group=${encodeURIComponent(group)}`),
        retry: false,
        staleTime: 30_000,
    });
    if (q.isLoading) return <p className="mt-2 text-white/40 flex items-center gap-2"><Loader2 size={12} className="animate-spin" /> Consultando miembros…</p>;
    if (q.isError || !q.data) return <p className="mt-2 text-rose-300">No se pudo leer los miembros ({(q.error as Error)?.message || 'EvoAPI no respondió'}).</p>;
    const d = q.data;
    return (
        <div className="mt-2 rounded-lg border border-white/10 bg-black/20 p-3 space-y-2">
            <div className="flex flex-wrap gap-x-4 gap-y-1">
                {d.managed ? (
                    <span className="text-emerald-300">Publica el bot administrador de EvoAPI</span>
                ) : d.chip.phone ? (
                    <span className={d.chip.in_group ? 'text-emerald-300' : 'text-rose-300'}>
                        Chip que envía ({fmt(d.chip.phone)}): {d.chip.in_group ? `en el grupo · ${ROLE_LABEL[d.chip.role || 'member']}` : 'NO está en el grupo'}
                    </span>
                ) : null}
                <span className={d.official.in_group ? 'text-sky-300' : 'text-white/40'}>
                    Teléfono oficial ({fmt(d.official.phone)}): {d.official.in_group ? `en el grupo · ${ROLE_LABEL[d.official.role || 'member']}` : 'no está'}
                </span>
                <button type="button" onClick={() => q.refetch()} className="text-white/50 hover:text-white flex items-center gap-1">
                    <RefreshCw size={11} className={q.isFetching ? 'animate-spin' : ''} /> Actualizar
                </button>
            </div>
            {!d.can_publish && (
                <p className="text-amber-200 flex gap-1.5"><AlertTriangle size={12} className="shrink-0 mt-0.5" />
                    {!d.chip.in_group
                        ? 'Las alertas no se pueden publicar: agrega el número del chip al grupo en WhatsApp.'
                        : 'El grupo es «Solo anuncios» y el chip no es administrador: hazlo admin en WhatsApp.'}
                </p>
            )}
            <div className="max-h-56 overflow-y-auto divide-y divide-white/5">
                {d.participants.map((p, i) => (
                    <div key={`${p.phone}-${i}`} className="py-1.5 flex flex-wrap items-center gap-2">
                        <span className="font-mono">{fmt(p.phone)}</span>
                        {p.name && <span className="text-white/60">{p.name}</span>}
                        <span className="text-white/40">{ROLE_LABEL[p.role]}</span>
                        {p.is_chip && <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">Chip que envía</span>}
                        {p.is_official && <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">Teléfono oficial</span>}
                        {p.tenant && !p.is_this_tenant && (
                            <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">Crematorio: {p.tenant.tenant_name || p.tenant.external_ref}</span>
                        )}
                    </div>
                ))}
            </div>
            <p className="text-white/30">{d.count} participantes · datos en vivo de EvoAPI.</p>
        </div>
    );
}
