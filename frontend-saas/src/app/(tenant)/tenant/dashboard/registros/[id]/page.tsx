"use client";

import React, { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import {
    User,
    Dog,
    Eye,
    Trash2,
    CheckCircle,
    Loader2,
    ArrowLeft,
    Phone,
    Mail,
    MapPin,
    Package,
    Shield,
    Store,
    Calendar,
    MessageSquare,
    AlertCircle,
    Copy,
    Check,
    ExternalLink,
    Feather,
    RotateCcw
} from 'lucide-react';
import { apiRequest, getImageUrl } from '@/lib/tenant/api';
import { copyToClipboard } from '@/lib/clipboard';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import { useDashboardSummary, useCurrentTenant } from '@/hooks/useSessionBootstrap';
import { useFeatures } from '@/hooks/useFeatures';
import { useQueryClient } from '@tanstack/react-query';
import { buildTrackingUrl } from '@/lib/publicUrls';
import { PlanLimitModal } from '@/components/tenant/PlanLimitModal';
import Modal from '@/components/tenant/Modal';
import GenerateAllPanel, { type ProcessResult, type StepKey } from '@/components/tenant/registros/GenerateAllPanel';
import { formatPartialDate } from '@/lib/petDates';
import { formatAge } from '@/lib/petAge';
import { transportPlaces } from '@/lib/transport';

const WhatsAppIcon = ({ className }: { className?: string }) => (
    <svg
        viewBox="0 0 24 24"
        className={className}
        fill="currentColor"
        xmlns="http://www.w3.org/2000/svg"
    >
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.438 9.884-9.884 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
);

export default function SubmissionDetailPage() {
    const params = useParams();
    const router = useRouter();
    const queryClient = useQueryClient();
    const { showToast } = useToast();
    const dashboardData = useDashboardSummary();
    const tenant = useCurrentTenant();

    const submissionId = params?.id ? Number(params.id) : null;

    const [submission, setSubmission] = useState<any | null>(null);
    const [loading, setLoading] = useState(true);
    const [processingAction, setProcessingAction] = useState<string | null>(null);
    const [workflowStep, setWorkflowStep] = useState<{
        customer_id?: number,
        pet_id?: number,
        cremation_id?: number
    }>({});
    const [userRole, setUserRole] = useState<string | null>(null);
    // "Generar todo" es una característica del plan (sin flag = visible)
    const { hasFeature } = useFeatures();
    const canGenerateAll = hasFeature('certificados:generar_todo', true);
    // «Generar todo» realmente disponible (plan + documentos configurados + rol): «Procesar registro» pasa a secundario
    const [generateAllAvailable, setGenerateAllAvailable] = useState(false);
    // Cada clic en «Procesar registro» abre el modal de GenerateAllPanel (qué se crea + ejemplos)
    const [processRequest, setProcessRequest] = useState(0);

    const [showLimitModal, setShowLimitModal] = useState(false);
    const [modalResource, setModalResource] = useState('');
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const [isWhatsAppModalOpen, setIsWhatsAppModalOpen] = useState(false);
    const [whatsAppMessage, setWhatsAppMessage] = useState('');
    const [copiedTracking, setCopiedTracking] = useState(false);

    const limits = dashboardData?.limits;

    const isOrderLimitReached = limits?.orders ? (limits.orders.max > 0 && limits.orders.usage >= limits.orders.max) : false;

    const handleCopyTracking = (trackingUrl: string) => {
        if (!trackingUrl) return;
        if (navigator?.clipboard?.writeText) {
            navigator.clipboard.writeText(trackingUrl);
        } else {
            const el = document.createElement('textarea');
            el.value = trackingUrl;
            document.body.appendChild(el);
            el.select();
            document.execCommand('copy');
            document.body.removeChild(el);
        }
        setCopiedTracking(true);
        showToast('Enlace de tracking copiado al portapapeles', 'success');
        setTimeout(() => setCopiedTracking(false), 2000);
    };

    useEffect(() => {
        const storedUser = localStorage.getItem('saasc_user');
        if (storedUser) {
            setUserRole(JSON.parse(storedUser).role);
        }
    }, []);

    useEffect(() => {
        if (submissionId) {
            fetchDetail();
            setWorkflowStep({});
        }
    }, [submissionId]);

    const fetchDetail = async () => {
        setLoading(true);
        try {
            const data = await apiRequest(`/api/internal/submissions/${submissionId}`);
            setSubmission(data);

            if (data.customer_id || data.pet_id || data.order?.id) {
                setWorkflowStep({
                    customer_id: data.customer_id,
                    pet_id: data.pet_id,
                    cremation_id: data.order?.id,
                });
            }
        } catch (err: any) {
            showToast('Error al cargar detalles', 'error');
            router.push('/dashboard');
        } finally {
            setLoading(false);
        }
    };

    const handleDeleteClick = () => {
        setIsDeleteModalOpen(true);
    };

    // En Eliminados: datos y fotos intactos; se restaura o (solo admin) se borra definitivamente
    const isDeleted = submission?.status === 'deleted';
    const isAdmin = userRole === 'admin' || userRole === 'creator';
    const [isRestoring, setIsRestoring] = useState(false);

    const handleDeleteConfirm = async () => {
        if (!submission) return;
        setIsDeleting(true);
        try {
            await apiRequest(`/api/internal/submissions/${submission.id}${isDeleted ? '?permanent=true' : ''}`, { method: 'DELETE' });
            showToast(isDeleted ? 'Registro eliminado definitivamente' : 'Registro enviado a Eliminados', 'success');
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            queryClient.invalidateQueries({ queryKey: ['submissions', 'deleted'] });
            router.push('/dashboard');
        } catch (err: any) {
            showToast(err.message, 'error');
        } finally {
            setIsDeleting(false);
            setIsDeleteModalOpen(false);
        }
    };

    const handleRestore = async () => {
        if (!submission) return;
        setIsRestoring(true);
        try {
            const res = await apiRequest(`/api/internal/submissions/${submission.id}/restore`, { method: 'POST' });
            showToast(res?.status === 'processed' ? 'Registro restaurado (ya tenía orden)' : 'Registro restaurado a pendiente', 'success');
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            queryClient.invalidateQueries({ queryKey: ['submissions', 'deleted'] });
            await fetchDetail();
        } catch (err: any) {
            showToast(err.message, 'error');
        } finally {
            setIsRestoring(false);
        }
    };

    /**
     * Procesa el registro: crea lo que falte de cliente → mascota → orden (cada
     * paso se reutiliza si ya existe) e informa el avance. Lo usan el botón
     * «Procesar registro» y «Generar todo».
     */
    const processRegistro = async (
        onStep: (step: 'cliente' | 'mascota' | 'orden', s: { state: 'running' | 'done' | 'error'; detail?: string; href?: string }) => void,
    ): Promise<ProcessResult> => {
        if (!submission) throw new Error('Registro no cargado');
        const ids = { ...workflowStep };
        const limitHit = (resource: string, msg: string) => {
            setModalResource(resource);
            setShowLimitModal(true);
            throw new Error(msg);
        };
        if (!ids.cremation_id && isOrderLimitReached) limitHit('Recursos', 'Alcanzaste el límite de órdenes de tu plan');

        let current: 'cliente' | 'mascota' | 'orden' = 'cliente';
        let stockPending: { name: string; missing: number }[] = [];
        try {
            if (!ids.customer_id) {
                onStep('cliente', { state: 'running' });
                const res = await apiRequest(`/api/internal/submissions/${submission.id}/create-customer`, { method: 'POST' });
                ids.customer_id = res.customer_id;
                setWorkflowStep(prev => ({ ...prev, customer_id: res.customer_id }));
            }
            onStep('cliente', { state: 'done' });

            current = 'mascota';
            if (!ids.pet_id) {
                onStep('mascota', { state: 'running' });
                const res = await apiRequest(`/api/internal/submissions/${submission.id}/create-pet?customer_id=${ids.customer_id}`, { method: 'POST' });
                ids.pet_id = res.pet_id;
                setWorkflowStep(prev => ({ ...prev, pet_id: res.pet_id }));
            }
            onStep('mascota', { state: 'done', detail: 'Datos y fotos migrados' });

            current = 'orden';
            if (!ids.cremation_id) {
                onStep('orden', { state: 'running' });
                const res = await apiRequest(`/api/internal/submissions/${submission.id}/create-services?pet_id=${ids.pet_id}`, { method: 'POST' });
                ids.cremation_id = res.cremation_id;
                stockPending = (res.stock_pending || []) as { name: string; missing: number }[];
                setWorkflowStep(prev => ({ ...prev, cremation_id: res.cremation_id }));
                apiRequest(`/api/internal/notifications/archive-by-submission/${submission.id}`, { method: 'POST' })
                    .catch(err => console.error('Error archiving notification:', err));
                queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
                queryClient.invalidateQueries({ queryKey: ['cremations-simple'] });
                queryClient.invalidateQueries({ queryKey: ['cremations'] });
            }
            // Productos sin stock: la orden se crea igual y quedan «pendientes de stock».
            const pendingText = stockPending.map(p => `${p.name}${p.missing > 1 ? ` (faltan ${p.missing})` : ''}`).join(', ');
            onStep('orden', {
                state: 'done',
                href: `/dashboard/recepcion-pedidos?orden=${ids.cremation_id}`,
                ...(pendingText ? { detail: `Pendiente de stock: ${pendingText}` } : {}),
            });
            if (pendingText) {
                showToast(`Orden creada. Quedó pendiente de stock: ${pendingText}. Repón el stock en Inventario.`, 'info');
            }
        } catch (err) {
            onStep(current, { state: 'error', detail: (err as Error).message });
            throw err;
        }
        return ids as ProcessResult;
    };

    const [processSteps, setProcessSteps] = useState<Partial<Record<StepKey, { state: string; detail?: string }>>>({});

    const handleProcess = async () => {
        setProcessingAction('process');
        try {
            await processRegistro((k, st) => setProcessSteps(prev => ({ ...prev, [k]: st })));
            showToast('Registro procesado: cliente, mascota y orden listos', 'success');
        } catch (err) {
            showToast((err as Error).message || 'No se pudo procesar el registro', 'error');
        } finally {
            setProcessingAction(null);
        }
    };

    if (loading) {
        return (
            <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4">
                <Loader2 className="animate-spin text-primary" size={40} />
                <p className="text-sm font-bold animate-pulse uppercase tracking-widest opacity-50 text-muted-foreground">Cargando detalles del registro...</p>
            </div>
        );
    }

    if (!submission) {
        return (
            <div className="p-8 text-center bg-white/5 rounded-3xl border border-white/10">
                <AlertCircle className="mx-auto text-red-400 mb-4" size={48} />
                <h3 className="text-lg font-bold mb-2">No se encontró el registro</h3>
                <button
                    onClick={() => router.push('/dashboard')}
                    className="mt-4 px-6 py-2.5 bg-primary text-white rounded-xl font-bold flex items-center justify-center gap-2 mx-auto"
                >
                    <ArrowLeft size={16} /> Volver al Dashboard
                </button>
            </div>
        );
    }

    return (
        <div className="space-y-8 max-w-5xl mx-auto pb-12">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                    <button
                        onClick={() => router.push('/dashboard')}
                        className="p-3 rounded-2xl bg-card border border-card-border hover:bg-muted text-muted-foreground hover:text-foreground transition-all active:scale-95 shadow-sm"
                    >
                        <ArrowLeft size={20} />
                    </button>
                    <div>
                        <div className="flex items-center gap-2 flex-wrap">
                            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-foreground">Detalle del Registro</h1>
                            {isDeleted ? (
                                <span className="text-xs bg-red-500/10 text-red-500 border border-red-500/20 px-3 py-1 rounded-full font-bold">Eliminado</span>
                            ) : submission.status === 'processed' ? (
                                <span className="text-xs bg-emerald-500/10 text-emerald-500 px-3 py-1 rounded-full font-bold">Procesado</span>
                            ) : (
                                <span className="text-xs bg-primary/10 text-primary px-3 py-1 rounded-full font-bold">Pendiente</span>
                            )}
                            {submission.code && (
                                <span className="text-xs bg-orange-500/10 text-orange-400 border border-orange-500/20 px-3 py-1 rounded-full font-mono font-bold uppercase tracking-wider">
                                    Cód: {submission.code}
                                </span>
                            )}
                        </div>
                        <p className="text-muted-foreground text-sm mt-1">Enviado el {submission.created_at}</p>
                    </div>
                </div>
                {(userRole === 'admin' || userRole === 'recepcion' || userRole === 'creator') && (isDeleted ? (
                    <div className="flex flex-wrap gap-2 self-start sm:self-auto">
                        <button
                            onClick={handleRestore}
                            disabled={isRestoring}
                            className="py-3 px-5 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 active:scale-95 disabled:opacity-60"
                        >
                            {isRestoring ? <Loader2 size={16} className="animate-spin" /> : <RotateCcw size={16} />} Restaurar a pendiente
                        </button>
                        {isAdmin && (
                            <button
                                onClick={handleDeleteClick}
                                className="py-3 px-5 rounded-2xl bg-red-500/10 hover:bg-red-500 text-red-500 hover:text-white font-bold text-xs uppercase tracking-wider transition-all border border-red-500/20 flex items-center justify-center gap-2 active:scale-95"
                            >
                                <Trash2 size={16} /> Eliminar definitivamente
                            </button>
                        )}
                    </div>
                ) : (
                    <button
                        onClick={handleDeleteClick}
                        className="py-3 px-5 rounded-2xl bg-red-500/10 hover:bg-red-500 text-red-500 hover:text-white font-bold text-xs uppercase tracking-wider transition-all border border-red-500/20 flex items-center justify-center gap-2 active:scale-95 self-start sm:self-auto"
                    >
                        <Trash2 size={16} /> Eliminar Registro
                    </button>
                ))}
            </div>

            {isDeleted && (
                <div className="p-5 rounded-3xl bg-red-500/10 border border-red-500/20 text-sm text-red-700 dark:text-red-200">
                    <p className="font-bold">Este registro está en Eliminados{submission.deleted_at ? ` desde el ${submission.deleted_at}` : ''}.</p>
                    <p className="mt-1 text-xs">Sus datos y fotos se conservan. Restáuralo para volver a procesarlo.</p>
                </div>
            )}

            {/* La solicitud ya es una orden: acceso a su expediente */}
            {submission.order && (
                <div className="p-5 rounded-3xl bg-emerald-500/10 border border-emerald-500/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <p className="text-sm text-emerald-600 dark:text-emerald-200">
                        Esta solicitud ya es la orden{' '}
                        <span className="font-black text-foreground">
                            {submission.order.oc_number ? `OC ${submission.order.oc_number}` : `#${submission.order.id}`}
                        </span>
                        . Gestiona todo desde su expediente.
                    </p>
                    <button
                        type="button"
                        onClick={() => router.push(`/dashboard/recepcion-pedidos?orden=${submission.order.id}`)}
                        className="shrink-0 py-2.5 px-5 rounded-2xl bg-emerald-500 text-white font-bold text-xs uppercase tracking-wider hover:brightness-110 transition-all flex items-center gap-2"
                    >
                        <ExternalLink size={14} /> Abrir expediente
                    </button>
                </div>
            )}

            {/* Tracking Link & Code Bar */}
            {submission.code && (
                (() => {
                    const tenantSlug = tenant?.slug || submission.slug || '';
                    const petName = submission.pet_name || submission.pet_data?.name || 'mascota';
                    const trackingUrl = buildTrackingUrl(tenantSlug, petName, submission.code);

                    return (
                        <div className="p-5 rounded-3xl bg-primary/5 border border-primary/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm backdrop-blur-md">
                            <div className="flex items-center gap-4 min-w-0">
                                <div className="w-12 h-12 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0 shadow-inner">
                                    <Shield size={24} />
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                        <span className="text-[10px] font-black uppercase tracking-widest text-primary">Enlace de Tracking del Tutor</span>
                                        <span className="px-2.5 py-0.5 rounded-md bg-primary/20 text-primary font-mono text-xs font-black tracking-wider border border-primary/30">
                                            {submission.code}
                                        </span>
                                    </div>
                                    <p className="text-xs text-muted-foreground truncate mt-1 font-mono max-w-sm sm:max-w-xl" title={trackingUrl}>
                                        {trackingUrl}
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                                <button
                                    type="button"
                                    onClick={() => handleCopyTracking(trackingUrl)}
                                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-card hover:bg-muted text-foreground border border-card-border text-xs font-bold transition-all active:scale-95 shadow-sm"
                                    title="Copiar enlace completo de seguimiento"
                                >
                                    {copiedTracking ? (
                                        <>
                                            <Check size={14} className="text-emerald-500" />
                                            <span className="text-emerald-500">¡Copiado!</span>
                                        </>
                                    ) : (
                                        <>
                                            <Copy size={14} />
                                            <span>Copiar Link</span>
                                        </>
                                    )}
                                </button>
                                <a
                                    href={trackingUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-all shadow-md shadow-primary/20 active:scale-95"
                                    title="Abrir vista de tracking como la ve el tutor"
                                >
                                    <ExternalLink size={14} />
                                    <span>Ver Tracking</span>
                                </a>
                            </div>
                        </div>
                    );
                })()
            )}

            {/* Main grid info */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                {/* Left Columns - Details */}
                <div className="lg:col-span-2 space-y-8">
                    {/* Owner & Pet Cards */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {/* Owner Card */}
                        <div className="bg-card border border-card-border rounded-3xl p-6 space-y-4 shadow-sm">
                            <h3 className="text-sm font-black uppercase tracking-widest text-primary/70 flex items-center gap-2">
                                <User size={16} /> Información del Dueño
                            </h3>
                            <div className="space-y-4">
                                {submission.partner && (
                                    <div className="p-4 bg-emerald-500/10 rounded-2xl border border-emerald-500/20">
                                        <p className="text-[10px] text-emerald-500 dark:text-emerald-400 uppercase font-black flex items-center gap-1">
                                            <Store size={14} /> Partner Referido
                                        </p>
                                        <p className="text-base font-bold text-foreground mt-1">{submission.partner.name}</p>
                                    </div>
                                )}
                                <div>
                                    <p className="text-[10px] text-muted-foreground uppercase font-black">Nombre Completo</p>
                                    <p className="text-base font-bold text-foreground mt-1">{submission.owner_data?.fullName}</p>
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <p className="text-[10px] text-muted-foreground uppercase font-black">RUT</p>
                                        <p className="text-sm font-semibold text-foreground/90 mt-1">{submission.owner_data?.rut || 'No especificado'}</p>
                                    </div>
                                    <div>
                                        <p className="text-[10px] text-muted-foreground uppercase font-black">Teléfono</p>
                                        <p className="text-sm font-semibold text-foreground/90 mt-1 flex items-center gap-1.5">
                                            <Phone size={12} className="text-primary" />
                                            {submission.owner_data?.phone}
                                        </p>
                                    </div>
                                </div>
                                <div>
                                    <p className="text-[10px] text-muted-foreground uppercase font-black">Email</p>
                                    <p className="text-sm font-semibold text-foreground/90 mt-1 flex items-center gap-1.5">
                                        <Mail size={12} className="text-primary" />
                                        {submission.owner_data?.email || 'No especificado'}
                                    </p>
                                </div>
                                <div>
                                    <p className="text-[10px] text-muted-foreground uppercase font-black">Dirección de Entrega Cenizas</p>
                                    <p className="text-sm font-semibold text-foreground/90 mt-1 flex items-start gap-1.5">
                                        <MapPin size={12} className="text-primary mt-1 shrink-0" />
                                        <span>
                                            {submission.owner_data?.address ? `${submission.owner_data.address}, ` : ''}
                                            {submission.owner_data?.commune}, {submission.owner_data?.region}
                                        </span>
                                    </p>
                                </div>
                                {submission.owner_data?.phone && (
                                    <button
                                        onClick={() => {
                                             const defaultMsg = `Hola ${submission.owner_data.fullName}, te contactamos de ${tenant?.name || 'Vinzer'}.`;
                                             setWhatsAppMessage(defaultMsg);
                                             setIsWhatsAppModalOpen(true);
                                        }}
                                        className="w-full flex items-center justify-center gap-2.5 py-3.5 px-4 bg-emerald-500 hover:bg-emerald-400 text-white font-black rounded-2xl transition-all shadow-md shadow-emerald-500/20 active:scale-[0.98] cursor-pointer"
                                    >
                                        <WhatsAppIcon className="w-5 h-5" />
                                        <span className="text-[10px] uppercase tracking-widest">Contactar por WhatsApp</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Pet Card */}
                        <div className="bg-card border border-card-border rounded-3xl p-6 space-y-4 shadow-sm">
                            <h3 className="text-sm font-black uppercase tracking-widest text-emerald-500 dark:text-emerald-400/70 flex items-center gap-2">
                                <Dog size={16} /> Detalles de la Mascota
                            </h3>
                            <div className="space-y-4">
                                <div>
                                    <p className="text-[10px] text-muted-foreground uppercase font-black">Nombre Mascota</p>
                                    <p className="text-base font-bold text-foreground mt-1">{submission.pet_data?.name}</p>
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <p className="text-[10px] text-muted-foreground uppercase font-black">Tipo</p>
                                        <p className="text-sm font-semibold text-foreground/90 mt-1 capitalize">{submission.pet_data?.type}</p>
                                    </div>
                                    <div>
                                        <p className="text-[10px] text-muted-foreground uppercase font-black">{submission.owner_data?.formLabels?.breed || 'Raza'}</p>
                                        <p className="text-sm font-semibold text-foreground/90 mt-1">{submission.pet_data?.breed || 'N/A'}</p>
                                    </div>
                                </div>
                                <div>
                                    <p className="text-[10px] text-muted-foreground uppercase font-black">Tamaño</p>
                                    <p className="text-sm font-semibold text-foreground/90 mt-1 capitalize">{submission.pet_data?.size || 'N/A'}</p>
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <p className="text-[10px] text-muted-foreground uppercase font-black">{submission.owner_data?.formLabels?.age || 'Edad'}</p>
                                        <p className="text-sm font-semibold text-foreground/90 mt-1">{formatAge(submission.pet_data?.age, submission.pet_data?.ageUnit) || '—'}{submission.pet_data?.ageAuto ? ' (calculada)' : ''}</p>
                                    </div>
                                    <div>
                                        <p className="text-[10px] text-muted-foreground uppercase font-black">Nacimiento</p>
                                        <p className="text-sm font-semibold text-foreground/90 mt-1">{formatPartialDate(submission.pet_data?.birthDate) || 'N/A'}</p>
                                    </div>
                                </div>
                                <div>
                                    <p className="text-[10px] text-muted-foreground uppercase font-black">{submission.owner_data?.formLabels?.deathDate || 'Fallecimiento'}</p>
                                    <p className="text-sm font-semibold text-foreground/90 mt-1">{formatPartialDate(submission.pet_data?.deathDate) || 'N/A'}</p>
                                </div>
                                {typeof submission.pet_data?.photoConsent === 'boolean' && (
                                    <div>
                                        <p className="text-[10px] text-muted-foreground uppercase font-black">Foto en homenajes (collage)</p>
                                        <p className={`text-sm font-semibold mt-1 ${submission.pet_data.photoConsent ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground/70'}`}>
                                            {submission.pet_data.photoConsent ? 'Autorizada por la familia' : 'No autorizada'}
                                        </p>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Carta de despedida escrita por la familia (solo lectura: se edita en el expediente de la orden) */}
                    <div className="bg-card border border-card-border rounded-3xl p-6 space-y-3 shadow-sm">
                        <div className="flex items-center justify-between gap-2">
                            <h3 className="text-sm font-black uppercase tracking-widest text-rose-600 dark:text-rose-400 flex items-center gap-2">
                                <Feather size={16} /> Carta de despedida
                            </h3>
                            {submission.pet_data?.dedication && (
                                <button
                                    type="button"
                                    onClick={async () => {
                                        if (await copyToClipboard(submission.pet_data.dedication)) showToast('Carta copiada', 'success');
                                    }}
                                    className="text-xs font-bold text-slate-600 hover:text-slate-900 dark:text-muted-foreground dark:hover:text-white flex items-center gap-1.5"
                                >
                                    <Copy size={13} /> Copiar
                                </button>
                            )}
                        </div>
                        {submission.pet_data?.dedication ? (
                            <p className="text-sm text-foreground/90 leading-relaxed whitespace-pre-line italic">“{submission.pet_data.dedication}”</p>
                        ) : (
                            <p className="text-xs text-muted-foreground">La familia no escribió una carta. Podrás agregarla (o usar un mensaje sugerido) en el expediente de la orden.</p>
                        )}
                    </div>

                    {/* Documentos: certificado, imagen digital e imagen para redes (Generar todo) */}
                    {canGenerateAll && !isDeleted && (
                    <GenerateAllPanel
                        submission={submission}
                        existing={workflowStep}
                        canRun={userRole === 'admin' || userRole === 'recepcion' || userRole === 'creator'}
                        tenant={tenant}
                        onAvailableChange={setGenerateAllAvailable}
                        processRequest={processRequest}
                        hasPhoto={(submission.images?.length ?? 0) > 0}
                        processRegistro={async (onStep) => {
                            const res = await processRegistro((k, st) => {
                                setProcessSteps(prev => ({ ...prev, [k]: st }));
                                onStep(k, st);
                            });
                            return res;
                        }}
                    />
                    )}

                    {/* Selected Services */}
                    <div className="bg-card border border-card-border rounded-3xl p-6 space-y-4 shadow-sm">
                        <h3 className="text-sm font-black uppercase tracking-widest text-amber-500 dark:text-orange-400/70 flex items-center gap-2">
                            <Package size={16} /> Servicios Seleccionados
                        </h3>
                        <div className="border border-card-border rounded-2xl overflow-x-auto bg-muted/30">
                            <table className="w-full text-left text-xs">
                                <thead>
                                    <tr className="border-b border-card-border bg-muted/50 text-muted-foreground">
                                        <th className="px-5 py-3 font-black uppercase text-[10px] tracking-wider">Concepto</th>
                                        <th className="px-5 py-3 font-black uppercase text-[10px] tracking-wider text-right">Precio</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-card-border">
                                    {(submission.selected_services || submission.resolved_services) && (submission.selected_services || submission.resolved_services).length > 0 ? (
                                        (submission.selected_services || submission.resolved_services).map((item: any, idx: number) => {
                                            if (item.type === 'plan' && item.items && item.items.length > 0) {
                                                return (
                                                    <React.Fragment key={idx}>
                                                        <tr className="bg-card">
                                                            <td className="px-5 py-3.5">
                                                                <div className="flex items-center gap-2">
                                                                    <p className="font-bold text-foreground">{item.name}</p>
                                                                    <span className="px-1.5 py-0.5 rounded text-[8px] bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 font-bold uppercase border border-yellow-500/20">PLAN</span>
                                                                </div>
                                                            </td>
                                                            <td className="px-5 py-3.5 text-right font-black text-amber-600 dark:text-orange-400 text-sm">
                                                                ${(item.price || 0).toLocaleString()}
                                                            </td>
                                                        </tr>
                                                        {item.items.map((sub: any, sIdx: number) => (
                                                            <tr key={`${idx}-${sIdx}`} className="hover:bg-muted/40 transition-colors">
                                                                <td className="px-5 py-2 pl-10 border-l-2 border-primary/40">
                                                                    <p className="text-foreground/80 text-xs font-semibold">{sub.name}</p>
                                                                    <p className="text-[9px] text-muted-foreground uppercase tracking-wider">{sub.type}</p>
                                                                </td>
                                                                <td className="px-5 py-2 text-right font-bold text-muted-foreground/60 text-[10px]">
                                                                    INCLUIDO
                                                                </td>
                                                            </tr>
                                                        ))}
                                                    </React.Fragment>
                                                );
                                            }

                                            return (
                                                <tr key={idx} className="hover:bg-muted/40 transition-colors">
                                                    <td className="px-5 py-3.5">
                                                        <p className="font-bold text-foreground">{item.name}</p>
                                                        <p className="text-[9px] text-muted-foreground uppercase">{item.type || 'Servicio'}</p>
                                                        {item.important_note && (
                                                            <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300" title="Nota que la familia vio al enviar el formulario">
                                                                <b>Nota mostrada a la familia:</b> {item.important_note}
                                                            </p>
                                                        )}
                                                    </td>
                                                    <td className="px-5 py-3.5 text-right font-black text-amber-600 dark:text-orange-400 text-sm">
                                                        {item.price_on_request && !item.price ? 'A cotizar' : `$${(item.price || 0).toLocaleString()}`}
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    ) : (
                                        <tr>
                                            <td colSpan={2} className="px-5 py-12 text-center text-muted-foreground/40 italic text-sm">
                                                Ningún servicio adicional seleccionado.
                                            </td>
                                        </tr>
                                    )}
                                    {/* Recargo por el tramo de peso elegido en el formulario (incluido en el total). */}
                                    {submission.weight_charge && (
                                        <tr className="hover:bg-muted/40 transition-colors">
                                            <td className="px-5 py-3.5">
                                                <p className="font-bold text-foreground">{submission.weight_charge.label}</p>
                                                <p className="text-[9px] text-muted-foreground uppercase">Peso</p>
                                            </td>
                                            <td className="px-5 py-3.5 text-right font-black text-amber-600 dark:text-orange-400 text-sm">
                                                ${(submission.weight_charge.price || 0).toLocaleString()}
                                            </td>
                                        </tr>
                                    )}
                                    {/* Traslado por comuna congelado al enviar (incluido en el total; «a cotizar» = sin zona). */}
                                    {submission.transport_charge && (submission.transport_charge.pickup || submission.transport_charge.delivery) && (() => {
                                        const t = submission.transport_charge!;
                                        const uncovered = (t.uncovered || []).length > 0;
                                        const places = transportPlaces(t);
                                        return (
                                            <tr className="hover:bg-muted/40 transition-colors">
                                                <td className="px-5 py-3.5">
                                                    <p className="font-bold text-foreground">Traslado</p>
                                                    <p className="text-[9px] text-muted-foreground uppercase">{places}{t.zone ? ` · ${t.zone}` : uncovered ? ' · sin zona' : ''}</p>
                                                </td>
                                                <td className={`px-5 py-3.5 text-right font-black text-sm ${uncovered ? 'text-amber-600 dark:text-orange-400' : 'text-sky-600 dark:text-sky-400'}`}>
                                                    {uncovered ? 'A cotizar' : t.total ? `$${t.total.toLocaleString()}` : 'Sin cargo'}
                                                </td>
                                            </tr>
                                        );
                                    })()}
                                </tbody>
                                {submission.total > 0 && (
                                    <tfoot>
                                        {submission.pet_data?.priceList?.name && (
                                            <tr>
                                                <td colSpan={2} className="px-5 pt-3 text-[11px] text-muted-foreground">
                                                    Precios de la tabla «{submission.pet_data.priceList.name}» (enlace del catálogo)
                                                </td>
                                            </tr>
                                        )}
                                        <tr className="bg-amber-500/10 font-black border-t-2 border-amber-500/20">
                                            <td className="px-5 py-4 text-amber-600 dark:text-orange-400 uppercase tracking-wider text-xs">Total a Pagar</td>
                                            <td className="px-5 py-4 text-right text-amber-600 dark:text-orange-400 text-base">
                                                ${submission.total.toLocaleString()}
                                            </td>
                                        </tr>
                                    </tfoot>
                                )}
                            </table>
                        </div>
                    </div>
                </div>

                {/* Right Column - Actions & Details */}
                <div className="space-y-8">
                    {/* Workflow Actions Card */}
                    <div className="bg-card border border-card-border rounded-3xl p-6 space-y-5 shadow-sm">
                        <h3 className="text-sm font-black uppercase tracking-widest text-foreground flex items-center gap-2">
                            <CheckCircle size={16} className="text-primary" /> Procesar Registro
                        </h3>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                            Crea el cliente, la mascota y la orden operativa con los datos del formulario. Si alguno ya existe, se reutiliza.
                        </p>

                        <ul className="space-y-2">
                            {([
                                ['cliente', 'Cliente', User, workflowStep.customer_id],
                                ['mascota', 'Mascota', Dog, workflowStep.pet_id],
                                ['orden', 'Orden operativa', Package, workflowStep.cremation_id],
                            ] as const).map(([key, label, Icon, done]) => {
                                const st = processSteps[key];
                                return (
                                    <li key={key} className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-xs ${done ? 'bg-emerald-500/10 border-emerald-500/30' : st?.state === 'error' ? 'bg-red-500/10 border-red-500/30' : 'bg-muted/40 border-card-border'}`}>
                                        <Icon size={14} className={done ? 'text-emerald-500' : 'text-muted-foreground'} />
                                        <span className="font-bold text-foreground flex-1">{label}</span>
                                        {st?.state === 'running' ? <Loader2 size={14} className="animate-spin text-primary" />
                                            : done ? <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1"><CheckCircle size={11} /> Listo</span>
                                                : st?.state === 'error' ? <span className="text-[10px] font-bold text-red-500 truncate max-w-[55%]" title={st.detail}>{st.detail || 'Error'}</span>
                                                    : <span className="text-[10px] text-muted-foreground">Pendiente</span>}
                                    </li>
                                );
                            })}
                        </ul>

                        {isDeleted ? (
                            <p className="py-3 px-4 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-center text-red-600 dark:text-red-300 font-semibold">
                                Restaura el registro para procesarlo.
                            </p>
                        ) : (userRole === 'admin' || userRole === 'recepcion' || userRole === 'creator') ? (
                            workflowStep.cremation_id ? (
                                <button
                                    onClick={() => router.push(`/dashboard/recepcion-pedidos?orden=${workflowStep.cremation_id}`)}
                                    className="w-full py-3.5 px-4 rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm"
                                >
                                    <ExternalLink size={15} /> Ir a Recepción y Pedidos
                                </button>
                            ) : (
                                <button
                                    // Con documentos disponibles abre el modal (eliges qué crear, con ejemplos); si no, procesa directo
                                    onClick={() => (canGenerateAll && generateAllAvailable ? setProcessRequest(n => n + 1) : handleProcess())}
                                    disabled={processingAction === 'process'}
                                    className="w-full py-3.5 px-4 rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 bg-gradient-to-r from-emerald-500 to-teal-500 text-white hover:brightness-110 active:scale-[0.98] shadow-md shadow-emerald-500/30 disabled:opacity-60"
                                >
                                    {processingAction === 'process' ? <Loader2 className="animate-spin" size={16} /> : <Package size={16} />}
                                    Procesar registro
                                </button>
                            )
                        ) : (
                            <div className="py-4 px-6 bg-amber-500/10 border border-amber-500/20 rounded-2xl text-center">
                                <p className="text-xs font-bold text-amber-500 uppercase tracking-widest flex items-center justify-center gap-2">
                                    <Shield size={14} /> Solo Administrador o Recepción pueden procesar registros
                                </p>
                            </div>
                        )}
                    </div>

                    {/* Logistics & Locations (Retiro, Entrega, Comentarios) */}
                    {(submission.owner_data?.atLocal || submission.owner_data?.veterinary || submission.owner_data?.address || submission.owner_data?.comments) && (
                        <div className="bg-card border border-card-border rounded-3xl p-6 space-y-4 shadow-sm">
                            <h3 className="text-sm font-black uppercase tracking-widest text-indigo-500 dark:text-indigo-400/70 flex items-center gap-2">
                                <MapPin size={16} /> Logística y Direcciones
                            </h3>
                            <div className="space-y-4">
                                {/* Dirección de Retiro */}
                                <div>
                                    <p className="text-[10px] text-muted-foreground uppercase font-black flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                                        {submission.owner_data?.formLabels?.pickup || 'Dirección / Lugar de Retiro'}
                                    </p>
                                    <p className="text-sm font-semibold text-foreground mt-1">
                                        {submission.owner_data?.atLocal?.pickup
                                            ? 'En el local: la familia trae a su mascota'
                                            : submission.owner_data?.veterinary
                                            ? `${submission.owner_data.veterinary}${submission.owner_data?.pickupCommune ? `, ${submission.owner_data.pickupCommune}` : ''}${submission.owner_data?.pickupRegion ? `, ${submission.owner_data.pickupRegion}` : ''}`
                                            : (submission.owner_data?.pickupCommune || submission.owner_data?.pickupRegion 
                                                ? `${submission.owner_data?.pickupCommune || ''}${submission.owner_data?.pickupCommune && submission.owner_data?.pickupRegion ? ', ' : ''}${submission.owner_data?.pickupRegion || ''}`
                                                : 'No especificado (Consultar con el tutor)')}
                                    </p>
                                </div>

                                {/* Dirección de Entrega */}
                                <div>
                                    <p className="text-[10px] text-muted-foreground uppercase font-black flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                                        {submission.owner_data?.formLabels?.address || 'Dirección de Entrega (Cenizas)'}
                                    </p>
                                    <p className="text-sm font-semibold text-foreground mt-1">
                                        {submission.owner_data?.atLocal?.delivery
                                            ? `En el local: la familia retira las cenizas${submission.owner_data?.commune ? ` (viene de ${submission.owner_data.commune})` : ''}`
                                            : submission.owner_data?.address
                                            ? `${submission.owner_data.address}${submission.owner_data?.commune ? `, ${submission.owner_data.commune}` : ''}${submission.owner_data?.region ? `, ${submission.owner_data.region}` : ''}`
                                            : (submission.owner_data?.commune || submission.owner_data?.region ? `${submission.owner_data?.commune || ''}, ${submission.owner_data?.region || ''}` : 'Misma del retiro / A coordinar')}
                                    </p>
                                </div>

                                {/* Comentarios / Referencias */}
                                {submission.owner_data?.comments && (
                                    <div>
                                        <p className="text-[10px] text-muted-foreground uppercase font-black">{submission.owner_data?.formLabels?.comments || 'Comentarios / Referencias'}</p>
                                        <p className="text-sm font-semibold text-foreground/90 mt-1 whitespace-pre-wrap leading-relaxed">{submission.owner_data.comments}</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Images Card */}
                    <div className="bg-card border border-card-border rounded-3xl p-6 space-y-4 shadow-sm">
                        <h3 className="text-sm font-black uppercase tracking-widest text-sky-500 dark:text-blue-400/70 flex items-center gap-2">
                            📸 Fotos de Recuerdo
                        </h3>
                        {Number(submission.pet_data?.photosFailed) > 0 && (
                            <div role="alert" className="flex items-start gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs font-semibold text-amber-700 dark:text-amber-300">
                                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                                <span>
                                    {Number(submission.pet_data.photosFailed) === 1
                                        ? '1 foto que adjuntó la familia no se pudo guardar. Pídesela nuevamente.'
                                        : `${submission.pet_data.photosFailed} fotos que adjuntó la familia no se pudieron guardar. Pídeselas nuevamente.`}
                                </span>
                            </div>
                        )}
                        {submission.images && submission.images.length > 0 ? (
                            <div className="grid grid-cols-2 gap-4">
                                {submission.images.map((img: string, idx: number) => (
                                    <div key={idx} className="aspect-square rounded-2xl overflow-hidden border border-card-border ring-4 ring-muted/50 relative group">
                                        <img
                                            src={img}
                                            className="w-full h-full object-cover transition-transform hover:scale-110 duration-500"
                                            alt={`Mascota ${idx + 1}`}
                                            onError={(e) => {
                                                e.currentTarget.style.display = 'none';
                                            }}
                                        />
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="text-xs text-muted-foreground italic py-4 text-center bg-muted/30 rounded-2xl border border-dashed border-card-border">{Number(submission.pet_data?.photosFailed) > 0 ? 'No hay fotos guardadas.' : 'No se adjuntaron fotos.'}</p>
                        )}
                    </div>
                </div>
            </div>

            {/* Limit Modal */}
            <PlanLimitModal
                isOpen={showLimitModal}
                onClose={() => setShowLimitModal(false)}
                resourceName={modalResource}
            />

            {/* Confirmation Modal */}
            <Modal
                isOpen={isDeleteModalOpen}
                onClose={() => !isDeleting && setIsDeleteModalOpen(false)}
                title={isDeleted ? 'Eliminar definitivamente' : 'Eliminar Registro'}
                maxWidth="max-w-md"
            >
                <div className="p-4 text-center">
                    <div className="w-16 h-16 bg-red-500/20 rounded-full flex items-center justify-center mx-auto mb-4">
                        <AlertCircle className="text-red-400" size={32} />
                    </div>
                    {isDeleted ? (
                        <>
                            <h3 className="text-xl font-bold mb-2">¿Eliminar definitivamente?</h3>
                            <p className="text-muted-foreground text-sm mb-4">
                                Esta acción no se puede deshacer. Se borrarán los datos de este registro (familia, mascota, plan y fechas) y sus fotos en la nube.
                            </p>
                        </>
                    ) : (
                        <>
                            <h3 className="text-xl font-bold mb-2">¿Enviar a Eliminados?</h3>
                            <p className="text-muted-foreground text-sm mb-4">
                                El registro sale de la bandeja, pero sus datos y fotos se conservan. Podrás restaurarlo a pendiente desde la pestaña «Eliminados» de Registros Formulario.
                            </p>
                        </>
                    )}
                    {isDeleted && (submission?.order || submission?.pet_id) && (
                        <div className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-left text-xs text-amber-800 dark:text-amber-300">
                            <p className="font-bold">
                                Este registro ya creó {submission?.order ? `la orden ${submission.order.oc_number || `#${submission.order.id}`}` : 'la ficha de la mascota'}.
                            </p>
                            <p className="mt-1">
                                Solo se borra el registro: el cliente, la mascota, la orden y sus documentos se conservan, igual que las fotos que ya usa la mascota.
                                Para borrar todo, elimina la orden en Recepción y Pedidos con el alcance «Mascota».
                            </p>
                        </div>
                    )}
                    {!(isDeleted && (submission?.order || submission?.pet_id)) && <div className="mb-2" />}
                    <div className="flex gap-3">
                        <button
                            disabled={isDeleting}
                            onClick={() => setIsDeleteModalOpen(false)}
                            className="flex-1 py-3 px-4 rounded-xl border border-white/10 hover:bg-white/5 transition-all font-semibold text-sm"
                        >
                            Cancelar
                        </button>
                        <button
                            disabled={isDeleting}
                            onClick={handleDeleteConfirm}
                            className="flex-1 py-3 px-4 rounded-xl bg-red-500 text-white font-bold hover:bg-red-600 transition-all text-sm flex justify-center"
                        >
                            {isDeleting ? <Loader2 size={18} className="animate-spin" /> : isDeleted ? 'Eliminar definitivamente' : 'Enviar a Eliminados'}
                        </button>
                    </div>
                </div>
            </Modal>

            <Modal
                isOpen={isWhatsAppModalOpen}
                onClose={() => setIsWhatsAppModalOpen(false)}
                title="Mensaje de WhatsApp"
                maxWidth="max-w-md"
            >
                <div className="p-5 space-y-4">
                    <p className="text-muted-foreground text-xs leading-relaxed font-medium">
                        Puedes personalizar el mensaje antes de abrir WhatsApp. El nombre del cliente y el de tu empresa ya están incluidos por defecto.
                    </p>
                    <div className="space-y-1.5">
                        <label className="text-[10px] uppercase font-black tracking-wider text-muted-foreground">Mensaje</label>
                        <textarea
                            value={whatsAppMessage}
                            onChange={(e) => setWhatsAppMessage(e.target.value)}
                            rows={4}
                            className="w-full rounded-2xl bg-white/5 border border-white/10 p-4 text-sm text-white focus:outline-none focus:border-primary/50 resize-none font-medium leading-relaxed"
                            placeholder="Escribe tu mensaje aquí..."
                        />
                    </div>
                    <div className="flex gap-3 pt-2">
                        <button
                            onClick={() => setIsWhatsAppModalOpen(false)}
                            className="flex-1 py-3 px-4 rounded-xl border border-white/10 hover:bg-white/5 transition-all font-semibold text-xs uppercase tracking-wider"
                        >
                            Cancelar
                        </button>
                        <button
                            onClick={() => {
                                if (submission?.owner_data?.phone) {
                                    const phone = submission.owner_data.phone.slice(-8);
                                    window.open(`https://wa.me/569${phone}?text=${encodeURIComponent(whatsAppMessage)}`, '_blank');
                                    setIsWhatsAppModalOpen(false);
                                }
                            }}
                            className="flex-1 py-3 px-4 rounded-xl bg-emerald-500 text-emerald-950 font-bold hover:bg-emerald-400 transition-all text-xs uppercase tracking-wider flex justify-center items-center gap-1.5 cursor-pointer"
                        >
                            <WhatsAppIcon className="w-4 h-4" />
                            Enviar
                        </button>
                    </div>
                </div>
            </Modal>
        </div>
    );
}
