'use client';

/**
 * Planes de memorial que Vinzer vende a las familias (Recuerdo / Eterno / Infinito).
 * Precio y límites viven en la base (Admin → Memoriales → «Planes y precios», rec_plans);
 * aquí solo se leen (`GET /api/public/memorial-plans`) y se convierten en textos.
 * Partner = el plan de los memoriales de crematorios (no se vende).
 */
import { useEffect, useState } from 'react';

/** biennial = la primera compra cubre 2 años y se renueva cada 2 al `renewal_price` */
export type MemorialBilling = 'biennial' | 'yearly' | 'one_time' | 'included';

export interface MemorialPlanFeatures {
    max_images: number;
    max_dedications: number;
    max_dedication_chars: number;
    max_melodies: number;
    qr: boolean;
    timeline: boolean;
    max_timeline: number;
    max_videos: number;
    max_voice: number;
    expired_images: number;
    expired_dedications: number;
    /** Mascotas por contrato, cada una con su memorial completo (memorial_contracts) */
    max_pets?: number;
    /** Claro familiar en el Jardín Vinzer; falso mientras el jardín no esté publicado (lo calcula el backend) */
    family_garden?: boolean;
    /** Escenarios de diseño incluidos (normal/altar/cielo/constelacion). Sin dato = solo Santuario Sereno. */
    scenarios?: string[];
}

/** Orden fijo de los escenarios y sus nombres (mismo que backend memorial_plans.SCENARIOS). */
export const SCENARIO_ORDER = ['normal', 'altar', 'cielo', 'constelacion'] as const;
export const SCENARIO_LABELS: Record<string, string> = {
    normal: 'Santuario Sereno', altar: 'Altar de Luz', cielo: 'Jardín Celestial', constelacion: 'Constelación Eterna',
};

/** Escenarios que incluye un plan (sin dato o vacío = solo Santuario Sereno, como el backend). */
export function scenariosOf(features?: Partial<MemorialPlanFeatures> | null): string[] {
    const chosen = new Set(Array.isArray(features?.scenarios) ? features!.scenarios : []);
    const out = SCENARIO_ORDER.filter((s) => chosen.has(s)) as string[];
    return out.length ? out : ['normal'];
}

/** Primer plan (en el orden dado) que incluye ese escenario, para «Disponible en plan X». */
export function planWithScenario(plans: MemorialPlanInfo[], scenario: string): MemorialPlanInfo | undefined {
    return plans.find((p) => scenariosOf(p.features).includes(scenario));
}

export interface MemorialPlanInfo {
    id?: number;
    key: string;
    name: string;
    kind?: string;
    price: number;
    original_price?: number;
    final_price?: number;
    /** Precio sin la campaña fundadora */
    normal_price?: number;
    founder_price?: number | null;
    renewal_price?: number | null;
    /** Campaña de los primeros memoriales pagados */
    founder?: { available: boolean; remaining: number; limit: number };
    discount_percent?: number;
    discount_label?: string | null;
    currency: string;
    billing: MemorialBilling;
    description?: string | null;
    highlight?: boolean;
    sort_order?: number;
    is_active?: boolean;
    features: MemorialPlanFeatures;
}

const base = { max_dedication_chars: 500, expired_images: 3, expired_dedications: 5 };

/** Solo mientras carga la API (precio normal, valores de la migración d4f6b8c0e2a5). */
export const FALLBACK_MEMORIAL_PLANS: MemorialPlanInfo[] = [
    { key: 'recuerdo', name: 'Recuerdo', price: 28990, renewal_price: 5990, currency: 'CLP', billing: 'biennial', description: 'Su recuerdo, siempre cerca.',
      features: { ...base, max_images: 10, max_dedications: 30, max_melodies: 1, qr: false, timeline: false, max_timeline: 0, max_videos: 0, max_voice: 0, scenarios: ['normal', 'altar'] } },
    { key: 'eterno', name: 'Eterno', price: 47990, renewal_price: 9990, currency: 'CLP', billing: 'biennial', highlight: true, description: 'Su historia completa, en una línea de tiempo.',
      features: { ...base, max_pets: 2, max_images: 30, max_dedications: 120, max_melodies: 3, qr: true, timeline: true, max_timeline: 20, max_videos: 0, max_voice: 0, scenarios: ['normal', 'altar', 'cielo'] } },
    { key: 'infinito', name: 'Infinito', price: 84990, renewal_price: 14990, currency: 'CLP', billing: 'biennial', description: 'Todos sus recuerdos, con su voz y un video.',
      features: { ...base, max_pets: 3, max_images: 50, max_dedications: 250, max_melodies: 3, qr: true, timeline: true, max_timeline: 25, max_videos: 1, max_voice: 1, scenarios: [...SCENARIO_ORDER] } },
];

