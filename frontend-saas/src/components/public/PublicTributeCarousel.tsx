"use client";

import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
    Check,
    Download,
    Heart,
    Images,
    Loader2,
    Palette,
    Share2,
    Sparkles,
} from 'lucide-react';
import FarewellPreview from '@/app/(tenant)/tenant/dashboard/documentos/disenos/components/FarewellPreview';
import PublicAiDesignCard, { type PublicAiDesignData } from '@/components/public/PublicAiDesignCard';

import PublicCollageCard, { type PublicPetCollage } from '@/components/public/PublicCollageCard';

type SlideId = 'homenaje' | 'collage' | 'recuerdo' | 'retrato';

const SLIDES: Record<SlideId, { label: string; icon: typeof Heart; tab: string; dot: string }> = {
    homenaje: { label: 'Homenaje', icon: Sparkles, tab: 'bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-md shadow-orange-500/25', dot: 'bg-amber-500' },
    collage: { label: 'Collage', icon: Images, tab: 'bg-sky-600 text-white shadow-sm', dot: 'bg-sky-500' },
    recuerdo: { label: 'Recuerdo', icon: Heart, tab: 'bg-violet-600 text-white shadow-sm', dot: 'bg-violet-500' },
    retrato: { label: 'Retrato', icon: Palette, tab: 'bg-violet-600 text-white shadow-sm', dot: 'bg-violet-500' },
};

interface PublicTributeCarouselProps {
    farewellConfig: any | null;
    aiDesign?: PublicAiDesignData | null;
    /** Ilustración IA que el diseño no incluye */
    aiIllustration?: PublicAiDesignData | null;
    /** Collage con las 3 fotos de la mascota */
    collage?: PublicPetCollage | null;
    petName: string;
    isDarkMode: boolean;
    variant?: 'central' | 'compact';
    cardExportRef: React.RefObject<HTMLDivElement | null>;
    isDownloadingCard: boolean;
    onDownloadCard: () => void;
    copiedLink?: boolean;
    onShare?: () => void;
}

