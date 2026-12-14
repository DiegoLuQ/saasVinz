"use client";

/**
 * Configuración → WhatsApp automático → «Alertas PUSH a grupos»: catálogo de eventos que
 * Vinzer empuja a EvoAPI (`POST /v1/broadcast/publish`) para publicarlos en el grupo de
 * WhatsApp del equipo de cada crematorio PRO o ULTRA. Por evento: cuándo se dispara, llave de
 * idempotencia, encendido global y el JSON exacto (para enviárselo a EvoAPI).
 * Cada crematorio elige su grupo y sus eventos en su ficha → WhatsApp.
 * Backend: app/services/whatsapp_group_alerts.py.
 */
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, Copy, Loader2, Send } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import type { PushEventsCatalog as Catalog } from '@/lib/admin/whatsappEvo';
import EvoAccordion from './EvoAccordion';

const KEY = ['creator-whatsapp-push-events'];

function CopyButton({ text }: { text: string }) {
    const [done, setDone] = useState(false);
    const copy = async () => {
        try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }
        catch { /* sin portapapeles */ }
    };
    return (
        <button type="button" onClick={copy} className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 flex items-center gap-1.5">
            {done ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />} {done ? 'Copiado' : 'Copiar JSON'}
        </button>
    );
}

export default function PushEventsCatalog() {
    const qc = useQueryClient();
    const { data, isLoading } = useQuery<Catalog>({
        queryKey: KEY,
        queryFn: () => apiRequest('/api/internal/creator/whatsapp/push-events'),
    });
    const [open, setOpen] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);

    const toggle = async (key: string, enabled: boolean) => {
        setBusy(key); setErr(null);
        try {
            qc.setQueryData(KEY, await apiRequest(`/api/internal/creator/whatsapp/push-events/${key}`, { method: 'PUT', body: { enabled } }));
        } catch (e) { setErr((e instanceof Error && e.message) || 'No se pudo guardar'); }
        finally { setBusy(null); }
    };

    const saveTestMode = async (send_in_test_mode: boolean) => {
        setBusy('test_mode'); setErr(null);
        try {
            qc.setQueryData(KEY, await apiRequest('/api/internal/creator/whatsapp/push-settings', { method: 'PUT', body: { send_in_test_mode } }));
            // La tarjeta de cada crematorio recalcula «test_mode»
            qc.invalidateQueries({ queryKey: ['creator-whatsapp-tenant'] });
        } catch (e) { setErr((e instanceof Error && e.message) || 'No se pudo guardar'); }
        finally { setBusy(null); }
    };

    const active = data?.events.filter(e => e.status === 'active').length ?? 0;
    const on = data?.events.filter(e => e.status === 'active' && e.enabled).length ?? 0;

    return (
        <EvoAccordion id="push" help="push" icon={<Send size={18} />} title="Alertas PUSH a grupos (PRO y ULTRA)"
            subtitle={data ? `${data.events.length} eventos · ${on} de ${active} activos enviándose` : 'Eventos que Vinzer envía a EvoAPI'}>
            {isLoading || !data ? (
                <div className="flex items-center gap-2 text-white/50 text-sm"><Loader2 size={14} className="animate-spin" /> Cargando…</div>
            ) : (
                <div className="space-y-4">
                    <div className="rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-xs space-y-1">
                        <div><span className="text-white/40">Endpoint de EvoAPI:</span> <span className="font-mono font-bold">{data.method} {data.endpoint}</span></div>
                        <div className="text-white/40">Cabeceras: <span className="font-mono text-white/70">{data.headers.join(' · ')}</span></div>
                        <div className="text-white/40">
                            Publica el bot administrador del grupo en EvoAPI (grupos asignados a cada crematorio PRO o ULTRA). El grupo y los eventos de cada crematorio se eligen en su ficha → WhatsApp.
                            Apagar un evento aquí lo detiene en toda la plataforma.
                        </div>
                    </div>

                    <label className="flex items-start gap-3 rounded-xl border border-white/10 px-4 py-3 cursor-pointer">
                        {busy === 'test_mode' ? <Loader2 size={16} className="animate-spin mt-0.5" /> : (
                            <input type="checkbox" className="w-4 h-4 mt-0.5 accent-emerald-500" disabled={!!busy}
                                checked={data.send_in_test_mode} onChange={ev => saveTestMode(ev.target.checked)} />
                        )}
                        <span className="text-sm">
                            Enviar las alertas a grupos también en «Modo de envío: Prueba»
                            <span className="block text-xs text-white/40 mt-0.5">
                                El grupo es interno del equipo del crematorio. Las familias siguen limitadas a los números de prueba.
                                {data.delivery_mode === 'test'
                                    ? (data.send_in_test_mode ? ' Hoy: modo Prueba, las alertas salen.' : ' Hoy: modo Prueba, las alertas automáticas NO salen (solo «Probar»).')
                                    : ' Hoy: modo Producción, las alertas salen igual.'}
                            </span>
                        </span>
                    </label>

                    <div className="divide-y divide-white/5 rounded-xl border border-white/10">
                        {data.events.map(e => {
                            const json = JSON.stringify(e.example, null, 2);
                            const expanded = open === e.key;
                            return (
                                <div key={e.key} className="px-4 py-3">
                                    <div className="flex flex-wrap items-start gap-3">
                                        <div className="flex-1 min-w-[220px]">
                                            <div className="flex items-center gap-2 font-bold text-sm">
                                                {e.name}
                                                {e.status === 'soon'
                                                    ? <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full text-amber-300 bg-amber-500/10">Próximamente</span>
                                                    : <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full text-emerald-400 bg-emerald-500/10">Activo</span>}
                                                {e.mode === 'pull' && <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full text-sky-300 bg-sky-500/10" title="EvoAPI consulta a Vinzer en sus horarios y publica">Consulta de EvoAPI</span>}
                                            </div>
                                            <p className="text-xs text-white/50 mt-0.5">{e.description}</p>
                                            <p className="text-[11px] text-white/30 mt-1">
                                                Se dispara: {e.trigger} · Llave: <span className="font-mono">{e.idempotency}</span> · Evento: <span className="font-mono">{e.key}</span>
                                            </p>
                                            {e.mode === 'pull' && e.endpoint && (
                                                <p className="text-[11px] text-sky-300/80 mt-1">
                                                    EvoAPI llama <span className="font-mono">{e.endpoint}</span> firmado con el secreto del webhook; el JSON es la respuesta de Vinzer.
                                                </p>
                                            )}
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <label className={`flex items-center gap-2 text-xs ${e.status === 'soon' ? 'opacity-40' : 'cursor-pointer'}`}
                                                title={e.status === 'soon' ? 'Se podrá encender cuando Vinzer lo envíe' : 'Encendido en toda la plataforma'}>
                                                {busy === e.key ? <Loader2 size={14} className="animate-spin" /> : (
                                                    <input type="checkbox" className="w-4 h-4 accent-emerald-500" disabled={e.status === 'soon' || !!busy}
                                                        checked={e.status === 'active' && e.enabled} onChange={ev => toggle(e.key, ev.target.checked)} />
                                                )}
                                                Encendido
                                            </label>
                                            <button type="button" onClick={() => setOpen(expanded ? null : e.key)}
                                                className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-white/10 hover:bg-white/5 flex items-center gap-1">
                                                JSON <ChevronDown size={12} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
                                            </button>
                                        </div>
                                    </div>
                                    {expanded && (
                                        <div className="mt-3 space-y-2">
                                            <div className="flex justify-end"><CopyButton text={json} /></div>
                                            <pre className="text-[11px] leading-relaxed font-mono bg-[#0a192f] border border-white/10 rounded-xl p-3 overflow-x-auto text-white/80">{json}</pre>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                    {err && <p className="text-sm text-rose-400">{err}</p>}
                </div>
            )}
        </EvoAccordion>
    );
}
