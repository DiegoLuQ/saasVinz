// Botón de acción de cada plan en la web pública (tarjetas de la landing y
// /comparar-planes). Un solo lugar para el texto y el destino.
//
// FREE y los pagados (Track, NORMAL, PRO) van al registro autoservicio (/crear-cuenta); con
// ?plan=<código>&ciclo= la cuenta nueva abre el pago de ese plan. ULTRA siempre es atención de ventas.

export const VINZER_WHATSAPP = 'https://wa.me/56982395940?text=';

export type PlanCtaKind = 'free' | 'self' | 'recommended' | 'sales';

export interface PlanCta {
    label: string;
    href: string;
    kind: PlanCtaKind;
    /** Abre en otra pestaña (WhatsApp). */
    external: boolean;
}

const wa = (text: string) => `${VINZER_WHATSAPP}${encodeURIComponent(text)}`;

/** `code` = código fijo del plan (FREE, PRO, ULTRA…); sin él se usa el nombre. */
export function planCta(planName: string, price: number, code?: string | null, annual = false): PlanCta {
    const name = (code || planName).trim().toUpperCase();
    const selfServe = (label: string, kind: PlanCtaKind): PlanCta => (
        { label, kind, external: false, href: `/crear-cuenta?plan=${encodeURIComponent(name)}${annual ? '&ciclo=annual' : ''}` });

    if (name === 'ULTRA') {
        return { label: 'Contactar ventas', kind: 'sales', external: true, href: wa('Hola, quiero hablar con ventas sobre el Plan ULTRA de Vinzer, incluido el sitio web institucional.') };
    }
    if (price <= 0 || name === 'FREE') {
        return { label: 'Comenzar gratis', kind: 'free', external: false, href: '/crear-cuenta' };
    }
    if (name === 'PRO') {
        return selfServe('Elegir plan Pro', 'recommended');
    }
    return selfServe('Elegir plan', 'self');
}
