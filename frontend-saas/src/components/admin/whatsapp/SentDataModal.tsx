"use client";

/**
 * «Ver lo que enviamos a EvoAPI» (SuperAdmin, pestaña WhatsApp del crematorio): los cuerpos
 * tal como se envían hoy (cuenta, teléfono de atención, flujo operativo) y los últimos avisos.
 * Backend: GET /api/internal/creator/whatsapp/tenants/{slug}/sent-data (sin claves).
 */
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy, Loader2, X } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatChileDate, formatChileTime } from '@/lib/dates';

interface SentRequest {
    title: string; method: string; path: string; when: string;
    synced_at?: string | null; pending?: boolean; error?: string | null;
    body: unknown;
}
interface SentMessage {
    id: number; kind: string; cremation_id: number; to?: string | null; created_at: string;
    delivery_status?: string | null; error?: string | null; provider_message_id?: string | null;
    channel_used?: string | null; text?: string | null;
}
interface SentData { account_code: string | null; requests: SentRequest[]; messages: SentMessage[] }

const at = (d?: string | null) => (d ? `${formatChileDate(d)} ${formatChileTime(d)}` : null);

export function JsonBlock({ value }: { value: unknown }) {
    const [copied, setCopied] = useState(false);
    const text = JSON.stringify(value, null, 2);
    const copy = () => {
        navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };
    return (
        <div className="relative">
            <button type="button" onClick={copy} title="Copiar JSON"
                className="absolute top-2 right-2 p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/50">
                {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
            </button>
            <pre className="text-[11px] leading-relaxed font-mono bg-black/40 border border-white/10 rounded-xl p-3 pr-10 overflow-x-auto max-h-72 text-emerald-100/90">{text}</pre>
        </div>
    );
}

const TABS: { key: 'config' | 'messages'; label: string }[] = [
    { key: 'config', label: 'Cuenta y flujo' },
    { key: 'messages', label: 'Avisos enviados' },
];

export default function SentDataModal({ slug, onClose }: { slug: string; onClose: () => void }) {
    const { data, isLoading, error } = useQuery<SentData>({
        queryKey: ['creator-whatsapp-sent', slug],
        queryFn: () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/sent-data`),
        staleTime: 0,
    });
    const [tab, setTab] = useState<'config' | 'messages'>('config');

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={onClose}>
            <div role="dialog" aria-modal="true" onClick={e => e.stopPropagation()}
                className="bg-[#112240] text-white w-full max-w-3xl max-h-[90vh] flex flex-col rounded-3xl border border-white/10 shadow-2xl overflow-hidden">
                <div className="flex items-start justify-between gap-4 p-5 border-b border-white/10">
                    <div>
                        <h3 className="text-lg font-black">Lo que enviamos a EvoAPI</h3>
                        <p className="text-xs text-white/40 mt-0.5">
                            Datos tal como se envían hoy{data?.account_code ? ` · cuenta ${data.account_code}` : ' · aún sin cuenta'}. Nunca incluye las claves.
                        </p>
                    </div>
                    <button onClick={onClose} className="p-1.5 rounded-full hover:bg-white/10 text-white/60" aria-label="Cerrar"><X size={18} /></button>
                </div>
                <div className="flex gap-1 px-5 pt-3">
                    {TABS.map(x => (
                        <button key={x.key} onClick={() => setTab(x.key)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${tab === x.key ? 'bg-emerald-500/15 text-emerald-300' : 'text-white/40 hover:text-white/70'}`}>
                            {x.label}{x.key === 'messages' && data ? ` (${data.messages.length})` : ''}
                        </button>
                    ))}
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5 [scrollbar-width:thin]">
                    {isLoading && <div className="py-10 text-center text-white/40"><Loader2 className="inline animate-spin" /></div>}
                    {error && <p className="text-sm text-rose-300">{(error as Error).message || 'No se pudo cargar'}</p>}
                    {data && tab === 'config' && data.requests.map(r => (
                        <section key={r.title} className="space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                                <h4 className="font-bold text-sm">{r.title}</h4>
                                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white/5 text-white/60">{r.method} {r.path}</span>
                                {r.pending && <span className="text-[10px] font-bold text-amber-300">pendiente de enviar</span>}
                                {r.error && <span className="text-[10px] font-bold text-rose-300" title={r.error}>último envío falló</span>}
                            </div>
                            <p className="text-[11px] text-white/40">
                                {r.when}{at(r.synced_at) ? ` · último envío: ${at(r.synced_at)}` : ''}
                            </p>
                            <JsonBlock value={r.body} />
                        </section>
                    ))}
                    {data && tab === 'messages' && (data.messages.length === 0
                        ? <p className="text-sm text-white/40">Aún no hay avisos por WhatsApp automático.</p>
                        : (
                            <div className="space-y-3">
                                <p className="text-[11px] text-white/40">
                                    Últimos 10 avisos (POST /v1/messages). En PRO el texto lo arma EvoAPI con la plantilla; aquí se ve el estado que informó.
                                </p>
                                {data.messages.map(m => (
                                    <div key={m.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3 text-xs space-y-1">
                                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-white/60">
                                            <span className="font-bold text-white">#{m.id} · {m.kind === 'finish' ? 'Cierre' : 'Etapa'}</span>
                                            <span>OC {m.cremation_id}</span>
                                            {m.to && <span className="font-mono">+{m.to}</span>}
                                            <span>{at(m.created_at)}</span>
                                            <span className={m.delivery_status === 'failed' ? 'text-rose-300' : 'text-emerald-300'}>{m.delivery_status || '—'}</span>
                                            {m.channel_used && <span>{m.channel_used}</span>}
                                        </div>
                                        {m.provider_message_id && <div className="font-mono text-white/40">{m.provider_message_id}</div>}
                                        {m.text && <p className="text-white/70 whitespace-pre-wrap">{m.text}</p>}
                                        {m.error && <p className="text-rose-300 break-words">{m.error}</p>}
                                    </div>
                                ))}
                            </div>
                        ))}
                </div>
            </div>
        </div>
    );
}
