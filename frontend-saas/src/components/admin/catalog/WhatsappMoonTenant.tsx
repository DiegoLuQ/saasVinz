"use client";

/**
 * Detalle de un crematorio en KPIs del catálogo → «WhatsApp con Moon»: embudo, serie,
 * origen de la activación, estado del canal y las últimas 10 familias que activaron y que no.
 * API GET /api/internal/creator/catalog-funnel/tenant/{id}/whatsapp (services/whatsapp_families.py).
 */
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, MessageCircle } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatPhone } from '@/lib/admin/whatsappEvo';
import {
    minutesText, pct, SOURCE_LABEL, STATE_LABEL,
    type ActivationSource, type MoonFamilyRow, type MoonTenantReport,
} from '@/lib/whatsappFamilies';

interface Detail extends MoonTenantReport {
    recent_activated: MoonFamilyRow[];
    recent_not_activated: MoonFamilyRow[];
    channel: { mode: string | null; status: string | null; chip: string | null };
}

const card = 'bg-[#0b1120] border border-white/10 rounded-2xl';

function fmt(iso: string | null) {
    return iso ? new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
}

function Bar({ label, value, base }: { label: string; value: number; base: number }) {
    const w = base ? Math.max(2, Math.round((value * 100) / base)) : 0;
    return (
        <div>
            <div className="flex justify-between text-xs text-white/70"><span>{label}</span><span className="tabular-nums"><b className="text-white">{value}</b>{base ? ` · ${Math.round((value * 100) / base)} %` : ''}</span></div>
            <div className="mt-1 h-2 rounded-full bg-white/5 overflow-hidden"><div className="h-full bg-emerald-500 rounded-full" style={{ width: `${w}%` }} /></div>
        </div>
    );
}

