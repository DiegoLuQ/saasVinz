"use client";
import { serverDate } from '@/lib/dates';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Star,
    Plus,
    Loader2,
    Activity,
    Search,
    LayoutGrid,
    List as ListIcon,
    ArrowRight,
    ChevronLeft,
    ChevronRight,
    CheckCircle2,
    Clock,
    PlayCircle,
    Lock,
    Trash2,
    Copy,
    Check,
    FileText,
    ExternalLink,
    Eye,
    Share2,
    MessageCircle,
    Building2
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { copyToClipboard } from '@/lib/clipboard';
import { buildTrackingUrl } from '@/lib/publicUrls';
import { motion, AnimatePresence } from 'framer-motion';
import DeleteOrderModal from '@/components/tenant/orders/DeleteOrderModal';
import { useTenant } from '@/app/(tenant)/tenant/context/TenantContext';
import { normalizeOrderStatus } from '@/lib/tenant/orders/types';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import CancellationModal from '@/components/tenant/CancellationModal';
import { useCremations, useUpdateCremationStatus, type Cremation } from '@/hooks/useCremations';
import OperationsStatsCards, { type OpsFilter } from '@/components/tenant/operations/OperationsStatsCards';
import OperationsToolbar, { type StatusPillFilter } from '@/components/tenant/operations/OperationsToolbar';
import OperationRow from '@/components/tenant/operations/OperationRow';
import OrderSlideOver from '@/components/tenant/operations/OrderSlideOver';
import AdvanceNoticeModal from '@/components/tenant/operations/AdvanceNoticeModal';
import PriorityBadge from '@/components/tenant/operations/PriorityBadge';
import { apiRequest, getImageUrl } from '@/lib/tenant/api';
import { useQueryClient } from '@tanstack/react-query';
import { PlanLimitModal } from '@/components/tenant/PlanLimitModal';
import { usePermissions } from '@/app/(tenant)/tenant/context/PermissionContext';

// ==========================================
// Status normalization
// ==========================================
// Estados legados/en inglés (received, coordinado, completado, delivered…) se pliegan
// al estado vigente; antes "received" no calzaba en ninguna columna y la orden no se veía.
const normalizeStatus = (v: string): string => normalizeOrderStatus(v);

const getPartnerShortName = (name?: string): string => {
    if (!name) return '';
    const clean = name.replace(/^(cl[ií]nica\s+veterinaria|hospital\s+veterinario|centro\s+veterinario)\s+/i, 'Vet. ').trim();
    return clean.length > 18 ? clean.substring(0, 17) + '…' : clean;
};

