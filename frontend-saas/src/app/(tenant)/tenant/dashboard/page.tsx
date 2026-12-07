"use client";

import React, { useState } from 'react';
import Link from 'next/link';
import {
    Dog,
    Users,
    Flame,
    Clock,
    TrendingUp,
    TrendingDown,
    CheckCircle2,
    ArrowRight,
    CalendarDays,
    Inbox,
    Compass,
    Plus,
    Gauge,
    AlertTriangle,
    RefreshCw,
    Sparkles,
    Heart,
    FileText,
    BarChart3,
    Stamp,
    Lock,
    Share2,
    Copy,
    Check,
    ExternalLink,
    AlertCircle,
    Stethoscope,
    Boxes,
} from 'lucide-react';
import { getImageUrl } from '@/lib/tenant/api';
import { useRouter } from 'next/navigation';
import { StatsSkeleton, Skeleton } from '@/components/tenant/ui/Skeleton';
import { PlanLimitModal } from '@/components/tenant/PlanLimitModal';
import DashboardTrendChart from '@/components/tenant/DashboardTrendChart';
import { useDashboardSummary, type DashboardOrder, type DashboardSummary } from '@/hooks/useDashboard';
import { useCurrentUser, useInitialSubmissions, type BootstrapSubmissionData } from '@/hooks/useSessionBootstrap';
import QuickRegistrationModal from '@/components/tenant/dashboard/QuickRegistrationModal';
import QuickTrackingModal from '@/components/tenant/dashboard/QuickTrackingModal';
import SharePublicLinksModal from '@/components/tenant/dashboard/SharePublicLinksModal';
import DashboardHeroCarousel from '@/components/tenant/dashboard/DashboardHeroCarousel';
import OnboardingChecklist from '@/components/tenant/dashboard/OnboardingChecklist';
import OfficialLinksGuide from '@/components/tenant/dashboard/OfficialLinksGuide';
import SatisfactionCard from '@/components/tenant/dashboard/SatisfactionCard';
import { useFeatures } from '@/hooks/useFeatures';
import { useCanOpen } from '@/hooks/useCanOpen';
import { usePermissions } from '@/app/(tenant)/tenant/context/PermissionContext';
import { copyToClipboard } from '@/lib/clipboard';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import { useTenant } from '@/app/(tenant)/tenant/context/TenantContext';
import { buildTrackingUrl } from '@/lib/publicUrls';
import PriorityBadge from '@/components/tenant/operations/PriorityBadge';

const OWNER_ROLES = ['admin', 'contabilidad', 'creator'];
const OPERATOR_ROLES = ['operador_cremacion', 'operator', 'driver'];

const UNLIMITED = 999999;
const formatCLP = (value: number) => `$${Math.round(value).toLocaleString('es-CL')}`;

type StatusTone = { label: string; className: string };

/** Mismos estados que cuenta el backend como «En Planta / Horno» (pipeline_counts.en_planta). */
const IN_PLANT_STATUSES = ['en_proceso', 'processing', 'in_progress', 'ready'];
const isInPlant = (status: string) => IN_PLANT_STATUSES.includes((status || '').toLowerCase());