export default function WhatsappMoonTenant({ tenantId, dateFrom, dateTo }: { tenantId: string; dateFrom: string; dateTo: string }) {
    const [list, setList] = useState<'activated' | 'not'>('not');
    const params = new URLSearchParams({ ...(dateFrom ? { date_from: dateFrom } : {}), ...(dateTo ? { date_to: dateTo } : {}) });
    const { data, isLoading, error } = useQuery<Detail>({
        queryKey: ['admin', 'catalog-funnel', 'whatsapp', 'tenant', tenantId, dateFrom, dateTo],
        queryFn: () => apiRequest(`/api/internal/creator/catalog-funnel/tenant/${tenantId}/whatsapp?${params}`),
    });
    const f = data?.funnel;
    const max = Math.max(1, ...(data?.series || []).map(s => s.offered));
    const rows = list === 'activated' ? data?.recent_activated : data?.recent_not_activated;

    return (
        <div id="whatsapp" className={`${card} p-5 space-y-5 scroll-mt-24`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h2 className="text-white font-bold flex items-center gap-2"><MessageCircle size={15} className="text-emerald-400" /> WhatsApp con Moon</h2>
                    <p className="text-xs text-white/45 mt-1">Familias a las que se les ofreció Moon en el período y qué hicieron.</p>
                </div>
                {data && (
                    <div className="text-[11px] text-white/50 text-right">
                        <div>{data.whatsapp_active ? <span className="text-emerald-300 font-bold">Activo</span> : <span className="text-amber-300 font-bold">Inactivo</span>}
                            {data.channel.mode ? ` · ${data.channel.mode === 'dedicated_ultra' ? 'chip propio' : 'número compartido'}` : ''}</div>
                        {data.channel.chip && <div>Chip: {data.channel.chip}</div>}
                    </div>
                )}
            </div>

            {isLoading && <div className="flex items-center gap-2 text-white/50"><Loader2 size={15} className="animate-spin" /> Cargando…</div>}
            {error && <div className="text-sm text-rose-300">{(error as Error).message || 'No se pudo cargar'}</div>}

            {data && f && (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-sm">
                        {[
                            { l: 'Ofrecidos', v: f.offered },
                            { l: 'Activación', v: pct(f.activation_pct), c: 'text-emerald-300' },
                            { l: 'No, gracias', v: `${f.declined} · ${pct(f.decline_pct)}` },
                            { l: 'Leen los avisos', v: pct(f.read_pct) },
                            { l: 'Tiempo típico', v: minutesText(f.median_minutes_to_activate) },
                        ].map(x => (
                            <div key={x.l} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                                <div className="text-[11px] uppercase tracking-wider font-bold text-white/45">{x.l}</div>
                                <div className={`text-xl font-black mt-1 tabular-nums ${x.c || 'text-white'}`}>{x.v}</div>
                            </div>
                        ))}
                    </div>

                    <div className="grid lg:grid-cols-2 gap-5">
                        <div className="space-y-3">
                            <Bar label="Se les ofreció Moon" value={f.offered} base={f.offered} />
                            <Bar label="Tocaron «Activar los avisos»" value={f.clicked} base={f.offered} />
                            <Bar label="Activaron" value={f.activated} base={f.offered} />
                            <Bar label="Recibieron un aviso" value={f.received} base={f.offered} />
                            <Bar label="Leyeron un aviso" value={f.read} base={f.offered} />
                            <p className="text-[11px] text-white/40">
                                Abrieron sin enviar {f.clicked_not_sent} · pendientes {f.pending} · vencidos {f.expired} · bajas {f.opted_out}
                                {data.not_offered_orders > 0 && ` · ${data.not_offered_orders} órdenes sin oferta (creadas en el panel)`}
                            </p>
                        </div>
                        <div className="space-y-3">
                            <div className="text-xs text-white/60 font-bold">Por dónde activaron</div>
                            <div className="grid grid-cols-4 gap-2 text-center">
                                {(['screen', 'qr', 'email', 'none'] as ActivationSource[]).map(s => (
                                    <div key={s} className="rounded-lg bg-white/[0.04] py-2">
                                        <div className="text-lg font-black text-white tabular-nums">{f.activation_sources[s] || 0}</div>
                                        <div className="text-[10px] text-white/45">{SOURCE_LABEL[s]}</div>
                                    </div>
                                ))}
                            </div>
                            {data.series.length > 1 && (
                                <div>
                                    <div className="text-xs text-white/60 font-bold mb-1.5">{data.series[0]?.label_week ? 'Por semana' : 'Por día'} (gris = ofrecidos, verde = activaron)</div>
                                    <div className="flex items-end gap-[2px] h-20">
                                        {data.series.map(s => (
                                            <div key={s.date} className="flex-1 h-full flex flex-col justify-end" title={`${s.date}: ${s.offered} ofrecidos · ${s.activated} activaron`}>
                                                <div className="w-full rounded-t bg-white/10 relative" style={{ height: `${(s.offered / max) * 100}%` }}>
                                                    <div className="absolute bottom-0 inset-x-0 rounded-t bg-emerald-500" style={{ height: s.offered ? `${(s.activated / s.offered) * 100}%` : 0 }} />
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    <div>
                        <div className="flex gap-1.5 mb-2">
                            {([['not', 'Últimos que no activaron'], ['activated', 'Últimos que activaron']] as const).map(([k, l]) => (
                                <button key={k} type="button" onClick={() => setList(k)}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold ${list === k ? 'bg-white/15 text-white' : 'bg-white/5 text-white/50 hover:text-white'}`}>{l}</button>
                            ))}
                        </div>
                        <div className="overflow-x-auto rounded-xl border border-white/10">
                            <table className="w-full text-xs">
                                <thead className="bg-white/[0.03] text-[10px] uppercase tracking-wider text-white/45">
                                    <tr><th className="px-3 py-2 text-left">Mascota / familia</th><th className="px-3 py-2 text-left">Registro</th><th className="px-3 py-2 text-left">Estado</th><th className="px-3 py-2 text-left">Origen</th><th className="px-3 py-2 text-right">Avisos</th></tr>
                                </thead>
                                <tbody>
                                    {(rows || []).map(r => (
                                        <tr key={r.submission_id} className="border-t border-white/5">
                                            <td className="px-3 py-2"><div className="text-white font-semibold">{r.pet_name || '—'}</div><div className="text-white/40">{r.owner_name || '—'}{r.phone ? ` · ${formatPhone(r.phone)}` : ''}</div></td>
                                            <td className="px-3 py-2 text-white/60 whitespace-nowrap">{fmt(r.created_at)}</td>
                                            <td className="px-3 py-2 text-white/80 whitespace-nowrap">{STATE_LABEL[r.state]}{r.welcome_error ? <span className="text-amber-300"> · bienvenida no enviada</span> : null}</td>
                                            <td className="px-3 py-2 text-white/60">{r.source ? SOURCE_LABEL[r.source] : Object.keys(r.clicks).map(k => SOURCE_LABEL[k as ActivationSource]).join(', ') || '—'}</td>
                                            <td className="px-3 py-2 text-right text-white/60 tabular-nums">{r.notices.sent ? `${r.notices.sent} / ${r.notices.read} leídos` : '—'}</td>
                                        </tr>
                                    ))}
                                    {(rows || []).length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-white/40">Sin familias en este grupo.</td></tr>}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
