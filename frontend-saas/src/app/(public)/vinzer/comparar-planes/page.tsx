import type { Metadata } from 'next';
import { siteUrl } from '@/lib/vinzer/site';
import { fetchPlanHighlights, fetchPublicPlans, planCode, type PlanHighlight, type PublicPlan } from '@/lib/api/plans';
import { planCta, VINZER_WHATSAPP } from '@/lib/vinzer/planCta';
import { ComparePlansView, type CompareSection } from '@/components/vinzer/ComparePlansView';

export const metadata: Metadata = {
    title: 'Planes de Vinzer | Software para crematorios de mascotas',
    // Sin nombres de planes: salen de la base y el SuperAdmin puede renombrarlos.
    description: 'Compara las herramientas de Vinzer para organizar tu crematorio de mascotas. Revisa las funciones disponibles en cada plan y encuentra la opción adecuada para tu operación.',
    robots: {
        index: true,
        follow: true,
    },
    alternates: { canonical: siteUrl('/comparar-planes') },
};

const formatCLP = (value: number) => new Intl.NumberFormat('es-CL').format(Math.round(value));


async function fetchAnnualDiscount(): Promise<{ pct: number; launch: boolean } | null> {
    try {
        const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const r = await fetch(`${baseUrl}/api/public/plans/annual-discount`, { next: { revalidate: 300, tags: ['public-plans'] } });
        return r.ok ? await r.json() : null;
    } catch {
        return null;
    }
}

/**
 * Tabla comparativa completa. Precios, topes y funciones salen de la base:
 * las funciones son las marcadas en Admin → Planes → «Funciones en la web», y
 * qué plan tiene cada una se calcula de sus módulos y características.
 */
export default async function CompararPlanesPage() {
    const [rawPlans, highlights, discount] = await Promise.all([fetchPublicPlans(), fetchPlanHighlights(), fetchAnnualDiscount()]);
    // Orden = «Orden» de cada plan en Admin → Planes (display_order).
    const plans: PublicPlan[] = [...(rawPlans ?? [])].sort((a, b) => (a.display_order - b.display_order) || (a.price - b.price));
    const pct = discount?.pct ?? 0;

    // Créditos IA: precio del crédito adicional por plan (CLP con el tipo de cambio fijo).
    const creditPrices = plans.map((p) => p.ai_extra_credit_clp ?? 0).filter((v) => v > 0);
    const maxCredit = Math.max(0, ...creditPrices);
    const minCredit = creditPrices.length ? Math.min(...creditPrices) : 0;
    const usesAi = (p: PublicPlan) => (p.ai_monthly_credits ?? 0) > 0 || !!p.offers?.includes('certificados:redes');

    const sections: CompareSection[] = [
        {
            category: 'Precios y facturación',
            rows: [
                { name: 'Precio mensual', description: 'Valor mensual en pesos chilenos (CLP)', cells: plans.map((p) => (p.price > 0 ? `$${formatCLP(p.price)} / mes` : 'Gratis')) },
                {
                    name: 'Pago anual',
                    description: pct > 0 ? `Pagando el año completo tienes ${pct} % de descuento` : 'Valor del año completo',
                    cells: plans.map((p) => (p.price > 0 && p.annual_price ? `$${formatCLP(p.annual_price)} / año` : p.price > 0 ? 'Solo mensual' : 'No aplica')),
                },
                { name: 'Permanencia mínima', description: 'Compromiso de permanencia', cells: plans.map(() => 'Sin contrato') },
            ],
        },
        {
            category: 'Volumen y capacidad',
            rows: [
                { name: 'Órdenes de cremación al mes', description: 'Órdenes que puedes ingresar por mes calendario', cells: plans.map((p) => `${p.max_orders} / mes`) },
                { name: 'Usuarios incluidos', description: 'Cuentas para tu equipo', cells: plans.map((p) => `${p.max_users} ${p.max_users === 1 ? 'usuario' : 'usuarios'}`) },
                {
                    name: 'Créditos de homenaje IA incluidos',
                    description: '1 crédito = 1 diseño con IA para una mascota. Se renuevan cada mes.',
                    cells: plans.map((p) => {
                        const n = p.ai_monthly_credits ?? 0;
                        return n > 0 ? `${n} créditos / mes · hasta ${n} ${n === 1 ? 'mascota' : 'mascotas'}` : 'No incluye';
                    }),
                },
                {
                    name: 'Valor crédito adicional (recarga)',
                    description: 'Precio por crédito extra, en pesos chilenos. No vence.',
                    cells: plans.map((p) => {
                        const clp = p.ai_extra_credit_clp ?? 0;
                        if (!clp) return false;
                        const tier = creditPrices.length > 1 && clp === minCredit ? ' · tarifa mayorista'
                            : clp < maxCredit ? ' · tarifa preferencial' : '';
                        return `$${formatCLP(clp)} CLP c/u${tier}`;
                    }),
                },
                {
                    name: 'Intentos por diseño',
                    description: 'Cada crédito permite volver a generar el diseño',
                    cells: plans.map((p) => (usesAi(p) ? `Hasta ${p.ai_attempts_per_credit ?? 3} intentos por plantilla` : false)),
                },
            ],
        },
        ...groupHighlights(highlights ?? []).map(([group, items]) => ({
            category: group,
            rows: items.map((h) => ({ name: h.label, description: h.description || undefined, cells: plans.map((p) => !!p.offers?.includes(h.key)) })),
        })),
    ];

    const highlightCol = plans.findIndex((p) => planCode(p) === 'PRO');

    return (
        <ComparePlansView
            plans={plans.map((p) => ({
                name: p.name,
                price: p.price,
                comparePrice: p.compare_price ?? null,
                cta: planCta(p.name, p.price, p.code),
            }))}
            sections={sections}
            highlightCol={highlightCol}
            pct={pct}
            launch={!!discount?.launch}
            whatsappBase={VINZER_WHATSAPP}
        />
    );
}

/** Agrupa las funciones por su grupo, respetando el orden configurado. */
function groupHighlights(items: PlanHighlight[]): [string, PlanHighlight[]][] {
    const groups = new Map<string, PlanHighlight[]>();
    for (const h of items) {
        const list = groups.get(h.group) ?? [];
        list.push(h);
        groups.set(h.group, list);
    }
    return [...groups.entries()];
}
