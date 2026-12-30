'use client';

/**
 * KPIs del catálogo → «Planes vendidos por mes»: cuántos planes de cada tipo se vendieron, a qué
 * precio, para qué mascota y tamaño, con su % del mes. Las columnas se agrupan a elección y la
 * CSV (abre en Excel) baja el detalle del periodo: una fila por plan vendido (.../plan-sales/detail).
 * Backend: GET /api/internal/creator/catalog-funnel/plan-sales (services/plan_sales.py).
 */
import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDown, Loader2, Package } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { normalizeOrderStatus, statusLabels } from '@/lib/tenant/orders/types';

interface Row {
    month: string; tenant_id: number; tenant: string; plan_id: number | null; plan: string;
    species: string; size: string; units: number; sales: number;
}
interface Sold {
    date: string; order: number; tenant: string; plan: string; species: string; size: string; status: string | null;
    qty: number; price: number; discount: number; total: number; cost: number | null;
}
interface Data { rows: Row[]; orders: number; without_plan: number; units: number; sales: number }
type Dim = 'month' | 'species' | 'size';

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const DIMS: { key: Dim; label: string }[] = [{ key: 'month', label: 'Mes' }, { key: 'species', label: 'Mascota' }, { key: 'size', label: 'Peso' }];
const LIMIT = 50;
const selectCls = 'bg-[#0f172a] border border-white/25 rounded-xl px-3 py-2 text-sm font-medium text-white focus:outline-none focus:border-primary [color-scheme:dark]';
const clp = (v: number) => `$${Math.round(v).toLocaleString('es-CL')}`;
const pct = (v: number) => v.toLocaleString('es-CL', { maximumFractionDigits: 1 });
const monthName = (key: string) => `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`;

function lastMonths(n: number): string[] {
    const now = new Date();
    return Array.from({ length: n }, (_, i) => {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    });
}
/** Celda CSV: comillas y sin fórmulas (los nombres los escribe cada crematorio). */
const cell = (v: string | number) => {
    const s = typeof v === 'number' ? String(v).replace('.', ',') : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return `"${s.replace(/"/g, '""')}"`;
};

