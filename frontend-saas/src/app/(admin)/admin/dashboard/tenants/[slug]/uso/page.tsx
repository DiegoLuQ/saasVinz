"use client";

import React from 'react';
import { useParams } from 'next/navigation';
import {
    Heart,
    Package,
    ShoppingBag,
    Users as UsersIcon,
    Wrench,
    AlertTriangle,
    CheckCircle2
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useTenantDetail } from '@/hooks/useTenantDetail';
import { apiRequest } from '@/lib/admin/api';
import MediaStorageSummary from '@/components/admin/media/MediaStorageSummary';

interface QuotaBarProps {
    label: string;
    used: number;
    limit: number | null;
    Icon: React.ElementType;
    accent: string;
}

/** Backend: GET /api/internal/creator/tenants/{slug}/orders-by-month (services/tenant_monthly_orders.py) */
interface MonthRow {
    month: string; label: string; current: boolean;
    orders: number; delivered: number; cancelled: number; open: number;
    plan: string; limit: number | null; pct: number | null; over: boolean;
}
interface MonthlyOrders {
    months: MonthRow[]; this_month: MonthRow | null;
    total: number; average: number; best: string | null; history_since: string | null;
}

function MonthlyOrdersTable({ data }: { data: MonthlyOrders }) {
    const max = Math.max(1, ...data.months.map(m => Math.max(m.orders, m.limit ?? 0)));
    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-3 px-5 py-4 border-b border-white/10">
                <div>
                    <h2 className="text-xs font-black uppercase tracking-widest text-white/40">Órdenes por mes</h2>
                    <p className="text-[11px] text-white/30 mt-1">
                        Órdenes creadas en cada mes (hora de Chile), como las cuenta el límite del plan: las canceladas también suman.
                    </p>
                </div>
                <div className="flex gap-5 text-right">
                    <div><div className="text-[10px] uppercase font-bold text-white/30">Total</div><div className="text-lg font-black text-white">{data.total.toLocaleString()}</div></div>
                    <div><div className="text-[10px] uppercase font-bold text-white/30">Promedio / mes</div><div className="text-lg font-black text-white">{data.average.toLocaleString()}</div></div>
                </div>
            </div>
            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="text-[10px] uppercase tracking-widest text-white/30 text-left">
                            <th className="px-5 py-2.5 font-bold">Mes</th>
                            <th className="px-3 py-2.5 font-bold">Plan</th>
                            <th className="px-3 py-2.5 font-bold min-w-[220px]">Órdenes / límite</th>
                            <th className="px-3 py-2.5 font-bold text-right">Entregadas</th>
                            <th className="px-3 py-2.5 font-bold text-right">En curso</th>
                            <th className="px-5 py-2.5 font-bold text-right">Canceladas</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                        {data.months.map(m => {
                            const color = m.over || (m.pct ?? 0) >= 100 ? 'bg-rose-500' : (m.pct ?? 0) >= 80 ? 'bg-amber-400' : 'bg-emerald-500';
                            return (
                                <tr key={m.month} className={m.current ? 'bg-primary/[0.06]' : ''}>
                                    <td className="px-5 py-3 whitespace-nowrap">
                                        <span className="font-bold text-white">{m.label}</span>
                                        {m.current && <span className="ml-2 text-[10px] uppercase font-bold text-primary">En curso</span>}
                                        {data.best === m.month && !m.current && <span className="ml-2 text-[10px] uppercase font-bold text-amber-300">Récord</span>}
                                    </td>
                                    <td className="px-3 py-3 text-white/60 whitespace-nowrap">{m.plan}</td>
                                    <td className="px-3 py-3">
                                        <div className="flex items-center gap-3">
                                            <div className="relative h-2 flex-1 bg-white/5 rounded-full overflow-hidden">
                                                <div className={`h-full ${m.limit ? color : 'bg-sky-400'}`} style={{ width: `${(m.orders / max) * 100}%` }} />
                                                {m.limit && <div className="absolute top-0 bottom-0 w-px bg-white/50" style={{ left: `${(m.limit / max) * 100}%` }} title={`Límite: ${m.limit}`} />}
                                            </div>
                                            <span className="w-24 shrink-0 text-right font-mono text-xs">
                                                <span className={m.over ? 'text-rose-300 font-bold' : 'text-white'}>{m.orders}</span>
                                                <span className="text-white/30"> / {m.limit ?? '∞'}</span>
                                            </span>
                                        </div>
                                        {m.over && <div className="text-[10px] text-rose-300 mt-1">Superó el límite en {m.orders - (m.limit ?? 0)}</div>}
                                    </td>
                                    <td className="px-3 py-3 text-right text-emerald-300/80 font-mono text-xs">{m.delivered}</td>
                                    <td className="px-3 py-3 text-right text-sky-300/80 font-mono text-xs">{m.open}</td>
                                    <td className="px-5 py-3 text-right text-rose-300/70 font-mono text-xs">{m.cancelled}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <p className="px-5 py-3 border-t border-white/10 text-[11px] text-white/30">
                El límite de cada mes es el del plan que tenía al cerrar ese mes
                {data.history_since ? ` (historial de cambios de plan desde ${new Date(data.history_since).toLocaleDateString('es-CL')}; antes se usa el plan actual).` : ' (sin cambios de plan registrados: se usa el plan actual).'}
            </p>
        </div>
    );
}

function QuotaBar({ label, used, limit, Icon, accent }: QuotaBarProps) {
    const isUnlimited = limit === null || limit === undefined || limit <= 0;
    const pct = isUnlimited ? 0 : Math.min((used / limit) * 100, 100);
    const danger = !isUnlimited && pct >= 90;
    const warning = !isUnlimited && pct >= 70 && pct < 90;
    const barColor = danger ? 'bg-rose-500' : warning ? 'bg-amber-400' : 'bg-emerald-500';

    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <div className={`p-2 bg-white/5 rounded-xl ${accent}`}>
                        <Icon size={18} />
                    </div>
                    <div>
                        <div className="text-[10px] uppercase tracking-widest font-bold text-white/30">{label}</div>
                        <div className="text-2xl font-black text-white leading-tight">
                            {used.toLocaleString()}
                            <span className="text-white/30 text-sm font-medium ml-1">
                                / {isUnlimited ? '∞' : limit.toLocaleString()}
                            </span>
                        </div>
                    </div>
                </div>
                {isUnlimited ? (
                    <span className="text-[10px] uppercase font-bold text-emerald-400 bg-emerald-500/10 px-2 py-1 rounded">Ilimitado</span>
                ) : danger ? (
                    <AlertTriangle size={18} className="text-rose-400" />
                ) : (
                    <CheckCircle2 size={18} className="text-emerald-400/60" />
                )}
            </div>

            {!isUnlimited && (
                <>
                    <div className="h-2 w-full bg-white/5 rounded-full overflow-hidden">
                        <div
                            className={`h-full ${barColor} transition-all duration-500`}
                            style={{ width: `${pct}%` }}
                        />
                    </div>
                    <div className="text-[10px] font-bold text-white/40">
                        {pct.toFixed(1)}% utilizado
                    </div>
                </>
            )}
        </div>
    );
}

interface BreakdownProps {
    label: string;
    items: { label: string; value: number; color: string }[];
}

function Breakdown({ label, items }: BreakdownProps) {
    const total = items.reduce((acc, it) => acc + it.value, 0);
    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl p-5 space-y-3">
            <div className="text-[10px] uppercase tracking-widest font-bold text-white/30">{label}</div>
            <div className="text-3xl font-black text-white">{total.toLocaleString()}</div>
            <div className="space-y-1.5">
                {items.map(it => {
                    const pct = total > 0 ? (it.value / total) * 100 : 0;
                    return (
                        <div key={it.label} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                                <span className="text-white/60 font-medium">{it.label}</span>
                                <span className="text-white/40 font-mono">{it.value} <span className="text-white/20">· {pct.toFixed(0)}%</span></span>
                            </div>
                            <div className="h-1 w-full bg-white/5 rounded-full overflow-hidden">
                                <div className={`h-full ${it.color}`} style={{ width: `${pct}%` }} />
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

export default function TenantUsoPage() {
    const params = useParams();
    const tenantSlug = params.slug as string;
    const { data, isLoading } = useTenantDetail(tenantSlug);
    const monthly = useQuery<MonthlyOrders>({
        queryKey: ['creator-tenant-orders-by-month', tenantSlug],
        queryFn: () => apiRequest(`/api/internal/creator/tenants/${tenantSlug}/orders-by-month?months=12`),
        enabled: !!tenantSlug,
    });
    const thisMonth = monthly.data?.this_month;

    if (isLoading) return <div className="text-white/40 text-sm">Cargando uso...</div>;

    const resources = data?.tenant?.resources;
    if (!resources) {
        return <div className="text-white/40 text-sm">No hay datos de uso disponibles para este tenant.</div>;
    }

    const planDetails = resources.plan_details || {};

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xs font-black uppercase tracking-widest text-white/40 mb-3">Cuotas del Plan</h2>
                {/* El límite de órdenes es MENSUAL: se compara con las del mes en curso, no con el total histórico.
                    Mascotas y clientes no tienen límite (decisión 2026-11-02). */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <QuotaBar
                        label={thisMonth ? `Órdenes de ${thisMonth.label.toLowerCase()}` : 'Órdenes del mes'}
                        used={thisMonth?.orders ?? 0}
                        limit={thisMonth ? thisMonth.limit : planDetails.max_orders}
                        Icon={ShoppingBag}
                        accent="text-amber-400"
                    />
                    <div className="bg-white/5 border border-white/10 rounded-2xl p-5 flex items-center gap-3">
                        <div className="p-2 bg-white/5 rounded-xl text-white/50"><ShoppingBag size={18} /></div>
                        <div>
                            <div className="text-[10px] uppercase tracking-widest font-bold text-white/30">Órdenes desde el inicio</div>
                            <div className="text-2xl font-black text-white leading-tight">{(resources.orders?.total || 0).toLocaleString()}</div>
                            <div className="text-[11px] text-white/30">Sin límite: el plan solo limita las órdenes de cada mes.</div>
                        </div>
                    </div>
                </div>
            </div>

            {monthly.data && monthly.data.months.length > 0 && <MonthlyOrdersTable data={monthly.data} />}
            {monthly.isError && <p className="text-xs text-rose-300">No se pudo cargar el historial de órdenes por mes.</p>}

            {data?.tenant?.id && (
                <MediaStorageSummary title="Almacenamiento de imágenes y videos" tenant={data.tenant.id} />
            )}

            <div>
                <h2 className="text-xs font-black uppercase tracking-widest text-white/40 mb-3">Recursos sin cuota</h2>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="bg-white/5 border border-white/10 rounded-2xl p-5">
                        <UsersIcon size={18} className="text-blue-400 mb-3" />
                        <div className="text-[10px] uppercase tracking-widest font-bold text-white/30">Clientes</div>
                        <div className="text-2xl font-black text-white">{(resources.customers || 0).toLocaleString()}</div>
                    </div>
                    <div className="bg-white/5 border border-white/10 rounded-2xl p-5">
                        <Package size={18} className="text-purple-400 mb-3" />
                        <div className="text-[10px] uppercase tracking-widest font-bold text-white/30">Productos</div>
                        <div className="text-2xl font-black text-white">{(resources.products || 0).toLocaleString()}</div>
                    </div>
                    <div className="bg-white/5 border border-white/10 rounded-2xl p-5">
                        <Wrench size={18} className="text-cyan-400 mb-3" />
                        <div className="text-[10px] uppercase tracking-widest font-bold text-white/30">Servicios activos</div>
                        <div className="text-2xl font-black text-white">{(resources.services?.active || 0).toLocaleString()}</div>
                        <div className="text-[10px] text-white/30 mt-1">{resources.services?.inactive || 0} inactivos</div>
                    </div>
                    <div className="bg-white/5 border border-white/10 rounded-2xl p-5">
                        <Heart size={18} className="text-pink-400 mb-3" />
                        <div className="text-[10px] uppercase tracking-widest font-bold text-white/30">Mascotas</div>
                        <div className="text-2xl font-black text-white">{(resources.pets || 0).toLocaleString()}</div>
                    </div>
                </div>
            </div>

            <div>
                <h2 className="text-xs font-black uppercase tracking-widest text-white/40 mb-3">Distribución de Órdenes</h2>
                <Breakdown
                    label="Estado de cremaciones"
                    items={[
                        { label: 'Pendientes', value: resources.orders?.pending || 0, color: 'bg-amber-400' },
                        { label: 'En proceso', value: resources.orders?.in_process || 0, color: 'bg-blue-400' },
                        { label: 'Completadas', value: resources.orders?.completed || 0, color: 'bg-emerald-500' },
                        { label: 'Canceladas', value: resources.orders?.cancelled || 0, color: 'bg-rose-500' },
                    ]}
                />
            </div>
        </div>
    );
}
