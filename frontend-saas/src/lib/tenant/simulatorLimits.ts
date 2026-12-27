/** Hasta dónde conviene una simulación: otras cantidades, límite por plan y cambios de plan. */
import { dec, type PriceTable, type SimConfig, type SimResult } from './priceSimulator';

/** Se mide en ganancia si están todos los costos; si no, en ventas. */
export const metricOf = (r: SimResult): 'margin' | 'sales' =>
    (r.totals.base.margin !== null && r.totals.sim.margin !== null ? 'margin' : 'sales');

export interface VolumeRow { units: number; sales: number; margin: number | null; tag: 'sim' | 'even' | 'typed' | null }

/** Ventas (y ganancia) si se venden otras cantidades con la misma mezcla de planes y precios. */
export function volumeRows(r: SimResult, typed: number[] = []): VolumeRow[] {
    const { base, sim } = r.totals;
    if (sim.units <= 0) return [];
    const row = (units: number, tag: VolumeRow['tag']): VolumeRow => ({
        units, tag, sales: (sim.sales / sim.units) * units, margin: sim.margin === null || base.margin === null ? null : (sim.margin / sim.units) * units,
    });
    const step = sim.units >= 10 ? 1 : 10; // con pocas ventas, un decimal
    const m = metricOf(r);
    const each = (sim[m] ?? 0) / sim.units;
    const even = each > 0 && (base[m] ?? 0) > 0 ? (base[m] as number) / each : null;
    const rows = [row(sim.units, 'sim')];
    const add = (u: number, tag: VolumeRow['tag']) => { if (u > 0 && !rows.some(x => Math.abs(x.units - u) < 0.05)) rows.push(row(u, tag)); };
    if (even !== null) add(even, 'even');
    typed.forEach(u => add(u, 'typed'));
    [1.1, 0.9, 0.8, 0.7].forEach(f => add(Math.round(sim.units * f * step) / step, null));
    return rows.sort((a, b) => b.units - a.units);
}

export interface PlanLimit { key: string; name: string; units: number; /** Ventas que puede perder (o que le faltan) ese plan solo */ room: number | null; pct: number | null; all: boolean }

/** Cuánto puede bajar cada plan, uno a la vez, antes de quedar peor que hoy. `gain` < 0 = ya se queda
 *  peor y `room` son las ventas que faltan. room null = ese plan no deja nada por venta. */
export function planLimits(r: SimResult): { gain: number; metric: 'margin' | 'sales'; rows: PlanLimit[] } {
    const m = metricOf(r);
    const gain = (r.totals.sim[m] ?? 0) - (r.totals.base[m] ?? 0);
    const rows = r.plans.filter(p => p.sim.units > 0.005).map((p): PlanLimit => {
        const each = (p.sim[m] ?? 0) / p.sim.units;
        const base = { key: p.key, name: p.name, units: p.sim.units };
        if (each <= 0) return { ...base, room: null, pct: null, all: false };
        const need = Math.abs(gain) / each;
        const all = gain >= 0 && need >= p.sim.units;
        // Al perder se redondea hacia abajo y al faltar hacia arriba: nunca promete de más
        const room = all ? p.sim.units : (gain >= 0 ? Math.floor(need * 10 + 1e-6) : Math.ceil(need * 10 - 1e-6)) / 10;
        return { ...base, room, pct: (100 * room) / p.sim.units, all };
    });
    return { gain, metric: m, rows };
}

/** Familias que cambian de plan → cuántas salen de cada línea y a qué precio entran al otro plan:
 *  el de ese plan en el MISMO peso. Un peso en que el destino no se ofrece no puede cambiarse. */
export function resolveMoves(config: SimConfig, next: PriceTable): NonNullable<SimConfig['parts']> {
    const left = new Map(config.lines.map(l => [l.key, l.qty]));
    const tierOf = (key: string) => key.split(':')[2];
    const rest = (key: string) => key.slice(key.indexOf(':') + 1);
    return (config.moves ?? []).flatMap(mv => {
        const from = config.lines.filter(l => l.plan_key === mv.source);
        const dest = config.lines.filter(l => l.plan_key === mv.to);
        if (!from.length || !dest.length) throw new Error('Elige de qué plan salen y a cuál pasan las familias');
        if (mv.source === mv.to) throw new Error(`«${dest[0].name}» no puede pasar a sí mismo`);
        const row = next.rows.find(r => r.plan_id === Number(mv.to.slice(1)));
        const priceFor = (key: string): { price: number; cost: number } | null => {
            const tier = tierOf(key);
            const cost = dest[0].cost;
            const same = dest.find(d => (config.target ? tierOf(d.key) === tier : rest(d.key) === rest(key)));
            const i = next.tiers.findIndex(t => String(t.id) === tier);
            if (config.target && tier === '0' && i < 0) return null; // sin peso conocido: no se sabe su precio
            if (same) return { price: same.price, cost: same.cost };
            if (config.target) {
                // Plan sin ventas con su precio escrito a mano: vale en todos los pesos
                const typed = dest.find(d => tierOf(d.key) === '0' && d.base_qty === 0 && d.price !== d.base_price);
                if (typed && row?.cells[i]?.kind !== 'none') return { price: typed.price, cost };
            }
            if (row && i >= 0) return row.cells[i].kind === 'none' ? null : { price: row.cells[i].price - (config.target ? 0 : next.tiers[i].surcharge), cost };
            if (config.target) return null;
            return { price: (dest.find(d => tierOf(d.key) === '0') ?? dest[0]).price, cost };
        };
        const able = from.map(l => ({ l, to: priceFor(l.key), qty: left.get(l.key) ?? 0 })).filter(x => x.to && x.qty > 0);
        const room = able.reduce((a, x) => a + x.qty, 0);
        if (mv.qty > room + 0.05) {
            throw new Error(`Solo ${dec(room)} de «${from[0].name}» pueden pasar a «${dest[0].name}»: el resto no tiene un peso en que se ofrezca, o ya se cambió`);
        }
        return able.map(({ l, to, qty }) => {
            const n = Math.min(qty, (mv.qty * qty) / room);
            left.set(l.key, qty - n);
            return { line: l.key, plan_key: mv.to, name: dest[0].name, qty: n, price: to!.price, cost: to!.cost };
        });
    });
}

/** «10 familias de X pasan a Y» (pantalla y PDF). */
export function moveNotes(config: SimConfig): string[] {
    const name = (k: string) => config.lines.find(l => l.plan_key === k)?.name ?? 'otro plan';
    return (config.moves ?? []).map(m => `${dec(m.qty)} al mes de ${name(m.source)} pasan a ${name(m.to)}, al precio de su mismo peso.`);
}
