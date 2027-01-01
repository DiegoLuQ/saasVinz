"use client";

/** Admin → Cobros → «Compras»: memoriales, créditos y planes de crematorios en una sola tabla (solo lectura;
 *  cada una se gestiona en su pantalla). Backend: services/purchases.py. */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Building2, Coins, Heart, Loader2, Search, ShoppingBag } from 'lucide-react';
import Pagination from '@/components/admin/Pagination';
import { apiRequest } from '@/lib/admin/api';
import { clp, monthName, shiftMonth } from '@/lib/admin/expenses';
import { todayIso } from '@/lib/admin/marketStudy';

type Category = 'memorial' | 'credits' | 'plan';
type Status = 'paid' | 'pending' | 'review' | 'refunded' | 'failed';
interface Row {
    category: Category; id: string; at: string; buyer: string; buyer_detail: string | null; kind: string; item: string | null;
    from_item: string | null; quantity: number | null; amount: number; currency: string; refunded: number; status: Status;
    method: string; reference: string | null; test: boolean;
}
interface Data { items: Row[]; total: number; page: number; pages: number; totals: Record<Category, { count: number; paid: number; clp: number; usd: number }> }

const PAGE_SIZE = 25;
const CATEGORIES = [
    { id: 'memorial', label: 'Memoriales', one: 'Memorial', icon: Heart, cls: 'bg-rose-500/15 text-rose-200', href: '/dashboard/memorials' },
    { id: 'credits', label: 'Créditos', one: 'Créditos', icon: Coins, cls: 'bg-amber-500/15 text-amber-200', href: '/dashboard/creditos-ia' },
    { id: 'plan', label: 'Planes de crematorios', one: 'Plan de crematorio', icon: Building2, cls: 'bg-sky-500/15 text-sky-200', href: '/dashboard/transacciones' },
] as const;
const STATUS: Record<Status, [string, string]> = {
    paid: ['Pagado', 'bg-emerald-500/15 text-emerald-300'],
    pending: ['Pendiente', 'bg-sky-500/15 text-sky-300'],
    review: ['Revisar', 'bg-rose-500/20 text-rose-300'],
    refunded: ['Devuelto', 'bg-violet-500/15 text-violet-300'],
    failed: ['No pagado', 'bg-white/10 text-white/60'],
};
const METHOD: Record<string, string> = {
    mercadopago: 'Mercado Pago', transfer: 'Transferencia', manual: 'Confirmado a mano', cash: 'Efectivo', other: 'Otro medio', stripe: 'Stripe', paypal: 'PayPal', polar: 'Polar',
};
const CYCLE: Record<string, string> = { monthly: 'mensual', bimonthly: 'bimestral', semiannual: 'semestral', annual: 'anual' };

const cardCls = 'bg-white/5 border border-white/10 rounded-2xl';
const thCls = 'text-left text-[11px] font-bold uppercase tracking-wider text-white/50 px-4 py-3 whitespace-nowrap';
const inputCls = 'h-11 rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:border-primary [color-scheme:dark]';
const money = (n: number, currency: string) => (currency === 'CLP' ? clp(n) : `${currency} ${n.toLocaleString('es-CL', { minimumFractionDigits: 2 })}`);
const when = (iso: string) => new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Santiago' });

function detail(r: Row): string {
    if (r.category === 'credits') return `${r.quantity} créditos`;
    if (r.category === 'plan') return [r.item ? `Plan ${r.item}` : 'Pago de suscripción', CYCLE[r.kind]].filter(Boolean).join(' · ');
    if (r.kind === 'upgrade') return `Mejora ${r.from_item ? `${r.from_item} → ` : 'a '}${r.item}`;
    return r.kind === 'renewal' ? `Renovación ${r.item}` : `Plan ${r.item}`;
}

function periodRange(period: string): { date_from?: string; date_to?: string } {
    if (!period) return {};
    if (period.length === 4) return { date_from: `${period}-01-01`, date_to: `${period}-12-31` };
    const [y, m] = period.split('-').map(Number);
    return { date_from: `${period}-01`, date_to: `${period}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` };
}