function statusTone(status: string): StatusTone {
    const s = (status || '').toLowerCase();
    if (['entregado', 'delivered', 'completado', 'completed'].includes(s)) {
        return { label: 'Entregado', className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-800/60 font-bold' };
    }
    if (['cremacion', 'cremando', 'en_horno'].includes(s)) {
        return { label: 'Cremación', className: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-400 border border-sky-200/80 dark:border-sky-800/60 font-bold' };
    }
    if (['recuperacion', 'enfriamiento', 'cenizas'].includes(s)) {
        return { label: 'Recuperación', className: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-200/80 dark:border-amber-800/60 font-bold' };
    }
    if (['en_proceso', 'processing', 'ready'].includes(s)) {
        return { label: 'En proceso', className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-800/60 font-bold' };
    }
    if (s === 'coordinado') {
        return { label: 'Coordinado', className: 'bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-400 border border-purple-200/80 dark:border-purple-800/60 font-bold' };
    }
    return { label: 'Pendiente', className: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-200/80 dark:border-amber-800/60 font-bold' };
}

function DashboardSkeleton() {
    return (
        <div className="space-y-6">
            <Skeleton className="h-44 w-full rounded-3xl" />
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-28 w-full rounded-3xl" />)}
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <Skeleton className="lg:col-span-4 h-80 rounded-3xl" />
                <Skeleton className="lg:col-span-8 h-80 rounded-3xl" />
            </div>
        </div>
    );
}

const NEAR_LIMIT = 0.8;

function planLimits(data: DashboardSummary) {
    const items = [
        { name: 'Órdenes', unit: ['orden', 'órdenes'], monthly: true, item: data.limits?.orders },
    ].filter(l => l.item && l.item.max > 0 && l.item.max < UNLIMITED);
    return {
        reached: items.filter(l => l.item.usage >= l.item.max),
        near: items.filter(l => l.item.usage < l.item.max && l.item.max > 1 && l.item.usage >= Math.ceil(l.item.max * NEAR_LIMIT)),
    };
}

export default function DashboardPage() {
    const { data, isError, refetch, isFetching } = useDashboardSummary();
    const router = useRouter();
    const currentUser = useCurrentUser();
    const { tenantData } = useTenant();
    const { showToast } = useToast();

    const [limitModalResource, setLimitModalResource] = useState<string | null>(null);
    const [showQuickRegistrationModal, setShowQuickRegistrationModal] = useState(false);
    const [showQuickTrackingModal, setShowQuickTrackingModal] = useState(false);
    const [showShareModal, setShowShareModal] = useState(false);
    const [showAllSubmissions, setShowAllSubmissions] = useState(false);
    // null = pestaña automática (la primera con órdenes); al hacer clic queda la elegida
    const [pickedTab, setPickedTab] = useState<'today' | 'active' | 'overdue' | null>(null);
    // Filtro del embudo (por etapa); elegir una pestaña lo quita
    const [stage, setStage] = useState<'por_iniciar' | 'en_planta' | null>(null);
    const setProcessTab = (tab: 'today' | 'active' | 'overdue') => { setStage(null); setPickedTab(tab); };
    const [copiedCodeId, setCopiedCodeId] = useState<number | null>(null);

    const role = currentUser?.role ?? '';
    const isOwner = OWNER_ROLES.includes(role);
    const { hasFeature } = useFeatures();
    const { canOpen } = useCanOpen();
    const { canCreate } = usePermissions();
    const showMetrics = hasFeature('dashboard:metricas', true);
    const canCreateOrder = canCreate('ordenes') && canOpen('/dashboard/recepcion-pedidos');
    const canEmitCertificate = canOpen('/dashboard/documentos');

    const rawSubmissions = useInitialSubmissions();
    const pendingSubmissions = rawSubmissions
        .filter((s: BootstrapSubmissionData) => s.status === 'pending' || s.status === 'pendiente')
        .sort((a: BootstrapSubmissionData, b: BootstrapSubmissionData) =>
            (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) || a.id - b.id
        );

    const openOrder = (id: number) => router.push(`/dashboard/recepcion-pedidos?orden=${id}`);

    const handleCopyTracking = async (e: React.MouseEvent, item: DashboardOrder) => {
        e.stopPropagation();
        const code = item.verification_code;
        if (!code) {
            showToast('Esta orden no posee código de seguimiento', 'info');
            return;
        }
        const slug = tenantData?.slug || 'crematorio';
        const url = buildTrackingUrl(slug, item.pet || 'mascota', code);
        const ok = await copyToClipboard(url);
        if (ok) {
            setCopiedCodeId(item.id);
            showToast(`Enlace de seguimiento copiado (${code})`, 'success');
            setTimeout(() => setCopiedCodeId(null), 2000);
        } else {
            showToast('No se pudo copiar el enlace', 'error');
        }
    };

    if (isError && !data) {
        return (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-red-500/20 p-8 text-center space-y-3 shadow-xs">
                <AlertTriangle className="mx-auto text-red-500" size={28} />
                <p className="font-bold text-slate-800 dark:text-slate-100">No se pudo cargar el resumen.</p>
                <button
                    onClick={() => refetch()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-sm font-bold text-slate-700 dark:text-slate-200"
                >
                    <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} /> Reintentar
                </button>
            </div>
        );
    }

    if (!data) return <DashboardSkeleton />;

    const { stats } = data;
    const todayItems = data.today_cremations ?? [];
    const otherActive = data.recent_cremations ?? [];
    const overdueItems = data.overdue_cremations ?? [];
    // Prioridad: lo que está en proceso; si no hay, la agenda de hoy; si no, las atrasadas
    const processTab = pickedTab ?? (
        otherActive.length > 0 ? 'active'
            : todayItems.length > 0 ? 'today'
            : overdueItems.length > 0 ? 'overdue'
            : 'active'
    );
    const pipeline = data.pipeline_counts ?? { por_iniciar: 0, en_planta: 0, atrasadas: overdueItems.length };
    // Totales reales: las listas vienen limitadas desde el backend (En Proceso 8, Atrasadas 10)
    const activeTotal = Math.max(data.recent_cremations_total ?? 0, otherActive.length);
    const overdueTotal = Math.max(data.overdue_cremations_total ?? 0, overdueItems.length);
    const countLabel = (shown: number, total: number) => (total > shown ? `${shown} de ${total}` : String(total));
    const lowStockProducts = data.low_stock_products ?? [];

    // Selección de órdenes según pestaña
    let displayedOrders: DashboardOrder[] = [];
    if (stage) {
        // Embudo: todas las abiertas (agenda de hoy + en proceso) de esa etapa
        displayedOrders = [...todayItems, ...otherActive].filter(
            (o) => !['entregado', 'delivered', 'completado', 'completed'].includes((o.status || '').toLowerCase())
                && (stage === 'en_planta' ? isInPlant(o.status) : !isInPlant(o.status)),
        );
    } else if (processTab === 'today') {
        displayedOrders = todayItems;
    } else if (processTab === 'active') {
        displayedOrders = otherActive;
    } else {
        displayedOrders = overdueItems;
    }

    // KPIs con datos reales del tenant
    const pendingCount = data.active_count ?? 0;
    const scheduledToday = todayItems.filter(i => statusTone(i.status).label !== 'Entregado').length;

    const limits = isOwner ? planLimits(data) : { reached: [], near: [] };
    const limitsHit = limits.reached.filter(l => l.monthly);

    return (
        <div className="space-y-6 max-w-7xl mx-auto pb-10">
            {/* ACCESOS RÁPIDOS (arriba del banner) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <button
                    onClick={() => canCreateOrder ? setShowQuickRegistrationModal(true) : router.push('/dashboard/configuracion?tab=facturacion')}
                    disabled={!canCreateOrder && !isOwner}
                    className={`flex items-center gap-3 p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md hover:border-slate-300 dark:hover:border-slate-700 transition-all text-left group ${!canCreateOrder ? 'opacity-65' : ''}`}
                >
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform ring-1 bg-sky-100 text-sky-700 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-500/25">
                        <Sparkles size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-slate-800 dark:text-slate-100 truncate">Registro rápido</span>
                        <span className="block text-[11px] text-slate-400 dark:text-slate-500 truncate">Asistente en 4 pasos</span>
                    </div>
                </button>

                <button
                    onClick={() => canCreateOrder ? router.push('/dashboard/recepcion-pedidos/registro') : router.push('/dashboard/configuracion?tab=facturacion')}
                    disabled={!canCreateOrder && !isOwner}
                    className={`flex items-center gap-3 p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md hover:border-slate-300 dark:hover:border-slate-700 transition-all text-left group ${!canCreateOrder ? 'opacity-65' : ''}`}
                >
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform ring-1 bg-indigo-100 text-indigo-700 ring-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-500/25">
                        <Flame size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-slate-800 dark:text-slate-100 truncate">Nueva orden</span>
                        <span className="block text-[11px] text-slate-400 dark:text-slate-500 truncate">Ficha y cotizador</span>
                    </div>
                </button>

                <button
                    onClick={() => canEmitCertificate ? router.push('/dashboard/documentos') : (isOwner ? router.push('/dashboard/configuracion?tab=facturacion') : undefined)}
                    disabled={!canEmitCertificate && !isOwner}
                    title={!canEmitCertificate ? 'No incluido en tu plan o rol actual' : undefined}
                    className={`flex items-center gap-3 p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md hover:border-slate-300 dark:hover:border-slate-700 transition-all text-left group ${!canEmitCertificate ? 'opacity-65' : ''}`}
                >
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform ring-1 bg-emerald-100 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/25">
                        <Stamp size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
                            Emitir certificado
                            {!canEmitCertificate && <Lock size={12} className="text-amber-500 shrink-0" />}
                        </span>
                        <span className="block text-[11px] text-slate-400 dark:text-slate-500 truncate">
                            {canEmitCertificate ? 'Certificado PDF oficial' : 'Requiere plan'}
                        </span>
                    </div>
                </button>

                <button
                    onClick={() => setShowQuickTrackingModal(true)}
                    className="flex items-center gap-3 p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md hover:border-slate-300 dark:hover:border-slate-700 transition-all text-left group"
                >
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform ring-1 bg-rose-100 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/25">
                        <Compass size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-slate-800 dark:text-slate-100 truncate">Buscar tracking</span>
                        <span className="block text-[11px] text-slate-400 dark:text-slate-500 truncate">Estado y link cliente</span>
                    </div>
                </button>

                {/* NUEVO: Compartir formulario / catálogo público */}
                <button
                    onClick={() => setShowShareModal(true)}
                    className="flex items-center gap-3 p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md hover:border-slate-300 dark:hover:border-slate-700 transition-all text-left group col-span-2 sm:col-span-1"
                >
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform ring-1 bg-amber-100 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/25">
                        <Share2 size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-slate-800 dark:text-slate-100 truncate">Compartir público</span>
                        <span className="block text-[11px] text-slate-400 dark:text-slate-500 truncate">Formulario y catálogo</span>
                    </div>
                </button>
            </div>

            {/* 1. Banner del inicio */}
            <DashboardHeroCarousel />

            {/* Primeros pasos de los crematorios nuevos */}
            <OnboardingChecklist />
            <OfficialLinksGuide />

            {/* ALERTA DE STOCK CRÍTICO (Urnas / Insumos <= 3) */}
            {lowStockProducts.length > 0 && (
                <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex items-start md:items-center gap-3 min-w-0">
                        <div className="p-2.5 rounded-xl bg-rose-500/20 text-rose-600 dark:text-rose-400 shrink-0">
                            <AlertTriangle size={20} />
                        </div>
                        <div>
                            <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                Alerta de Stock Crítico
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-700 dark:text-rose-300 font-extrabold">
                                    {lowStockProducts.length} producto{lowStockProducts.length !== 1 ? 's' : ''}
                                </span>
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                Existencias de urnas o insumos en nivel crítico (3 o menos unidades). Repón stock para no interrumpir operaciones.
                            </p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        {lowStockProducts.slice(0, 3).map((prod) => (
                            <span
                                key={prod.id}
                                className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-900/50 text-slate-800 dark:text-slate-200 shadow-xs"
                            >
                                <span className="truncate max-w-[120px]">{prod.name}</span>
                                <strong className={prod.stock === 0 ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}>
                                    ({prod.stock} u.)
                                </strong>
                            </span>
                        ))}
                        <Link
                            href="/dashboard/inventario/productos"
                            className="inline-flex items-center gap-1 text-xs font-bold text-rose-700 dark:text-rose-400 hover:underline px-2.5 py-1"
                        >
                            Ver inventario <ArrowRight size={13} />
                        </Link>
                    </div>
                </div>
            )}

            {/* Solicitudes web pendientes */}
            {pendingSubmissions.length > 0 && (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className="p-2 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 shrink-0">
                            <Inbox size={18} />
                        </div>
                        <div>
                            <p className="text-sm font-bold text-slate-900 dark:text-white">
                                {pendingSubmissions.length} solicitud{pendingSubmissions.length !== 1 ? 'es' : ''} web pendiente{pendingSubmissions.length !== 1 ? 's' : ''}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">Revísalas para generar la orden correspondiente.</p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        {(showAllSubmissions ? pendingSubmissions : pendingSubmissions.slice(0, 3)).map((s) => (
                            <button
                                key={s.id}
                                onClick={() => router.push(`/dashboard/registros/${s.id}`)}
                                className="flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-500/20 hover:bg-amber-500/30 px-3 py-1.5 rounded-lg transition-colors"
                            >
                                {s.pet_name && s.pet_name !== 'N/A' ? s.pet_name : s.owner_name || `#${s.id}`}
                                <ArrowRight size={12} />
                            </button>
                        ))}
                        {pendingSubmissions.length > 3 && (
                            <button
                                type="button"
                                onClick={() => setShowAllSubmissions((v) => !v)}
                                className="text-xs font-bold text-amber-700 dark:text-amber-400 hover:underline px-2 py-1"
                            >
                                {showAllSubmissions ? 'Ver menos' : `+${pendingSubmissions.length - 3} más`}
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* Alerta de límite de plan */}
            {limitsHit.length > 0 && (
                <button
                    onClick={() => setLimitModalResource(limitsHit[0].name)}
                    className="w-full text-left p-3.5 rounded-2xl bg-red-500/10 border border-red-500/25 flex items-center gap-3 hover:bg-red-500/15 transition-colors"
                >
                    <AlertTriangle size={18} className="text-red-500 shrink-0" />
                    <span className="text-sm text-slate-800 dark:text-slate-200 flex-1">
                        Alcanzaste el límite mensual de <strong>{limitsHit.map(l => l.name.toLowerCase()).join(', ')}</strong> de tu plan: no podrás crear más hasta el próximo mes.
                    </span>
                    <span className="text-xs font-bold text-red-500 flex items-center gap-1 shrink-0">
                        Mejorar plan <ArrowRight size={12} />
                    </span>
                </button>
            )}

            {/* Aviso previo de límite */}
            {limitsHit.length === 0 && limits.near.length > 0 && (() => {
                const l = limits.near[0];
                const left = l.item.max - l.item.usage;
                return (
                    <Link
                        href="/dashboard/configuracion?tab=facturacion"
                        className="w-full text-left p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center gap-3 hover:bg-amber-500/15 transition-colors"
                    >
                        <Gauge size={18} className="text-amber-600 dark:text-amber-400 shrink-0" />
                        <span className="text-sm text-slate-800 dark:text-slate-200 flex-1">
                            Te {left === 1 ? 'queda' : 'quedan'} <strong>{left} {left === 1 ? l.unit[0] : l.unit[1]}</strong>
                            {l.monthly ? ' este mes' : ''} en tu plan ({l.item.usage} de {l.item.max}).
                        </span>
                        <span className="text-xs font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1 shrink-0">
                            Ver planes <ArrowRight size={12} />
                        </span>
                    </Link>
                );
            })()}

            {/* 2. KPIs del crematorio */}
            {showMetrics && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard
                    icon={<Flame size={22} />}
                    badge="bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400"
                    label="Órdenes del mes"
                    value={stats.orders_this_month ?? 0}
                    trend={monthTrend(stats.orders_this_month ?? 0, stats.orders_previous_month ?? 0)}
                    previous={stats.orders_previous_month_total ?? 0}
                />
                <KpiCard
                    icon={<Users size={22} />}
                    badge="bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400"
                    label="Clientes nuevos del mes"
                    value={stats.new_customers_this_month ?? 0}
                    trend={monthTrend(stats.new_customers_this_month ?? 0, stats.new_customers_previous_month ?? 0)}
                    previous={stats.new_customers_previous_month_total ?? 0}
                />
                <KpiCard
                    icon={<CheckCircle2 size={22} />}
                    badge="bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400"
                    label="Cremaciones entregadas"
                    value={stats.cremations_this_month}
                    trend={monthTrend(stats.cremations_this_month, stats.cremations_previous_month ?? 0)}
                    previous={stats.cremations_previous_month_total ?? 0}
                />
                <KpiCard
                    icon={<Clock size={22} />}
                    badge="bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400"
                    label="Pendientes"
                    value={pendingCount}
                    footer={{ label: 'En planta / horno', value: pipeline.en_planta }}
                    trend={{
                        tone: pipeline.atrasadas > 0 ? 'down' : 'flat',
                        text: pipeline.atrasadas > 0
                            ? `⚠️ ${pipeline.atrasadas} atrasada${pipeline.atrasadas === 1 ? '' : 's'}`
                            : scheduledToday > 0
                            ? `${scheduledToday} programada${scheduledToday === 1 ? '' : 's'} para hoy`
                            : pendingCount > 0 ? 'Órdenes en curso' : 'Sin órdenes abiertas',
                    }}
                />
            </div>
            )}

            {/* Satisfacción de las familias */}
            {isOwner && showMetrics && <SatisfactionCard />}

            {/* MINI-EMBUDO OPERATIVO RÁPIDO */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-3.5 shadow-xs flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300">
                    <Boxes size={16} className="text-primary" />
                    <span>Embudo Operativo Hoy:</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setStage(stage === 'por_iniciar' ? null : 'por_iniciar')}
                        aria-pressed={stage === 'por_iniciar'}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                            stage === 'por_iniciar'
                                ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                    >
                        <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                        Por iniciar / Recepción:
                        <span className="font-extrabold tabular-nums">{pipeline.por_iniciar}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setStage(stage === 'en_planta' ? null : 'en_planta')}
                        aria-pressed={stage === 'en_planta'}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                            stage === 'en_planta'
                                ? 'bg-sky-500/20 text-sky-800 dark:text-sky-300 border border-sky-500/30'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                    >
                        <span className="w-2 h-2 rounded-full bg-sky-500"></span>
                        En Planta / Horno:
                        <span className="font-extrabold tabular-nums">{pipeline.en_planta}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setProcessTab('overdue')}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                            pipeline.atrasadas > 0
                                ? (processTab === 'overdue' && !stage
                                    ? 'bg-rose-600 text-white shadow-xs'
                                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/30 hover:bg-rose-500/25')
                                : (processTab === 'overdue' && !stage
                                    ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700')
                        }`}
                    >
                        <span className={`w-2 h-2 rounded-full ${pipeline.atrasadas > 0 ? 'bg-rose-500' : 'bg-slate-400'}`}></span>
                        Atrasadas:
                        <span className="font-extrabold tabular-nums">{pipeline.atrasadas}</span>
                    </button>

                    {canOpen('/dashboard/registros') && (
                        <Link
                            href="/dashboard/registros"
                            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25"
                        >
                            <Inbox size={13} />
                            Registros formulario:
                            <span className="font-extrabold tabular-nums">{pendingSubmissions.length}</span>
                        </Link>
                    )}
                </div>
            </div>

            {/* 3. SECCIÓN CENTRAL: GRÁFICO (~35%) + GESTIÓN OPERATIVA (~65%) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Columna Izquierda: Cremaciones e ingresos por mes */}
                {showMetrics && (
                    <div className="lg:col-span-4 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 shadow-xs flex flex-col justify-between">
                        <div className="space-y-3 mb-2">
                            <div className="flex items-center justify-between gap-2">
                                <h2 className="text-base font-bold text-[#0A192F] dark:text-white tracking-tight">
                                    Cremaciones e ingresos
                                </h2>
                                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                                    6 meses
                                </span>
                            </div>

                            {/* Este mes vs. mes anterior */}
                            <MonthComparison
                                rows={[
                                    {
                                        label: 'Cremaciones entregadas',
                                        current: stats.cremations_this_month,
                                        sameDate: stats.cremations_previous_month ?? 0,
                                        previousTotal: stats.cremations_previous_month_total ?? 0,
                                        format: (n) => String(n),
                                    },
                                    ...(isOwner ? [{
                                        label: 'Ingresos',
                                        current: stats.monthly_revenue ?? 0,
                                        sameDate: stats.previous_month_revenue ?? 0,
                                        previousTotal: stats.previous_month_revenue_total ?? 0,
                                        format: formatCLP,
                                    }] : []),
                                ]}
                            />

                            {isOwner && (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 px-3 py-2 text-xs">
                                        <span className="font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                                            <Clock size={12} className="shrink-0" /> En curso (por cobrar al entregar)
                                        </span>
                                        <strong className="text-slate-900 dark:text-white tabular-nums">{formatCLP(stats.pending_revenue ?? 0)}</strong>
                                    </div>

                                    {/* Métricas de Convenios / Veterinarias Aliadas */}
                                    <div className="p-2.5 rounded-2xl bg-indigo-50/50 dark:bg-indigo-500/10 border border-indigo-200/50 dark:border-indigo-500/20 text-xs">
                                        <div className="flex items-center justify-between">
                                            <span className="font-semibold text-indigo-900 dark:text-indigo-300 flex items-center gap-1.5">
                                                <Stethoscope size={13} className="shrink-0" /> Veterinarias aliadas
                                            </span>
                                            <span className="font-bold text-indigo-700 dark:text-indigo-400">
                                                {stats.partner_orders_this_month ?? 0} {stats.partner_orders_this_month === 1 ? 'orden' : 'órdenes'}
                                            </span>
                                        </div>
                                        {(stats.pending_commissions_amount ?? 0) > 0 && (
                                            <div className="flex items-center justify-between mt-1 text-[11px] text-slate-600 dark:text-slate-400 pt-1 border-t border-indigo-100 dark:border-indigo-900/30">
                                                <span>Comisiones pendientes:</span>
                                                <strong className="text-amber-700 dark:text-amber-400 font-bold tabular-nums">
                                                    {formatCLP(stats.pending_commissions_amount ?? 0)}
                                                </strong>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                        <div className="pt-2 flex-1 flex flex-col justify-end">
                            <DashboardTrendChart />
                        </div>
                    </div>
                )}

                {/* Columna Derecha: Control de Procesos y Operaciones */}
                <div className={`${showMetrics ? 'lg:col-span-8' : 'lg:col-span-12'} bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs flex flex-col`}>
                    {/* Header con Pestañas Operativas */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-2 border-b border-slate-100 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setProcessTab('active')}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                    processTab === 'active' && !stage
                                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs'
                                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                                }`}
                            >
                                <Flame size={14} />
                                En Proceso
                                <span className="ml-1 text-[10px] px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-extrabold">
                                    {countLabel(otherActive.length, activeTotal)}
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setProcessTab('today')}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                    processTab === 'today' && !stage
                                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs'
                                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                                }`}
                            >
                                <CalendarDays size={14} />
                                Agenda de Hoy
                                <span className="ml-1 text-[10px] px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-extrabold">
                                    {todayItems.length}
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setProcessTab('overdue')}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                    processTab === 'overdue' && !stage
                                        ? 'bg-rose-600 text-white shadow-xs'
                                        : overdueItems.length > 0
                                        ? 'text-rose-600 dark:text-rose-400 font-black'
                                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                                }`}
                            >
                                <AlertCircle size={14} />
                                Atrasadas
                                {overdueItems.length > 0 && (
                                    <span className="ml-1 text-[10px] px-1.5 py-0.2 rounded-full bg-rose-500 text-white font-black animate-pulse">
                                        {countLabel(overdueItems.length, overdueTotal)}
                                    </span>
                                )}
                            </button>
                        </div>

                        <button
                            onClick={() => router.push('/dashboard/recepcion-pedidos')}
                            className="text-xs font-bold text-sky-700 dark:text-sky-400 hover:underline flex items-center gap-1 shrink-0 self-end sm:self-auto"
                        >
                            Ver todas <ArrowRight size={12} />
                        </button>
                    </div>

                    {stage && (
                        <div className={`mb-3 flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-bold ${stage === 'en_planta' ? 'bg-sky-500/10 text-sky-800 dark:text-sky-300' : 'bg-amber-500/10 text-amber-800 dark:text-amber-300'}`}>
                            <span>
                                Mostrando: {stage === 'en_planta' ? 'En Planta / Horno' : 'Por iniciar / Recepción'} ({displayedOrders.length})
                            </span>
                            <button type="button" onClick={() => setStage(null)} className="underline underline-offset-2 hover:opacity-80">
                                Quitar filtro
                            </button>
                        </div>
                    )}

                    {/* Tabla de procesos */}
                    <div className="flex-1 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead>
                                <tr className="text-slate-400 border-b border-slate-100 dark:border-slate-800 pb-2">
                                    <th className="font-semibold pb-2.5">Mascota</th>
                                    <th className="font-semibold pb-2.5">Cliente</th>
                                    <th className="font-semibold pb-2.5">Estado</th>
                                    <th className="font-semibold pb-2.5 text-right">Programación</th>
                                    <th className="font-semibold pb-2.5 text-center">Acciones</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                                {displayedOrders.length > 0 ? (
                                    displayedOrders.map((item) => {
                                        const tone = statusTone(item.status);
                                        return (
                                            <tr
                                                key={item.id}
                                                onClick={() => openOrder(item.id)}
                                                className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 cursor-pointer transition-colors group ${
                                                    item.is_overdue ? 'bg-rose-50/30 dark:bg-rose-950/10' : ''
                                                }`}
                                            >
                                                <td className="py-3 flex items-center gap-2.5">
                                                    <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center shrink-0 border border-slate-200/60">
                                                        {item.pet_image ? (
                                                            <img src={getImageUrl(item.pet_image)} className="w-full h-full object-cover" alt={item.pet} />
                                                        ) : (
                                                            <Dog size={14} className="text-slate-400" />
                                                        )}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className="flex items-center gap-1.5">
                                                            <p className="font-bold text-slate-900 dark:text-white truncate group-hover:text-[#0EA5E9] transition-colors">
                                                                {item.pet}
                                                            </p>
                                                            {item.is_overdue && (
                                                                <span className="text-[9px] px-1.5 py-0.2 rounded-md bg-rose-500/20 text-rose-700 dark:text-rose-300 font-black">
                                                                    Atrasada
                                                                </span>
                                                            )}
                                                            <PriorityBadge plan={item.priority_plan} />
                                                        </div>
                                                        <p className="text-[10px] text-slate-400 truncate">
                                                            {item.pet_species || 'Mascota'}
                                                            {item.service_name ? ` · ${item.service_name}` : ''}
                                                        </p>
                                                    </div>
                                                </td>
                                                <td className="py-3 text-slate-600 dark:text-slate-300 truncate max-w-[160px]">
                                                    {item.client}
                                                </td>
                                                <td className="py-3">
                                                    <span
                                                        className={`text-[10px] px-2.5 py-0.5 rounded-full inline-block max-w-[180px] truncate align-middle ${tone.className}`}
                                                        title={item.step_name && tone.label !== 'Entregado' ? `${tone.label}: ${item.step_name}` : tone.label}
                                                    >
                                                        {item.step_name && tone.label !== 'Entregado' ? item.step_name : tone.label}
                                                    </span>
                                                </td>
                                                <td className="py-3 text-right text-slate-500 dark:text-slate-400 tabular-nums text-[11px]">
                                                    <span className={item.is_overdue ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}>
                                                        {item.time && item.time !== 'N/A' ? item.time : 'Sin programar'}
                                                    </span>
                                                </td>
                                                <td className="py-3 text-center" onClick={(e) => e.stopPropagation()}>
                                                    <div className="flex items-center justify-center gap-1">
                                                        {item.verification_code && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => handleCopyTracking(e, item)}
                                                                title={`Copiar tracking (${item.verification_code})`}
                                                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                                            >
                                                                {copiedCodeId === item.id ? (
                                                                    <Check size={14} className="text-emerald-500" />
                                                                ) : (
                                                                    <Copy size={14} />
                                                                )}
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={() => openOrder(item.id)}
                                                            title="Ver expediente de la orden"
                                                            className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                                        >
                                                            <ExternalLink size={14} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })
                                ) : (
                                    <tr>
                                        <td colSpan={5} className="py-10 text-center text-slate-400 italic">
                                            {stage
                                                ? 'No hay órdenes en esta etapa'
                                                : processTab === 'today'
                                                ? 'No hay cremaciones programadas para hoy'
                                                : processTab === 'overdue'
                                                ? '¡Excelente! No hay procesos atrasados'
                                                : 'No hay procesos abiertos en esta categoría'}
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                    {(() => {
                        // Aviso cuando la lista no muestra todas las órdenes
                        const total = stage ? 0 : processTab === 'active' ? activeTotal : processTab === 'overdue' ? overdueTotal : 0;
                        if (total <= displayedOrders.length) return null;
                        return (
                            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                                <span className="text-slate-500 dark:text-slate-400">
                                    Mostrando {displayedOrders.length} de {total} {processTab === 'overdue' ? 'atrasadas' : 'en proceso'}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => router.push('/dashboard/recepcion-pedidos')}
                                    className="font-bold text-sky-700 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                                >
                                    Ver las {total} <ArrowRight size={12} />
                                </button>
                            </div>
                        );
                    })()}
                </div>
            </div>

            {/* Banner sutil de upgrade cuando el plan no incluye Métricas */}
            {!showMetrics && isOwner && (
                <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 shrink-0">
                            <Lock size={16} />
                        </div>
                        <div>
                            <p className="text-xs font-bold text-slate-800 dark:text-slate-200">Métricas y analíticas mensuales no incluidas en tu plan</p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">Mejora tu plan para desbloquear indicadores de crecimiento, ingresos y tendencias.</p>
                        </div>
                    </div>
                    <Link
                        href="/dashboard/configuracion?tab=facturacion"
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline shrink-0"
                    >
                        Ver planes <ArrowRight size={12} />
                    </Link>
                </div>
            )}

            {/* Modales funcionales */}
            <PlanLimitModal
                isOpen={limitModalResource !== null}
                onClose={() => setLimitModalResource(null)}
                resourceName={limitModalResource ?? undefined}
            />

            <QuickRegistrationModal
                isOpen={showQuickRegistrationModal}
                onClose={() => setShowQuickRegistrationModal(false)}
                onSuccess={() => refetch()}
            />

            <QuickTrackingModal
                isOpen={showQuickTrackingModal}
                onClose={() => setShowQuickTrackingModal(false)}
            />

            <SharePublicLinksModal
                isOpen={showShareModal}
                onClose={() => setShowShareModal(false)}
            />
        </div>
    );
}

type Trend = { tone: 'up' | 'down' | 'flat'; text: string; hint?: string };

/** Este mes vs. mes anterior a la misma fecha. Sin base de comparación, muestra el conteo. */
/** Comparación mes a la fecha: este mes vs. el mes anterior hasta el mismo día. */
function monthTrend(current: number, previous: number): Trend {
    const prev = prevMonthName();
    if (previous === 0) {
        return current > 0
            ? { tone: 'up', text: `Más que a esta fecha de ${prev}`, hint: `A esta fecha de ${prev}: 0` }
            : { tone: 'flat', text: 'Sin movimiento este mes' };
    }
    const pct = Math.round(((current - previous) / previous) * 100);
    const hint = `A esta fecha de ${prev}: ${previous}`;
    if (pct === 0) return { tone: 'flat', text: `= que a esta fecha de ${prev}`, hint };
    return { tone: pct > 0 ? 'up' : 'down', text: `${pct > 0 ? '↑' : '↓'}${Math.abs(pct)}% vs. misma fecha`, hint };
}

const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function monthName(offset = 0): string {
    const d = new Date();
    return MONTH_NAMES[(d.getMonth() + offset + 12) % 12];
}
const prevMonthName = () => monthName(-1);
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function KpiCard({ icon, badge, label, value, trend, previous, footer }: {
    icon: React.ReactNode; badge: string; label: string; value: number; trend: Trend;
    /** Total del mes anterior completo. */
    previous?: number;
    /** Pie propio (en vez del mes anterior). */
    footer?: { label: string; value: React.ReactNode };
}) {
    const foot = footer ?? (previous !== undefined ? { label: `${cap(prevMonthName())} (mes completo)`, value: previous } : null);
    const toneCls = trend.tone === 'up'
        ? 'text-emerald-700 dark:text-emerald-400'
        : trend.tone === 'down' ? 'text-orange-600 dark:text-orange-400' : 'text-slate-500 dark:text-slate-400';
    return (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 p-4 sm:p-5 shadow-xs flex flex-col gap-3">
            {/* Celular: ícono + número arriba y los textos debajo a todo el ancho (sin cortarse).
                Desde sm: ícono a la izquierda y los tres textos a la derecha. */}
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 sm:gap-x-3.5">
                <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center sm:row-span-3 ${badge}`}>{icon}</div>
                <p className="col-span-2 row-start-2 mt-2 sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:mt-0 text-xs font-semibold leading-snug text-slate-500 dark:text-slate-400">{label}</p>
                <p className="col-start-2 row-start-1 sm:row-start-2 sm:mt-0.5 text-2xl font-black text-[#0A192F] dark:text-white tabular-nums tracking-tight">{value}</p>
                <p className={`col-span-2 row-start-3 mt-0.5 sm:col-span-1 sm:col-start-2 text-[11px] font-bold leading-snug ${toneCls}`} title={trend.hint}>{trend.text}</p>
            </div>
            {foot && (
                <div className="mt-auto flex items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                    <span className="min-w-0 leading-snug text-slate-500 dark:text-slate-400">{foot.label}</span>
                    <strong className="text-slate-800 dark:text-slate-200 tabular-nums">{foot.value}</strong>
                </div>
            )}
        </div>
    );
}

type ComparisonRow = { label: string; current: number; sameDate: number; previousTotal: number; format: (n: number) => string };

/** Este mes (a la fecha) vs. mes anterior: a la misma fecha (para el %) y completo. */
function MonthComparison({ rows }: { rows: ComparisonRow[] }) {
    const now = cap(monthName());
    const prev = cap(prevMonthName());
    return (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
            <div className="grid grid-cols-[minmax(0,1fr)_5.25rem_5.25rem] gap-x-3 px-3 py-2 bg-slate-50 dark:bg-slate-800/50 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <span />
                <span className="text-right">{now}</span>
                <span className="text-right">{prev}</span>
            </div>
            {rows.map((r) => {
                const pct = r.sameDate > 0 ? Math.round(((r.current - r.sameDate) / r.sameDate) * 100) : null;
                const tone = pct === null ? (r.current > 0 ? 'up' : 'flat') : pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
                const toneCls = tone === 'up'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : tone === 'down' ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300' : 'bg-slate-500/10 text-slate-600 dark:text-slate-400';
                const badge = pct === null ? (r.current > 0 ? 'Nuevo' : '—') : pct === 0 ? '=' : `${pct > 0 ? '↑' : '↓'}${Math.abs(pct)}%`;
                return (
                    <div key={r.label} className="px-3 py-2.5 border-t border-slate-100 dark:border-slate-800">
                        <div className="grid grid-cols-[minmax(0,1fr)_5.25rem_5.25rem] items-baseline gap-x-3">
                            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">{r.label}</span>
                            <span className="text-sm font-black text-[#0A192F] dark:text-white tabular-nums text-right">{r.format(r.current)}</span>
                            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums text-right">{r.format(r.previousTotal)}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                            <span className={`font-bold px-1.5 py-0.5 rounded-md ${toneCls}`}>{badge}</span>
                            <span className="truncate">vs. {prev} a la misma fecha ({r.format(r.sameDate)})</span>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