export default function PlanSalesReport({ tenantId }: { tenantId?: string | number }) {
    const options = useMemo(() => lastMonths(24), []);
    const [month, setMonth] = useState(options[0]);
    const [months, setMonths] = useState(1);
    const [dims, setDims] = useState<Dim[]>(['species', 'size']);
    const [all, setAll] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [failed, setFailed] = useState('');
    const filter = `month=${month}&months=${months}${tenantId ? `&tenant_id=${tenantId}` : ''}`;

    const { data, isFetching, error } = useQuery<Data>({
        queryKey: ['admin', 'plan-sales', month, months, String(tenantId ?? '')],
        queryFn: () => apiRequest(`/api/internal/creator/catalog-funnel/plan-sales?${filter}`),
        placeholderData: prev => prev,
    });

    const byMonth = dims.includes('month');
    const { rows, totals } = useMemo(() => {
        const groups = new Map<string, Row>();
        const sums = new Map<string, { units: number; sales: number }>();
        for (const r of data?.rows ?? []) {
            const key = [r.tenant_id, r.plan_id, r.plan, ...DIMS.map(d => (dims.includes(d.key) ? r[d.key] : ''))].join('|');
            const g = groups.get(key);
            if (g) { g.units += r.units; g.sales += r.sales; } else groups.set(key, { ...r });
            const k = byMonth ? r.month : '';
            const s = sums.get(k) ?? { units: 0, sales: 0 };
            s.units += r.units; s.sales += r.sales;
            sums.set(k, s);
        }
        return {
            rows: [...groups.values()].sort((a, b) => (byMonth ? b.month.localeCompare(a.month) : 0) || b.units - a.units || b.sales - a.sales || a.plan.localeCompare(b.plan)),
            totals: sums,
        };
    }, [data, dims, byMonth]);
    const share = (r: Row, k: 'units' | 'sales') => {
        const t = totals.get(byMonth ? r.month : '')?.[k] ?? 0;
        return t ? (100 * r[k]) / t : 0;
    };

    const has = (d: Dim) => dims.includes(d);
    const heads = [...(has('month') ? ['Mes'] : []), ...(tenantId ? [] : ['Crematorio']), 'Plan', ...(has('species') ? ['Mascota'] : []), ...(has('size') ? ['Peso'] : [])];
    const texts = (r: Row) => [...(has('month') ? [monthName(r.month)] : []), ...(tenantId ? [] : [r.tenant]), r.plan, ...(has('species') ? [r.species] : []), ...(has('size') ? [r.size] : [])];

    // CSV = detalle completo del periodo (una fila por plan vendido), no la tabla agrupada
    const download = async () => {
        setDownloading(true);
        setFailed('');
        let sold: Sold[];
        try {
            sold = await apiRequest(`/api/internal/creator/catalog-funnel/plan-sales/detail?${filter}`);
        } catch (err) {
            setFailed((err as Error).message || 'No se pudo descargar el detalle');
            return;
        } finally {
            setDownloading(false);
        }
        const out = [['Fecha', 'N° orden', 'Crematorio', 'Plan', 'Mascota', 'Peso', 'Estado', 'Cantidad', 'Precio venta', 'Descuento', 'Total con descuento', 'Precio costo'],
            ...sold.map(r => [r.date, r.order, r.tenant, r.plan, r.species, r.size, statusLabels[normalizeOrderStatus(r.status)], r.qty, r.price, r.discount, r.total, r.cost ?? ''])];
        const url = URL.createObjectURL(new Blob(['\uFEFF' + out.map(l => l.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `planes-vendidos-${month}${months > 1 ? `-${months}-meses` : ''}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const num = 'px-3 py-2.5 text-right tabular-nums whitespace-nowrap';
    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h2 className="text-white font-bold flex items-center gap-2"><Package size={15} className="text-primary" /> Planes vendidos por mes {isFetching && <Loader2 size={13} className="animate-spin text-white/40" />}</h2>
                    <p className="text-[11px] text-white/50 mt-1 max-w-2xl">
                        Órdenes creadas en el mes, sin las canceladas. Precio = lo cobrado por el plan, sin adicionales, recargos ni descuentos. Usa su propio mes, no el rango de fechas de arriba.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <select aria-label="Mes" value={month} onChange={e => setMonth(e.target.value)} className={selectCls}>
                        {options.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
                    </select>
                    <select aria-label="Cantidad de meses" value={months} onChange={e => {
                        const n = Number(e.target.value);
                        setMonths(n);
                        setDims(d => (n > 1 ? (d.includes('month') ? d : ['month', ...d]) : d.filter(x => x !== 'month')));
                    }} className={selectCls}>
                        <option value={1}>Solo ese mes</option>
                        {[3, 6, 12].map(n => <option key={n} value={n}>{n} meses hasta ese</option>)}
                    </select>
                    <button onClick={download} disabled={!rows.length || downloading} title="Una fila por plan vendido: fecha, crematorio, plan, precio, descuento y costo" className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-3 py-2 text-sm font-bold text-white hover:bg-white/10 disabled:opacity-40">{downloading ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />} Descargar CSV</button>
                </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-white/50">
                    Separar por:
                    {DIMS.filter(d => d.key !== 'month' || months > 1).map(d => (
                        <button key={d.key} aria-pressed={has(d.key)} onClick={() => setDims(s => (has(d.key) ? s.filter(x => x !== d.key) : [...s, d.key]))}
                            className={`rounded-full border px-3 py-1 font-bold ${has(d.key) ? 'border-primary bg-primary/20 text-white' : 'border-white/15 text-white/50 hover:text-white'}`}>{d.label}</button>
                    ))}
                </div>
                {data && (
                    <p className="text-xs text-white/60">
                        <strong className="text-white">{data.units.toLocaleString('es-CL')}</strong> planes · <strong className="text-white">{clp(data.sales)}</strong> · {data.orders.toLocaleString('es-CL')} órdenes
                        {data.without_plan > 0 && ` (${data.without_plan} sin plan)`}
                    </p>
                )}
            </div>

            {failed && <p className="text-sm text-rose-300">{failed}</p>}
            {error ? <p className="text-sm text-rose-300">{(error as Error).message || 'No se pudo cargar el informe'}</p>
                : data && rows.length === 0 ? <p className="py-8 text-center text-sm text-white/40">Sin planes vendidos en el periodo.</p>
                    : (
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[720px] text-sm">
                                <thead><tr className="border-b border-white/10 text-[10px] uppercase tracking-wider text-white/50">
                                    {heads.map(h => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
                                    {['Vendidos', 'Precio prom.', 'Ventas', '% vendidos', '% ventas'].map(h => <th key={h} className="px-3 py-2 text-right whitespace-nowrap">{h}</th>)}
                                </tr></thead>
                                <tbody>{(all ? rows : rows.slice(0, LIMIT)).map(r => (
                                    <tr key={texts(r).join('|') + r.tenant_id + r.plan_id} className="border-b border-white/5 text-white/75">
                                        {texts(r).map((x, i) => <td key={heads[i]} className={`px-3 py-2.5 ${heads[i] === 'Plan' ? 'font-bold text-white' : ''}`}>{x}</td>)}
                                        <td className={`${num} font-bold text-white`}>{r.units.toLocaleString('es-CL')}</td>
                                        <td className={num}>{clp(r.sales / r.units)}</td><td className={`${num} font-bold text-white`}>{clp(r.sales)}</td>
                                        <td className={num}>{pct(share(r, 'units'))} %</td><td className={num}>{pct(share(r, 'sales'))} %</td>
                                    </tr>
                                ))}</tbody>
                            </table>
                            {rows.length > LIMIT && !all && <button onClick={() => setAll(true)} className="mt-3 text-xs font-bold text-primary hover:underline">Ver las {rows.length} filas</button>}
                        </div>
                    )}
            {byMonth && rows.length > 0 && <p className="text-[11px] text-white/40">Los % son sobre el total de cada mes.</p>}
        </div>
    );
}
