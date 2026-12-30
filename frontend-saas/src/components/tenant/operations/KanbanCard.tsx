"use client";

import React, { memo } from 'react';
import { motion } from 'framer-motion';
import { Activity, Building2, CheckCircle2, Clock, Copy, Eye, FileText, Hourglass, Loader2, MessageCircle, PlayCircle, Share2, Star, Trash2 } from 'lucide-react';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import type { Cremation } from '@/hooks/useCremations';
import { useCertificateDownload } from '@/hooks/useCertificateDownload';
import { copyToClipboard } from '@/lib/clipboard';
import { serverDate } from '@/lib/dates';
import { buildTrackingUrl } from '@/lib/publicUrls';
import { getImageUrl } from '@/lib/tenant/api';
import { getUrgency, staleText } from '@/lib/tenant/orderFlow';
import { orderCode, waPhone } from '@/lib/tenant/orderSearch';
import { normalizeOrderStatus } from '@/lib/tenant/orders/types';
import PaymentBadge from './PaymentBadge';
import PriorityBadge from './PriorityBadge';

const getPartnerShortName = (name?: string): string => {
    if (!name) return '';
    const clean = name.replace(/^(cl[ií]nica\s+veterinaria|hospital\s+veterinario|centro\s+veterinario)\s+/i, 'Vet. ').trim();
    return clean.length > 18 ? clean.substring(0, 17) + '…' : clean;
};

interface Props {
    item: Cremation;
    updating: boolean;
    canDelete: boolean;
    tenantSlug: string;
    /** Enlace de reseñas de Google del crematorio (Perfil de Empresa) */
    reviewUrl?: string;
    onOpen: (item: Cremation) => void;
    onDelete: (id: number) => void;
    onStart: (id: number) => void;
    onFinish: (id: number) => void;
}

/** Tarjeta del tablero. Con memo: al escribir en el buscador no se vuelven a dibujar todas,
 *  así que las funciones que recibe deben ser estables. */
function KanbanCard({ item, updating, canDelete, tenantSlug, reviewUrl, onOpen, onDelete, onStart, onFinish }: Props) {
    const { showToast } = useToast();
    const { download: downloadCertificate, downloading: downloadingCert } = useCertificateDownload();
    const status = normalizeOrderStatus(item.status);
    const isCompleted = status === 'entregado';
    const isCancelled = status === 'cancelado';
    const inProcess = status === 'en_proceso';
    // «En proceso» sin fase del flujo (se marcó a mano): la familia no ve avance
    const noPhase = inProcess && !item.current_step && item.at_last_step === false;
    const urgency = getUrgency(item.scheduled_at, item.status);
    const stale = staleText(item);
    const priorityPlan = item.planes?.find((p) => p.plan?.is_priority)?.plan?.name || null;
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
        onOpen(item);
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
                isCancelled
                ? `bg-[#0f172a] border-red-500/20 hover:border-red-500/40 hover:shadow-2xl`
                : priorityPlan && !isCompleted
                ? `bg-[#0f172a] border-orange-500/75 ring-1 ring-orange-500/30 hover:border-orange-500 hover:shadow-2xl`
                : `bg-[#0f172a] border-white/5 hover:border-white/20 hover:shadow-2xl`
            }`}
        >
            {updating && (
                <div className="absolute inset-0 bg-black/60 z-20 flex items-center justify-center backdrop-blur-sm">
                    <Loader2 className="animate-spin text-primary" size={24} />
                </div>
            )}

            {canDelete && !isCompleted && (
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        onDelete(item.id);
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

            {/* Fase actual y fecha programada (órdenes activas) */}
            {!isCompleted && !isCancelled && (item.current_step || item.scheduled_at || noPhase || stale) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 relative z-10 text-[11px] font-semibold text-muted-foreground">
                    {item.current_step && (
                        <span className="inline-flex items-center gap-1 min-w-0" title="Fase actual">
                            <Activity size={11} className="text-primary shrink-0" />
                            <span className="truncate">{item.current_step}</span>
                        </span>
                    )}
                    {noPhase && (
                        <span className="inline-flex items-center gap-1 text-orange-400" title="Está en proceso pero no entró a ninguna fase: abre el detalle y pulsa «Iniciar operación»">
                            <Activity size={11} className="shrink-0" /> Sin fase: falta iniciarla
                        </span>
                    )}
                    {stale && (
                        <span className="inline-flex items-center gap-1 text-orange-400" title="Lleva varios días sin avanzar">
                            <Hourglass size={11} className="shrink-0" /> {stale}
                        </span>
                    )}
                    {item.scheduled_at && (
                        <span className={`inline-flex items-center gap-1 ${urgency === 'overdue' ? 'text-red-400' : urgency === 'today' ? 'text-orange-400' : ''}`} title="Fecha programada">
                            <Clock size={11} className="shrink-0" />
                            {urgency === 'overdue' ? 'Atrasada · ' : urgency === 'today' ? 'Hoy · ' : ''}
                            {serverDate(item.scheduled_at).toLocaleString('es-CL', urgency === 'today'
                                ? { hour: '2-digit', minute: '2-digit' }
                                : { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        </span>
                    )}
                </div>
            )}

            {/* Badges row + Quick Tracking Share */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 relative z-10 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-bold bg-white/5 text-muted-foreground px-2 py-0.5 rounded-md border border-white/5">
                        {orderCode(item)}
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
                    <PaymentBadge financial={item.financial} total={item.total_price} status={item.status} />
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

                        {waPhone(item.pet?.customer?.phone) && (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    const url = buildTrackingUrl(tenantSlug, item.pet?.name || 'mascota', item.verification_code!);
                                    const cleanPhone = waPhone(item.pet?.customer?.phone);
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
                        {isCompleted && reviewUrl && waPhone(item.pet?.customer?.phone) && (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    const cleanPhone = waPhone(item.pet?.customer?.phone);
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
                        onClick={(e) => { e.stopPropagation(); onFinish(item.id); }}
                        disabled={updating}
                        title="Está en la última fase: concluir y marcar entregada"
                        className="flex-1 py-2 px-3 rounded-xl border border-transparent text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500 hover:text-white"
                    >
                        {updating ? <Loader2 size={14} className="animate-spin" /> : null}
                        Finalizar
                        {!updating && <CheckCircle2 size={14} />}
                    </button>
                )}
                {status === 'pendiente' && (
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            onStart(item.id);
                        }}
                        disabled={updating}
                        className={`flex-1 py-2 px-3 rounded-xl border border-transparent text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all bg-blue-500/10 text-blue-400 hover:bg-blue-500 hover:text-white`}
                    >
                        Iniciar Proceso
                        <PlayCircle size={14} />
                    </button>
                )}

                {isCompleted && (
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            if (item.certificate) downloadCertificate(item.certificate, item.pet?.name || 'mascota');
                            else handleOpenDetail(e);
                        }}
                        disabled={!!downloadingCert}
                        title={item.certificate ? `Descargar certificado ${item.certificate.number} (PDF)` : 'Aún no se emite: abre la orden para emitirlo'}
                        className="flex-1 py-2 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 text-[11px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition disabled:opacity-60"
                    >
                        {item.certificate && downloadingCert === item.certificate.id ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
                        {item.certificate ? 'Certificado' : 'Emitir certificado'}
                    </button>
                )}

                {isCancelled && (
                    <div className="flex-1 text-[11px] text-red-400/80 font-medium truncate">
                        {item.details?.cancel_reason ? `Motivo: ${item.details.cancel_reason}` : 'Orden anulada'}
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
}

export default memo(KanbanCard);
