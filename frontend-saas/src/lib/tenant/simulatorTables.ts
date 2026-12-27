/**
 * Tablas de precios del simulador: la actual y la que se prueba (con lo escrito a mano). Se
 * guardan con la simulación, así el PDF de mañana muestra los precios de hoy.
 */
import { NOTES, WINDOWS, clp, dec, getPriceTable, type Baseline, type PriceTable, type SimConfig, type SimTables, type Source } from './priceSimulator';

/** Tabla que se prueba = la elegida (o la actual) con los precios de la simulación encima. */
export function applyPrices(base: PriceTable, config: SimConfig): PriceTable {
    const list = base.value === 'general' ? '0' : base.value;
    const byKey = new Map(config.lines.map(l => [l.key, l.price]));
    /** Clave de la línea: `tabla:plan:tramo` al simular con otra tabla; si no, `plan:tabla:tramo:tamaño`. */
    const typed = (planId: number, tierId: number): number | undefined => {
        if (config.target) return byKey.get(`${base.value}:${planId}:${tierId}`);
        const start = `${planId}:${list}:${tierId}:`;
        return config.lines.find(l => l.key.startsWith(start))?.price;
    };
    const inGroup = (g: string | null) => !config.target || config.group == null || (g ?? '') === config.group;
    const rows = base.rows.filter(r => r.plan_id !== null && inGroup(r.group)).map(r => {
        // Sin precio por peso hay una sola línea por plan: su precio vale en todos los rangos.
        const flat = config.target ? undefined : typed(r.plan_id!, 0);
        return {
            ...r, cells: r.cells.map((c, i) => {
                const price = typed(r.plan_id!, base.tiers[i].id) ?? (list === '0' && base.surcharge ? flat : undefined);
                if (price === undefined || c.kind === 'none') return c;
                const total = Math.round(price + (config.target ? 0 : base.tiers[i].surcharge));
                return total === c.price ? c : { price: total, kind: 'cell' as const };
            }),
        };
    });
    const drafts = config.new_plans.map(p => ({
        plan_id: null, name: p.name, group: 'Plan nuevo', cells: base.tiers.map(() => ({ price: p.price, kind: 'cell' as const })),
    }));
    return { ...base, name: config.target ? base.name : `${base.name.replace(/ con tus cambios$/, '')} con tus cambios`, rows: [...rows, ...drafts] };
}

/** `data` = ventas del periodo; sin elegir tabla actual (null), se compara contra lo vendido. */
export async function loadTables(config: SimConfig, current: string | null, late = false, data?: Baseline): Promise<SimTables> {
    const [now, next] = await Promise.all([getPriceTable(current), config.target ? getPriceTable(config.target) : null]);
    const sold = data?.sold_table ?? null;
    return {
        current: now, next: applyPrices(next ?? now, config), late, sold, pairs: data?.pairs ?? null,
        view: current === null && sold?.rows.length ? 'sold' : 'table',
    };
}

export interface CompareRow {
    from: string; fromSize: string; units: number; before: number;
    to: string; toSize: string; /** null = conserva lo cobrado */ after: number | null; note: string | null;
}
/** «Antes y ahora»: cada plan y peso vendido con el plan, rango y precio que le toca hoy. */
export function compareSold(tables: SimTables, config: SimConfig): { rows: CompareRow[]; units: number; before: number; after: number } | null {
    if (!tables.pairs?.length) return null;
    const lines = new Map(config.lines.map(l => [l.key, l]));
    const rows = tables.pairs.flatMap((p): CompareRow[] => {
        const l = lines.get(p.line);
        if (!l) return [];
        // Sin un peso que calce no hay precio nuevo: conserva lo cobrado, salvo que se haya escrito uno
        const keeps = (p.note === 'no_size' || p.line.endsWith(':0:0')) && l.price === Math.round(l.base_price);
        return [{
            from: p.name, fromSize: p.size, units: p.units, before: p.price,
            to: l.name, toSize: l.size ?? '', after: keeps ? null : l.price, note: p.note ? NOTES[p.note] : null,
        }];
    });
    const sum = (f: (r: CompareRow) => number) => rows.reduce((a, r) => a + r.units * f(r), 0);
    return { rows, units: sum(() => 1), before: sum(r => r.before), after: sum(r => r.after ?? r.before) };
}

/** Mismos cortes de peso = se puede comparar celda con celda. */
export const sameTiers = (a: PriceTable, b: PriceTable) => a.tiers.length === b.tiers.length
    && a.tiers.every((t, i) => t.min === b.tiers[i].min && t.max === b.tiers[i].max);

/** % de cambio de una celda contra la tabla actual (null = no comparable). */
export function cellChange(tables: SimTables, planId: number | null, i: number): number | null {
    if (planId === null || tables.view === 'sold' || !sameTiers(tables.current, tables.next)) return null;
    const from = tables.current.rows.find(r => r.plan_id === planId)?.cells[i];
    const to = tables.next.rows.find(r => r.plan_id === planId)?.cells[i];
    if (!from || !to || from.kind === 'none' || to.kind === 'none' || !from.price) return null;
    return (100 * (to.price - from.price)) / from.price;
}

/** Cómo se hizo la simulación, en palabras (para el PDF). */
export function buildNotes(source: Source, config: SimConfig, data: Baseline | undefined): string[] {
    const out = [`Ventas de referencia: ${config.period ?? 'escritas a mano'} (${(WINDOWS.find(w => w.value === source.months)?.label ?? '').toLowerCase()}).`];
    if (data) out.push(`${data.orders} órdenes sin contar canceladas${data.without_plan ? `; ${data.without_plan} sin plan, no se simulan` : ''}.`);
    out.push(source.compare === 'charged' ? '«Hoy» es lo que se cobró de verdad en ese periodo.' : '«Hoy» es el precio vigente de esas ventas.');
    if (config.demand_pct) out.push(`Se simuló un cambio de ${config.demand_pct > 0 ? '+' : ''}${dec(config.demand_pct)} % en la cantidad de órdenes.`);
    if (!source.target || !data) return out;
    if (source.group !== null) out.push(`Planes nuevos: ${source.group ? `grupo ${source.group}` : 'los que no tienen grupo'}.`);
    if (data.precision) {
        const { exact, split, unknown } = data.precision;
        out.push(`Paso a los rangos nuevos: ${dec(exact)} planes directo, ${dec(split)} repartidos entre varios rangos y ${dec(unknown)} sin un peso que calce (conservan su valor).`);
    }
    data.splits?.slice(0, 15).forEach(s => out.push(`${s.from} se repartió en ${s.to.map(t => `${t.label}: ${dec(t.pct)} %`).join('; ')}.`));
    const names = new Map(data.plans.map(p => [p.id, `${p.name}${p.group ? ` · ${p.group}` : ''}`]));
    data.sold?.filter(s => s.to && s.to !== s.id).slice(0, 25).forEach(s => out.push(`Las ventas de ${s.name} pasaron a ${names.get(s.to!) ?? 'otro plan'}.`));
    const where = (note: string) => data.lines.filter(l => l.note === note && l.base_qty > 0).slice(0, 10).map(l => `${l.name} (${l.size})`).join(', ');
    const base = where('base_price'), off = where('not_offered');
    if (base) out.push(`Sin precio en su rango, usan el precio base: ${base}.`);
    if (off) out.push(`Planes que hoy no se ofrecen en ese rango: ${off}.`);
    return out.map(t => t.slice(0, 1000));
}

export const cellText = (c: { price: number; kind: string }) => (c.kind === 'none' ? 'No se ofrece' : clp(c.price));
