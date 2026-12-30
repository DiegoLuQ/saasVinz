"use client";
import { serverDate } from '@/lib/dates';

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Loader2, Activity, Search, LayoutGrid, List as ListIcon, ArrowRight, ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiRequest } from '@/lib/tenant/api';
import { AnimatePresence } from 'framer-motion';
import DeleteOrderModal from '@/components/tenant/orders/DeleteOrderModal';
import { useTenant } from '@/app/(tenant)/tenant/context/TenantContext';
import { normalizeOrderStatus } from '@/lib/tenant/orders/types';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import { useOrderBoard, type Cremation } from '@/hooks/useCremations';
import OperationsToolbar, { type StatusPillFilter } from '@/components/tenant/operations/OperationsToolbar';
import OperationRow from '@/components/tenant/operations/OperationRow';
import OrderSlideOver from '@/components/tenant/operations/OrderSlideOver';
import { useOrderStatusFlow } from '@/components/tenant/operations/useOrderStatusFlow';
import { paymentState } from '@/lib/tenant/orderPayment';
import { byWorkOrder } from '@/lib/tenant/orderFlow';
import { matchesOrder } from '@/lib/tenant/orderSearch';
import KanbanCard from '@/components/tenant/operations/KanbanCard';
import { PlanLimitModal } from '@/components/tenant/PlanLimitModal';
import { usePermissions } from '@/app/(tenant)/tenant/context/PermissionContext';

// ==========================================
// Status normalization
// ==========================================
// Estados legados/en inglés (received, coordinado, completado, delivered…) se pliegan
// al estado vigente; antes "received" no calzaba en ninguna columna y la orden no se veía.
const normalizeStatus = (v: string): string => normalizeOrderStatus(v);

const isToday = (dateStr?: string): boolean =>
    !!dateStr && serverDate(dateStr).toDateString() === new Date().toDateString();

