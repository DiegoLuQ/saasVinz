"use client";

/**
 * KPIs del catálogo → «WhatsApp con Moon»: a cuántas familias se les ofreció Moon al terminar
 * el formulario, cuántas activaron los avisos y cómo le va a cada crematorio. Clic en una fila
 * = detalle del crematorio. API GET /api/internal/creator/catalog-funnel/whatsapp
 * (services/whatsapp_families.py → admin_summary).
 */
import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownUp, Loader2, MessageCircle } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { minutesText, pct, type MoonFunnel } from '@/lib/whatsappFamilies';

interface TenantRow extends MoonFunnel {
    tenant_id: number;
    name: string;
    slug: string;
    whatsapp_active: boolean;
    has_feature: boolean;
    not_offered_orders: number;
}
interface Summary {
    period: { from: string; to: string };
    totals: MoonFunnel & { tenants: number; not_offered_orders: number };
    tenants: TenantRow[];
    without_whatsapp: { tenant_id: number; name: string; slug: string; reason: 'no_account' | 'inactive' }[];
}

/** Bajo este % de activación el crematorio se marca para revisar. */
const LOW_PCT = 30;
const card = 'bg-[#0b1120] border border-white/10 rounded-2xl';
type SortKey = 'offered' | 'activation_pct' | 'decline_pct' | 'read_pct';

function Tile({ label, value, sub, cls = 'text-white' }: { label: string; value: React.ReactNode; sub?: React.ReactNode; cls?: string }) {
    return (
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-white/50">{label}</p>
            <p className={`text-2xl font-black mt-1.5 tabular-nums ${cls}`}>{value}</p>
            {sub && <p className="text-[11px] text-white/45 mt-1">{sub}</p>}
        </div>
    );
}

function Th({ k, sort, onSort, children }: { k: SortKey; sort: SortKey; onSort: (k: SortKey) => void; children: React.ReactNode }) {
    return (
        <th className="px-3 py-2.5 text-right">
            <button type="button" onClick={() => onSort(k)} className={`inline-flex items-center gap-1 ${sort === k ? 'text-emerald-300' : ''}`}>
                {children} <ArrowDownUp size={11} />
            </button>
        </th>
    );
}

