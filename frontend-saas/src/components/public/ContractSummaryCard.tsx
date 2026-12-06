"use client";

/**
 * Pantalla final del formulario público: «Lo que contrataste».
 * Plan / adicionales, tamaño elegido, traslado y total ESTIMADO. Mismo cálculo que el
 * paso Resumen (SummaryStep): un adicional incluido en el plan no se suma, los precios
 * solo si el crematorio los muestra, «a cotizar» sin monto. El total puede cambiar si
 * el peso real no calza con el rango elegido (lo confirma el crematorio).
 */
import React from 'react';
import { motion } from 'framer-motion';
import { Receipt } from 'lucide-react';
import { ownerCommunes, quoteTransport, transportPlaces, type PublicTransport } from '@/lib/transport';
import { formatCLP, tierDisplay, tierForWeight, type PublicFormConfig, type WeightTier } from '@/lib/publicFormConfig';

interface Item {
    id: string;
    name: string;
    price?: number;
    category?: string;
    sub_items?: { id: string }[] | null;
    price_on_request?: boolean;
}

interface Props {
    petName: string;
    services: Item[];
    selectedServices: string[];
    weightTiers: WeightTier[];
    weightTierId?: string;
    weightKg?: string;
    weightRange?: string;
    ownerData: { commune: string; pickupCommune?: string; pickupSameAsOwner?: boolean };
    formConfig: PublicFormConfig;
    transport?: PublicTransport | null;
}

const isPlan = (s: Item) => (s.category || '').toLowerCase() === 'plan';

export default function ContractSummaryCard({ petName, services, selectedServices, weightTiers, weightTierId, weightKg, weightRange, ownerData, formConfig, transport }: Props) {
    const includedInPlan = new Set(
        services.filter(s => isPlan(s) && selectedServices.includes(s.id)).flatMap(p => (p.sub_items || []).map(i => i.id))
    );
    const items = services.filter(s => selectedServices.includes(s.id) && !includedInPlan.has(s.id));
    const plans = items.filter(isPlan);
    const extras = items.filter(s => !isPlan(s));

    const showServicePrices = formConfig.show_service_prices !== false;
    const showWeightPrices = formConfig.show_weight_prices !== false;
    const weightVisible = formConfig.fields.weight.visible;
    const kg = weightKg ? parseFloat(weightKg.replace(',', '.')) : NaN;
    const tier = weightTiers.find(t => String(t.id) === weightTierId) ?? (Number.isFinite(kg) ? tierForWeight(weightTiers, kg) : null);
    const sizeText = tier ? tierDisplay(tier) : (weightKg ? `${weightKg} kg` : weightRange || '');
    const weightSurcharge = showWeightPrices && weightVisible ? (tier?.price ?? 0) : 0;

    const [pickupCommune, deliveryCommune] = ownerCommunes(ownerData as Parameters<typeof ownerCommunes>[0]);
    const quote = quoteTransport(transport, pickupCommune, deliveryCommune);
    const transportLegs = !!quote && !!(quote.pickup || quote.delivery);
    const transportUncovered = !!quote && quote.uncovered.length > 0;
    const transportTotal = transport?.show_prices && quote ? quote.total : 0;

    const servicesTotal = items.reduce((sum, s) => sum + (s.price || 0), 0);
    const total = (showServicePrices ? servicesTotal : 0) + weightSurcharge + transportTotal;
    const quoteItems = items.filter(s => s.price_on_request);

    if (!items.length && !sizeText && !transportLegs) return null;

    const price = (s: Item) => s.price_on_request
        ? <span className="shrink-0 font-bold text-amber-700 dark:text-amber-300">A cotizar</span>
        : showServicePrices && (s.price || 0) > 0
            ? <span className="shrink-0 font-bold text-slate-800 dark:text-slate-200">{formatCLP(s.price || 0)}</span>
            : null;
    const row = (key: string, label: React.ReactNode, value: React.ReactNode) => (
        <div key={key} className="flex justify-between gap-3">
            <span className="min-w-0 font-medium">{label}</span>
            {value}
        </div>
    );

    return (
        <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="mb-8 rounded-3xl p-6 text-left bg-gradient-to-br from-emerald-50/80 to-white/60 dark:from-emerald-950/20 dark:to-slate-800/20 border border-emerald-200/70 dark:border-emerald-900/40"
        >
            <div className="flex items-center gap-2 mb-4">
                <Receipt size={15} className="text-emerald-600 dark:text-emerald-400" />
                <p className="text-[10px] uppercase font-black tracking-[0.2em] text-emerald-700 dark:text-emerald-400">
                    Lo que contrataste para {petName || 'tu compañero'}
                </p>
            </div>

            <div className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
                {plans.map(s => row(s.id, <>Plan: <b className="text-slate-800 dark:text-slate-100">{s.name}</b></>, price(s)))}
                {extras.map(s => row(s.id, `Servicio adicional: ${s.name}`, price(s)))}
                {sizeText && row('size', `Tamaño / rango de peso: ${sizeText}`,
                    weightSurcharge > 0 ? <span className="shrink-0 font-bold text-slate-800 dark:text-slate-200">{formatCLP(weightSurcharge)}</span> : null)}
                {quote && transportLegs && row('transport', `Traslado · ${transportPlaces(quote)}`,
                    transportUncovered
                        ? <span className="shrink-0 font-bold text-amber-700 dark:text-amber-300">A cotizar</span>
                        : transportTotal > 0 ? <span className="shrink-0 font-bold text-slate-800 dark:text-slate-200">{formatCLP(transportTotal)}</span> : null)}
            </div>

            {total > 0 && (
                <div className="mt-4 pt-3 border-t border-emerald-200/80 dark:border-emerald-900/40 flex items-baseline justify-between gap-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">Total estimado</span>
                    <span className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400">{formatCLP(total)}</span>
                </div>
            )}

            <div className="mt-3 space-y-1.5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {total > 0 && (
                    <p>
                        <b className="text-slate-600 dark:text-slate-300">Es un valor estimado.</b> Puede cambiar si el peso real de {petName || 'tu compañero'} no
                        corresponde al rango elegido; el crematorio te confirmará el valor final.
                    </p>
                )}
                {weightVisible && !showWeightPrices && sizeText && <p>El crematorio confirmará el recargo por peso, si corresponde.</p>}
                {quoteItems.length > 0 && <p>No incluye {quoteItems.map(s => s.name).join(', ')}: el crematorio te informará su valor.</p>}
                {transportLegs && !transportUncovered && !transport?.show_prices && <p>El crematorio te confirmará el valor del traslado.</p>}
                {transportUncovered && transport?.uncovered_message && <p className="text-amber-700 dark:text-amber-300">{transport.uncovered_message}</p>}
            </div>
        </motion.div>
    );
}