export default function CremationsPage() {
    const { showToast } = useToast();
    const { tenantData, formatLimit } = useTenant();
    // Enlace de reseñas de Google del crematorio (Perfil de Empresa)
    const reviewUrl: string | undefined = (tenantData as { social_media?: { google_review?: string } } | null)?.social_media?.google_review || undefined;
    const router = useRouter();
    // Permiso del rol + característica del plan (ver PermissionContext)
    const { canCreate, canDelete } = usePermissions();
    const canCreateOrder = canCreate('ordenes');
    const canDeleteOrder = canDelete('ordenes');

    // ==========================================
    // Data
    // ==========================================
    const [searchTerm, setSearchTerm] = useState('');
    const { orders: cremations, counts, isLoading: loadingCremations, searching, hasMore, loadingMore, loadMore } = useOrderBoard(searchTerm);
    const flow = useOrderStatusFlow(cremations);
    const updatingStatusId = flow.updatingId;

    // ==========================================
    // Local state
    // ==========================================
    const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
    const [statusFilter, setStatusFilter] = useState<StatusPillFilter>('all');

    // SlideOver Detail State
    const [slideOverCremation, setSlideOverCremation] = useState<Cremation | null>(null);
    const [isSlideOverOpen, setIsSlideOverOpen] = useState(false);

    // Enlace directo ?orden=<id> (dashboard, buscador global, registros): abre el
    // expediente de esa orden. Reacciona a cada cambio del parámetro, también
    // cuando ya se está en esta página (p. ej. al buscar otra orden).
    const searchParams = useSearchParams();
    const ordenParam = Number(searchParams.get('orden')) || null;
    const deepLinkHandled = useRef<number | null>(null);
    useEffect(() => {
        if (!ordenParam || deepLinkHandled.current === ordenParam || loadingCremations) return;
        // El id se marca dentro del timeout: con StrictMode el efecto corre dos veces
        // y el primer timeout se cancela en el cleanup.
        const t = setTimeout(async () => {
            deepLinkHandled.current = ordenParam;
            // Una orden antigua puede no estar en el tablero: se pide sola
            const found = cremations.find(c => c.id === ordenParam)
                || ((await apiRequest(`/api/internal/cremations/search?order_id=${ordenParam}`).catch(() => [])) as Cremation[])[0];
            if (!found) return;
            setSlideOverCremation(found);
            setIsSlideOverOpen(true);
        }, 0);
        return () => clearTimeout(t);
    }, [ordenParam, cremations, loadingCremations]);

    // Deletion + cancellation modals
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [itemToDelete, setItemToDelete] = useState<number | null>(null);
    const [showLimitModal, setShowLimitModal] = useState(false);

    // El registro de órdenes ya no se bloquea por tener pocos servicios en el catálogo (ej: plan Track tiene 1 servicio y 35 órdenes)
    const isRegistrarBloqueado = false;

    const ordersThisMonth = counts.month;

    // ==========================================
    // Filtering pipeline
    // ==========================================
    const deferredTerm = useDeferredValue(searchTerm);
    const filteredCremations = useMemo(() => {
        return cremations.filter(c => {
            const status = normalizeStatus(c.status);

            // Pill filter («Hoy» = programadas para hoy, sin las canceladas)
            if (statusFilter === 'today') {
                if (status === 'cancelado' || !isToday(c.scheduled_at)) return false;
            } else if (statusFilter === 'unpaid') {
                if (!paymentState(c.financial, c.total_price, c.status)?.missing) return false;
            } else if (statusFilter !== 'all') {
                if (statusFilter === 'completado' && !['completado', 'entregado'].includes(status)) return false;
                else if (statusFilter !== 'completado' && status !== statusFilter) return false;
            }

            // Search
            return matchesOrder(c, deferredTerm);
        });
    }, [cremations, statusFilter, deferredTerm]);

    // Kanban Columns separation
    const kanbanColumns = useMemo(() => {
        const cols = {
            pendiente: [] as Cremation[],
            en_proceso: [] as Cremation[],
            completado: [] as Cremation[],
            cancelado: [] as Cremation[],
        };

        filteredCremations.forEach(c => {
            const s = normalizeStatus(c.status);
            if (s === 'pendiente') cols.pendiente.push(c);
            else if (s === 'en_proceso') cols.en_proceso.push(c);
            else if (s === 'completado' || s === 'entregado') {
                cols.completado.push(c);
            } else if (s === 'cancelado') {
                cols.cancelado.push(c);
            }
        });

        cols.pendiente.sort(byWorkOrder);
        cols.en_proceso.sort(byWorkOrder);
        return cols;
    }, [filteredCremations]);

    // Columna Entregados del kanban: paginada de a 5 para no saturar la vista
    const COMPLETADOS_PAGE_SIZE = 5;
    const [completadosPage, setCompletadosPage] = useState(0);
    // Sin buscar, el total es el del servidor (el tablero trae solo las últimas entregadas)
    const completadosTotal = !searchTerm.trim() && statusFilter !== 'today' && statusFilter !== 'unpaid'
        ? Math.max(counts.completado, kanbanColumns.completado.length) : kanbanColumns.completado.length;
    const completadosPages = Math.max(1, Math.ceil(completadosTotal / COMPLETADOS_PAGE_SIZE));
    const safeCompletadosPage = Math.min(completadosPage, completadosPages - 1);
    const displayedCompletados = useMemo(
        () => kanbanColumns.completado.slice(safeCompletadosPage * COMPLETADOS_PAGE_SIZE, (safeCompletadosPage + 1) * COMPLETADOS_PAGE_SIZE),
        [kanbanColumns.completado, safeCompletadosPage]
    );
    const goToCompletados = (page: number) => {
        setCompletadosPage(page);
        if (hasMore && (page + 1) * COMPLETADOS_PAGE_SIZE > kanbanColumns.completado.length) loadMore();
    };
    // Total de la vista actual: con filtro y sin buscar, el del servidor
    const visibleTotal = searchTerm.trim() ? filteredCremations.length : counts[statusFilter];
    // «Cargar más» solo si a esta vista le faltan órdenes antiguas
    const missing = !searchTerm.trim() && hasMore && statusFilter !== 'today' && statusFilter !== 'unpaid' && filteredCremations.length < visibleTotal;

    // ==========================================
    // Handlers
    // ==========================================
    const handleNewService = () => {
        if (isRegistrarBloqueado) {
            setShowLimitModal(true);
            return;
        }
        router.push('/dashboard/recepcion-pedidos/registro');
    };
    const handleOpen = (id: number) => router.push(`/dashboard/recepcion-pedidos/registro?id=${id}`);

    const isFilterActive = statusFilter !== 'all' || searchTerm.trim() !== '';

    // Con un filtro de estado activo, en móvil solo se muestra su columna (las demás
    // quedarían vacías); en escritorio el tablero conserva las tres columnas.
    const columnVisibility = (key: StatusPillFilter) =>
        ['all', 'today', 'unpaid'].includes(statusFilter) || statusFilter === key ? 'flex' : 'hidden md:flex';

    const clearAllFilters = () => {
        setStatusFilter('all');
        setSearchTerm('');
    };

    // Funciones estables: las tarjetas (memo) no se redibujan al escribir en el buscador
    const openOrder = useCallback((item: Cremation) => {
        setSlideOverCremation(item);
        setIsSlideOverOpen(true);
    }, []);
    const askDelete = useCallback((id: number) => {
        setItemToDelete(id);
        setIsDeleteModalOpen(true);
    }, []);
    const cardProps = {
        canDelete: canDeleteOrder,
        tenantSlug: tenantData?.slug || 'crematorio',
        reviewUrl,
        onOpen: openOrder,
        onDelete: askDelete,
        onStart: flow.start,
        onFinish: flow.finish,
    };

    return (
        <div className="space-y-8 max-w-[1400px] mx-auto pb-12">
            {/* Header */}
            <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
                <div>
                    <div className="inline-flex items-center gap-2 px-3 py-1 bg-primary/10 border border-primary/20 rounded-full mb-3">
                        <Activity className="text-primary" size={11} />
                        <span className="text-[10px] font-black text-primary uppercase tracking-[0.22em]">Operations Hub</span>
                    </div>
                    <div className="flex items-center gap-4">
                        <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight text-white">Recepción y Pedidos<span className="text-primary ml-1">.</span></h1>
                    </div>
                    <p className="text-muted-foreground mt-1.5 text-sm max-w-xl">
                        Gestiona el ingreso y flujo de servicios. Usa el Tablero Kanban para control rápido o la Lista para detalles.
                    </p>
                    {tenantData?.subscription_plan && (
                        <div className="flex flex-wrap items-center gap-3 mt-3">
                            <span className="inline-flex items-center gap-1.5 bg-white/5 border border-white/5 px-3 py-1 rounded-xl text-xs text-muted-foreground font-medium">
                                Plan: <strong className="text-primary font-bold uppercase">{tenantData.subscription_plan.name}</strong>
                            </span>
                            <span className="inline-flex items-center gap-1.5 bg-white/5 border border-white/5 px-3 py-1 rounded-xl text-xs text-muted-foreground font-medium">
                                Pedidos este Mes: <strong className="text-white font-bold">{ordersThisMonth} / {formatLimit(tenantData.subscription_plan.max_orders)}</strong>
                            </span>
                        </div>
                    )}
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    {/* View Toggle */}
                    <div className="bg-black/40 p-1 rounded-xl border border-white/5 flex">
                        <button
                            onClick={() => setViewMode('kanban')}
                            className={`flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all ${viewMode === 'kanban' ? 'bg-white/10 text-white shadow-lg' : 'text-muted-foreground hover:text-white hover:bg-white/5'}`}
                        >
                            <LayoutGrid size={14} /> Kanban
                        </button>
                        <button
                            onClick={() => setViewMode('list')}
                            className={`flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all ${viewMode === 'list' ? 'bg-white/10 text-white shadow-lg' : 'text-muted-foreground hover:text-white hover:bg-white/5'}`}
                        >
                            <ListIcon size={14} /> Lista
                        </button>
                    </div>

                    {canCreateOrder && (
                    <button
                        onClick={handleNewService}
                        className={`min-h-[44px] font-black py-3 px-6 rounded-xl flex items-center justify-center shadow-xl transition-all text-xs uppercase tracking-[0.18em] ${
                            isRegistrarBloqueado
                                ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-amber-600/20 hover:-translate-y-0.5 active:scale-95 cursor-pointer'
                                : 'bg-primary text-primary-foreground shadow-primary/20 hover:-translate-y-0.5 active:scale-95'
                        }`}
                    >
                        {isRegistrarBloqueado ? <Lock className="mr-2" size={15} /> : <Plus className="mr-2" size={16} />}
                        Registrar Servicio
                    </button>
                    )}
                </div>
            </header>

            {/* Stats & Filters (Only show in List Mode or specific cases, but keeping Toolbar is good for search) */}
            <OperationsToolbar
                searchTerm={searchTerm}
                onSearchChange={setSearchTerm}
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusFilter}
                counts={counts}
                visibleCount={visibleTotal}
                totalCount={counts.all}
            />

            {/* Main Content Area */}
            {loadingCremations ? (
                <div className="h-64 flex flex-col items-center justify-center space-y-4">
                    <Loader2 className="animate-spin text-primary" size={40} />
                    <p className="text-muted-foreground font-medium uppercase tracking-widest text-xs font-bold">Cargando Tablero...</p>
                </div>
            ) : filteredCremations.length === 0 && searching ? (
                <div className="h-64 flex flex-col items-center justify-center space-y-4">
                    <Loader2 className="animate-spin text-primary" size={40} />
                    <p className="text-muted-foreground uppercase tracking-widest text-xs font-bold">Buscando en todas las órdenes...</p>
                </div>
            ) : filteredCremations.length === 0 ? (
                <div className="bg-white/[0.02] rounded-3xl border-2 border-dashed border-white/[0.06] p-16 flex flex-col items-center justify-center text-center">
                    <Search className="text-muted-foreground/30 mb-4" size={48} />
                    <p className="text-lg font-black text-white mb-2">No se encontraron servicios</p>
                    <p className="text-sm text-muted-foreground mb-6 max-w-md">El tablero está limpio. Registra un nuevo servicio o ajusta tus filtros de búsqueda.</p>
                    {isFilterActive && (
                        <button onClick={clearAllFilters} className="px-6 py-3 rounded-xl bg-primary/10 text-primary text-xs font-black uppercase tracking-widest hover:bg-primary/20 transition-all">
                            Limpiar Filtros
                        </button>
                    )}
                </div>
            ) : viewMode === 'kanban' ? (
                <div className="space-y-4">
                    {/* VISTA KANBAN: Si se filtra específicamente por Cancelados, se muestra su vista dedicada */}
                    {statusFilter === 'cancelado' ? (
                        <div className="bg-white/[0.01] border border-red-500/20 rounded-3xl p-6">
                            <div className="flex items-center justify-between mb-6">
                                <h3 className="font-bold text-white flex items-center gap-2.5 text-base">
                                    <span className="w-2.5 h-2.5 rounded-full bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.5)]" />
                                    Órdenes Canceladas
                                </h3>
                                <span className="text-xs font-black text-red-400 bg-red-500/10 border border-red-500/20 px-3 py-1 rounded-lg font-mono">
                                    {searchTerm.trim() ? kanbanColumns.cancelado.length : counts.cancelado} {kanbanColumns.cancelado.length === 1 ? 'orden' : 'órdenes'}
                                </span>
                            </div>

                            {kanbanColumns.cancelado.length === 0 ? (
                                <div className="border-2 border-dashed border-white/5 rounded-2xl flex flex-col items-center justify-center p-12 text-muted-foreground/40 text-sm font-medium">
                                    No hay órdenes canceladas que coincidan con la búsqueda
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                                    <AnimatePresence>
                                        {kanbanColumns.cancelado.map(c => (
                                            <KanbanCard key={c.id} item={c} updating={updatingStatusId === c.id} {...cardProps} />
                                        ))}
                                    </AnimatePresence>
                                </div>
                            )}
                        </div>
                    ) : (
                        <>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 items-start">
                                {/* Columna Pendientes */}
                                    <div className={`${columnVisibility('pendiente')} bg-white/[0.01] border border-white/5 rounded-3xl p-4 flex-col gap-4`}>
                                        <div className="flex items-center justify-between px-2">
                                            <h3 className="font-bold text-white flex items-center gap-2">
                                                <span className="w-2.5 h-2.5 rounded-full bg-orange-400 shadow-[0_0_8px_rgba(251,146,60,0.5)]" />
                                                Recibidos
                                            </h3>
                                            <span className="text-xs font-black text-muted-foreground bg-white/5 px-2.5 py-1 rounded-lg">{kanbanColumns.pendiente.length}</span>
                                        </div>
                                        <div className="flex flex-col gap-3 min-h-[150px]">
                                            <AnimatePresence>
                                                {kanbanColumns.pendiente.map(c => (
                                                    <KanbanCard key={c.id} item={c} updating={updatingStatusId === c.id} {...cardProps} />
                                                ))}
                                            </AnimatePresence>
                                            {kanbanColumns.pendiente.length === 0 && (
                                                <div className="flex-1 border-2 border-dashed border-white/5 rounded-2xl flex items-center justify-center p-6 text-muted-foreground/30 text-sm font-medium">Sin pendientes</div>
                                            )}
                                        </div>
                                    </div>

                                {/* Columna En Proceso */}
                                    <div className={`${columnVisibility('en_proceso')} bg-white/[0.01] border border-white/5 rounded-3xl p-4 flex-col gap-4 relative overflow-hidden`}>
                                        <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/5 blur-3xl pointer-events-none rounded-full" />
                                        <div className="flex items-center justify-between px-2 relative z-10">
                                            <h3 className="font-bold text-white flex items-center gap-2">
                                                <span className="w-2.5 h-2.5 rounded-full bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.5)]" />
                                                En Proceso
                                            </h3>
                                            <span className="text-xs font-black text-blue-400 bg-blue-500/10 border border-blue-500/20 px-2.5 py-1 rounded-lg">{kanbanColumns.en_proceso.length}</span>
                                        </div>
                                        <div className="flex flex-col gap-3 min-h-[150px] relative z-10">
                                            <AnimatePresence>
                                                {kanbanColumns.en_proceso.map(c => (
                                                    <KanbanCard key={c.id} item={c} updating={updatingStatusId === c.id} {...cardProps} />
                                                ))}
                                            </AnimatePresence>
                                            {kanbanColumns.en_proceso.length === 0 && (
                                                <div className="flex-1 border-2 border-dashed border-white/5 rounded-2xl flex items-center justify-center p-6 text-muted-foreground/30 text-sm font-medium">Hornos vacíos</div>
                                            )}
                                        </div>
                                    </div>

                                {/* Columna Entregados (paginada de a 5) */}
                                    <div className={`${columnVisibility('completado')} bg-white/[0.01] border border-white/5 rounded-3xl p-4 flex-col gap-4`}>
                                        <div className="flex items-center justify-between px-2">
                                            <h3 className="font-bold text-white flex items-center gap-2">
                                                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.5)]" />
                                                Entregados
                                            </h3>
                                            <span className="text-xs font-black text-muted-foreground bg-white/5 px-2.5 py-1 rounded-lg">{completadosTotal}</span>
                                        </div>
                                        <div className="flex flex-col gap-3 min-h-[150px]">
                                            <AnimatePresence>
                                                {displayedCompletados.map(c => (
                                                    <KanbanCard key={c.id} item={c} updating={updatingStatusId === c.id} {...cardProps} />
                                                ))}
                                            </AnimatePresence>
                                            {kanbanColumns.completado.length === 0 && (
                                                <div className="flex-1 border-2 border-dashed border-white/5 rounded-2xl flex items-center justify-center p-6 text-muted-foreground/30 text-sm font-medium">Sin entregas pendientes</div>
                                            )}
                                            {completadosPages > 1 && (
                                                <div className="p-3 rounded-2xl bg-white/[0.02] border border-white/[0.06] text-center space-y-2 mt-1">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => goToCompletados(Math.max(0, safeCompletadosPage - 1))}
                                                            disabled={safeCompletadosPage === 0}
                                                            className="p-1.5 rounded-lg border border-white/10 text-muted-foreground hover:text-white hover:bg-white/5 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                                                            aria-label="Entregados: página anterior"
                                                        >
                                                            <ChevronLeft size={14} />
                                                        </button>
                                                        <p className="text-[11px] text-muted-foreground font-medium">
                                                            {safeCompletadosPage * COMPLETADOS_PAGE_SIZE + 1}–{Math.min((safeCompletadosPage + 1) * COMPLETADOS_PAGE_SIZE, completadosTotal)} de {completadosTotal}
                                                            <span className="text-muted-foreground/50"> · pág. {safeCompletadosPage + 1}/{completadosPages}</span>
                                                        </p>
                                                        <button
                                                            type="button"
                                                            onClick={() => goToCompletados(Math.min(completadosPages - 1, safeCompletadosPage + 1))}
                                                            disabled={safeCompletadosPage >= completadosPages - 1}
                                                            className="p-1.5 rounded-lg border border-white/10 text-muted-foreground hover:text-white hover:bg-white/5 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                                                            aria-label="Entregados: página siguiente"
                                                        >
                                                            <ChevronRight size={14} />
                                                        </button>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setStatusFilter('completado');
                                                            setViewMode('list');
                                                        }}
                                                        className="text-xs font-bold text-emerald-400 hover:text-emerald-300 transition-colors inline-flex items-center gap-1.5"
                                                    >
                                                        Ver historial completo en Lista
                                                        <ArrowRight size={12} />
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                            </div>

                            {/* Banner discreto si existen canceladas en la vista general */}
                            {counts.cancelado > 0 && (
                                <div className="mt-4 px-4 py-3 rounded-2xl bg-red-500/[0.04] border border-red-500/15 flex items-center justify-between">
                                    <div className="flex items-center gap-2.5">
                                        <span className="w-2 h-2 rounded-full bg-red-400" />
                                        <span className="text-xs text-muted-foreground font-medium">
                                            Hay <strong className="text-white font-bold">{counts.cancelado}</strong> {counts.cancelado === 1 ? 'orden cancelada' : 'órdenes canceladas'} en el sistema.
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setStatusFilter('cancelado')}
                                        className="text-xs font-bold text-red-400 hover:text-red-300 transition-colors inline-flex items-center gap-1 text-[11px] uppercase tracking-wider"
                                    >
                                        Ver Canceladas
                                        <ArrowRight size={12} />
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            ) : (
                /* LIST VIEW */
                <div className="space-y-3">
                    {filteredCremations.map((item: Cremation) => (
                        <OperationRow
                            key={item.id}
                            item={item}
                            isUpdatingStatus={updatingStatusId === item.id}
                            onChangeStatus={flow.changeStatus}
                            onRevert={flow.revert}
                            onOpen={(id) => {
                                const found = cremations.find(c => c.id === id);
                                if (found) {
                                    setSlideOverCremation(found);
                                    setIsSlideOverOpen(true);
                                }
                            }}
                            onDelete={(id) => {
                                setItemToDelete(id);
                                setIsDeleteModalOpen(true);
                            }}
                            allowDelete={canDeleteOrder}
                        />
                    ))}
                </div>
            )}

            {missing && !loadingCremations && (viewMode === 'list' || statusFilter === 'cancelado') && (
                <div className="flex justify-center">
                    <button
                        type="button"
                        onClick={loadMore}
                        disabled={loadingMore}
                        className="px-6 py-3 rounded-xl bg-primary/10 text-primary text-xs font-black uppercase tracking-widest hover:bg-primary/20 transition-all inline-flex items-center gap-2 disabled:opacity-60"
                    >
                        {loadingMore && <Loader2 size={14} className="animate-spin" />}
                        Cargar más · {filteredCremations.length} de {visibleTotal}
                    </button>
                </div>
            )}

            {/* SlideOver Detail Panel */}
            <OrderSlideOver
                isOpen={isSlideOverOpen}
                onClose={() => setIsSlideOverOpen(false)}
                cremation={slideOverCremation}
                isUpdatingStatus={!!updatingStatusId}
            />

            {flow.modals}

            {/* Modals */}
            {/* Eliminar: elegir si solo la orden, también la mascota o todo (con el cliente) */}
            {isDeleteModalOpen && itemToDelete && (
                <DeleteOrderModal
                    isOpen={isDeleteModalOpen}
                    orderId={itemToDelete}
                    onClose={() => setIsDeleteModalOpen(false)}
                    onDeleted={() => {
                        setIsDeleteModalOpen(false);
                        setItemToDelete(null);
                        if (slideOverCremation?.id === itemToDelete) setIsSlideOverOpen(false);
                    }}
                />
            )}

            <PlanLimitModal
                isOpen={showLimitModal}
                onClose={() => setShowLimitModal(false)}
                resourceName="Servicios y Productos"
            />
        </div>
    );
}
