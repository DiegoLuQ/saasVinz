"use client";

/**
 * Simulador de precios (PRO y ULTRA): precios nuevos y planes nuevos sobre el mes promedio real.
 * Pasos: 1) precios y planes, 2) modal con las cantidades al mes, 3) comparación hoy vs. simulado.
 * Nada de esto cambia los planes reales. Backend: services/price_simulator.py.
 */
import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Calculator, Download, Loader2, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useCurrentTenant, useCurrentUser } from '@/hooks/useSessionBootstrap';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import QuantitiesModal, { type MoveDraft, type QtyRow } from '@/components/tenant/simulador/QuantitiesModal';
import PriceTables from '@/components/tenant/simulador/PriceTables';
import { buildSimulationPdf } from '@/components/tenant/simulador/buildSimulationPdf';
import TargetPanel from '@/components/tenant/simulador/TargetPanel';
import SimulationResults from '@/components/tenant/simulador/SimulationResults';
import { downloadBlob } from '@/components/diagnostics/buildDiagnosticPdf';
import { applyPrices, buildNotes, loadTables } from '@/lib/tenant/simulatorTables';
import { resolveMoves } from '@/lib/tenant/simulatorLimits';
import { MoneyInput, card, ghostBtn, inputCls, muted, primaryBtn, strong, th } from '@/components/tenant/simulador/ui';
import {
    NOTES, WINDOWS, clp, dec, deleteScenario, getBaseline, getScenario, listScenarios, runSimulation, saveScenario, signedClp, toQty,
    type BaseLine, type SimConfig, type SimResult, type SimTables, type Source,
} from '@/lib/tenant/priceSimulator';

const OWNER = ['admin', 'contabilidad', 'creator'];
const FEW_ORDERS = 10;
const START: Source = { months: 3, compare: 'today', target: null, group: null, plan_map: {}, splits: {} };
const MAX_NEW = 10;

interface Draft { id: number; name: string; price: number; cost: number; qty: string; source: string }
const groupTotals = (lines: BaseLine[], value: (l: BaseLine) => number) => {
    const out = new Map<string, number>();
    lines.forEach(l => out.set(l.plan_key, (out.get(l.plan_key) ?? 0) + value(l)));
    return out;
};
const qtyText = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
const message = (e: unknown, fallback: string) => (e as { message?: string })?.message || fallback;

