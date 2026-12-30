"use client";

import React, { useEffect, useState } from 'react';
import { Box, CheckCircle2, Lock, MessageCircle, RefreshCcw } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSessionBootstrap } from '@/hooks/useSessionBootstrap';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import { useFeatures } from '@/hooks/useFeatures';
import { CONFIG_TAB_FEATURES, CONFIG_TAB_MODULES, configTabDefault } from '@/hooks/useCanOpen';
import { apiRequest } from '@/lib/tenant/api';
import { usePlatformInfo, whatsappLink } from '@/lib/platformInfo';
import { CONFIG_SECTIONS, ConfigSectionId, resolveConfigTarget } from '@/lib/tenant/configSections';
import DeactivateTenantModal from '@/components/tenant/modals/DeactivateTenantModal';

import { MyCrematoryTab } from '@/components/tenant/settings/MyCrematoryTab';
import { PublicFormTab } from '@/components/tenant/settings/PublicFormTab';
import { CatalogOnlineTab } from '@/components/tenant/settings/CatalogOnlineTab';
import { OfficialLinksTab } from '@/components/tenant/settings/OfficialLinksTab';
import { WorkflowTab } from '@/components/tenant/settings/WorkflowTab';
import { TrackingDesignTab } from '@/components/tenant/settings/TrackingDesignTab';
import { GoogleReviewTab } from '@/components/tenant/settings/GoogleReviewTab';
import GardenConsentCard from '@/components/tenant/settings/GardenConsentCard';
import { WhatsappEvoPanel } from '@/components/tenant/settings/WhatsappEvoPanel';
import { CertificatesTab } from '@/components/tenant/settings/CertificatesTab';
import { AutoDocumentsTab } from '@/components/tenant/settings/AutoDocumentsTab';
import { BillingTab } from '@/components/tenant/settings/BillingTab';
import { AiCreditsTab } from '@/components/tenant/settings/AiCreditsTab';
import TeamRolesPanel from '@/components/tenant/settings/TeamRolesPanel';
import { PlanLockedCard } from '@/components/tenant/settings/PlanLockedCard';
import { SetupProgressBanner } from '@/components/tenant/settings/SetupProgressBanner';
import type { SetupGuide } from '@/lib/tenant/setupGuide';
import { ConfigSearchBar } from '@/components/tenant/settings/ConfigSearchBar';

