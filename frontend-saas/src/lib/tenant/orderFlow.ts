import { serverDate } from '@/lib/dates';
import { normalizeOrderStatus } from './orders/types';

export interface FlowItem { status?: string | null; at_last_step?: boolean | null; scheduled_at?: string | null }

/** Estados que no corresponden desde el actual: se avanza por fases y se entrega en la última. */
export function blockedStatuses(item: FlowItem): Record<string, string> {
    switch (normalizeOrderStatus(item.status)) {
        case 'cancelado': {
            const why = 'Orden cancelada: crea una nueva';
            return { pendiente: why, en_proceso: why, entregado: why };
        }
        case 'entregado': return { pendiente: 'Ya fue entregada', en_proceso: 'Ya fue entregada' };
        case 'en_proceso': return {
            pendiente: 'Ya está en proceso',
            ...(item.at_last_step ? {} : { entregado: 'Avanza primero hasta la última fase' }),
        };
        default: return { entregado: 'Primero inicia el proceso' };
    }
}

export type Urgency = 'overdue' | 'today' | 'upcoming' | 'unscheduled';

export function getUrgency(scheduledAt?: string | null, status?: string | null): Urgency {
    if (!scheduledAt) return 'unscheduled';
    if (['entregado', 'cancelado'].includes(normalizeOrderStatus(status))) return 'upcoming';

    const d = serverDate(scheduledAt);
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfTomorrow = new Date(startOfToday);
    startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);

    if (d < startOfToday) return 'overdue';
    if (d >= startOfToday && d < startOfTomorrow) return 'today';
    return 'upcoming';
}

/** Días sin moverse para avisar. */
export const STALE_DAYS = 3;

/** «4 días en esta fase» / «4 días sin iniciar», o null. Una pendiente con fecha programada no cuenta. */
export function staleText(o: FlowItem & { current_step?: string | null; step_since?: string | null; created_at?: string | null }): string | null {
    const status = normalizeOrderStatus(o.status);
    const active = status === 'en_proceso' && !!o.current_step;
    const since = active ? o.step_since : status === 'pendiente' && !o.scheduled_at ? o.created_at : null;
    if (!since) return null;
    const days = Math.floor((Date.now() - serverDate(since).getTime()) / 86_400_000);
    return days >= STALE_DAYS ? `${days} días ${active ? 'en esta fase' : 'sin iniciar'}` : null;
}

/** Orden de trabajo de las tarjetas: prioritarias, luego por fecha programada (atrasadas arriba); sin fecha, al final. */
export function byWorkOrder<T extends { scheduled_at?: string | null; planes?: { plan?: { is_priority?: boolean } | null }[] | null }>(a: T, b: T): number {
    const pr = (o: T) => (o.planes?.some((p) => p.plan?.is_priority) ? 0 : 1);
    const at = (o: T) => (o.scheduled_at ? serverDate(o.scheduled_at).getTime() : Infinity);
    const d = pr(a) - pr(b);
    if (d) return d;
    const [x, y] = [at(a), at(b)];
    return x === y ? 0 : x < y ? -1 : 1;
}