export default function PublicTributeCarousel({
    farewellConfig,
    aiDesign,
    aiIllustration,
    collage,
    petName,
    isDarkMode,
    variant = 'compact',
    cardExportRef,
    isDownloadingCard,
    onDownloadCard,
    copiedLink = false,
    onShare,
}: PublicTributeCarouselProps) {
    const [slide, setSlide] = useState<SlideId | null>(null);

    const slides: SlideId[] = [
        ...(farewellConfig ? ['homenaje' as const] : []),
        ...(collage ? ['collage' as const] : []),
        ...(aiDesign ? ['recuerdo' as const] : []),
        ...(aiIllustration ? ['retrato' as const] : []),
    ];
    if (slides.length === 0) return null;

    const isCentral = variant === 'central';
    const hasMany = slides.length > 1;
    /** Columna angosta con 3 o más pestañas: sin íconos para que quepan en una fila */
    const tight = !isCentral && slides.length > 2;
    const active: SlideId = slide && slides.includes(slide) ? slide : slides[0];

    // Dimensiones del homenaje conmemorativo según formato guardado
    const baseHeight = 550;
    const fmt = farewellConfig?.format || '3:4';
    let dims = { width: baseHeight * (3 / 4), height: baseHeight };
    if (fmt === '9:16') dims = { width: baseHeight * (9 / 16), height: baseHeight };
    else if (fmt === '3:4') dims = { width: baseHeight * (3 / 4), height: baseHeight };
    else if (fmt === '4:3') dims = { width: baseHeight, height: baseHeight * (3 / 4) };
    else if (fmt === '1:1') dims = { width: baseHeight, height: baseHeight };

    const targetWidth = isCentral ? 340 : 260;
    const scale = Math.min(isCentral ? 0.76 : 0.58, targetWidth / dims.width);

    const cardSurface =
        active !== 'homenaje'
            ? isDarkMode
                ? 'bg-[#0f1a35]/65 border-violet-400/25'
                : 'bg-gradient-to-br from-violet-50/70 via-white to-amber-50/30 border-violet-200/80 shadow-md shadow-violet-500/5'
            : isDarkMode
                ? isCentral
                    ? 'bg-[#0f1a35]/70 border-amber-500/30 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.7)]'
                    : 'bg-[#0f1a35]/60 border-amber-500/30'
                : isCentral
                    ? 'bg-gradient-to-b from-white/95 via-amber-50/40 to-white/95 border-amber-200/90 shadow-[0_20px_50px_-15px_rgba(217,119,6,0.1)]'
                    : 'bg-gradient-to-br from-amber-50/70 to-white border-amber-200/80 shadow-md shadow-amber-500/5';

    return (
        <div
            className={`${
                isCentral ? 'p-6 sm:p-8 rounded-[2.5rem] shadow-xl' : 'p-5 rounded-[2rem]'
            } border backdrop-blur-md transition-all duration-300 flex flex-col items-center text-center overflow-hidden ${cardSurface}`}
        >
            {/* Target HD offscreen siempre montado para exportar aunque esté en el otro slide */}
            {farewellConfig && (
                <div
                    style={{
                        position: 'fixed',
                        left: '-9999px',
                        top: '-9999px',
                        width: `${dims.width}px`,
                        height: `${dims.height}px`,
                        pointerEvents: 'none',
                        zIndex: -999,
                    }}
                >
                    <FarewellPreview ref={cardExportRef} config={farewellConfig} />
                </div>
            )}

            {/* Selector cuando hay más de un recuerdo */}
            {hasMany && (
                <div
                    className={`w-full flex items-center justify-center pb-3 mb-4 border-b ${
                        isDarkMode ? 'border-white/10' : 'border-black/5'
                    }`}
                >
                    <div className="flex flex-wrap items-center justify-center gap-1 p-1 rounded-3xl bg-black/5 dark:bg-white/5">
                        {slides.map((id) => {
                            const { label, icon: Icon, tab } = SLIDES[id];
                            return (
                                <button
                                    key={id}
                                    type="button"
                                    aria-pressed={active === id}
                                    onClick={() => setSlide(id)}
                                    className={`inline-flex items-center gap-1.5 ${tight ? 'px-2 text-[9px]' : 'px-3 text-[10px] tracking-wider'} py-1.5 rounded-full font-extrabold uppercase transition-all duration-200 cursor-pointer ${
                                        active === id
                                            ? tab
                                            : isDarkMode
                                                ? 'text-slate-400 hover:text-white'
                                                : 'text-gray-600 hover:text-gray-900'
                                    }`}
                                >
                                    {!tight && <Icon size={11} />}
                                    <span>{label}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            <AnimatePresence mode="wait" initial={false}>
                <motion.div
                    key={active}
                    initial={{ opacity: 0, x: 14 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -14 }}
                    transition={{ duration: 0.22, ease: 'easeOut' }}
                    className="w-full"
                >
                    {active === 'homenaje' ? (
                <div className="flex flex-col items-center text-center w-full">
                    <div
                        className={
                            isCentral
                                ? 'inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-orange-500/10 border border-orange-500/25 text-orange-600 dark:text-orange-300 mb-5'
                                : 'flex items-center gap-2 mb-3'
                        }
                    >
                        <Sparkles size={isCentral ? 14 : 16} className="text-orange-400" />
                        <span
                            className={`text-[11px] uppercase tracking-wider ${
                                isCentral
                                    ? 'font-black'
                                    : 'font-extrabold text-orange-700 dark:text-orange-300'
                            }`}
                        >
                            Homenaje Conmemorativo
                        </span>
                    </div>

                    {/* Visual Scaled Card */}
                    <div
                        style={{
                            width: `${dims.width * scale}px`,
                            height: `${dims.height * scale}px`,
                        }}
                        className={`rounded-2xl overflow-hidden shadow-2xl border border-amber-500/30 relative flex-shrink-0 bg-black/40 ${
                            isCentral ? 'my-2' : 'my-1'
                        }`}
                    >
                        <div
                            style={{
                                transform: `scale(${scale})`,
                                transformOrigin: 'top left',
                                width: `${dims.width}px`,
                                height: `${dims.height}px`,
                            }}
                            className="absolute inset-0"
                        >
                            <FarewellPreview config={farewellConfig} />
                        </div>
                    </div>

                    <p
                        className={`italic mt-3 ${
                            isCentral
                                ? 'text-xs text-slate-500 dark:text-neutral-400 max-w-md'
                                : 'text-[11px] text-slate-500 dark:text-slate-400 mt-2.5'
                        }`}
                    >
                        {isCentral
                            ? `Inmortalizando con amor la memoria y el legado de ${petName}.`
                            : `Inmortalizando la memoria de ${petName}.`}
                    </p>

                    {isCentral && onShare ? (
                        <div className="flex flex-col sm:flex-row items-center gap-3 w-full mt-6 pt-5 border-t border-amber-500/15">
                            <button
                                type="button"
                                onClick={onDownloadCard}
                                disabled={isDownloadingCard}
                                className="w-full sm:flex-1 inline-flex items-center justify-center gap-2 py-3.5 px-5 bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500 hover:from-amber-600 hover:to-amber-700 text-white font-bold text-xs uppercase tracking-wider rounded-2xl transition-all shadow-lg shadow-amber-500/20 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                            >
                                {isDownloadingCard ? (
                                    <>
                                        <Loader2 size={16} className="animate-spin" />
                                        <span>Generando en HD...</span>
                                    </>
                                ) : (
                                    <>
                                        <Download size={16} />
                                        <span>Descargar Recuerdo (HD)</span>
                                    </>
                                )}
                            </button>

                            <button
                                type="button"
                                onClick={onShare}
                                className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 py-3.5 px-6 rounded-2xl text-xs font-bold uppercase tracking-wider transition-all border cursor-pointer ${
                                    copiedLink
                                        ? 'bg-sky-500 text-white border-sky-500'
                                        : isDarkMode
                                            ? 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border-neutral-700'
                                            : 'bg-white hover:bg-gray-50 text-gray-700 border-gray-200 shadow-sm'
                                }`}
                            >
                                {copiedLink ? (
                                    <>
                                        <Check size={16} />
                                        <span>¡Enlace Copiado!</span>
                                    </>
                                ) : (
                                    <>
                                        <Share2 size={16} />
                                        <span>Compartir</span>
                                    </>
                                )}
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            onClick={onDownloadCard}
                            disabled={isDownloadingCard}
                            className="mt-4 w-full inline-flex items-center justify-center gap-2 py-3.5 px-4 bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500 hover:from-amber-600 hover:to-amber-700 text-white font-bold text-xs uppercase tracking-wider rounded-2xl transition-all shadow-lg shadow-amber-500/20 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                        >
                            {isDownloadingCard ? (
                                <>
                                    <Loader2 size={15} className="animate-spin" />
                                    <span>Generando en HD...</span>
                                </>
                            ) : (
                                <>
                                    <Download size={15} />
                                    <span>Guardar / Descargar (HD)</span>
                                </>
                            )}
                        </button>
                    )}
                </div>
            ) : (
                active === 'collage' && collage ? (
                    <PublicCollageCard collage={collage} petName={petName} isDarkMode={isDarkMode} variant={variant} />
                ) : (
                    <PublicAiDesignCard
                        design={(active === 'retrato' ? aiIllustration : aiDesign)!}
                        petName={petName}
                        isDarkMode={isDarkMode}
                        variant={variant}
                        embedded={true}
                    />
                )
            )}
                </motion.div>
            </AnimatePresence>

            {/* Indicadores inferiores */}
            {hasMany && (
                <div className="flex items-center justify-center gap-2 mt-4">
                    {slides.map((id) => (
                        <button
                            key={id}
                            type="button"
                            onClick={() => setSlide(id)}
                            aria-label={`Ver ${SLIDES[id].label}`}
                            className={`h-2 rounded-full transition-all cursor-pointer ${
                                active === id
                                    ? `w-6 ${SLIDES[id].dot}`
                                    : `w-2 ${isDarkMode ? 'bg-white/20 hover:bg-white/40' : 'bg-black/15 hover:bg-black/30'}`
                            }`}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}
