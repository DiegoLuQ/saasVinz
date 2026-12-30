import { normalizeOrderStatus } from './orders/types';

/** Marca de cobro (`oc_financial`): null = sin registro (órdenes cerradas antes de existir la marca). */
export interface OrderPayment {
    payment_status?: 'pending' | 'paid' | string | null;
    payment_method?: string | null;
    paid_at?: string | null;
    paid_amount?: number | null;
}

export const PAYMENT_METHODS: Record<string, string> = {
    efectivo: 'Efectivo', transferencia: 'Transferencia', tarjeta: 'Tarjeta', otro: 'Otro',
};

export interface PaymentState { kind: 'paid' | 'pending' | 'difference'; label: string; cls: string; missing: number }

const clp = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });

/** Qué mostrar: Pagada · Por cobrar · Falta $X (el total subió después de cobrar). null = nada. */
export function paymentState(fin: OrderPayment | null | undefined, total?: number | null, status?: string | null): PaymentState | null {
    const amount = total || 0;
    if (!fin?.payment_status || amount <= 0 || normalizeOrderStatus(status) === 'cancelado') return null;
    const amber = 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/25';
    if (fin.payment_status !== 'paid') return { kind: 'pending', label: 'Por cobrar', cls: amber, missing: amount };
    const missing = amount - (fin.paid_amount ?? amount);
    if (missing > 0.5) return { kind: 'difference', label: `Falta ${clp.format(missing)}`, cls: amber, missing };
    return { kind: 'paid', label: 'Pagada', cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25', missing: 0 };
}