export default function WhatsappMoonSummary({ dateFrom, dateTo }: { dateFrom: string; dateTo: string }) {
    const router = useRouter();
    const [sort, setSort] = useState<SortKey>('offered');
    const params = new URLSearchParams({ ...(dateFrom ? { date_from: dateFrom } : {}), ...(dateTo ? { date_to: dateTo } : {}) });
    const { data, isLoading, error } = useQuery<Summary>({
        queryKey: ['admin', 'catalog-funnel', 'whatsapp', dateFrom, dateTo],
        queryFn: () => apiRequest(`/api/internal/creator/catalog-funnel/whatsapp?${params}`),
    });

    const rows = useMemo(() => {
        const list = [...(data?.tenants || [])];
        list.sort((a, b) => ((b[sort] ?? -1) as number) - ((a[sort] ?? -1) as number));
        return list;
    }, [data, sort]);

    const t = data?.totals;
    const good = rows.filter(r => r.offered >= 5 && (r.activation_pct ?? 0) >= 50).length;
    const low = rows.filter(r => r.offered >= 5 && (r.activation_pct ?? 0) < LOW_PCT).length;

    return (
        <div className={`${card} overflow-hidden shadow-xl`}>
            <div className="p-5 border-b border-white/10 bg-gradient-to-r from-emerald-500/[0.06] to-transparent">
                <h2 className="text-white font-bold text-base flex items-center gap-2.5">
                    <span className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300"><MessageCircle size={16} /></span>
                    WhatsApp con Moon
                </h2>
                <p className="text-xs text-white/45 mt-1">
                    Familias a las que se les ofreció Moon al terminar el formulario (por fecha del registro) y cuántas activaron los avisos.
                    Los clics del QR y del correo se cuentan desde que se publicó esta medición.
                </p>
            </div>

            {isLoading && <div className="p-5 flex items-center gap-2 text-white/50"><Loader2 size={15} className="animate-spin" /> Cargando…</div>}
            {error && <div className="p-5 text-sm text-rose-300">{(error as Error).message || 'No se pudo cargar'}</div>}

            {data && t && (
                <div className="p-5 space-y-5">
                    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                        <Tile label="Activación" value={pct(t.activation_pct)} cls="text-emerald-300"
                            sub={`${t.activated} de ${t.offered} familias · ${t.tenants} crematorios`} />
                        <Tile label="No, gracias" value={pct(t.decline_pct)} sub={`${t.declined} familias`} />
                        <Tile label="Abrieron sin enviar" value={t.clicked_not_sent} sub="Tocaron Activar y no mandaron el mensaje" />
                        <Tile label="Leen los avisos" value={pct(t.read_pct)} sub={`${t.read} de ${t.received} que recibieron · bajas ${t.opted_out}`} />
                        <Tile label="Tiempo típico" value={minutesText(t.median_minutes_to_activate)}
                            sub={<>Origen: pantalla {t.activation_sources.screen} · QR {t.activation_sources.qr} · correo {t.activation_sources.email} · sin clic {t.activation_sources.none}</>} />
                    </div>

                    <div className="flex flex-wrap gap-2 text-xs">
                        <span className="px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-300 font-bold">{good} con ≥ 50 % de activación</span>
                        <span className="px-2.5 py-1 rounded-full bg-rose-500/10 text-rose-300 font-bold">{low} bajo {LOW_PCT} %</span>
                        {t.not_offered_orders > 0 && (
                            <span className="px-2.5 py-1 rounded-full bg-white/5 text-white/60">{t.not_offered_orders} órdenes sin oferta de Moon (creadas en el panel)</span>
                        )}
                        <span className="text-white/35 self-center">Se marca con 5 o más familias ofrecidas.</span>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-white/10">
                        <table className="w-full text-sm">
                            <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-white/50">
                                <tr>
                                    <th className="px-3 py-2.5 text-left">Crematorio</th>
                                    <Th k="offered" sort={sort} onSort={setSort}>Ofrecidos</Th>
                                    <th className="px-3 py-2.5 text-right">Activaron</th>
                                    <Th k="activation_pct" sort={sort} onSort={setSort}>% activación</Th>
                                    <Th k="decline_pct" sort={sort} onSort={setSort}>No, gracias</Th>
                                    <th className="px-3 py-2.5 text-right">Sin enviar</th>
                                    <Th k="read_pct" sort={sort} onSort={setSort}>% leen</Th>
                                    <th className="px-3 py-2.5 text-right">Bajas</th>
                                    <th className="px-3 py-2.5 text-right">Sin oferta</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map(r => {
                                    const flag = r.offered >= 5 && (r.activation_pct ?? 0) < LOW_PCT;
                                    return (
                                        <tr key={r.tenant_id}
                                            onClick={() => router.push(`/dashboard/catalogos/${r.tenant_id}?${params}#whatsapp`)}
                                            className="border-t border-white/5 hover:bg-white/[0.04] cursor-pointer">
                                            <td className="px-3 py-3">
                                                <div className="font-semibold text-white">{r.name}</div>
                                                <div className="text-[10px] text-white/40">
                                                    {r.whatsapp_active ? 'WhatsApp automático activo' : 'WhatsApp automático inactivo'}
                                                    {!r.has_feature && ' · sin la sección en su plan'}
                                                </div>
                                            </td>
                                            <td className="px-3 py-3 text-right tabular-nums text-white">{r.offered}</td>
                                            <td className="px-3 py-3 text-right tabular-nums text-white/80">{r.activated}</td>
                                            <td className={`px-3 py-3 text-right tabular-nums font-bold ${flag ? 'text-rose-300' : 'text-emerald-300'}`}>{pct(r.activation_pct)}</td>
                                            <td className="px-3 py-3 text-right tabular-nums text-white/70">{pct(r.decline_pct)}</td>
                                            <td className="px-3 py-3 text-right tabular-nums text-amber-300/90">{r.clicked_not_sent}</td>
                                            <td className="px-3 py-3 text-right tabular-nums text-white/70">{pct(r.read_pct)}</td>
                                            <td className="px-3 py-3 text-right tabular-nums text-white/70">{r.opted_out}</td>
                                            <td className="px-3 py-3 text-right tabular-nums text-white/50">{r.not_offered_orders}</td>
                                        </tr>
                                    );
                                })}
                                {rows.length === 0 && (
                                    <tr><td colSpan={9} className="px-3 py-8 text-center text-white/40">Ningún crematorio ofreció Moon en el período.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>

                    {data.without_whatsapp.length > 0 && (
                        <p className="text-xs text-white/45">
                            <b className="text-white/70">Sin WhatsApp automático</b> (su plan lo incluye, no se cuentan como 0 %):{' '}
                            {data.without_whatsapp.map(w => `${w.name}${w.reason === 'no_account' ? ' (sin cuenta)' : ' (inactivo)'}`).join(' · ')}
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}