let cache: Promise<MemorialPlanInfo[]> | null = null;

export function fetchMemorialPlans(): Promise<MemorialPlanInfo[]> {
    if (!cache) {
        cache = fetch('/api/public/memorial-plans')
            .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
            .then((rows: MemorialPlanInfo[]) => (Array.isArray(rows) && rows.length ? rows : FALLBACK_MEMORIAL_PLANS))
            .catch(() => { cache = null; return FALLBACK_MEMORIAL_PLANS; });
    }
    return cache;
}

/** Planes vigentes; mientras cargan, los valores por defecto. */
export function useMemorialPlans(): MemorialPlanInfo[] {
    return useMemorialPlansState().plans;
}

/** Igual que useMemorialPlans, indicando si ya llegaron los planes de la API. */
export function useMemorialPlansState(): { plans: MemorialPlanInfo[]; loaded: boolean } {
    const [state, setState] = useState<{ plans: MemorialPlanInfo[]; loaded: boolean }>({ plans: FALLBACK_MEMORIAL_PLANS, loaded: false });
    useEffect(() => {
        let alive = true;
        fetchMemorialPlans().then((p) => { if (alive) setState({ plans: p, loaded: true }); });
        return () => { alive = false; };
    }, []);
    return state;
}

/** 24990 → «24.990» (en inglés «24,990»). */
export const formatPrice = (price: number, en = false) =>
    String(Math.round(price)).replace(/\B(?=(\d{3})+$)/g, en ? ',' : '.');

/** Lo ya pagado que se descuenta al mejorar (igual que `paid_credit` del backend): contrato
 *  confirmado y en la misma moneda. Pendiente, contrato anual o cortesía = 0. */
export function paidCredit(
    m: { price?: number | null; currency?: string | null; billing?: string | null; status?: string | null } | undefined,
    currency: string,
): number {
    if (!m || (m.billing !== 'one_time' && m.billing !== 'biennial') || m.status === 'pending' || (m.currency || 'USD') !== currency) return 0;
    return Math.max(0, m.price || 0);
}

/** Precio del plan `p` para quien ya tiene un memorial (igual que `price_for` del backend, sin restar lo pagado). */
export function priceForMemorial(p: MemorialPlanInfo, m: Parameters<typeof paidCredit>[0] & { is_founder?: boolean }): number {
    const paid = (m.billing === 'one_time' || m.billing === 'biennial') && m.status !== 'pending';
    if (!paid) return p.price;
    return m.is_founder && p.founder_price != null ? p.founder_price : (p.normal_price ?? p.price);
}

/** «$5.990 CLP cada 2 años» */
export const renewalText = (price: number, currency: string, en = false) =>
    `$${formatPrice(price, en)} ${currency} ${en ? 'every 2 years' : 'cada 2 años'}`;

export function planPeriod(billing: MemorialBilling | string | null | undefined, en = false): string {
    if (billing === 'biennial') return en ? 'for 2 years' : 'por 2 años';
    if (billing === 'one_time') return en ? 'one-time payment' : 'pago único';
    if (billing === 'included') return en ? 'included' : 'incluido';
    return en ? '/ year' : '/ año';
}

export type CompareValue = string | boolean;
export interface CompareRow { label: string; values: CompareValue[] }

const STAYS: Record<string, [string, string]> = {
    biennial: ['2 años, renovable', '2 years, renewable'],
    yearly: ['12 meses, renovable', '12 months, renewable'],
    one_time: ['Sin vencimiento', 'No expiration'],
};

