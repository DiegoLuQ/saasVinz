import type { PublicPlan } from '@/lib/api/plans';
import { SITE_URL } from '@/lib/vinzer/site';

/**
 * Precio para los datos estructurados (JSON-LD) de vinzer.cl, siempre desde los planes de la base
 * (Admin → Planes): rango mensual entre el plan más barato y el más caro. Sin planes = sin oferta
 * (nunca un precio escrito a mano, que se desincroniza al cambiar precios o temporadas).
 */
export function plansOfferSchema(plans: PublicPlan[] | null | undefined): Record<string, unknown> | null {
    const prices = (plans ?? [])
        .map((p) => Number(p.price))
        .filter((n) => Number.isFinite(n) && n >= 0);
    if (prices.length === 0) return null;
    return {
        '@type': 'AggregateOffer',
        priceCurrency: 'CLP',
        lowPrice: String(Math.min(...prices)),
        highPrice: String(Math.max(...prices)),
        offerCount: String(prices.length),
        url: `${SITE_URL}/comparar-planes`,
    };
}
