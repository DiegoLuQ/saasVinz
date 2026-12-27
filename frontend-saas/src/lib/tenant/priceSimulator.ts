/** Simulador de precios (backend services/price_simulator.py): tipos, API y formato. */
import { apiRequest } from '@/lib/tenant/api';

const BASE = '/api/internal/price-simulator';
export const SIMULATOR_FEATURE = 'dashboard:simulador';

/** Un plan, o un plan en un tamaño cuando el precio depende del peso. */
export interface BaseLine {
    key: string; plan_key: string; name: string; size: string | null;
    base_qty: number; base_price: number; base_cost: number; species: Record<string, number>;
    active?: boolean; charged_avg?: number | null;
    /** Precio y costo con que parte la simulación (los de la tabla elegida). */
    price?: number; cost?: number;
    note?: 'no_size' | 'base_price' | 'not_offered' | null;
}
export type Compare = 'today' | 'charged';
/** Contra qué se compara y con qué tabla se simula (null = precios de hoy). */
export interface Source {
    months: number; compare: Compare; target: string | null;
    /** Grupo de planes nuevos (null = todos, '' = sin grupo). */
    group: string | null;
    plan_map: Record<string, number>; splits: Record<string, Record<string, number>>;
}
export interface Baseline {
    months: number; months_used: number; period: string; by_size: boolean;
    orders: number; without_plan: number; units: number; lines: BaseLine[];
    targets: { value: string; name: string; status: string }[];
    plans: { id: number; name: string; group: string | null }[];
    sold_table: SoldTable;
    /** Solo al simular con otra tabla */
    pairs?: SoldPair[];
    sold?: { id: number; name: string; units: number; to: number | null; active: boolean }[];
    splits?: { key: string; from: string; units: number; to: { tier_id: number; label: string; pct: number }[] }[];
    precision?: { exact: number; split: number; unknown: number };
}
export interface SimLine extends BaseLine { qty: number; price: number; cost: number }
export interface NewPlan { name: string; price: number; cost: number; qty: number; source: string | null }
/** Tabla de precios completa (planes × rangos) tal como estaba ese día. */
export interface PriceTable {
    value: string; name: string; at: string; /** Plan + recargo por peso (sin precio por rango) */ surcharge: boolean;
    tiers: { id: number; label: string | null; range: string; min: number; max: number | null; surcharge: number }[];
    /** `base` = usa el precio base del plan; `none` = no se ofrece en ese peso. plan_id null = plan nuevo */
    rows: { plan_id: number | null; name: string; group: string | null; cells: { price: number; kind: 'cell' | 'base' | 'none' }[] }[];
}
/** Lo vendido en el periodo: planes × rangos de entonces (null = sin ventas). */
export interface SoldTable { ranges: string[]; rows: { name: string; active: boolean; cells: ({ units: number; price: number } | null)[] }[] }
/** Un plan y peso vendido, y la línea simulada (`line`) que lo reemplaza. */
export interface SoldPair { name: string; size: string; units: number; price: number; line: string; note: BaseLine['note'] }
export interface SimTables {
    current: PriceTable; next: PriceTable; sold?: SoldTable | null; pairs?: SoldPair[] | null;
    /** Contra qué se compara: lo vendido o una tabla de precios */
    view?: 'sold' | 'table';
    /** No venían en la simulación guardada: son las de hoy */ late: boolean }
/** Familias que cambian de un plan a otro (plan_key). */
export interface Move { source: string; to: string; qty: number }
export interface SimConfig extends Partial<Omit<Source, 'months'>> { months: number; target_name?: string | null; tables?: SimTables | null; notes?: string[]; moves?: Move[];
    /** `moves` ya repartidos por peso, con el precio del plan de destino */
    parts?: { line: string; plan_key: string; name: string; qty: number; price: number; cost: number }[];
    /** Otras cantidades probadas en «¿Y si vendo otra cantidad?» */
    volumes?: number[]; period: string | null; lines: SimLine[]; new_plans: NewPlan[]; demand_pct: number }

export interface Side {
    units: number; sales: number; avg_price: number; pct_units: number; pct_sales: number;
    margin: number | null; margin_pct: number | null;
}
export interface Pair { base: Side; sim: Side }
export interface SimResult {
    totals: Pair;
    plans: (Pair & { key: string; name: string; is_new: boolean })[];
    species: (Pair & { label: string })[];
    sizes?: (Pair & { label: string })[];
    missing_cost: string[];
    breakeven: { metric: 'margin' | 'sales'; units: number; simulated_units: number; loss_pct: number } | null;
    demand_pct: number;
}
export interface ScenarioRow { id: number; name: string; period: string | null; totals: Pair | null; updated_at: string | null }
export interface Scenario extends ScenarioRow { config: SimConfig; result: SimResult }

const send = (url: string, method: string, body?: unknown) =>
    apiRequest(`${BASE}${url}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

export const getBaseline = (s: Source): Promise<Baseline> => send('/baseline', 'POST', s);
/** null = la del catálogo de planes oficial. */
export const getPriceTable = (value: string | null): Promise<PriceTable> =>
    apiRequest(`${BASE}/price-table${value ? `?value=${value}` : ''}`);
export const runSimulation = (c: SimConfig): Promise<SimResult> => send('/simulate', 'POST', c);
export const listScenarios = (): Promise<{ items: ScenarioRow[]; max: number }> => apiRequest(`${BASE}/scenarios`);
export const getScenario = (id: number): Promise<Scenario> => apiRequest(`${BASE}/scenarios/${id}`);
export const saveScenario = (id: number | null, name: string, config: SimConfig): Promise<Scenario> =>
    send(id ? `/scenarios/${id}` : '/scenarios', id ? 'PUT' : 'POST', { name, config });
export const deleteScenario = (id: number) => send(`/scenarios/${id}`, 'DELETE');

export const WINDOWS = [
    { value: 1, label: 'Mes anterior' },
    { value: 3, label: 'Promedio de 3 meses' },
    { value: 6, label: 'Promedio de 6 meses' },
    { value: 12, label: 'Promedio de 12 meses' },
    { value: 0, label: 'Mes en curso' },
];

export const clp = (v: number) => `${v < 0 ? '-' : ''}$${Math.abs(Math.round(v)).toLocaleString('es-CL')}`;
export const signedClp = (v: number) => (Math.round(v) > 0 ? `+${clp(v)}` : clp(v));
export const dec = (v: number) => v.toLocaleString('es-CL', { maximumFractionDigits: 1 });
export const pctChange = (from: number, to: number) => (from ? (100 * (to - from)) / from : null);
/** Texto escrito → número (acepta «4,5» y «4.5» en cantidades). Vacío / inválido = 0. */
export const toQty = (s: string) => Math.max(0, Number(s.replace(',', '.')) || 0);
/** Monto en pesos: solo dígitos («120.000» → 120000). */
export const toMoney = (s: string) => Number(s.replace(/\D/g, '').slice(0, 9)) || 0;

export const NOTES = {
    base_price: 'Sin precio en este rango: usa el precio base',
    not_offered: 'Este plan no se ofrece en este rango',
    no_size: 'Sin peso que calce: conserva su valor',
};