const isToday = (dateStr?: string): boolean => {
    if (!dateStr) return false;
    const d = new Date(dateStr);
    const now = new Date();
    return d.getDate() === now.getDate() &&
        d.getMonth() === now.getMonth() &&
        d.getFullYear() === now.getFullYear();
};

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
    const { data: cremations = [], isLoading: loadingCremations } = useCremations();
    const updateStatusMutation = useUpdateCremationStatus();
    const queryClient = useQueryClient();

    // ==========================================
    // Local state
    // ==========================================
    const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
    const [searchTerm, setSearchTerm] = useState('');
    const [updatingStatusId, setUpdatingStatusId] = useState<number | null>(null);
    const [opsFilter, setOpsFilter] = useState<OpsFilter>('all');
    const [statusFilter, setStatusFilter] = useState<StatusPillFilter>('all');
    const [selectedId, setSelectedId] = useState<number | null>(null);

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
        const found = cremations.find(c => c.id === ordenParam);
        if (!found) return;
        // El id se marca dentro del timeout: con StrictMode el efecto corre dos veces
        // y el primer timeout se cancela en el cleanup.
        const t = setTimeout(() => {
            deepLinkHandled.current = ordenParam;
            setSlideOverCremation(found);
            setIsSlideOverOpen(true);
        }, 0);
        return () => clearTimeout(t);
    }, [ordenParam, cremations, loadingCremations]);

    // Deletion + cancellation modals
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [itemToDelete, setItemToDelete] = useState<number | null>(null);
    const [cancelModalOpen, setCancelModalOpen] = useState(false);
    const [idToCancel, setIdToCancel] = useState<number | null>(null);
    const [showLimitModal, setShowLimitModal] = useState(false);

    // El registro de órdenes ya no se bloquea por tener pocos servicios en el catálogo (ej: plan Track tiene 1 servicio y 35 órdenes)
    const isRegistrarBloqueado = false;

    const ordersThisMonth = useMemo(() => {
        const now = new Date();
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth();
        return cremations.filter(c => {
            if (!c.created_at) return false;
            const d = serverDate(c.created_at);
            return d.getFullYear() === currentYear && d.getMonth() === currentMonth;
        }).length;
    }, [cremations]);

    // ==========================================
    // Counts
    // ==========================================
    const counts = useMemo(() => {
        const base = {
            all: cremations.length,
            pendiente: 0,
            en_proceso: 0,
            completado: 0,
            cancelado: 0,
            today: 0,
        };
        cremations.forEach(c => {
            const s = normalizeStatus(c.status);
            if (s in base) (base as any)[s]++;
            if (s === 'entregado') base.completado++; 
            if (isToday(c.scheduled_at)) base.today++;
        });
        return base;
    }, [cremations]);

    // ==========================================
    // Filtering pipeline
    // ==========================================
    const filteredCremations = useMemo(() => {
        const search = searchTerm.trim().toLowerCase();

        return cremations.filter(c => {
            const status = normalizeStatus(c.status);

            // Stat card filter
            if (opsFilter === 'pendiente' && status !== 'pendiente') return false;
            if (opsFilter === 'en_proceso' && status !== 'en_proceso') return false;
            if (opsFilter === 'today' && !isToday(c.scheduled_at)) return false;

            // Pill filter
            if (statusFilter !== 'all') {
                if (statusFilter === 'completado' && !['completado', 'entregado'].includes(status)) return false;
                else if (statusFilter !== 'completado' && status !== statusFilter) return false;
            }

            // Search
            if (search) {
                const haystack = [
                    String(c.id),
                    `svc-${c.id}`,
                    c.pet?.name || '',
                    c.pet?.customer?.name || '',
                    c.city || '',
                    c.region || '',
                    c.address || '',
                ].join(' ').toLowerCase();
                if (!haystack.includes(search)) return false;
            }

            return true;
        });
    }, [cremations, opsFilter, statusFilter, searchTerm]);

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

        return cols;
    }, [filteredCremations]);

    // Columna Entregados del kanban: paginada de a 5 para no saturar la vista
    const COMPLETADOS_PAGE_SIZE = 5;
    const [completadosPage, setCompletadosPage] = useState(0);
    const completadosPages = Math.max(1, Math.ceil(kanbanColumns.completado.length / COMPLETADOS_PAGE_SIZE));
    const safeCompletadosPage = Math.min(completadosPage, completadosPages - 1);
    const displayedCompletados = useMemo(
        () => kanbanColumns.completado.slice(safeCompletadosPage * COMPLETADOS_PAGE_SIZE, (safeCompletadosPage + 1) * COMPLETADOS_PAGE_SIZE),
        [kanbanColumns.completado, safeCompletadosPage]
    );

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

    const handleUpdateStatus = async (cremationId: number, newStatus: string) => {
        if (newStatus === 'cancelado') {
            setIdToCancel(cremationId);
            setCancelModalOpen(true);
            return;
        }
        setUpdatingStatusId(cremationId);
        try {
            await updateStatusMutation.mutateAsync({ id: cremationId, status: newStatus });
        } catch {
        } finally {
            setUpdatingStatusId(null);
        }
    };

    // Finalizar (solo en la última fase): mismo endpoint que «Concluir» del Panel de Trabajo.
    // Abre el modal de avisos en modo cierre (correo de fase final y/o WhatsApp, opcionales).
    const [finishOrderId, setFinishOrderId] = useState<number | null>(null);
    const handleFinalize = (cremationId: number) => setFinishOrderId(cremationId);
    // «Iniciar Proceso»: igual que «Iniciar» del Panel de Trabajo (modal de avisos + primera fase)
    const [startOrderId, setStartOrderId] = useState<number | null>(null);
    const startOrder = async (cremationId: number) => {
        setUpdatingStatusId(cremationId);
        try {
            await apiRequest(`/api/internal/operations/ops/orders/${cremationId}/advance`, { method: 'PATCH' });
            showToast('Operación iniciada', 'success');
            queryClient.invalidateQueries({ queryKey: ['cremations-simple'] });
            queryClient.invalidateQueries({ queryKey: ['cremations'] });
            return true;
        } catch (err: unknown) {
            const msg = (err as { message?: string } | null)?.message || '';
            if (msg.includes('Workflow no configurado')) {
                // Sin flujo operativo: solo cambia el estado, como antes
                try { await updateStatusMutation.mutateAsync({ id: cremationId, status: 'en_proceso' }); return true; } catch { return false; }
            }
            showToast(msg || 'No se pudo iniciar la operación', 'error');
            return false;
        } finally {
            setUpdatingStatusId(null);
        }
    };
    const finalizeOrder = async (cremationId: number) => {
        setUpdatingStatusId(cremationId);
        try {
            await apiRequest(`/api/internal/operations/ops/orders/${cremationId}/finalize?notify=false`, { method: 'PATCH' });
            showToast('Orden finalizada y entregada', 'success');
            queryClient.invalidateQueries({ queryKey: ['cremations-simple'] });
            queryClient.invalidateQueries({ queryKey: ['cremations'] });
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            return true;
        } catch (err: unknown) {
            showToast((err as { message?: string } | null)?.message || 'No se pudo finalizar la orden', 'error');
            return false;
        } finally {
            setUpdatingStatusId(null);
        }
    };

    const confirmCancellation = async () => {
        if (!idToCancel) return;
        try {
            await updateStatusMutation.mutateAsync({ id: idToCancel, status: 'cancelado' });
        } catch {} finally {
            setIdToCancel(null);
            setCancelModalOpen(false);
        }
    };

    const isFilterActive = opsFilter !== 'all' || statusFilter !== 'all' || searchTerm.trim() !== '';

    // Con un filtro de estado activo, en móvil solo se muestra su columna (las demás
    // quedarían vacías); en escritorio el tablero conserva las tres columnas.
    const columnVisibility = (key: StatusPillFilter) =>
        statusFilter === 'all' || statusFilter === key ? 'flex' : 'hidden md:flex';

    const clearAllFilters = () => {
        setOpsFilter('all');
        setStatusFilter('all');
        setSearchTerm('');
    };

    // Kanban Card Component
    const KanbanCard = ({ item, nextStatus, nextLabel, icon: Icon, colorClass, glowColor, isSelected, onSelect, inProcess }: any) => {
        const isCompleted = ['delivered', 'completed', 'completado', 'entregado'].includes(normalizeStatus(item.status));
        const isCancelled = normalizeStatus(item.status) === 'cancelado';
        const priorityPlan = item.planes?.find((p: { plan?: { is_priority?: boolean; name?: string | null } | null }) => p.plan?.is_priority)?.plan?.name || null;
        const partnerName = item.partner_name || item.partner_link?.veterinary?.name || item.partner?.veterinary?.name || item.partner?.nombre_clinica;

        const handleCopyCode = async (e: React.MouseEvent) => {
            e.stopPropagation();
            if (!item.verification_code) return;
            const success = await copyToClipboard(item.verification_code);
            if (success) {
                showToast('Código de tracking copiado', 'success');
            } else {
                showToast('No se pudo copiar el código', 'error');
            }
        };

        const handleOpenDetail = (e: React.MouseEvent) => {
            e.stopPropagation();
            setSlideOverCremation(item);
            setIsSlideOverOpen(true);
        };

        return (
            <motion.div
                layout
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                whileHover={{ y: -4, transition: { duration: 0.2 } }}
                onClick={handleOpenDetail}
                className={`cursor-pointer border-2 rounded-2xl p-4 shadow-xl transition-all group flex flex-col gap-3 relative overflow-hidden ${
                    isSelected 
                    ? `border-primary bg-[#1e293b] shadow-primary/20 ring-4 ring-primary/10` 
                    : isCancelled
                    ? `bg-[#0f172a] border-red-500/20 hover:border-red-500/40 hover:shadow-2xl`
                    : priorityPlan && !isCompleted
                    ? `bg-[#0f172a] border-orange-500/75 ring-1 ring-orange-500/30 hover:border-orange-500 hover:shadow-2xl`
                    : `bg-[#0f172a] border-white/5 hover:border-white/20 hover:shadow-2xl`
                }`}
            >
                {updatingStatusId === item.id && (
                    <div className="absolute inset-0 bg-black/60 z-20 flex items-center justify-center backdrop-blur-sm">
                        <Loader2 className="animate-spin text-primary" size={24} />
                    </div>
                )}

                {canDeleteOrder && (normalizeStatus(item.status) === 'en_proceso' || item.status.trim().toLowerCase() === 'processing' || normalizeStatus(item.status) === 'pendiente' || isCancelled) && (
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            setItemToDelete(item.id);
                            setIsDeleteModalOpen(true);
                        }}
                        className="absolute top-3 right-3 p-1.5 rounded-lg bg-black/40 hover:bg-red-500/20 hover:text-red-400 border border-white/5 hover:border-red-500/30 text-muted-foreground transition-all z-20 active:scale-90"
                        title="Eliminar"
                    >
                        <Trash2 size={13} />
                    </button>
                )}
                
                <div className="flex gap-3 relative z-10">
                    <div className="w-12 h-12 rounded-2xl bg-white/5 border border-white/10 overflow-hidden shrink-0 shadow-inner group-hover:border-primary/40 transition-colors">
                        {item.pet?.image_url ? (
                            <img src={getImageUrl(item.pet.image_url)} alt="" className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500" />
                        ) : (
                            <div className="w-full h-full flex justify-center items-center opacity-30 text-xs font-bold uppercase">{item.pet?.name?.substring(0,2) || 'PT'}</div>
                        )}
                    </div>
                    <div className="min-w-0 flex-1 pr-6">
                        <h4 className="font-bold text-white text-sm truncate group-hover:text-primary transition-colors">
                            {item.pet?.name || 'Sin Nombre'}
                        </h4>
                        <p className="text-xs text-muted-foreground truncate">{item.pet?.customer?.name || 'Cliente no asignado'}</p>
                        {item.created_at && (
                            <p className="text-[10px] text-muted-foreground/60 mt-0.5 font-medium">
                                {serverDate(item.created_at).toLocaleDateString('es-CL')} {serverDate(item.created_at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}
                            </p>
                        )}
                    </div>
                </div>

                {/* Badges row + Quick Tracking Share */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 relative z-10 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-bold bg-white/5 text-muted-foreground px-2 py-0.5 rounded-md border border-white/5">
                            ORD-{item.id}
                        </span>
                        {isCancelled && (
                            <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md bg-red-500/15 text-red-400 border border-red-500/25">
                                Cancelada
                            </span>
                        )}
                        {item.verification_code && !isCancelled && (
                            <button
                                type="button"
                                onClick={handleCopyCode}
                                className="text-[10px] font-mono font-bold bg-primary/10 hover:bg-primary/20 text-primary px-2 py-0.5 rounded-md border border-primary/20 transition flex items-center gap-1"
                                title="Copiar código de seguimiento"
                            >
                                {item.verification_code}
                                <Copy size={10} />
                            </button>
                        )}
                        <PriorityBadge plan={priorityPlan} />
                        {item.cremation_type && (
                            <span className="text-[10px] uppercase font-extrabold px-2 py-0.5 rounded-md bg-white/5 text-muted-foreground border border-white/5">
                                {item.cremation_type}
                            </span>
                        )}
                        {partnerName && (
                            <span
                                className="text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 flex items-center gap-1"
                                title={`Convenio: ${partnerName}`}
                            >
                                <Building2 size={10} className="shrink-0 text-emerald-400" />
                                <span className="max-w-[130px] truncate">{getPartnerShortName(partnerName)}</span>
                            </span>
                        )}
                    </div>

                    {/* Botones rápidos de Compartir Tracking */}
                    {item.verification_code && (
                        <div className="flex items-center gap-1">
                            <button
                                type="button"
                                onClick={async (e) => {
                                    e.stopPropagation();
                                    const tenantSlug = tenantData?.slug || 'crematorio';
                                    const url = buildTrackingUrl(tenantSlug, item.pet?.name || 'mascota', item.verification_code!);
                                    if (await copyToClipboard(url)) {
                                        showToast('Enlace de tracking copiado al portapapeles', 'success');
                                    }
                                }}
                                className="p-1 rounded-md bg-white/5 hover:bg-white/10 text-muted-foreground hover:text-white border border-white/5 transition flex items-center gap-1 text-[10px]"
                                title="Copiar link directo de seguimiento para la familia"
                            >
                                <Share2 size={11} className="text-primary" />
                                <span className="hidden sm:inline font-bold">Link</span>
                            </button>

                            {item.pet?.customer?.phone && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        const tenantSlug = tenantData?.slug || 'crematorio';
                                        const url = buildTrackingUrl(tenantSlug, item.pet?.name || 'mascota', item.verification_code!);
                                        const cleanPhone = (item.pet?.customer?.phone || '').replace(/\D/g, '');
                                        const msg = encodeURIComponent(`Hola ${item.pet?.customer?.name || ''}, te compartimos el enlace para seguir el proceso de ${item.pet?.name || 'tu mascota'}: ${url}`);
                                        window.open(`https://wa.me/${cleanPhone}?text=${msg}`, '_blank');
                                    }}
                                    className="p-1 rounded-md bg-[#25D366]/10 hover:bg-[#25D366]/20 text-[#25D366] border border-[#25D366]/20 transition flex items-center gap-1 text-[10px]"
                                    title="Enviar seguimiento por WhatsApp a la familia"
                                >
                                    <MessageCircle size={11} />
                                    <span className="hidden sm:inline font-bold">WhatsApp</span>
                                </button>
                            )}

                            {/* Reseña en Google: solo con el servicio entregado y el enlace configurado en Perfil de Empresa */}
                            {isCompleted && reviewUrl && item.pet?.customer?.phone && (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        const cleanPhone = (item.pet?.customer?.phone || '').replace(/\D/g, '');
                                        const msg = encodeURIComponent(
                                            `Hola ${item.pet?.customer?.name || ''}, gracias por confiarnos la despedida de ${item.pet?.name || 'tu mascota'}. ` +
                                            `Si nuestro acompañamiento te fue de ayuda, nos alegraría mucho que compartieras tu experiencia: ${reviewUrl}`
                                        );
                                        window.open(`https://wa.me/${cleanPhone}?text=${msg}`, '_blank');
                                    }}
                                    className="p-1 rounded-md bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/25 transition flex items-center gap-1 text-[10px]"
                                    title="Pedir reseña en Google por WhatsApp"
                                >
                                    <Star size={11} />
                                    <span className="hidden sm:inline font-bold">Reseña</span>
                                </button>
                            )}
                        </div>
                    )}
                </div>

                {/* Bottom Action bar */}
                <div className="flex items-center gap-2 pt-2 border-t border-white/5 relative z-10">
                    {/* En proceso: el detalle va al panel lateral; finalizar solo en la última fase */}
                    {inProcess && (
                        <button
                            type="button"
                            onClick={handleOpenDetail}
                            className="flex-1 py-2 px-3 rounded-xl border border-blue-500/20 bg-blue-500/10 text-blue-400 hover:bg-blue-500 hover:text-white text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all"
                        >
                            Ver detalle
                            <Eye size={14} />
                        </button>
                    )}
                    {inProcess && item.at_last_step && (
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleFinalize(item.id); }}
                            disabled={updatingStatusId === item.id}
                            title="Está en la última fase: concluir y marcar entregada"
                            className="flex-1 py-2 px-3 rounded-xl border border-transparent text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500 hover:text-white"
                        >
                            {updatingStatusId === item.id ? <Loader2 size={14} className="animate-spin" /> : null}
                            Finalizar
                            {updatingStatusId !== item.id && <CheckCircle2 size={14} />}
                        </button>
                    )}
                    {nextStatus && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                if (nextStatus === 'en_proceso') setStartOrderId(item.id);
                                else handleUpdateStatus(item.id, nextStatus);
                            }}
                            disabled={updatingStatusId === item.id}
                            className={`flex-1 py-2 px-3 rounded-xl border border-transparent text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all ${colorClass}`}
                        >
                            {nextLabel}
                            <Icon size={14} />
                        </button>
                    )}

                    {isCompleted && (
                        <Link
                            href="/dashboard/documentos"
                            onClick={(e: React.MouseEvent) => e.stopPropagation()}
                            className="flex-1 py-2 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition"
                        >
                            <FileText size={14} />
                            Certificado
                        </Link>
                    )}

                    {isCancelled && (
                        <div className="flex-1 text-[11px] text-red-400/80 font-medium truncate">
                            {item.notes ? `Motivo: ${item.notes}` : 'Orden anulada'}
                        </div>
                    )}

                    <button
                        type="button"
                        onClick={handleOpenDetail}
                        className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-muted-foreground hover:text-white transition shrink-0"
                        title="Ver detalle completo"
                    >
                        <Eye size={14} />
                    </button>
                </div>
            </motion.div>
        );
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
                onStatusFilterChange={(next) => { setStatusFilter(next); setOpsFilter('all'); }}
                counts={counts}
                visibleCount={filteredCremations.length}
                totalCount={counts.all}
            />

            {/* Main Content Area */}
            {loadingCremations ? (
                <div className="h-64 flex flex-col items-center justify-center space-y-4">
                    <Loader2 className="animate-spin text-primary" size={40} />
                    <p className="text-muted-foreground font-medium uppercase tracking-widest text-xs font-bold">Cargando Tablero...</p>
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
                                    {kanbanColumns.cancelado.length} {kanbanColumns.cancelado.length === 1 ? 'orden' : 'órdenes'}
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
                                            <KanbanCard 
                                                key={c.id} item={c} 
                                                isSelected={selectedId === c.id}
                                                onSelect={() => setSelectedId(selectedId === c.id ? null : c.id)}
                                                nextStatus={null} nextLabel={null} icon={null} 
                                                colorClass=""
                                                glowColor="red-500"
                                            />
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
                                                    <KanbanCard 
                                                        key={c.id} item={c} 
                                                        isSelected={selectedId === c.id}
                                                        onSelect={() => setSelectedId(selectedId === c.id ? null : c.id)}
                                                        nextStatus="en_proceso" nextLabel="Iniciar Proceso" icon={PlayCircle} 
                                                        colorClass="bg-blue-500/10 text-blue-400 hover:bg-blue-500 hover:text-white"
                                                        glowColor="orange-400"
                                                    />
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
                                                    <KanbanCard 
                                                        key={c.id} item={c} 
                                                        isSelected={selectedId === c.id}
                                                        onSelect={() => setSelectedId(selectedId === c.id ? null : c.id)}
                                                        nextStatus={null} nextLabel={null} icon={null} inProcess
                                                        colorClass="bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500 hover:text-white"
                                                        glowColor="blue-500"
                                                    />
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
                                            <span className="text-xs font-black text-muted-foreground bg-white/5 px-2.5 py-1 rounded-lg">{kanbanColumns.completado.length}</span>
                                        </div>
                                        <div className="flex flex-col gap-3 min-h-[150px]">
                                            <AnimatePresence>
                                                {displayedCompletados.map(c => (
                                                    <KanbanCard 
                                                        key={c.id} item={c} 
                                                        isSelected={selectedId === c.id}
                                                        onSelect={() => setSelectedId(selectedId === c.id ? null : c.id)}
                                                        nextStatus={normalizeStatus(c.status) === 'completado' ? 'entregado' : null} 
                                                        nextLabel="Entregado al Dueño" icon={ArrowRight} 
                                                        colorClass="bg-white/5 text-white hover:bg-white hover:text-black"
                                                        glowColor="emerald-400"
                                                    />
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
                                                            onClick={() => setCompletadosPage(Math.max(0, safeCompletadosPage - 1))}
                                                            disabled={safeCompletadosPage === 0}
                                                            className="p-1.5 rounded-lg border border-white/10 text-muted-foreground hover:text-white hover:bg-white/5 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                                                            aria-label="Entregados: página anterior"
                                                        >
                                                            <ChevronLeft size={14} />
                                                        </button>
                                                        <p className="text-[11px] text-muted-foreground font-medium">
                                                            {safeCompletadosPage * COMPLETADOS_PAGE_SIZE + 1}–{Math.min((safeCompletadosPage + 1) * COMPLETADOS_PAGE_SIZE, kanbanColumns.completado.length)} de {kanbanColumns.completado.length}
                                                            <span className="text-muted-foreground/50"> · pág. {safeCompletadosPage + 1}/{completadosPages}</span>
                                                        </p>
                                                        <button
                                                            type="button"
                                                            onClick={() => setCompletadosPage(Math.min(completadosPages - 1, safeCompletadosPage + 1))}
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
                            onChangeStatus={handleUpdateStatus}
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

            {/* SlideOver Detail Panel */}
            <OrderSlideOver
                isOpen={isSlideOverOpen}
                onClose={() => setIsSlideOverOpen(false)}
                cremation={slideOverCremation}
                onUpdateStatus={handleUpdateStatus}
                isUpdatingStatus={!!updatingStatusId}
            />

            {/* Finalizar: aviso de cierre opcional (correo de fase final y/o WhatsApp) */}
            {finishOrderId !== null && (
                <AdvanceNoticeModal
                    orderId={finishOrderId}
                    mode="finish"
                    onAdvance={() => finalizeOrder(finishOrderId)}
                    onClose={() => setFinishOrderId(null)}
                />
            )}

            {startOrderId !== null && (
                <AdvanceNoticeModal
                    orderId={startOrderId}
                    onAdvance={() => startOrder(startOrderId)}
                    onClose={() => setStartOrderId(null)}
                />
            )}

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

            <CancellationModal
                isOpen={cancelModalOpen}
                onClose={() => setCancelModalOpen(false)}
                onConfirm={confirmCancellation}
                orderId={idToCancel || ''}
            />

            <PlanLimitModal
                isOpen={showLimitModal}
                onClose={() => setShowLimitModal(false)}
                resourceName="Servicios y Productos"
            />
        </div>
    );
}
