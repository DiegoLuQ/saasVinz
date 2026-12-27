"use client";

import React, { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import {
    Check,
    Sparkles,
    Package,
    Flame,
    Info,
    X,
    Inbox,
    Gem
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE_URL } from '@/lib/api';
import { formatCLP } from '@/lib/publicFormConfig';
import type { PlanFormRules } from '@/lib/planFormRules';

export interface SubItem {
    id: string;
    name: string;
    type?: 'servicio' | 'producto';
    image_url?: string | null;
}

export interface Service {
    id: string;
    name: string;
    description?: string;
    price?: number;
    category?: 'servicio' | 'plan' | 'producto';
    image_url?: string | null;
    sub_items?: SubItem[] | null;
    /** Servicio especial (eutanasia, exhumación…): adicional tras elegir el plan */
    is_special?: boolean;
    /** Planes con precio por tramo de peso {"<id tramo>": precio} */
    weight_prices?: Record<string, number> | null;
    /** Planes: peso máximo de la mascota en kg (null = sin límite) */
    max_weight?: number | null;
    /** Planes: peso mínimo de la mascota en kg (null = sin mínimo) */
    min_weight?: number | null;
    /** Planes: lo que el formulario deja de pedir (lib/planFormRules.ts) */
    form_rules?: PlanFormRules | null;
    /** «Precio a cotizar»: el crematorio informa el valor después */
    price_on_request?: boolean;
    /** Nota importante que la familia debe conocer */
    important_note?: string | null;
}

/** ids de servicios ya incluidos en los planes seleccionados (no se cobran aparte). */
export function servicesIncludedInPlans(services: Service[], selectedIds: string[]): Set<string> {
    const ids = new Set<string>();
    services
        .filter(s => (s.category || '').toLowerCase() === 'plan' && selectedIds.includes(s.id))
        .forEach(p => p.sub_items?.forEach(i => ids.add(i.id)));
    return ids;
}

interface ServiceSelectionStepProps {
    services: Service[];
    selectedServices: string[];
    toggleService: (id: string, singleSelect?: boolean) => void;
    /** El crematorio muestra el precio de planes/servicios (form_config.show_service_prices) */
    showPrices?: boolean;
}

function resolveImageUrl(url?: string | null): string | null {
    if (!url) return null;
    if (url.startsWith('http') || url.startsWith('data:') || url.startsWith('blob:')) return url;
    const prefix = API_BASE_URL || '';
    return `${prefix}${url.startsWith('/') ? '' : '/'}${url}`;
}

function getPlanThumbnail(service: Service | null | undefined): string | null {
    if (!service) return null;
    // 1) Imagen propia del plan (nueva). 2) Fallback: imagen de un producto incluido.
    if (service.image_url) return resolveImageUrl(service.image_url);
    const productWithImage = service.sub_items?.find(
        item => item.type === 'producto' && item.image_url
    );
    return productWithImage ? resolveImageUrl(productWithImage.image_url) : null;
}

export default function ServiceSelectionStep({
    services,
    selectedServices,
    toggleService,
    showPrices = false,
}: ServiceSelectionStepProps) {
    const [viewingPlan, setViewingPlan] = useState<Service | null>(null);
    const [isChangingPlan, setIsChangingPlan] = useState(false);

    const { itemsToShow, isFallback, specials } = useMemo(() => {
        const specials = services.filter(s => s.is_special);
        const plans = services.filter(s => (s.category || '').toLowerCase() === 'plan');
        const others = services.filter(s => (s.category || '').toLowerCase() !== 'plan' && !s.is_special);
        if (plans.length > 0) return { itemsToShow: plans, isFallback: false, specials };
        return { itemsToShow: others, isFallback: true, specials };
    }, [services]);

    const includedInPlan = useMemo(() => servicesIncludedInPlans(services, selectedServices), [services, selectedServices]);

    // Si el plan elegido ya trae un adicional marcado, se desmarca (no se cobra dos veces).
    useEffect(() => {
        specials.forEach(s => {
            if (includedInPlan.has(s.id) && selectedServices.includes(s.id)) toggleService(s.id);
        });
    }, [specials, includedInPlan, selectedServices, toggleService]);

    const planHeroImage = useMemo(() => getPlanThumbnail(viewingPlan), [viewingPlan]);

    const selectedPlan = useMemo(() => {
        if (isFallback) return null;
        return itemsToShow.find(s => selectedServices.includes(s.id)) || null;
    }, [isFallback, itemsToShow, selectedServices]);

    const showOnlySelected = !isFallback && selectedPlan && !isChangingPlan;
    const itemsToRender = showOnlySelected && selectedPlan ? [selectedPlan] : itemsToShow;

    const handleSelectService = (serviceId: string, isPlan: boolean) => {
        if (isPlan && selectedServices.includes(serviceId)) {
            setIsChangingPlan(false);
            return;
        }
        toggleService(serviceId, !isFallback || isPlan);
        if (!isFallback || isPlan) {
            setIsChangingPlan(false);
        }
    };

    if (itemsToShow.length === 0 && specials.length === 0) {
        return (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
                <div className="text-center mb-10">
                    <h2 className="form-title text-slate-800 dark:text-slate-100 mb-2">Selección</h2>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-[0.2em] font-bold">Servicios disponibles</p>
                </div>
                <div className="p-12 bg-white/70 border border-slate-200 dark:bg-slate-900/50 dark:border-slate-800 text-center flex flex-col items-center gap-3">
                    <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 flex items-center justify-center">
                        <Inbox size={28} />
                    </div>
                    <div className="text-slate-600 dark:text-slate-300 text-sm font-bold uppercase tracking-widest">Configuración pendiente</div>
                    <p className="text-slate-400 dark:text-slate-500 text-xs font-medium max-w-sm leading-relaxed">
                        El crematorio aún no ha publicado planes. Continúa al siguiente paso y se contactarán contigo para coordinar.
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="text-center mb-2">
                <h2 className="form-title text-slate-800 dark:text-slate-100 mb-1.5">
                    {isFallback ? 'Servicios' : showOnlySelected ? 'Tu Plan' : 'Elige tu Plan'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-normal tracking-wide">
                    {isFallback
                        ? 'Selecciona los servicios que necesitas'
                        : showOnlySelected
                            ? 'Plan seleccionado para acompañar a tu angelito'
                            : 'Selecciona el plan que mejor se adapte a tu familia'}
                </p>
            </div>

            {/* Barra de acción cuando hay plan seleccionado */}
            {!isFallback && selectedPlan && (
                <div className="flex items-center justify-between px-1">
                    {showOnlySelected ? (
                        <>
                            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                                <Check size={14} strokeWidth={3} /> Plan seleccionado
                            </span>
                            <button
                                type="button"
                                onClick={() => setIsChangingPlan(true)}
                                className="text-xs font-bold text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 hover:underline cursor-pointer"
                            >
                                Cambiar de plan →
                            </button>
                        </>
                    ) : (
                        <>
                            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                Selecciona un nuevo plan
                            </span>
                            <button
                                type="button"
                                onClick={() => setIsChangingPlan(false)}
                                className="text-xs font-bold text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 hover:underline cursor-pointer"
                            >
                                Mantener {selectedPlan.name}
                            </button>
                        </>
                    )}
                </div>
            )}

            {/* Grid 1 columna — cards anchas premium */}
            <div className="space-y-4">
                {itemsToRender.map(service => {
                    const isSelected = selectedServices.includes(service.id);
                    const isPlan = (service.category || '').toLowerCase() === 'plan';
                    const itemCount = service.sub_items?.length || 0;
                    const thumbnail = isPlan ? getPlanThumbnail(service) : null;

                    return (
                        <motion.div
                            key={service.id}
                            whileTap={{ scale: 0.985 }}
                            transition={{ type: 'spring', stiffness: 500, damping: 28 }}
                            onClick={() => handleSelectService(service.id, isPlan)}
                            className={`relative overflow-hidden rounded-3xl border-2 cursor-pointer transition-all duration-300 ${
                                isSelected
                                    ? 'border-emerald-500 bg-gradient-to-br from-white via-emerald-50/30 to-emerald-50/60 dark:from-slate-900 dark:via-emerald-950/10 dark:to-emerald-950/20 shadow-xl shadow-emerald-500/15'
                                    : 'border-slate-200 bg-white dark:bg-slate-900/80 hover:border-emerald-300 dark:border-slate-800 hover:shadow-lg dark:hover:border-emerald-500/50 hover:shadow-slate-900/5'
                            }`}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => e.key === 'Enter' && handleSelectService(service.id, isPlan)}
                        >
                            {/* Brillo decorativo cuando está seleccionado */}
                            {isSelected && (
                                <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    className="absolute -top-12 -right-12 w-32 h-32 bg-emerald-300/20 rounded-full blur-2xl pointer-events-none"
                                />
                            )}

                            <div className="p-6 sm:p-7 flex gap-5">
                                {/* Thumbnail (si hay imagen) */}
                                {thumbnail && (
                                    <div className="hidden sm:block relative w-24 h-24 shrink-0 rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                                        <Image
                                            src={thumbnail}
                                            alt={service.name}
                                            fill
                                            className="object-cover"
                                            unoptimized
                                        />
                                    </div>
                                )}

                                {/* Contenido principal */}
                                <div className="flex-1 min-w-0 space-y-3">
                                    {/* Header: nombre + radio */}
                                    <div className="flex items-start gap-3">
                                        <motion.div
                                            animate={isSelected ? { scale: [1, 1.15, 1] } : { scale: 1 }}
                                            transition={{ duration: 0.4, ease: 'easeOut' }}
                                            className={`shrink-0 w-6 h-6 mt-1 rounded-full border-2 flex items-center justify-center transition-colors ${
                                                isSelected ? 'bg-emerald-500 border-emerald-500' : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950'
                                            }`}
                                        >
                                            {isSelected && <Check size={14} className="text-white" strokeWidth={3} />}
                                        </motion.div>
                                        <div className="flex-1 min-w-0">
                                            <h3 className={`font-serif text-xl sm:text-2xl font-semibold leading-tight tracking-tight ${
                                                isSelected ? 'text-emerald-900 dark:text-emerald-300' : 'text-slate-800 dark:text-slate-100'
                                            }`}>
                                                {service.name}
                                            </h3>
                                            {showPrices && service.price != null && service.price > 0 && (
                                                <p className="mt-1 text-lg font-bold text-emerald-600 dark:text-emerald-400">
                                                    {formatCLP(service.price)}
                                                </p>
                                            )}
                                            {service.description && (
                                                <p className="text-sm text-slate-500 dark:text-slate-400 font-normal mt-1 leading-relaxed">
                                                    {service.description}
                                                </p>
                                            )}
                                        </div>
                                    </div>

                                    {/* Footer: items + botón Detalles */}
                                    {isPlan && itemCount > 0 && (
                                        <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                                            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 dark:bg-amber-950/30 dark:border-amber-900/30">
                                                <Gem size={11} className="text-amber-600 dark:text-amber-400" />
                                                <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                                                    {itemCount} {itemCount === 1 ? 'incluido' : 'incluidos'}
                                                </span>
                                            </div>
 
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setViewingPlan(service);
                                                }}
                                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/30 hover:text-sky-800 dark:hover:text-sky-300 transition-all text-[11px] font-semibold uppercase tracking-wider border border-transparent hover:border-sky-200 dark:hover:border-sky-900 cursor-pointer"
                                            >
                                                <Info size={13} />
                                                Detalles
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </motion.div>
                    );
                })}
            </div>

            {/* Servicios especiales: adicionales que se suman al plan */}
            {specials.length > 0 && (
                <div className="space-y-3 pt-2">
                    <div className="text-center">
                        <h3 className="form-heading text-slate-800 dark:text-slate-100">{specials.some(x => (x.category || '').toLowerCase() === 'producto') ? '¿Necesitas algún servicio o producto adicional?' : '¿Necesitas algún servicio adicional?'}</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Opcional. Puedes elegir más de uno.</p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {specials.map(s => {
                            const included = includedInPlan.has(s.id);
                            const isSelected = included || selectedServices.includes(s.id);
                            return (
                                <button
                                    key={s.id}
                                    type="button"
                                    disabled={included}
                                    aria-pressed={isSelected}
                                    title={included ? 'Ya viene incluido en tu plan: no se cobra aparte' : undefined}
                                    onClick={() => toggleService(s.id)}
                                    className={`min-w-0 overflow-hidden text-left rounded-2xl border-2 p-4 flex gap-3 transition-all ${
                                        included
                                            ? 'border-dashed border-emerald-300 bg-emerald-50/40 dark:border-emerald-500/40 dark:bg-emerald-950/10 cursor-default'
                                            : isSelected
                                                ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/20 cursor-pointer'
                                                : 'border-slate-200 bg-white dark:bg-slate-900/80 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-500/50 cursor-pointer'
                                    }`}
                                >
                                    {/* Incluido en el plan: no es un check editable, es un sello */}
                                    {included ? (
                                        <span className="shrink-0 mt-0.5 w-5 h-5 rounded-full bg-emerald-100 dark:bg-emerald-500/20 flex items-center justify-center">
                                            <Check size={12} className="text-emerald-600 dark:text-emerald-400" strokeWidth={3} />
                                        </span>
                                    ) : (
                                        <span className={`shrink-0 mt-0.5 w-5 h-5 rounded-md border-2 flex items-center justify-center ${
                                            isSelected ? 'bg-emerald-500 border-emerald-500' : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950'
                                        }`}>
                                            {isSelected && <Check size={12} className="text-white" strokeWidth={3} />}
                                        </span>
                                    )}
                                    {s.image_url && (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img
                                            src={resolveImageUrl(s.image_url) || ''}
                                            alt={s.name}
                                            loading="lazy"
                                            className="shrink-0 w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover border border-slate-200 dark:border-slate-700"
                                        />
                                    )}
                                    <span className="flex-1 min-w-0">
                                        <span className="block text-sm font-bold text-slate-800 dark:text-slate-100 break-words">{s.name}</span>
                                        {included ? (
                                            <span className="mt-1 inline-block whitespace-nowrap rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">Incluido</span>
                                        ) : s.price_on_request ? (
                                            <span className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">Precio a cotizar</span>
                                        ) : showPrices && s.price != null && s.price > 0 ? (
                                            <span className="mt-0.5 block text-sm font-bold text-emerald-600 dark:text-emerald-400">{formatCLP(s.price)}</span>
                                        ) : null}
                                        {included && (
                                            <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">Ya viene en tu plan, no se cobra aparte.</span>
                                        )}
                                        {s.description && (
                                            <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed break-words">{s.description}</span>
                                        )}
                                        {s.important_note && (
                                            <span className="mt-2 block break-words rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-900 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-200">
                                                <b>Importante:</b> {s.important_note}
                                            </span>
                                        )}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Modal Premium */}
            <AnimatePresence>
                {viewingPlan && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-md"
                        onClick={() => setViewingPlan(null)}
                    >
                        <motion.div
                            initial={{ scale: 0.95, opacity: 0, y: 30 }}
                            animate={{ scale: 1, opacity: 1, y: 0 }}
                            exit={{ scale: 0.95, opacity: 0, y: 30 }}
                            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                            className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-2xl rounded-[2.5rem] border border-white/40 dark:border-slate-800/80 w-full max-w-md shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
                            onClick={(e) => e.stopPropagation()}
                        >
                            {/* Header con imagen hero o placeholder elegante */}
                            {planHeroImage ? (
                                <div className="relative w-full aspect-[16/10] bg-slate-100 dark:bg-slate-950 shrink-0">
                                    <Image
                                        src={planHeroImage}
                                        alt={viewingPlan.name}
                                        fill
                                        className="object-cover"
                                        unoptimized
                                    />
                                    <div className="absolute inset-0 bg-gradient-to-t from-white dark:from-slate-900 via-white/30 dark:via-slate-900/30 to-transparent" />
                                    <button
                                        onClick={() => setViewingPlan(null)}
                                        className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/90 dark:bg-slate-950/90 backdrop-blur-md text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-950 flex items-center justify-center shadow-lg transition-all hover:scale-110"
                                    >
                                        <X size={16} />
                                    </button>
                                    <div className="absolute bottom-5 left-6 right-6">
                                        <div className="text-[10px] font-black uppercase tracking-[0.3em] text-slate-600 dark:text-slate-400 mb-1 flex items-center gap-2">
                                            <Sparkles size={11} className="text-amber-500" />
                                            Plan
                                        </div>
                                        <h3 className="font-serif text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 leading-tight">
                                            {viewingPlan.name}
                                        </h3>
                                    </div>
                                </div>
                            ) : (
                                <div className="relative pt-12 pb-8 px-8 bg-gradient-to-br from-amber-50 via-white to-rose-50/40 dark:from-amber-950/20 dark:via-slate-900 dark:to-rose-950/10 shrink-0">
                                    <button
                                        onClick={() => setViewingPlan(null)}
                                        className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white dark:bg-slate-950 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 flex items-center justify-center shadow-sm transition-all hover:scale-110 border border-slate-200 dark:border-slate-800"
                                    >
                                        <X size={16} />
                                    </button>
                                    <div className="text-center">
                                        <div className="w-16 h-16 bg-gradient-to-br from-amber-200 to-amber-100 dark:from-amber-900/30 dark:to-amber-950/40 text-amber-700 dark:text-amber-400 rounded-3xl flex items-center justify-center mx-auto mb-4 shadow-lg dark:shadow-none shadow-amber-500/20">
                                            <Sparkles size={28} fill="currentColor" />
                                        </div>
                                        <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-1.5">Plan</div>
                                        <h3 className="font-serif text-2xl sm:text-3xl font-semibold tracking-tight text-slate-800 dark:text-slate-100 leading-tight">
                                            {viewingPlan.name}
                                        </h3>
                                    </div>
                                </div>
                            )}
                            {showPrices && viewingPlan.price != null && viewingPlan.price > 0 && (
                                <p className="px-6 sm:px-8 pt-5 text-xl font-bold text-emerald-600 dark:text-emerald-400">
                                    {formatCLP(viewingPlan.price)}
                                </p>
                            )}

                            <div className="p-6 sm:p-8 space-y-6 overflow-y-auto">
                                {viewingPlan.description && (
                                    <p className="text-sm text-slate-600 dark:text-slate-300 font-normal leading-relaxed">
                                        {viewingPlan.description}
                                    </p>
                                )}

                                <div>
                                    <div className="flex items-center gap-2 mb-4">
                                        <Gem size={12} className="text-amber-500" />
                                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                            Incluye
                                        </div>
                                        <div className="flex-1 h-px bg-gradient-to-r from-slate-200 dark:from-slate-800 to-transparent" />
                                    </div>
                                    <div className="space-y-2">
                                        {viewingPlan.sub_items?.map((item, idx) => {
                                            const itemImg = resolveImageUrl(item.image_url);
                                            return (
                                                <motion.div
                                                    key={idx}
                                                    initial={{ opacity: 0, x: -8 }}
                                                    animate={{ opacity: 1, x: 0 }}
                                                    transition={{ delay: idx * 0.04 }}
                                                    className="flex items-center gap-3 p-3 rounded-2xl bg-slate-50/70 border border-slate-100 dark:bg-slate-950/40 dark:border-slate-800/80 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors"
                                                >
                                                    {itemImg ? (
                                                        <div className="relative w-11 h-11 rounded-xl overflow-hidden shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
                                                            <Image
                                                                src={itemImg}
                                                                alt={item.name}
                                                                fill
                                                                className="object-cover"
                                                                unoptimized
                                                             />
                                                        </div>
                                                    ) : (
                                                        <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${
                                                            item.type === 'producto'
                                                                ? 'bg-blue-50 dark:bg-blue-950/20 text-blue-500 border border-blue-100 dark:border-blue-900/50'
                                                                : 'bg-orange-50 dark:bg-orange-950/20 text-orange-500 border border-orange-100 dark:border-orange-900/50'
                                                        }`}>
                                                            {item.type === 'producto' ? <Package size={16} /> : <Flame size={16} />}
                                                        </div>
                                                    )}
                                                    <div className="flex-1 min-w-0">
                                                        <div className="text-sm font-semibold text-slate-800 dark:text-slate-100 leading-tight">{item.name}</div>
                                                        <div className="text-[10px] text-slate-400 dark:text-slate-500 font-medium uppercase tracking-wider mt-0.5">
                                                            {item.type === 'producto' ? 'Producto' : 'Servicio'}
                                                        </div>
                                                    </div>
                                                    <Check size={14} className="text-emerald-500 shrink-0" strokeWidth={3} />
                                                </motion.div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>

                            {/* Footer */}
                            <div className="p-6 sm:p-8 pt-0 shrink-0">
                                <button
                                    onClick={() => setViewingPlan(null)}
                                    className="w-full bg-gradient-to-r from-slate-800 to-slate-900 dark:from-slate-950 dark:to-slate-900 hover:from-slate-900 hover:to-black text-white dark:border dark:border-slate-800 dark:text-slate-300 font-bold py-3.5 rounded-2xl text-xs uppercase tracking-wider shadow-lg transition-all hover:scale-[1.01] active:scale-[0.99] cursor-pointer"
                                >
                                    Entendido
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}
