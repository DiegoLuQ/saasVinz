import React from 'react';
import { PAYMENT_METHODS, paymentState, type OrderPayment } from '@/lib/tenant/orderPayment';
import { formatChileDate } from '@/lib/dates';

interface Props { financial?: OrderPayment | null; total?: number | null; status?: string | null; className?: string }

/** «Pagada» / «Por cobrar» / «Falta $X» de una orden. Sin registro de cobro no muestra nada. */
export default function PaymentBadge({ financial, total, status, className = '' }: Props) {
    const p = paymentState(financial, total, status);
    if (!p) return null;
    const title = financial?.payment_status === 'paid'
        ? ['Cobrada', formatChileDate(financial.paid_at), PAYMENT_METHODS[financial.payment_method || '']].filter(Boolean).join(' · ')
        : 'Aún no se registra el pago';
    return (
        <span title={title} className={`inline-flex items-center text-[10px] font-extrabold px-2 py-0.5 rounded-md border whitespace-nowrap ${p.cls} ${className}`}>
            {p.label}
        </span>
    );
}