/** Filas de comparación construidas desde los límites de cada plan. */
export function compareRows(plans: MemorialPlanInfo[], en = false): CompareRow[] {
    const upTo = (n: number) => (en ? `Up to ${n}` : `Hasta ${n}`);
    return [
        { label: en ? 'Pets' : 'Mascotas', values: plans.map((p) => String(p.features.max_pets ?? 1)) },
        ...(plans.some((p) => p.features.family_garden) ? [{ label: en ? 'Family clearing in the Vinzer Garden' : 'Claro familiar en el Jardín Vinzer', values: plans.map((p) => Boolean(p.features.family_garden)) }] : []),
        { label: en ? 'Stays online' : 'Permanencia', values: plans.map((p) => STAYS[p.billing]?.[en ? 1 : 0] ?? '') },
        ...(plans.some((p) => p.billing === 'biennial' && p.renewal_price) ? [{
            label: en ? 'Renewal, every 2 years' : 'Renovación, cada 2 años',
            values: plans.map((p) => (p.billing === 'biennial' && p.renewal_price ? `$${formatPrice(p.renewal_price, en)} ${p.currency}` : false)),
        }] : []),
        { label: en ? 'Gallery photos' : 'Fotos de la galería', values: plans.map((p) => upTo(p.features.max_images)) },
        { label: en ? 'Messages of love' : 'Mensajes de cariño', values: plans.map((p) => upTo(p.features.max_dedications)) },
        { label: en ? 'Memorial designs' : 'Diseños de memorial', values: plans.map((p) => { const n = scenariosOf(p.features).length; return en ? `${n} of ${SCENARIO_ORDER.length}` : `${n} de ${SCENARIO_ORDER.length}`; }) },
        { label: en ? 'Candles, flowers and kisses' : 'Velas, flores y besos', values: plans.map(() => (en ? 'Unlimited' : 'Ilimitados')) },
        { label: en ? 'Background music' : 'Música de fondo', values: plans.map((p) => (p.features.max_melodies > 1 ? (en ? `${p.features.max_melodies} melodies to choose` : `${p.features.max_melodies} melodías a elegir`) : (en ? '1 melody' : '1 melodía'))) },
        { label: en ? 'Life timeline' : 'Línea de tiempo de su vida', values: plans.map((p) => (p.features.timeline && p.features.max_timeline > 0 ? (en ? `${p.features.max_timeline} moments` : `${p.features.max_timeline} momentos`) : false)) },
        { label: en ? 'Printable QR code' : 'Código QR para imprimir', values: plans.map((p) => p.features.qr) },
        { label: en ? '30-second video' : 'Video de 30 segundos', values: plans.map((p) => p.features.max_videos > 0) },
        { label: en ? 'Their voice (30 s audio)' : 'Su voz (audio de 30 s)', values: plans.map((p) => p.features.max_voice > 0) },
        { label: en ? 'Private memorial with PIN' : 'Memorial privado con PIN', values: plans.map(() => true) },
    ];
}

const familyGardenText = (en = false) => en
    ? 'A clearing for your family in the Vinzer Garden, where your pets are together. It opens when you add the second one'
    : 'Un claro para tu familia en el Jardín Vinzer, donde tus mascotas están juntas. Se abre cuando agregas a la segunda';

/** Lo más importante de cada plan, para las tarjetas. */
export function planHighlights(p: Pick<MemorialPlanInfo, 'features' | 'billing'>, en = false): string[] {
    const f = p.features;
    const out = [
        en ? `Up to ${f.max_images} photos` : `Hasta ${f.max_images} fotos`,
        en ? `Up to ${f.max_dedications} messages · unlimited candles` : `Hasta ${f.max_dedications} mensajes · velas ilimitadas`,
        f.max_melodies > 1 ? (en ? `${f.max_melodies} melodies to choose from` : `${f.max_melodies} melodías a elegir`) : (en ? 'Background melody' : 'Melodía de fondo'),
    ];
    const nSc = scenariosOf(f).length;
    out.push(nSc >= SCENARIO_ORDER.length ? (en ? 'All memorial designs' : 'Todos los diseños de memorial') : (nSc === 1 ? (en ? 'Standard memorial design' : 'Diseño estándar de memorial') : (en ? `${nSc} memorial designs` : `${nSc} diseños de memorial`)));
    if (f.timeline && f.max_timeline > 0) out.push(en ? `Life timeline (${f.max_timeline} moments)` : `Línea de tiempo (${f.max_timeline} momentos)`);
    if ((f.max_pets ?? 1) > 1) out.push(en ? `${f.max_pets} pets, each with a complete memorial` : `${f.max_pets} mascotas, cada una con su memorial completo`);
    if (f.family_garden) out.push(familyGardenText(en));
    if (f.qr) out.push(en ? 'Printable QR code' : 'Código QR para imprimir');
    if (f.max_videos > 0) out.push(en ? '30-second video' : 'Un video de 30 segundos');
    if (f.max_voice > 0) out.push(en ? 'Their voice, 30 seconds' : 'Su voz, 30 segundos');
    out.push(p.billing === 'included' ? (en ? 'No cost and no expiration date' : 'Sin costo y sin fecha de vencimiento') : p.billing === 'biennial' ? (en ? '2 years online, renewable' : '2 años en línea, renovable') : p.billing === 'one_time' ? (en ? 'Forever, no renewals' : 'Para siempre, sin renovaciones') : (en ? '12 months, renewable at the same price' : '12 meses, renovable al mismo precio'));
    return out;
}