export default function SettingsPage() {
    const { showToast } = useToast();
    const router = useRouter();
    const searchParams = useSearchParams();
    const queryClient = useQueryClient();
    const platform = usePlatformInfo();

    const { data: bootstrapData, isLoading: bootstrapLoading } = useSessionBootstrap();
    const bootstrapUser = bootstrapData?.user;
    const bootstrapTenant = bootstrapData?.tenant;

    const { data: onboardingData } = useQuery<SetupGuide>({
        queryKey: ['onboarding-progress'],
        queryFn: () => apiRequest('/api/internal/onboarding/progress'),
        staleTime: 30_000,
    });

    const [deactivateModalOpen, setDeactivateModalOpen] = useState(false);

    useEffect(() => {
        if (!bootstrapLoading && !bootstrapUser) {
            router.push('/login');
            return;
        }
        if (bootstrapUser && bootstrapUser.role !== 'admin' && bootstrapUser.role !== 'creator') {
            router.push('/dashboard');
            showToast('No tienes permisos para acceder a esta sección', 'error');
        }
    }, [bootstrapUser, bootstrapLoading, router, showToast]);

    // Resolver ?seccion=... o compatibilidad con los antiguos ?tab=...
    const urlSeccion = searchParams.get('seccion');
    const urlTab = searchParams.get('tab');
    const urlTarjeta = searchParams.get('tarjeta');
    const resolved = resolveConfigTarget(urlSeccion, urlTab, urlTarjeta);

    const [activeSection, setActiveSection] = useState<ConfigSectionId>(resolved.seccion);
    const [activeCard, setActiveCard] = useState<string | null>(resolved.tarjeta);

    // Si la URL cambia (?seccion / ?tab / ?tarjeta), la sección abierta la sigue.
    // Se ajusta durante el render (patrón recomendado por React) en vez de en un efecto.
    const urlKey = `${urlSeccion}|${urlTab}|${urlTarjeta}`;
    const [syncedUrlKey, setSyncedUrlKey] = useState(urlKey);
    if (syncedUrlKey !== urlKey) {
        setSyncedUrlKey(urlKey);
        setActiveSection(resolved.seccion);
        setActiveCard(resolved.tarjeta);
    }

    useEffect(() => {
        if (resolved.redirect) router.replace(resolved.redirect);
    }, [resolved.redirect, router]);

    // Scroll suave a la tarjeta si vino ?tarjeta=...
    useEffect(() => {
        if (!activeCard) return;
        const timer = setTimeout(() => {
            const el = document.getElementById(`card-${activeCard}`);
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
        return () => clearTimeout(timer);
    }, [activeSection, activeCard]);

    const goToSection = (id: ConfigSectionId, tarjeta?: string) => {
        setActiveSection(id);
        setActiveCard(tarjeta || null);
        const qs = new URLSearchParams({ seccion: id });
        if (tarjeta) qs.set('tarjeta', tarjeta);
        router.replace(`/dashboard/configuracion?${qs.toString()}`, { scroll: false });
    };

    const handleBannerNavigate = (href: string) => {
        if (href.startsWith('/dashboard/configuracion')) {
            const q = new URLSearchParams(href.split('?')[1] || '');
            const target = resolveConfigTarget(q.get('seccion'), q.get('tab'), q.get('tarjeta'));
            goToSection(target.seccion, target.tarjeta || undefined);
            return;
        }
        router.push(href);
    };

    // Permisos por plan y módulo (el rol ya se validó arriba para admin/creator).
    // Lo que falta por PLAN se muestra con candado (no se oculta).
    const { hasFeature } = useFeatures();
    const activeModules = (bootstrapData?.rbac.modules ?? []).filter(m => m.is_active).map(m => m.module_key);
    const featureAllowed = (key: string) =>
        !CONFIG_TAB_FEATURES[key] || hasFeature(CONFIG_TAB_FEATURES[key], configTabDefault(CONFIG_TAB_FEATURES[key]));
    const moduleAllowed = (key: string) =>
        !CONFIG_TAB_MODULES[key] || activeModules.includes(CONFIG_TAB_MODULES[key]);
    const hasCatalogCapability = activeModules.includes('servicios') || activeModules.includes('inventario');

    const isSectionLocked = (id: ConfigSectionId): boolean => {
        if (id === 'precios' || id === 'formulario') return !featureAllowed('formulario');
        if (id === 'documentos') return !moduleAllowed('certificados') && !featureAllowed('documentos-auto');
        return false;
    };

    const getSectionStatus = (id: ConfigSectionId): 'locked' | 'done' | 'pending' | null => {
        if (isSectionLocked(id)) return 'locked';
        const steps = (onboardingData?.steps || []).filter(s => s.section === id && s.kind === 'required');
        if (steps.length === 0) return null;
        return steps.every(s => s.done) ? 'done' : 'pending';
    };

    const currentSection: ConfigSectionId = activeSection;

    const handleDeactivateTenant = async () => {
        try {
            await apiRequest('/api/internal/tenants/me/deactivate', { method: 'POST' });
            showToast('La renovación automática ha sido cancelada correctamente. Mantendrás acceso hasta el fin de tu periodo.', 'success');
            setDeactivateModalOpen(false);
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
        } catch (e) {
            const err = e as { message?: string; detail?: string };
            showToast(err.message || 'Error al desactivar la cuenta', 'error');
        }
    };

    if (bootstrapLoading || !bootstrapTenant) {
        return <div className="p-8 text-center text-muted-foreground">Cargando configuración...</div>;
    }

    const billingHelpUrl = whatsappLink(platform.whatsapp, 'Hola, necesito ayuda con mi plan de facturación en Vinzer.');
    const cancelAtPeriodEnd = Boolean((bootstrapTenant as { polar_cancel_at_period_end?: boolean }).polar_cancel_at_period_end);

    return (
        <div className="space-y-6 sm:space-y-8 max-w-[1560px] w-full mx-auto animate-fade-in pb-20 px-3 sm:px-4 md:px-8">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6 pb-6 border-b border-slate-200 dark:border-white/5">
                <div className="space-y-1 min-w-0">
                    <div className="bg-primary/10 text-primary text-[10px] font-black uppercase tracking-[0.2em] px-2 py-0.5 rounded w-fit mb-2">
                        Centro de configuración
                    </div>
                    <h1 className="text-2xl sm:text-3xl md:text-4xl font-black text-slate-900 dark:text-white tracking-tight truncate">
                        {bootstrapTenant.name || 'Cargando...'}
                    </h1>
                    <div className="flex items-center gap-4 text-slate-500 dark:text-white/40 text-sm font-medium">
                        <span className="flex items-center gap-1.5 truncate">
                            <Box size={14} className="text-blue-500 dark:text-blue-400 shrink-0" /> Slug: /{bootstrapTenant.slug}
                        </span>
                    </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full md:w-auto">
                    <ConfigSearchBar onSelect={(entry) => goToSection(entry.section, entry.tarjeta)} />
                    {currentSection === 'plan' && billingHelpUrl && (
                        <a
                            href={billingHelpUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-[#25D366] hover:bg-[#20BD5A] text-white font-bold min-h-[44px] py-2.5 px-5 rounded-2xl flex items-center justify-center shadow-lg shadow-[#25D366]/20 transition-all text-sm shrink-0"
                        >
                            <MessageCircle className="mr-2" size={18} />
                            Contactar por WhatsApp
                        </a>
                    )}
                </div>
            </div>

            {/* Guía «Puesta en marcha»: siempre disponible, abierta mientras falte algo */}
            <SetupProgressBanner data={onboardingData} onNavigate={handleBannerNavigate} />

            <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[270px_minmax(0,1fr)] lg:gap-8 lg:items-start">
                {/* Menú lateral: las 8 secciones con indicadores ✓ / • / 🔒 */}
                <nav aria-label="Secciones de configuración" className="lg:sticky lg:top-24">
                    <div className="flex flex-wrap gap-2 lg:hidden">
                        {CONFIG_SECTIONS.map(sec => {
                            const Icon = sec.icon;
                            const active = currentSection === sec.id;
                            const status = getSectionStatus(sec.id);
                            return (
                                <button
                                    key={sec.id}
                                    type="button"
                                    onClick={() => goToSection(sec.id)}
                                    aria-current={active ? 'page' : undefined}
                                    className={`flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                                        active
                                            ? 'bg-primary text-white border-primary shadow-sm shadow-primary/20'
                                            : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 dark:bg-white/5 dark:text-white/60 dark:border-white/10 dark:hover:text-white'
                                    }`}
                                >
                                    <Icon size={14} />
                                    <span>{sec.name}</span>
                                    {status === 'locked' && <Lock size={11} className={active ? 'text-white/80' : 'text-amber-500'} />}
                                    {status === 'done' && <CheckCircle2 size={12} className={active ? 'text-white' : 'text-emerald-500'} />}
                                    {status === 'pending' && <span className={`w-2 h-2 rounded-full ${active ? 'bg-white' : 'bg-sky-500'}`} />}
                                </button>
                            );
                        })}
                    </div>

                    <div className="hidden lg:flex flex-col gap-1">
                        {CONFIG_SECTIONS.map(sec => {
                            const Icon = sec.icon;
                            const active = currentSection === sec.id;
                            const status = getSectionStatus(sec.id);
                            return (
                                <button
                                    key={sec.id}
                                    type="button"
                                    onClick={() => goToSection(sec.id)}
                                    aria-current={active ? 'page' : undefined}
                                    className={`w-full flex items-start gap-3 px-3.5 py-3 rounded-2xl border text-left transition-all cursor-pointer ${
                                        active
                                            ? 'bg-primary/10 border-primary/30 text-slate-900 dark:text-white shadow-xs'
                                            : 'border-transparent text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 dark:text-white/60 dark:hover:bg-white/5 dark:hover:text-white'
                                    }`}
                                >
                                    <span
                                        className={`p-2 rounded-xl shrink-0 mt-0.5 ${
                                            active
                                                ? 'bg-primary text-white'
                                                : status === 'locked'
                                                    ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                                    : 'bg-slate-100 text-slate-500 dark:bg-white/5 dark:text-white/50'
                                        }`}
                                    >
                                        <Icon size={16} />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="flex items-center justify-between gap-2">
                                            <span className="text-sm font-bold leading-tight truncate">{sec.name}</span>
                                            {status === 'locked' && (
                                                <span title="No incluido en tu plan" className="shrink-0 text-amber-600 dark:text-amber-400">
                                                    <Lock size={13} />
                                                </span>
                                            )}
                                            {status === 'done' && (
                                                <span title="Configurado" className="shrink-0 text-emerald-500">
                                                    <CheckCircle2 size={14} />
                                                </span>
                                            )}
                                            {status === 'pending' && (
                                                <span title="Pendiente de completar" className="w-2 h-2 rounded-full bg-sky-500 shrink-0" />
                                            )}
                                        </span>
                                        <span className="block text-[11px] text-slate-500 dark:text-white/40 mt-0.5 leading-snug">{sec.hint}</span>
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </nav>

                {/* Contenido de la sección activa */}
                <main className="min-w-0 space-y-8">
                    {currentSection === 'crematorio' && (
                        <>
                            <MyCrematoryTab bootstrapTenant={bootstrapTenant} highlightCard={activeCard} />
                            <GardenConsentCard onViewPlans={() => goToSection('plan')} />
                        </>
                    )}

                    {currentSection === 'precios' && (
                        featureAllowed('formulario') ? (
                            <PublicFormTab mode="precios" />
                        ) : (
                            <PlanLockedCard
                                title="Precios por peso y traslados"
                                description="Configura rangos de peso, precios por plan y peso, listas promocionales y traslados por comuna."
                                onViewPlans={() => goToSection('plan')}
                            />
                        )
                    )}

                    {currentSection === 'formulario' && (
                        featureAllowed('formulario') ? (
                            <PublicFormTab mode="formulario" />
                        ) : (
                            <PlanLockedCard
                                title="Formulario para familias"
                                description="Personaliza los pasos, campos, mensaje de bienvenida y enlaces del formulario público de tu crematorio."
                                onViewPlans={() => goToSection('plan')}
                            />
                        )
                    )}

                    {currentSection === 'catalogo' && (
                        <div className="space-y-8">
                            <section id="card-online" className="scroll-mt-24">
                                <CatalogOnlineTab />
                            </section>
                            <section id="card-enlaces" className="scroll-mt-24 pt-6 border-t border-slate-200 dark:border-white/10">
                                {hasCatalogCapability && featureAllowed('enlaces') ? (
                                    <OfficialLinksTab />
                                ) : (
                                    <PlanLockedCard
                                        compact
                                        title="Enlaces oficiales y tiendita de recuerdos"
                                        description="Define tu formulario oficial y tus catálogos de planes y productos para activar los enlaces en correos y seguimiento."
                                        onViewPlans={() => goToSection('plan')}
                                    />
                                )}
                            </section>
                        </div>
                    )}

                    {currentSection === 'seguimiento' && (
                        <div className="space-y-10">
                            <section id="card-flujo" className="scroll-mt-24">
                                {featureAllowed('flujo') ? (
                                    <WorkflowTab />
                                ) : (
                                    <PlanLockedCard
                                        compact
                                        title="Flujo Operativo"
                                        description="Personaliza las etapas de tu servicio y los avisos automáticos que reciben las familias."
                                        onViewPlans={() => goToSection('plan')}
                                    />
                                )}
                            </section>
                            <section id="card-diseno" className="scroll-mt-24 pt-6 border-t border-slate-200 dark:border-white/10">
                                <TrackingDesignTab onNavigateToBilling={() => goToSection('plan')} />
                            </section>
                            <section id="card-resenas" className="scroll-mt-24 pt-6 border-t border-slate-200 dark:border-white/10">
                                {featureAllowed('resenas') ? (
                                    <GoogleReviewTab />
                                ) : (
                                    <PlanLockedCard
                                        compact
                                        title="Invitación a reseñas en Google"
                                        description="Envía automáticamente un correo cordial tras la entrega pidiendo una reseña en tu perfil de Google."
                                        onViewPlans={() => goToSection('plan')}
                                    />
                                )}
                            </section>
                            <section id="card-whatsapp" className="scroll-mt-24 pt-6 border-t border-slate-200 dark:border-white/10">
                                <WhatsappEvoPanel />
                            </section>
                        </div>
                    )}

                    {currentSection === 'documentos' && (
                        <div className="space-y-10">
                            <section id="card-certificados" className="scroll-mt-24">
                                {moduleAllowed('certificados') ? (
                                    <CertificatesTab bootstrapTenant={bootstrapTenant} />
                                ) : (
                                    <PlanLockedCard
                                        compact
                                        title="Certificados digitales"
                                        description="Configura tu plantilla predeterminada, textos oficiales y numeración de folio para emitir certificados de cremación."
                                        onViewPlans={() => goToSection('plan')}
                                    />
                                )}
                            </section>
                            <section id="card-documentos-auto" className="scroll-mt-24 pt-6 border-t border-slate-200 dark:border-white/10">
                                {featureAllowed('documentos-auto') && moduleAllowed('documentos-auto') ? (
                                    <AutoDocumentsTab />
                                ) : (
                                    <PlanLockedCard
                                        compact
                                        title="Documentos automáticos («Generar todo»)"
                                        description="Genera certificado, carta de despedida y comprobantes en un solo clic para cada orden."
                                        onViewPlans={() => goToSection('plan')}
                                    />
                                )}
                            </section>
                        </div>
                    )}

                    {currentSection === 'equipo' && (
                        <TeamRolesPanel />
                    )}

                    {currentSection === 'plan' && (
                        <div className="space-y-10">
                            <BillingTab
                                bootstrapTenant={bootstrapTenant}
                                bootstrapData={bootstrapData}
                                bootstrapUser={bootstrapUser}
                            />

                            <section id="card-creditos" className="scroll-mt-24 pt-6 border-t border-slate-200 dark:border-white/10">
                                {featureAllowed('creditos') ? (
                                    <AiCreditsTab />
                                ) : (
                                    <PlanLockedCard
                                        compact
                                        title="Compra de créditos IA"
                                        description="Adquiere créditos adicionales para generar imágenes y textos de homenaje con inteligencia artificial."
                                        onViewPlans={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                                    />
                                )}
                            </section>

                            {/* Estado y renovación de la suscripción (movido desde General) */}
                            <section
                                className={`glass-card rounded-3xl p-6 sm:p-8 border ${
                                    cancelAtPeriodEnd
                                        ? 'bg-emerald-500/5 border-emerald-500/20'
                                        : 'bg-red-500/5 border-red-500/20'
                                }`}
                            >
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                    <div>
                                        <h3 className={`text-lg font-bold ${cancelAtPeriodEnd ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                                            {cancelAtPeriodEnd ? 'Renovación desactivada' : 'Desactivar renovación automática'}
                                        </h3>
                                        <p className="text-xs text-muted-foreground mt-1">
                                            {cancelAtPeriodEnd
                                                ? 'Tu renovación está desactivada pero mantendrás acceso hasta el fin del periodo actual.'
                                                : 'Oculta tu marca en memoriales y cancela la renovación de tu plan al terminar el periodo.'}
                                        </p>
                                    </div>
                                    {cancelAtPeriodEnd ? (
                                        <button
                                            type="button"
                                            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                                            className="px-5 py-2.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 rounded-2xl font-bold text-[11px] tracking-wider hover:bg-emerald-500 hover:text-white transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer"
                                        >
                                            <RefreshCcw size={14} />
                                            Gestionar arriba
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => setDeactivateModalOpen(true)}
                                            className="px-5 py-2.5 bg-red-500/10 border border-red-500/20 text-red-700 dark:text-red-400 rounded-2xl font-bold text-[11px] tracking-wider hover:bg-red-500 hover:text-white transition-all whitespace-nowrap cursor-pointer"
                                        >
                                            Desactivar renovación
                                        </button>
                                    )}
                                </div>
                            </section>
                        </div>
                    )}
                </main>
            </div>

            <DeactivateTenantModal
                isOpen={deactivateModalOpen}
                onClose={() => setDeactivateModalOpen(false)}
                onConfirm={handleDeactivateTenant}
            />
        </div>
    );
}