export default function PurchasesPage() {
    const [category, setCategory] = useState<Category | ''>('');
    const [status, setStatus] = useState<Status | ''>('');
    const [period, setPeriod] = useState('');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [q, setQ] = useState('');
    useEffect(() => {
        const t = setTimeout(() => setQ(search.trim()), 350);
        return () => clearTimeout(t);
    }, [search]);
    const month = todayIso().slice(0, 7);
    const year = month.slice(0, 4);

    const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE), ...periodRange(period) });
    if (category) params.set('category', category);
    if (status) params.set('status', status);
    if (q) params.set('q', q);
    const { data, error, isFetching } = useQuery<Data>({
        queryKey: ['admin', 'purchases', params.toString()],
        queryFn: () => apiRequest(`/api/internal/creator/purchases?${params}`),
        placeholderData: keepPreviousData,
    });

    const pick = (c: Category | '') => { setCategory(c); setPage(1); };
    const sum = (key: 'clp' | 'usd' | 'paid') => CATEGORIES.reduce((n, c) => n + (data?.totals[c.id][key] ?? 0), 0);
    const tiles = [
        { id: '' as const, label: 'Todas', icon: ShoppingBag, clp: sum('clp'), usd: sum('usd'), paid: sum('paid') },
        ...CATEGORIES.map((c) => ({ id: c.id, label: c.label, icon: c.icon, clp: data?.totals[c.id].clp ?? 0, usd: data?.totals[c.id].usd ?? 0, paid: data?.totals[c.id].paid ?? 0 })),
    ];

    return (
        <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-8">
            <div>
                <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-white sm:text-3xl"><ShoppingBag className="text-primary" size={28} /> Compras</h1>
                <p className="mt-2 max-w-2xl text-sm text-white/60">Memoriales, créditos y planes de crematorios en un solo lugar. Elige una tarjeta para ver solo esa categoría.</p>
            </div>

            <div role="group" aria-label="Categoría" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                {tiles.map((t) => (
                    <button key={t.id} type="button" aria-pressed={category === t.id} onClick={() => pick(t.id)}
                        className={`rounded-2xl border p-4 text-left transition-colors sm:p-5 ${category === t.id ? 'border-primary bg-primary/15' : 'border-white/10 bg-white/5 hover:bg-white/10'}`}>
                        <span className="flex items-center gap-2 text-xs font-semibold text-white/70"><t.icon size={14} aria-hidden /> {t.label}</span>
                        <span className="mt-1 block text-xl font-black tabular-nums text-white sm:text-2xl">{data ? clp(t.clp) : '—'}</span>
                        <span className="mt-1 block text-[11px] text-white/55">
                            {t.paid} {t.paid === 1 ? 'pagada' : 'pagadas'}{t.usd > 0 && ` · más ${money(t.usd, 'USD')}`}
                        </span>
                    </button>
                ))}
            </div>

            <div className="flex flex-wrap gap-3">
                <label className="relative min-w-0 flex-1 basis-64">
                    <span className="sr-only">Buscar</span>
                    <Search size={16} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                    <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} maxLength={80}
                        placeholder="Mascota, familia, crematorio o Nº de pago" className={`${inputCls} w-full pl-9`} />
                </label>
                <select aria-label="Estado" value={status} onChange={(e) => { setStatus(e.target.value as Status | ''); setPage(1); }} className={inputCls}>
                    <option value="" className="bg-slate-900">Todos los estados</option>
                    {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s} className="bg-slate-900">{STATUS[s][0]}</option>)}
                </select>
                <select aria-label="Período" value={period} onChange={(e) => { setPeriod(e.target.value); setPage(1); }} className={inputCls}>
                    <option value="" className="bg-slate-900">Desde siempre</option>
                    <option value={year} className="bg-slate-900">Año {year}</option>
                    {Array.from({ length: 12 }, (_, i) => shiftMonth(month, -i)).map((m) => <option key={m} value={m} className="bg-slate-900">{monthName(m)}</option>)}
                </select>
            </div>

            {error && <p role="alert" className="rounded-xl bg-rose-500/10 px-4 py-3 text-sm text-rose-300">{(error as Error).message}</p>}
            {!data && !error && <Loader2 className="mx-auto my-12 animate-spin text-primary" size={28} />}
            {data && (
                <div className={`${cardCls} overflow-hidden ${isFetching ? 'opacity-60' : ''}`}>
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[820px]">
                            <thead className="border-b border-white/10">
                                <tr>{['Fecha', 'Categoría', 'Quién compró', 'Detalle', 'Medio', 'Estado'].map((h) => <th key={h} className={thCls}>{h}</th>)}<th className={`${thCls} text-right`}>Monto</th></tr>
                            </thead>
                            <tbody className="divide-y divide-white/5 text-sm text-white/80">
                                {data.items.map((r) => {
                                    const c = CATEGORIES.find((x) => x.id === r.category)!;
                                    const [label, cls] = STATUS[r.status];
                                    return (
                                        <tr key={`${r.category}-${r.id}`} className="align-top hover:bg-white/[0.03]">
                                            <td className="whitespace-nowrap px-4 py-3 tabular-nums text-white/60">{when(r.at)}</td>
                                            <td className="px-4 py-3">
                                                <Link href={c.href} title={`Abrir ${c.label}`} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs font-bold hover:brightness-125 ${c.cls}`}>
                                                    <c.icon size={12} aria-hidden /> {c.one} <ArrowUpRight size={11} aria-hidden />
                                                </Link>
                                            </td>
                                            <td className="px-4 py-3"><span className="font-bold text-white">{r.buyer}</span>{r.buyer_detail && <span className="block text-xs text-white/50">{r.buyer_detail}</span>}</td>
                                            <td className="px-4 py-3">{detail(r)}</td>
                                            <td className="px-4 py-3">{METHOD[r.method] ?? r.method}{r.reference && <span className="block text-xs text-white/50">Nº {r.reference}</span>}</td>
                                            <td className="px-4 py-3">
                                                <span className={`inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold ${cls}`}>{label}</span>
                                                {r.test && <span className="block text-xs text-white/50">de prueba, no suma</span>}
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-white">
                                                {money(r.amount, r.currency)}
                                                {r.refunded > 0 && <span className="block text-xs font-normal text-violet-300">devuelto {money(r.refunded, r.currency)}</span>}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    {!data.items.length && <p className="py-12 text-center text-sm text-white/50">No hay compras con estos filtros.</p>}
                </div>
            )}
            {data && data.pages > 1 && <Pagination page={data.page} totalPages={data.pages} total={data.total} pageSize={PAGE_SIZE} onPageChange={setPage} loading={isFetching} />}
            <p className="text-xs text-white/50">Los totales son lo pagado menos lo devuelto, antes de la comisión de Mercado Pago. No incluye pagos que se abrieron y nunca se pagaron, ni cobros de demostración.</p>
        </div>
    );
}
