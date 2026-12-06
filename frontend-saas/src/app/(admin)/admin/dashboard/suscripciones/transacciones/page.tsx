import { redirect } from 'next/navigation';

/** «Historial de Cobros» era la misma lista (mismo API) que «Transacciones y Recibos»: quedó una sola. */
export default function HistorialCobrosRedirect() {
    redirect('/dashboard/transacciones');
}
