/** Centro de costos de Vinzer (backend: api/internal/creator/expenses, services/expenses.py). */
export const EXPENSES_API = '/api/internal/creator/expenses';
export const EXPENSES_KEY = ['admin', 'expenses'] as const;

export type Currency = 'CLP' | 'USD';
export type DueState = 'overdue' | 'soon' | 'scheduled';

export interface ExpenseFields {
    name: string; category: string; frequency: string; currency: Currency; amount: number;
    start_date: string; next_payment_on: string | null; notes: string | null; is_active: boolean;
}
export interface Expense extends ExpenseFields {
    id: number; amount_clp: number; monthly_clp: number; due_state: DueState | null;
    payments_count: number; paid_total_clp: number;
}
export interface Payment {
    id: number; expense_id: number; expense_name: string; category: string; due_on: string | null; paid_on: string;
    currency: Currency; amount: number; exchange_rate: number | null; amount_clp: number; notes: string | null;
    has_file: boolean; file_name: string | null; file_size: number | null;
}
export interface PendingItem {
    expense_id: number; name: string; category: string; due_on: string; currency: Currency; amount: number;
    amount_clp: number; state: DueState; payable: boolean;
}
export interface SeriesMonth { month: string; paid: number; income: number }
export interface Summary {
    month: string; is_current: boolean; is_future: boolean; usd_clp_rate: number;
    paid: number; previous_paid: number; pending: number; overdue: number; monthly_average: number;
    income: { subscriptions: number; ai_credits: number; memorials: number; total: number }; result: number;
    by_category: { category: string; paid: number; pending: number }[];
    pending_items: PendingItem[]; payments: Payment[]; series: SeriesMonth[];
}
export interface ExpensesMeta {
    categories: { key: string; label: string }[];
    frequencies: { key: string; label: string; months: number }[];
    usd_clp_rate: number; due_soon_days: number;
}

export const clp = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('es-CL')}`;
export const money = (n: number, currency: Currency) => currency === 'CLP' ? clp(n)
    : `USD ${n.toLocaleString('es-CL', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
export const monthShort = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1].slice(0, 3)} ${ym.slice(2, 4)}`;

export function shiftMonth(ym: string, n: number): string {
    const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
    return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

/** 'AAAA-MM-DD' + meses, sin pasarse del último día del mes. */
export function addMonths(iso: string, months: number): string {
    const ym = shiftMonth(iso.slice(0, 7), months);
    const last = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
    return `${ym}-${String(Math.min(Number(iso.slice(8, 10)), last)).padStart(2, '0')}`;
}

export const fileUrl = (paymentId: number) => `${EXPENSES_API}/payments/${paymentId}/file`;

export const DUE_META: Record<DueState, { label: string; cls: string }> = {
    overdue: { label: 'Vencido', cls: 'bg-red-500/15 text-red-200 border-red-500/30' },
    soon: { label: 'Por vencer', cls: 'bg-amber-500/15 text-amber-200 border-amber-500/30' },
    scheduled: { label: 'Programado', cls: 'bg-white/5 text-white/60 border-white/10' },
};
