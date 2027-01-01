'use client';

import { useState } from 'react';
import { CreditCard, Loader2 } from 'lucide-react';

/** Botón que abre Mercado Pago. `onPay` redirige; si falla, muestra el motivo debajo. */
export default function PayButton({ onPay, label = 'Pagar con Mercado Pago', className = '', errorClassName = 'text-rose-600' }: {
    onPay: () => Promise<void>;
    label?: string;
    className?: string;
    errorClassName?: string;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const pay = async () => {
        setBusy(true);
        setError(null);
        try {
            await onPay();
            // Se queda «cargando» mientras el navegador cambia de página; si la familia vuelve atrás, se libera
            setTimeout(() => setBusy(false), 6000);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'No se pudo abrir el pago.');
            setBusy(false);
        }
    };

    return (
        <>
            <button
                type="button"
                onClick={pay}
                disabled={busy}
                className={className || 'inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0077C8] px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-[#0066ad] disabled:opacity-70'}
            >
                {busy ? <Loader2 size={16} className="animate-spin" /> : <CreditCard size={16} />}
                {busy ? 'Abriendo el pago…' : label}
            </button>
            {error && <p role="alert" className={`mt-2 text-xs font-medium ${errorClassName}`}>{error}</p>}
        </>
    );
}
