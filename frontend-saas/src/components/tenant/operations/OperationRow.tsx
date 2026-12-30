"use client";

import React from 'react';
import { Dog, Calendar, Trash2, ArrowUpRight, FileDown, Loader2, Layers } from 'lucide-react';
import { API_URL } from '@/lib/tenant/api';
import StatusPillMenu from './StatusPillMenu';
import PriorityBadge from './PriorityBadge';
import type { Cremation } from '@/hooks/useCremations';
import { normalizeOrderStatus } from '@/lib/tenant/orders/types';
import { serverDate } from '@/lib/dates';
import { orderCode } from '@/lib/tenant/orderSearch';
import { blockedStatuses, getUrgency, staleText, type Urgency } from '@/lib/tenant/orderFlow';
import PaymentBadge from './PaymentBadge';
import { useCertificateDownload } from '@/hooks/useCertificateDownload';

interface OperationRowProps {
    item: Cremation;
    isUpdatingStatus: boolean;
    onChangeStatus: (id: number, status: string) => void;
    onOpen: (id: number) => void;
    onDelete: (id: number) => void;
    /** Retroceder un paso (solo dueño del crematorio) */
    onRevert?: (id: number) => void;
    /** Permiso del rol + característica del plan para eliminar órdenes. */
    allowDelete?: boolean;
}

const CLP = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });

const URGENCY_STYLES: Record<Urgency, { dotColor: string; dateColor: string; ringColor: string; label?: string }> = {
    overdue: {
        dotColor: 'bg-red-500',
        dateColor: 'text-red-400',
        ringColor: 'ring-red-500/20',
        label: 'Atrasado',
    },
    today: {
        dotColor: 'bg-orange-400',
        dateColor: 'text-orange-300',
        ringColor: 'ring-orange-500/20',
        label: 'Hoy',
    },
    upcoming: {
        dotColor: 'bg-white/30',
        dateColor: 'text-white',
        ringColor: 'ring-white/[0.04]',
    },
    unscheduled: {
        dotColor: 'bg-muted-foreground/40',
        dateColor: 'text-muted-foreground',
        ringColor: 'ring-white/[0.04]',
    },
};

