import type { Metadata } from 'next';
import { siteUrl } from '@/lib/vinzer/site';
import { fetchPublicPlans, planCode } from '@/lib/api/plans';
import CrearCuentaClient from '@/components/vinzer/CrearCuentaClient';

export const metadata: Metadata = {
    title: 'Crear cuenta para tu crematorio | Vinzer',
    description: 'Crea la cuenta de tu crematorio en Vinzer y comienza a organizar tus solicitudes, órdenes y seguimiento de servicios.',
    alternates: { canonical: siteUrl('/crear-cuenta') },
};

export default async function CrearCuentaPage({ searchParams }: { searchParams: Promise<{ plan?: string; ciclo?: string }> }) {
    const { plan: wanted, ciclo } = await searchParams;
    const plan = wanted ? (await fetchPublicPlans())?.find((p) => planCode(p) === wanted.toUpperCase() && p.price > 0) : undefined;
    if (!plan) return <CrearCuentaClient />;
    const annual = ciclo === 'annual' && !!plan.annual_price;
    return <CrearCuentaClient chosen={{ code: planCode(plan), name: plan.name, annual, price: annual ? plan.annual_price! : plan.price }} />;
}