export default function PriceSimulatorPage() {
    const role = useCurrentUser()?.role ?? '';
    const tenant = useCurrentTenant();
    const isOwner = OWNER.includes(role);
    const qc = useQueryClient();
    const { showToast } = useToast();
    const resultsRef = useRef<HTMLDivElement>(null);
    const nextId = useRef(1);

    const [source, setSource] = useState<Source>(START);
    const { months, compare, target, group } = source;
    /** Simulación guardada abierta: su mes base queda congelado hasta que se cambia el periodo. */
    const [loaded, setLoaded] = useState<{ lines: BaseLine[]; period: string | null; targetName?: string | null; tables?: SimTables | null; notes?: string[] } | null>(null);
    const [scenario, setScenario] = useState<{ id: number; name: string } | null>(null);
    const [prices, setPrices] = useState<Record<string, number>>({});
    const [costs, setCosts] = useState<Record<string, number>>({});
    const [qtys, setQtys] = useState<Record<string, string>>({});
    const [drafts, setDrafts] = useState<Draft[]>([]);
    const [moves, setMoves] = useState<MoveDraft[]>([]);
    const [volumes, setVolumes] = useState<number[]>([]);
    const [bulk, setBulk] = useState('');
    const [demand, setDemand] = useState('');
    const [modal, setModal] = useState(false);
    const [name, setName] = useState('');
    /** Tabla vigente contra la que se compara (null = lo que se vendió). */
    const [currentTable, setCurrentTable] = useState<string | null>(null);
    const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
    /** Resultado + la configuración exacta que lo produjo (es la que se guarda). */
    const [done, setDone] = useState<{ result: SimResult; config: SimConfig } | null>(null);

    const { data, isFetching, error } = useQuery({
        queryKey: ['price-simulator', 'baseline', source],
        queryFn: () => getBaseline(source),
        enabled: isOwner && !loaded,
        staleTime: 60_000,
        placeholderData: keepPreviousData,
    });
    const saved = useQuery({ queryKey: ['price-simulator', 'scenarios'], queryFn: listScenarios, enabled: isOwner });

    const lines = useMemo<BaseLine[]>(() => loaded?.lines ?? data?.lines ?? [], [loaded, data]);
    const period = loaded ? loaded.period : data?.period ?? null;
    const baseQty = useMemo(() => groupTotals(lines, l => l.base_qty), [lines]);
    const planNames = useMemo(() => new Map(lines.map(l => [l.plan_key, l.name])), [lines]);

    /** Cualquier cambio deja obsoleto el resultado mostrado. */
    const edit = (fn: () => void) => { fn(); setDone(null); if (run.isError) run.reset(); };
    const startPrice = (l: BaseLine) => l.price ?? l.base_price;
    const startCost = (l: BaseLine) => l.cost ?? l.base_cost;
    const priceOf = (l: BaseLine) => prices[l.key] ?? startPrice(l);
    const costOf = (l: BaseLine) => costs[l.key] ?? startCost(l);
    const targetName = loaded ? loaded.targetName ?? null : data?.targets.find(t => t.value === target)?.name ?? null;

    /** Otro mes, otra comparación u otra tabla: se recalcula el mes base (deja la simulación abierta). */
    const changeSource = (p: Partial<Source>) => edit(() => {
        setSource(s => ({ ...s, ...p })); setLoaded(null); setQtys({});
        if ('target' in p || 'plan_map' in p) { setPrices({}); setCosts({}); setBulk(''); setMoves([]); }
    });
    const changeMonths = (m: number) => changeSource({ months: m, splits: {} });
    const changeTarget = (value: string) => changeSource({
        target: value || null, splits: {}, ...(value ? { compare: 'charged' as const } : { compare: 'today' as const, group: null, plan_map: {} }),
    });
    // Cada plan vendido pasa solo al del mismo nombre en el grupo
    const changeGroup = (v: string) => changeSource({ group: v === '*' ? null : v, plan_map: {} });
    const reset = () => {
        setSource(START); setLoaded(null); setScenario(null); setPrices({}); setCosts({}); setQtys({}); setDrafts([]); setMoves([]); setVolumes([]);
        setBulk(''); setDemand(''); setName(''); setCurrentTable(null); setDone(null);
    };
    const applyBulk = () => {
        const pct = Number(bulk.replace(',', '.'));
        if (!bulk || !Number.isFinite(pct) || pct < -90 || pct > 500) return showToast('Escribe un porcentaje entre −90 y 500', 'error');
        edit(() => setPrices(Object.fromEntries(lines.map(l => [l.key, Math.round((startPrice(l) * (1 + pct / 100)) / 10) * 10]))));
    };
    const patchDraft = (id: number, p: Partial<Draft>) => edit(() => setDrafts(ds => ds.map(d => (d.id === id ? { ...d, ...p } : d))));
    const addDraft = () => edit(() => setDrafts(ds => [...ds, { id: nextId.current++, name: '', price: 0, cost: 0, qty: '1', source: '' }]));

    const buildConfig = (): SimConfig => {
        const change = Number(demand.replace(',', '.')) || 0;
        if (change < -90 || change > 100) throw new Error('El cambio en la cantidad de órdenes debe estar entre −90 y 100 %');
        const count = groupTotals(lines, () => 1);
        return {
            ...source, target_name: target ? targetName : null, period,
            demand_pct: change, volumes,
            moves: moves.filter(m => toQty(m.qty) > 0).map(m => ({ source: m.source, to: m.to, qty: toQty(m.qty) })),
            lines: lines.map(l => {
                // La cantidad se elige por plan y se reparte entre sus tamaños como se vende hoy.
                const total = baseQty.get(l.plan_key) ?? 0;
                const typed = qtys[l.plan_key];
                const qty = typed === undefined ? l.base_qty
                    : total > 0 ? (toQty(typed) * l.base_qty) / total : toQty(typed) / (count.get(l.plan_key) ?? 1);
                return {
                    key: l.key, plan_key: l.plan_key, name: l.name, size: l.size, species: l.species,
                    base_qty: l.base_qty, base_price: l.base_price, qty, price: priceOf(l), cost: costOf(l),
                    base_cost: l.base_cost || costOf(l), // sin costo registrado: el que se escriba vale también para hoy
                };
            }),
            new_plans: drafts.map(d => ({ name: d.name.trim() || 'Plan nuevo', price: d.price, cost: d.cost, qty: toQty(d.qty), source: d.source || null })),
        };
    };

    const run = useMutation({
        mutationFn: async () => {
            const config = buildConfig();
            config.notes = loaded ? loaded.notes ?? [] : buildNotes(source, config, data);
            // Una simulación guardada conserva sus tablas; si no, las de hoy
            const tables = loaded?.tables ? { ...loaded.tables, next: applyPrices(loaded.tables.next, config) }
                : await loadTables(config, currentTable, !!loaded, loaded ? undefined : data);
            config.parts = resolveMoves(config, tables.next);
            const result = await runSimulation(config);
            return { config: { ...config, tables }, result };
        },
        onSuccess: r => {
            setDone(r); setModal(false);
            setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
        },
    });
    const save = useMutation({
        mutationFn: (asNew: boolean) => saveScenario(asNew ? null : scenario?.id ?? null, name, done!.config),
        onSuccess: s => {
            setScenario({ id: s.id, name: s.name }); setName(s.name);
            qc.invalidateQueries({ queryKey: ['price-simulator', 'scenarios'] });
            showToast('Simulación guardada', 'success');
        },
        onError: e => showToast(message(e, 'No se pudo guardar la simulación'), 'error'),
    });
    const open = useMutation({
        mutationFn: async (id: number) => {
            const s = await getScenario(id);
            // Guardada antes de que existieran las tablas: se muestran las de hoy, con aviso
            if (!s.config.tables) s.config.tables = await loadTables(s.config, null, true).catch(() => null);
            return s;
        },
        onSuccess: s => {
            const c = s.config;
            setSource({ ...START, months: c.months, compare: c.compare ?? 'today', target: c.target ?? null, group: c.group ?? null, plan_map: c.plan_map ?? {}, splits: c.splits ?? {} });
            setLoaded({ lines: c.lines, period: c.period, targetName: c.target_name, tables: c.tables, notes: c.notes });
            setCurrentTable(c.tables?.view === 'sold' ? null : c.tables?.current.value ?? null); setScenario({ id: s.id, name: s.name }); setName(s.name);
            setPrices(Object.fromEntries(c.lines.map(l => [l.key, l.price])));
            setCosts(Object.fromEntries(c.lines.map(l => [l.key, l.cost])));
            const q = new Map<string, number>();
            const b = groupTotals(c.lines, l => l.base_qty);
            c.lines.forEach(l => q.set(l.plan_key, (q.get(l.plan_key) ?? 0) + l.qty));
            // Solo las cantidades cambiadas: las demás conservan su decimal exacto
            setQtys(Object.fromEntries([...q].filter(([k, v]) => Math.abs(v - (b.get(k) ?? 0)) > 1e-6).map(([k, v]) => [k, qtyText(v)])));
            setDrafts(c.new_plans.map(p => ({ id: nextId.current++, name: p.name, price: p.price, cost: p.cost, qty: qtyText(p.qty), source: p.source ?? '' })));
            setMoves((c.moves ?? []).map(m => ({ id: nextId.current++, source: m.source, to: m.to, qty: qtyText(m.qty) })));
            setVolumes(c.volumes ?? []);
            setDemand(c.demand_pct ? qtyText(c.demand_pct) : ''); setBulk('');
            setDone({ result: s.result, config: c });
        },
        onError: e => showToast(message(e, 'No se pudo abrir la simulación'), 'error'),
    });
    const changeTable = useMutation({
        mutationFn: async (value: string) => {
            const { config } = done!;
            const now = config.tables!;
            if (value === 'sold') return { ...now, view: 'sold' as const };
            const fresh = await loadTables(config, value, !!loaded && now.late);
            // La tabla que se prueba no cambia al elegir otra «actual», salvo que parta de ella
            return { ...fresh, next: config.target ? now.next : fresh.next, sold: now.sold, pairs: now.pairs };
        },
        onSuccess: (tables, value) => {
            setCurrentTable(value === 'sold' ? null : value);
            setDone(d => d && { ...d, config: { ...d.config, tables } });
            setLoaded(l => l && { ...l, tables });
        },
        onError: e => showToast(message(e, 'No se pudo cargar la tabla'), 'error'),
    });
    const exportPdf = useMutation({
        mutationFn: async () => {
            const title = name.trim() || 'Simulación de precios';
            const blob = await buildSimulationPdf({
                tenantName: tenant?.name || 'Crematorio', logoUrl: tenant?.logo_url, title,
                result: done!.result, config: done!.config, tables: done!.config.tables ?? null,
            });
            const slug = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
            downloadBlob(blob, `simulacion-${slug || 'precios'}.pdf`);
        },
        onError: e => showToast(message(e, 'No se pudo generar el PDF'), 'error'),
    });
    const remove = useMutation({
        mutationFn: deleteScenario,
        onSuccess: (_r, id) => {
            setConfirmDelete(null);
            if (scenario?.id === id) setScenario(null);
            qc.invalidateQueries({ queryKey: ['price-simulator', 'scenarios'] });
            showToast('Simulación eliminada', 'success');
        },
        onError: e => showToast(message(e, 'No se pudo eliminar'), 'error'),
    });

    if (role && !isOwner) return <p className={`p-8 text-center ${muted}`}>El simulador de precios solo lo usa la administración del crematorio.</p>;

    const qtyRows: QtyRow[] = [
        ...[...planNames].map(([key, n]) => ({ key, name: n, base: baseQty.get(key) ?? 0, value: qtys[key] ?? qtyText(baseQty.get(key) ?? 0) })),
        ...drafts.map(d => ({ key: `new:${d.id}`, name: d.name.trim() || 'Plan nuevo', tag: d.source ? `sale de ${planNames.get(d.source) ?? 'otro plan'}` : 'nuevo', base: 0, value: d.qty })),
    ];
    // Lo que toma un plan nuevo se descuenta de su plan de origen.
    const taken = new Map<string, number>();
    drafts.forEach(d => d.source && taken.set(d.source, (taken.get(d.source) ?? 0) + toQty(d.qty)));
    const gained = new Map<string, number>();
    moves.forEach(m => {
        if (!m.source || !m.to || m.source === m.to) return;
        taken.set(m.source, (taken.get(m.source) ?? 0) + toQty(m.qty));
        gained.set(m.to, (gained.get(m.to) ?? 0) + toQty(m.qty));
    });
    const items = saved.data?.items ?? [];
    const groups = [...new Set([...(data?.plans.map(p => p.group ?? '') ?? []), ...(group !== null ? [group] : [])])].sort();

    return (
        <div className="mx-auto max-w-7xl space-y-5 pb-10">
            <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <Link href="/dashboard/indicadores" className={`inline-flex items-center gap-1 text-xs font-bold hover:underline ${muted}`}><ArrowLeft size={13} /> Indicadores</Link>
                    <h1 className={`mt-1 flex items-center gap-2 text-2xl font-black ${strong}`}><Calculator size={24} /> Simulador de precios</h1>
                    <p className={`text-sm ${muted}`}>Prueba precios y planes nuevos sobre tus ventas reales. Nada de esto cambia tus planes ni tu catálogo.</p>
                </div>
                <button onClick={reset} className={ghostBtn}><RotateCcw size={14} /> Empezar de nuevo</button>
            </div>

            {items.length > 0 && (
                <section className={`${card} overflow-x-auto`}>
                    <p className={`px-4 pt-4 font-black ${strong}`}>Simulaciones guardadas ({items.length}/{saved.data?.max})</p>
                    <table className="mt-2 w-full min-w-[760px] text-sm">
                        <thead><tr className="border-b border-slate-200 dark:border-white/10">
                            <th className={`${th} text-left`}>Nombre</th><th className={`${th} text-left`}>Mes base</th><th className={`${th} text-right`}>Ventas sim.</th>
                            <th className={`${th} text-right`}>Dif. ventas</th><th className={`${th} text-right`}>Dif. ganancia</th><th className={th} />
                        </tr></thead>
                        <tbody>{items.map(s => {
                            const t = s.totals;
                            return (
                                <tr key={s.id} className={`border-b border-slate-100 last:border-0 dark:border-white/5 ${scenario?.id === s.id ? 'bg-sky-50 dark:bg-sky-400/10' : ''}`}>
                                    <td className="px-3 py-2.5"><button onClick={() => open.mutate(s.id)} disabled={open.isPending} className="text-left font-bold text-[#2369bd] hover:underline dark:text-sky-400">{s.name}</button></td>
                                    <td className={`px-3 py-2.5 ${muted}`}>{s.period ?? '—'}</td>
                                    <td className={`px-3 py-2.5 text-right font-bold tabular-nums ${strong}`}>{t ? clp(t.sim.sales) : '—'}</td>
                                    <td className="px-3 py-2.5 text-right tabular-nums">{t ? signedClp(t.sim.sales - t.base.sales) : '—'}</td>
                                    <td className="px-3 py-2.5 text-right tabular-nums">{t && t.sim.margin !== null && t.base.margin !== null ? signedClp(t.sim.margin - t.base.margin) : 'Sin costos'}</td>
                                    <td className="px-3 py-2.5 text-right">
                                        {confirmDelete === s.id ? (
                                            <span className="inline-flex gap-3 text-xs font-bold">
                                                <button onClick={() => remove.mutate(s.id)} disabled={remove.isPending} className="text-rose-600 hover:underline dark:text-rose-400">Eliminar</button>
                                                <button onClick={() => setConfirmDelete(null)} className={`hover:underline ${muted}`}>Cancelar</button>
                                            </span>
                                        ) : <button onClick={() => setConfirmDelete(s.id)} aria-label={`Eliminar ${s.name}`} className={`p-1 hover:text-rose-600 ${muted}`}><Trash2 size={15} /></button>}
                                    </td>
                                </tr>
                            );
                        })}</tbody>
                    </table>
                </section>
            )}

            <section className={`${card} p-4 sm:p-5`}>
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                        <p className={`font-black ${strong}`}>1. Precios a probar{scenario && ` · ${scenario.name}`}</p>
                        <p className={`text-xs ${muted}`}>
                            {period ? `Ventas de ${period}` : 'Cargando ventas…'}
                            {!loaded && data && ` · ${data.orders} ${data.orders === 1 ? 'orden' : 'órdenes'} sin contar canceladas`}
                            {!loaded && !!data?.without_plan && ` (${data.without_plan} sin plan, no se simulan)`}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                        <div className="flex items-center gap-1.5">
                            <input aria-label="Cambiar todos los precios en %" placeholder="Ej: 10" value={bulk} onChange={e => setBulk(e.target.value.replace(/[^\d.,-]/g, '').slice(0, 6))} className={`${inputCls} !w-20 text-right`} />
                            <button onClick={applyBulk} disabled={!lines.length} className={ghostBtn}>% a todos</button>
                        </div>
                    </div>
                </div>

                <div className={`mt-4 grid gap-3 sm:grid-cols-2 ${target ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
                    <label><span className={`text-xs font-bold ${muted}`}>Ventas de</span>
                        <select value={months} onChange={e => changeMonths(Number(e.target.value))} className={inputCls}>
                            {WINDOWS.map(w => <option key={w.value} value={w.value}>{w.label}</option>)}
                        </select></label>
                    <label><span className={`text-xs font-bold ${muted}`}>Comparar contra</span>
                        <select value={compare} onChange={e => changeSource({ compare: e.target.value as Source['compare'] })} className={inputCls}>
                            <option value="charged">Lo que cobraste de verdad</option>
                            <option value="today">Los precios vigentes de esas ventas</option>
                        </select></label>
                    <label><span className={`text-xs font-bold ${muted}`}>Simular con</span>
                        <select value={target ?? ''} onChange={e => changeTarget(e.target.value)} className={inputCls}>
                            <option value="">Mismos rangos (escribo los precios)</option>
                            {data?.targets.map(t => <option key={t.value} value={t.value}>Tabla {t.name}{t.status !== 'activa' ? ` (${t.status})` : ''}</option>)}
                            {target && !data?.targets.some(t => t.value === target) && <option value={target}>Tabla {targetName}</option>}
                        </select></label>
                    {target && (
                        <label><span className={`text-xs font-bold ${muted}`}>Planes nuevos</span>
                            <select value={group ?? '*'} onChange={e => changeGroup(e.target.value)} className={inputCls}>
                                <option value="*">Todos los planes activos</option>
                                {groups.map(g => <option key={g} value={g}>{g ? `Grupo ${g}` : 'Sin grupo'}</option>)}
                            </select></label>
                    )}
                </div>
                {target && !loaded && data?.sold && <TargetPanel data={data} group={group} onMap={m => changeSource({ plan_map: m })}
                    onSplit={(k, v) => changeSource({ splits: { ...source.splits, [k]: v } })} />}
                {target && loaded && <p className={`mt-3 text-xs ${muted}`}>Simulación guardada con la tabla {targetName}, con las ventas y precios de ese momento. Cambia una opción de arriba para recalcular.</p>}
                {loaded && !loaded.tables?.sold && (
                    <p className={`mt-3 flex flex-wrap items-center gap-2 text-xs ${muted}`}>Se guardó sin el detalle de lo que vendiste.
                        <button onClick={() => changeSource({})} className="font-bold text-[#2369bd] hover:underline dark:text-sky-400">Recalcular con mis ventas</button></p>
                )}

                {!loaded && data && data.orders > 0 && data.orders < FEW_ORDERS && (
                    <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">Hay pocas órdenes en este periodo: toma el resultado como referencia o elige más meses.</p>
                )}
                {!loaded && data && data.units === 0 && (
                    <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">No hay planes vendidos en este periodo. Elige otro o escribe tú las cantidades al simular.</p>
                )}
                {error && !loaded && <p className="mt-4 text-sm font-semibold text-rose-600">{message(error, 'No pudimos cargar tus ventas')}</p>}

                {isFetching && !lines.length ? <div className="flex justify-center py-12"><Loader2 className="animate-spin text-slate-400" /></div> : lines.length > 0 && (
                    <div className="mt-4 overflow-x-auto">
                        <table className="w-full min-w-[480px] text-sm sm:min-w-[720px]">
                            <thead><tr className="border-b border-slate-200 dark:border-white/10">
                                <th className={`${th} text-left`}>Plan</th><th className={`${th} hidden text-right sm:table-cell`}>Al mes</th><th className={`${th} text-right`}>{compare === 'charged' ? 'Cobrado' : 'Precio hoy'}</th>
                                <th className={`${th} w-36 text-right`}>Precio nuevo</th><th className={`${th} hidden text-right sm:table-cell`}>Cambio</th><th className={`${th} w-36 text-right`}>Costo</th>
                            </tr></thead>
                            <tbody>{lines.map(l => {
                                const p = priceOf(l);
                                const change = l.base_price ? (100 * (p - l.base_price)) / l.base_price : 0;
                                const label = `${l.name}${l.size ? ` ${l.size}` : ''}`;
                                return (
                                    <tr key={l.key} className="border-b border-slate-100 last:border-0 dark:border-white/5">
                                        <td className="px-3 py-2">
                                            <p className={`font-semibold ${strong}`}>{l.name}{l.active === false && <span className={`ml-1.5 text-xs font-normal ${muted}`}>(inactivo)</span>}</p>
                                            {l.size && <p className={`text-xs ${muted}`}>{l.size}</p>}
                                            {l.note && <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">{NOTES[l.note]}</p>}
                                        </td>
                                        <td className="hidden px-3 py-2 text-right tabular-nums sm:table-cell">{dec(l.base_qty)}</td>
                                        <td className="px-3 py-2 text-right tabular-nums">{clp(l.base_price)}
                                            {compare === 'today' && l.charged_avg != null && Math.abs(l.charged_avg - l.base_price) >= 1 && <p className={`text-[11px] ${muted}`}>cobrado: {clp(l.charged_avg)}</p>}
                                        </td>
                                        <td className="px-3 py-2"><MoneyInput label={`Precio nuevo de ${label}`} value={p} changed={p !== startPrice(l)} onChange={v => edit(() => setPrices(s => ({ ...s, [l.key]: v })))} /></td>
                                        <td className={`hidden px-3 py-2 text-right text-xs sm:table-cell font-bold tabular-nums ${muted}`}>{Math.abs(change) < 0.05 ? '—' : `${change > 0 ? '+' : ''}${dec(change)} %`}</td>
                                        <td className="px-3 py-2"><MoneyInput label={`Costo de ${label}`} value={costOf(l)} changed={costOf(l) !== startCost(l)} onChange={v => edit(() => setCosts(s => ({ ...s, [l.key]: v })))} /></td>
                                    </tr>
                                );
                            })}</tbody>
                        </table>
                    </div>
                )}

                <div className="mt-5 border-t border-slate-200 pt-4 dark:border-white/10">
                    <p className={`font-black ${strong}`}>Planes que aún no existen</p>
                    <p className={`text-xs ${muted}`}>«Sale de» indica qué plan dejarían de elegir las familias. Sin origen, se cuenta como ventas adicionales.</p>
                    <div className="mt-3 space-y-3">
                        {drafts.map(d => (
                            <div key={d.id} className="grid grid-cols-2 items-end gap-2 rounded-xl border border-slate-200 p-3 dark:border-white/10 lg:grid-cols-[2fr_1fr_1fr_90px_1.6fr_auto]">
                                <label className="col-span-2 lg:col-span-1"><span className={`text-xs font-bold ${muted}`}>Nombre</span>
                                    <input value={d.name} maxLength={100} placeholder="Ej: Plan Premium" onChange={e => patchDraft(d.id, { name: e.target.value })} className={inputCls} /></label>
                                <label><span className={`text-xs font-bold ${muted}`}>Precio</span><MoneyInput label="Precio del plan nuevo" value={d.price} onChange={v => patchDraft(d.id, { price: v })} /></label>
                                <label><span className={`text-xs font-bold ${muted}`}>Costo</span><MoneyInput label="Costo del plan nuevo" value={d.cost} onChange={v => patchDraft(d.id, { cost: v })} /></label>
                                <label><span className={`text-xs font-bold ${muted}`}>Al mes</span>
                                    <input inputMode="decimal" value={d.qty} onChange={e => patchDraft(d.id, { qty: e.target.value.replace(/[^\d.,]/g, '').slice(0, 7) })} className={`${inputCls} text-right`} /></label>
                                <label><span className={`text-xs font-bold ${muted}`}>Sale de</span>
                                    <select value={d.source} onChange={e => patchDraft(d.id, { source: e.target.value })} className={inputCls}>
                                        <option value="">Ventas adicionales</option>
                                        {[...planNames].map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                                    </select></label>
                                <button onClick={() => edit(() => setDrafts(ds => ds.filter(x => x.id !== d.id)))} aria-label="Quitar plan nuevo" className={`justify-self-end p-2.5 hover:text-rose-600 ${muted}`}><Trash2 size={16} /></button>
                            </div>
                        ))}
                        {drafts.length < MAX_NEW && <button onClick={addDraft} className={ghostBtn}><Plus size={15} /> Agregar plan nuevo</button>}
                    </div>
                </div>

                <div className="mt-5 flex justify-end">
                    <button onClick={() => { run.reset(); setModal(true); }} disabled={(!lines.length && !drafts.length) || (isFetching && !loaded)} className={primaryBtn}><Calculator size={16} /> Simular</button>
                </div>
            </section>

            {done && (
                <section ref={resultsRef} className="scroll-mt-24 space-y-4">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                        <div>
                            <h2 className={`text-lg font-black ${strong}`}>2. Resultado: hoy y simulado</h2>
                            <p className={`text-xs ${muted}`}>
                                Por mes, base {done.config.period ?? 'escrita a mano'}{done.result.demand_pct !== 0 && ` · ${done.result.demand_pct > 0 ? '+' : ''}${dec(done.result.demand_pct)} % de órdenes`}.
                                {' '}«Hoy» es {done.config.compare === 'charged' ? 'lo que cobraste' : 'el precio vigente'}{done.config.target_name && `; simulado con la tabla ${done.config.target_name}`}.
                                {' '}Solo el valor de los planes{done.config.target ? ' con su recargo por peso: sin adicionales' : ': sin adicionales, recargos'}, traslado ni descuentos.
                            </p>
                        </div>
                        <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); save.mutate(false); }}>
                            <input aria-label="Nombre de la simulación" placeholder="Nombre de la simulación" maxLength={80} value={name} onChange={e => setName(e.target.value)} className={`${inputCls} !w-60`} />
                            <button type="submit" disabled={!name.trim() || save.isPending} className={primaryBtn}><Save size={15} /> {scenario ? 'Guardar cambios' : 'Guardar'}</button>
                            {scenario && <button type="button" onClick={() => save.mutate(true)} disabled={!name.trim() || save.isPending} className={ghostBtn}>Guardar como nueva</button>}
                            <button type="button" onClick={() => exportPdf.mutate()} disabled={exportPdf.isPending || changeTable.isPending} className={ghostBtn}>
                                {exportPdf.isPending ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Descargar PDF
                            </button>
                        </form>
                    </div>
                    <SimulationResults result={done.result} volumes={volumes} onVolumes={v => { setVolumes(v); setDone(d => d && { ...d, config: { ...d.config, volumes: v } }); }} />
                    {done.config.tables && <PriceTables tables={done.config.tables} config={done.config} options={data?.targets ?? []} busy={changeTable.isPending} onCurrent={v => changeTable.mutate(v)} />}
                </section>
            )}

            {modal && (
                <QuantitiesModal
                    rows={qtyRows.map(r => ({ ...r, taken: taken.get(r.key), gained: gained.get(r.key) }))}
                    moves={moves} plans={[...planNames].map(([key, n]) => ({ key, name: n }))}
                    onAddMove={() => edit(() => setMoves(ms => [...ms, { id: nextId.current++, source: '', to: '', qty: '' }]))}
                    onMove={(id, p) => edit(() => setMoves(ms => (p ? ms.map(m => (m.id === id ? { ...m, ...p } : m)) : ms.filter(m => m.id !== id))))}
                    months={months} period={period} loading={isFetching && !loaded} running={run.isPending}
                    error={run.error ? message(run.error, 'No se pudo hacer la simulación') : null}
                    demand={demand} onDemand={v => edit(() => setDemand(v))}
                    onMonths={changeMonths}
                    onChange={(key, v) => (key.startsWith('new:')
                        ? patchDraft(Number(key.slice(4)), { qty: v })
                        : edit(() => setQtys(q => ({ ...q, [key]: v }))))}
                    onReset={() => edit(() => { setQtys({}); setDemand(''); setMoves([]); })}
                    onRun={() => run.mutate()} onClose={() => setModal(false)}
                />
            )}
        </div>
    );
}
