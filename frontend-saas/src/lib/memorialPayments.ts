/** Pago en línea de memoriales (Mercado Pago). La familia paga en la página de Mercado Pago. */

export interface MemorialPaymentStatus {
    id: string;
    kind: 'new' | 'upgrade' | 'renewal';
    status: 'created' | 'pending' | 'approved' | 'rejected' | 'cancelled' | 'refunded' | 'review';
    /** El memorial ya quedó activo / mejorado */
    applied: boolean;
    pet_name: string;
    plan: string;
    amount: number;
    currency: string;
    checkout_url: string | null;
    /** Mascotas que aún puede agregar sin costo */
    pets_left?: number;
    memorial_uuid: string | null;
    memorial_url: string | null;
}

export interface PendingCharge {
    pet_name: string;
    pending: boolean;
    /** Mercado Pago está configurado */
    online: boolean;
    /** Cobro que Mercado Pago está revisando: no se ofrece pagar otra vez */
    in_process?: string | null;
    plan?: string;
    amount?: number;
    currency?: string;
    /** Precio fundador (cupo reservado una hora al abrir el pago) */
    founder?: boolean;
    normal_price?: number;
    /** Cada 2 años; null = contrato sin vencimiento */
    renewal_price?: number | null;
}

const FALLBACK = 'No pudimos conectar en este momento. Intenta de nuevo.';

async function json<T>(r: Response): Promise<T> {
    const body = await r.json().catch(() => null);
    if (!r.ok) throw new Error(typeof body?.detail === 'string' ? body.detail : FALLBACK);
    return body as T;
}

export const payPath = (memorialUuid: string) => `/memorials/pagar/${memorialUuid}`;

export const getPendingCharge = (memorialUuid: string) =>
    fetch(`/api/public/memorial-payments/memorial/${memorialUuid}`, { cache: 'no-store' }).then((r) => json<PendingCharge>(r));

export const getPaymentStatus = (id: string) =>
    fetch(`/api/public/memorial-payments/${id}`, { cache: 'no-store' }).then((r) => json<MemorialPaymentStatus>(r));

async function open(r: Response): Promise<void> {
    const { url } = await json<{ url: string }>(r);
    window.location.href = url;
}

/** Paga un memorial pendiente: lleva a Mercado Pago. `amount` = precio en pantalla: si ya cambió, avisa en vez de cobrar otro. */
export const payPending = async (memorialUuid: string, amount?: number) =>
    open(await fetch(`/api/public/memorial-payments/memorial/${memorialUuid}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: amount ?? null }),
    }));

/** Sube de plan o renueva desde la gestión (con PIN): lleva a Mercado Pago. */
export const payFromManage = async (memorialUuid: string, accessKey: string, what: { plan: string } | { renew: true }, amount: number) =>
    open(await fetch(`/api/internal/memorials/${memorialUuid}/manage/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'access-key': accessKey },
        body: JSON.stringify({ ...what, amount }),
    }));
