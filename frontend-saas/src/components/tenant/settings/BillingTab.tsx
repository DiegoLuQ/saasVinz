import React, { useState, useEffect } from 'react';
import { Zap, ChevronRight } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';

import { CurrentPlanCard } from '@/components/tenant/billing/CurrentPlanCard';
import { PlanComparison } from '@/components/tenant/billing/PlanComparison';
import { BillingHistory } from '@/components/tenant/billing/BillingHistory';
import { PaymentReportModal } from '@/components/tenant/billing/PaymentReportModal';
import { PlanPayModal, type Cycle, type PayPlan } from '@/components/tenant/billing/PlanPayModal';
import { PlanPaymentNotice } from '@/components/tenant/billing/PlanPaymentNotice';
import { BillingStatusCard, type BillingPricing } from '@/components/tenant/billing/BillingStatusCard';

interface BillingTabProps {
    bootstrapTenant: any;
    bootstrapData: any;
    bootstrapUser: any;
}

export function BillingTab({ bootstrapTenant, bootstrapData, bootstrapUser }: BillingTabProps) {
    const queryClient = useQueryClient();
    const searchParams = useSearchParams();

    const [availablePlans, setAvailablePlans] = useState<any[]>([]);
    const [billingHistory, setBillingHistory] = useState([]);
    const [loadingBilling, setLoadingBilling] = useState(false);
    const [reportModalOpen, setReportModalOpen] = useState(false);
    const [selected, setSelected] = useState<{ plan: PayPlan; cycle: Cycle } | null>(null);
    // Descuento anual, precio congelado y cómo paga hoy (pago en línea, cobro automático, gratis, cambio programado).
    const [pricing, setPricing] = useState<BillingPricing | null>(null);

    const loadPricing = () => apiRequest('/api/internal/billing/pricing').then(setPricing).catch(() => setPricing(null));
    useEffect(() => { loadPricing(); }, []);

    const fetchBillingData = async () => {
        setLoadingBilling(availablePlans.length === 0);
        try {
            const [plansData, historyData] = await Promise.all([
                apiRequest('/api/internal/billing/plans'),
                apiRequest('/api/internal/billing/history')
            ]);
            setAvailablePlans(plansData);
            setBillingHistory(historyData);
        } catch (error) {
            console.error("Error fetching billing data", error);
        } finally {
            setLoadingBilling(false);
        }
    };

    const choosePlan = (planId: number, cycle: Cycle) => {
        const plan = availablePlans.find((p: PayPlan) => p.id === planId);
        if (!plan || plan.monthly_price <= 0) return;
        // En su propio plan y ciclo se muestra su precio congelado, no el de lista
        const own = plan.id === bootstrapTenant?.subscription_plan?.id && pricing?.contracted_price;
        const key = bootstrapTenant?.billing_cycle === 'annual' ? 'annual_price' : 'monthly_price';
        setSelected({ plan: own ? { ...plan, [key]: pricing.contracted_price } : plan, cycle });
    };

    const refresh = () => {
        loadPricing();
        fetchBillingData();
        queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
    };

    useEffect(() => {
        fetchBillingData();
    }, []);

    // Viene de elegir un plan al crear su cuenta (?plan=<código>&ciclo=annual)
    const wanted = searchParams.get('plan');
    useEffect(() => {
        if (!wanted || availablePlans.length === 0) return;
        const plan = availablePlans.find((p: PayPlan) => (p.code || '').toUpperCase() === wanted.toUpperCase());
        if (plan && plan.monthly_price > 0) setSelected({ plan, cycle: searchParams.get('ciclo') === 'annual' ? 'annual' : 'monthly' });
        const url = new URL(window.location.href);
        url.searchParams.delete('plan');
        url.searchParams.delete('ciclo');
        window.history.replaceState({}, '', url.toString());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wanted, availablePlans]);

    if (!bootstrapTenant || !bootstrapTenant.subscription_plan) {
        return <div className="p-8 text-center text-muted-foreground">Cargando información del plan...</div>;
    }

    const currentPlan = bootstrapTenant.subscription_plan;
    const limits = bootstrapData?.dashboard?.limits || {
        pets: { usage: 0, max: 0 },
        customers: { usage: 0, max: 0 },
        users: { usage: 0, max: 0 },
        orders: { usage: 0, max: 0 }
    };
    const nextBilling = (bootstrapTenant as any).next_billing_date;
    const billingCycle = (bootstrapTenant as any).billing_cycle || 'monthly';
    // Lo que paga por ciclo: el precio congelado al contratar; si no hay, el de lista.
    const cyclePrice = pricing?.contracted_price
        ?? (billingCycle === 'annual' ? (currentPlan.annual_price || currentPlan.monthly_price * 12) : currentPlan.monthly_price);

    return (
        <div className="space-y-12 animate-in fade-in slide-in-from-bottom-4 duration-500 pb-20">
            <PlanPaymentNotice onApproved={refresh} />
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                <div className="lg:col-span-2">
                    <CurrentPlanCard
                        planName={currentPlan.name}
                        status={bootstrapTenant.status || 'active'}
                        price={pricing?.exempt ? 0 : cyclePrice}
                        paymentMethod={pricing?.exempt ? 'Gratis' : pricing?.mandate?.status === 'authorized' ? 'Tarjeta, automático' : 'A mano'}
                        billingCycle={billingCycle}
                        nextBillingDate={nextBilling}
                        limits={limits as any}
                        onUpgradeClick={() => document.getElementById('plan-comparison')?.scrollIntoView({ behavior: 'smooth' })}
                    />
                </div>

                <div className="space-y-6">
                    {pricing && (
                        <BillingStatusCard
                            pricing={pricing}
                            paidPlan={currentPlan.monthly_price > 0}
                            nextBilling={nextBilling}
                            onPay={() => choosePlan(currentPlan.id, billingCycle === 'annual' ? 'annual' : 'monthly')}
                            onChanged={refresh}
                        />
                    )}
                    <div className="bg-white border border-slate-200 dark:bg-[#1a1f2e] dark:border-white/5 rounded-[2.5rem] p-6">
                        <h4 className="font-bold mb-4 flex items-center gap-2 text-sm uppercase tracking-wider text-slate-600 dark:text-white/40">
                            <Zap size={16} className="text-primary" /> Acciones Rápidas
                        </h4>
                        <div className="space-y-3">
                            <button
                                onClick={() => document.getElementById('plan-comparison')?.scrollIntoView({ behavior: 'smooth' })}
                                className="w-full flex items-center justify-between p-4 bg-primary/10 hover:bg-primary/20 rounded-2xl transition-all group"
                            >
                                <span className="font-bold text-sm">Cambiar mi Plan</span>
                                <ChevronRight className="text-primary group-hover:translate-x-1 transition-transform" size={18} />
                            </button>
                            <button
                                onClick={() => setReportModalOpen(true)}
                                className="w-full flex items-center justify-between p-4 bg-white/5 hover:bg-white/10 rounded-2xl transition-all group"
                            >
                                <span className="font-bold text-sm">Reportar un Pago</span>
                                <ChevronRight className="text-slate-400 dark:text-white/20 group-hover:translate-x-1 transition-transform" size={18} />
                            </button>

                        </div>
                    </div>

                </div>
            </div>

            <div id="plan-comparison" className="pt-8 border-t border-slate-200 dark:border-white/10">
                <div className="mb-6">
                    <h3 className="text-2xl font-bold">Planes Disponibles</h3>
                    <p className="text-muted-foreground">Compara precios, topes y funciones de cada plan.</p>
                </div>

                {loadingBilling ? (
                    <div className="flex justify-center p-12"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div></div>
                ) : (
                    <PlanComparison
                        plans={availablePlans}
                        currentPlanId={currentPlan.id}
                        onSelectPlan={choosePlan}
                        launchPromo={pricing?.annual_discount.launch ?? false}
                    />
                )}
            </div>

            <div className="pt-8 border-t border-white/10">
                <div className="mb-6">
                    <h3 className="text-2xl font-bold">Historial de Pagos</h3>
                    <p className="text-muted-foreground">Tus últimas facturas y transacciones.</p>
                </div>

                {loadingBilling ? (
                    <div className="h-20 flex items-center justify-center text-muted-foreground">Cargando...</div>
                ) : (
                    <BillingHistory transactions={billingHistory} />
                )}
            </div>

            <PaymentReportModal
                isOpen={reportModalOpen}
                onClose={() => setReportModalOpen(false)}
                onSuccess={fetchBillingData}
                amountToPay={cyclePrice}
            />

            {selected && (
                <PlanPayModal
                    key={`${selected.plan.id}-${selected.cycle}`}
                    plan={selected.plan}
                    cycle={selected.cycle}
                    online={pricing?.online_payment ?? false}
                    transferInfo={pricing?.transfer_info ?? []}
                    accountEmail={bootstrapUser?.email || ''}
                    onClose={() => setSelected(null)}
                    onChanged={refresh}
                />
            )}
        </div>
    );
}