export default function OperationRow({
    item,
    isUpdatingStatus,
    onChangeStatus,
    onOpen,
    onDelete,
    onRevert,
    allowDelete = true,
}: OperationRowProps) {
    const urgency = getUrgency(item.scheduled_at, item.status);
    const stale = staleText(item);
    const u = URGENCY_STYLES[urgency];

    const petName = item.pet?.name || `Mascota #${item.pet_id}`;
    const customerName = item.pet?.customer?.name?.split(' ')[0] || 'Desconocido';
    const petImg = item.pet?.image_url;

    // Plan adquirido: el principal (o el primero) + cuántos más tiene la orden
    const planes = item.planes || [];
    const mainPlan = planes.find((p) => p.es_principal) || planes[0];
    const planName = mainPlan?.plan?.name || (mainPlan ? `Plan #${mainPlan.plan_id}` : null);
    const priorityPlan = planes.find((p) => p.plan?.is_priority)?.plan?.name || null;
    const extraPlans = Math.max(planes.length - 1, 0);

    // Descargar el último certificado emitido (PDF, igual que en el detalle de la orden)
    const { download, downloading } = useCertificateDownload();
    const cert = item.certificate;

    const normalizedStatus = item.status ? item.status.trim().toLowerCase() : '';
    const canDelete = allowDelete && ['processing', 'en_proceso', 'pendiente', 'pending', 'received', 'cancelado', 'canceled'].includes(normalizedStatus);

    return (
        <article
            className={`
                bg-white/[0.02] hover:bg-white/[0.04] border border-white/[0.06] rounded-2xl
                p-4 lg:p-5 transition-all group ring-1 ${u.ringColor}
                grid grid-cols-12 gap-4 items-center
            `}
        >
            {/* Número de orden */}
            <div className="col-span-3 sm:col-span-2 lg:col-span-1 min-w-0">
                <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-[0.18em] mb-1">OC</p>
                <p className="text-sm font-mono font-black text-white">#{item.oc_number || item.id}</p>
            </div>

            {/* Mascota / Cliente con avatar */}
            <div className="col-span-9 sm:col-span-5 lg:col-span-3 flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-black/30 overflow-hidden border border-white/[0.06] shrink-0 flex items-center justify-center text-primary/60">
                    {petImg ? (
                        <img
                            src={petImg.startsWith('http') ? petImg : `${API_URL}${petImg}`}
                            alt={`Foto de ${petName}`}
                            className="w-full h-full object-cover"
                        />
                    ) : (
                        <Dog size={18} aria-hidden="true" />
                    )}
                </div>
                <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-sm font-black text-white truncate">{petName}</p>
                        <PriorityBadge plan={priorityPlan} />
                    </div>
                    <p className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider truncate">
                        {customerName}{item.city ? ` · ${item.city}` : ''}
                    </p>
                </div>
            </div>

            {/* Plan adquirido */}
            <div className="hidden lg:flex col-span-2 items-center gap-2 min-w-0" title={planes.map((p) => p.plan?.name).filter(Boolean).join(' · ') || undefined}>
                <Layers size={13} className="text-muted-foreground/60 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                    <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-[0.18em]">Plan</p>
                    <p className="text-xs font-bold text-white truncate">
                        {planName || <span className="text-muted-foreground font-medium">Sin plan</span>}
                        {extraPlans > 0 && <span className="ml-1 text-[10px] text-muted-foreground">+{extraPlans}</span>}
                    </p>
                    {mainPlan?.plan?.group_name && <p className="text-[10px] text-muted-foreground truncate">{mainPlan.plan.group_name}</p>}
                </div>
            </div>

            {/* Programación con urgencia */}
            <div className="col-span-6 sm:col-span-3 lg:col-span-2 min-w-0">
                <div className="flex items-center gap-1.5 mb-0.5">
                    <span className={`w-1.5 h-1.5 rounded-full ${u.dotColor} ${urgency === 'overdue' || urgency === 'today' ? 'animate-pulse' : ''}`} aria-hidden="true" />
                    {u.label && (
                        <span className={`text-[9px] font-black uppercase tracking-[0.16em] ${u.dateColor}`}>
                            {u.label}
                        </span>
                    )}
                </div>
                <p className={`text-xs font-bold font-mono ${u.dateColor} flex items-center gap-1`}>
                    <Calendar size={11} aria-hidden="true" />
                    {item.scheduled_at ? serverDate(item.scheduled_at).toLocaleDateString('es-CL') : 'Sin fecha'}
                </p>
                <p className="text-[10px] text-muted-foreground font-mono">
                    {item.scheduled_at ? serverDate(item.scheduled_at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : ''}
                </p>
                {stale && <p className="text-[10px] font-bold text-orange-400" title="Lleva varios días sin avanzar">{stale}</p>}
            </div>

            {/* Total */}
            <div className="col-span-6 sm:col-span-2 lg:col-span-1 text-right lg:text-left">
                <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-[0.18em] mb-0.5">Total</p>
                <p className="text-sm font-black text-white font-mono">
                    {CLP.format(item.total_price || 0)}
                </p>
                <PaymentBadge financial={item.financial} total={item.total_price} status={item.status} className="mt-1" />
            </div>

            {/* Estado y Acciones: Orden estricto [Estado] -> [Gestionar] -> [Eliminar] */}
            <div className="col-span-12 lg:col-span-3 flex items-center justify-between lg:justify-end gap-2 sm:gap-2.5 mt-3 lg:mt-0 pt-3 lg:pt-0 border-t border-white/5 lg:border-none">
                {/* 1. Estado (ancho fijo para no desfasar las demás columnas) */}
                <StatusPillMenu
                    value={item.status}
                    isLoading={isUpdatingStatus}
                    onChange={(next) => onChangeStatus(item.id, next)}
                    blocked={blockedStatuses(item)}
                    onRevert={onRevert && ['en_proceso', 'entregado'].includes(normalizeOrderStatus(item.status)) ? () => onRevert(item.id) : undefined}
                />
                
                {/* Certificado: descarga el último emitido (slot fijo para no desalinear) */}
                <div className="w-8 h-8 flex items-center justify-center shrink-0">
                    {cert ? (
                        <button
                            type="button"
                            onClick={() => download(cert, petName)}
                            disabled={!!downloading}
                            className="p-1.5 rounded-xl text-emerald-400/70 hover:text-emerald-300 hover:bg-emerald-500/10 transition-all active:scale-90 disabled:opacity-50"
                            aria-label={`Descargar certificado ${cert.number} de ${petName}`}
                            title={`Descargar certificado ${cert.number} (PDF)`}
                        >
                            {downloading ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} aria-hidden="true" />}
                        </button>
                    ) : (
                        <span className="p-1.5 text-white/15 cursor-not-allowed" title="Sin certificado emitido (emítelo en Gestionar)">
                            <FileDown size={15} aria-hidden="true" />
                        </span>
                    )}
                </div>

                {/* 2. Gestionar */}
                <button
                    type="button"
                    onClick={() => onOpen(item.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-primary/15 border border-primary/25 hover:bg-primary/25 text-primary text-[11px] font-black uppercase tracking-wider transition-all active:scale-95 whitespace-nowrap shrink-0"
                    aria-label={`Gestionar orden ${orderCode(item)}`}
                >
                    <ArrowUpRight size={13} aria-hidden="true" />
                    Gestionar
                </button>

                {/* 3. Botón Eliminar con slot fijo reservado (w-8 h-8) para mantener la columna alineada */}
                <div className="w-8 h-8 flex items-center justify-center shrink-0">
                    {canDelete ? (
                        <button
                            type="button"
                            onClick={() => onDelete(item.id)}
                            className="p-1.5 rounded-xl text-red-400/40 hover:text-red-400 hover:bg-red-500/10 transition-all active:scale-90"
                            aria-label={`Eliminar orden ${orderCode(item)}`}
                            title="Eliminar orden"
                        >
                            <Trash2 size={15} aria-hidden="true" />
                        </button>
                    ) : (
                        <div className="w-8 h-8" aria-hidden="true" />
                    )}
                </div>
            </div>

            {/* Mobile-only: overdue/today indicator badge if SVC col was tight */}
            {(urgency === 'overdue' || urgency === 'today') && (
                <span className="sr-only">{urgency === 'overdue' ? 'Atrasado' : 'Para hoy'}</span>
            )}
        </article>
    );
}
