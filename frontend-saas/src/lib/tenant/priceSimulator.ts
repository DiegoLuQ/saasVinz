/** Simulador de precios (backend services/price_simulator.py): tipos, API y formato. */
import { apiRequest } from '@/lib/tenant/api';

const BASE = '/api/internal/price-simulator';
export const SIMULATOR_FEATURE = 'dashboard:simulador';

/** Un plan, o un plan en un tamaño cuando el precio depende del peso. */
export interface BaseLine {
    key: string; plan_key: string; name: string; size: string | null;
    base_qty: number; base_price: number; base_cost: number; species: Record<string, number>;
    active?: boolean; charged_avg?: number | null;
}
export interface Baseline {
    months: number; months_used: number; period: string; by_size: boolean;
    orders: number; without_plan: number; units: number; lines: BaseLine[];
}
export interface SimLine extends BaseLine { qty: number; price: number; cost: number }
export interface NewPlan { name: string; price: number; cost: number; qty: number; source: string | null }
export interface SimConfig { months: number; period: string | null; lines: SimLine[]; new_plans: NewPlan[]; demand_pct: number }

export interface Side {
    units: number; sales: number; avg_price: number; pct_units: number; pct_sales: number;
    margin: number | null; margin_pct: number | null;
}
export interface Pair { base: Side; sim: Side }
export interface SimResult {
    totals: Pair;
    plans: (Pair & { key: string; name: string; is_new: boolean })[];
    species: (Pair & { label: string })[];
    missing_cost: string[];
    breakeven: { metric: 'margin' | 'sales'; units: number; simulated_units: number; loss_pct: number } | null;
    demand_pct: number;
}
export interface ScenarioRow { id: number; name: string; period: string | null; totals: Pair | null; updated_at: string | null }
export interface Scenario extends ScenarioRow { config: SimConfig; result: SimResult }

const send = (url: string, method: string, body?: unknown) =>
    apiRequest(`${BASE}${url}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

export const getBaseline = (months: number): Promise<Baseline> => apiRequest(`${BASE}/baseline?months=${months}`);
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
