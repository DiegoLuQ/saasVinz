"use client";

/**
 * Guía «Proceso de cremación» para la familia (backend: services/process_guide.py).
 * El crematorio la activa en Configuración → Formulario y Pesos → Bienvenida y avisos.
 * Se abre desde la pantalla final del formulario y desde el tracking (`?proceso=1`,
 * el enlace del correo de confirmación).
 */
import React, { useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight, Maximize2, Sparkles, X } from 'lucide-react';

export interface PublicProcessGuide {
    title: string;
    intro?: string | null;
    image_url: string;
    /** '2:3' (vertical) | '1:1' | '16:9' */
    ratio: string;
}

const noopSubscribe = () => () => {};

const ASPECT: Record<string, string> = { '2:3': '2 / 3', '1:1': '1 / 1', '16:9': '16 / 9' };

/** Botón llamativo de la pantalla final del formulario. */
export function ProcessGuideButton({ petName, onClick }: { petName?: string; onClick: () => void }) {
    return (
        <motion.button
            type="button"
            onClick={onClick}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15 }}
            className="group mb-8 w-full flex items-center gap-4 rounded-3xl p-5 text-left bg-gradient-to-r from-sky-500 via-sky-600 to-indigo-600 text-white shadow-xl shadow-sky-600/25 hover:scale-[1.01] active:scale-[0.99] transition-transform cursor-pointer"
        >
            <span className="relative shrink-0 w-12 h-12 rounded-2xl bg-white/20 flex items-center justify-center">
                <span className="absolute inset-0 rounded-2xl bg-white/20 animate-ping opacity-40" aria-hidden />
                <Sparkles className="w-6 h-6" />
            </span>
            <span className="flex-1 min-w-0">
                <span className="block text-[10px] uppercase font-black tracking-[0.2em] text-sky-100">Transparencia en cada etapa</span>
                <span className="block text-base sm:text-lg font-extrabold leading-tight">
                    Conoce el proceso de cremación{petName ? ` de ${petName}` : ''}
                </span>
            </span>
            <ChevronRight className="w-6 h-6 shrink-0 transition-transform group-hover:translate-x-1" />
        </motion.button>
    );
}

export default function ProcessGuideModal({ guide, open, onClose }: {
    guide: PublicProcessGuide;
    open: boolean;
    onClose: () => void;
}) {
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        window.addEventListener('keydown', onKey);
        return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
    }, [open, onClose]);

    // Portal: un ancestro con transform (animaciones) rompería el `fixed`
    const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
    if (!mounted) return null;

    const wide = guide.ratio === '16:9';

    return createPortal(
        <AnimatePresence>
            {open && (
                <motion.div
                    className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm p-0 sm:p-6"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    onClick={onClose}
                    role="dialog"
                    aria-modal="true"
                    aria-label={guide.title}
                >
                    <motion.div
                        className={`relative w-full ${wide ? 'sm:max-w-4xl' : 'sm:max-w-xl'} max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 shadow-2xl`}
                        initial={{ y: 40, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        exit={{ y: 40, opacity: 0 }}
                        transition={{ type: 'spring', damping: 26, stiffness: 260 }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="sticky top-0 z-10 flex items-start gap-3 px-5 sm:px-6 pt-5 pb-3 bg-white/95 dark:bg-slate-900/95 backdrop-blur">
                            <div className="flex-1 min-w-0">
                                <p className="text-[10px] uppercase font-black tracking-[0.2em] text-sky-600 dark:text-sky-400">Transparencia en cada etapa</p>
                                <h2 className="text-lg sm:text-xl font-extrabold text-slate-800 dark:text-white leading-tight">{guide.title}</h2>
                            </div>
                            <button
                                type="button"
                                onClick={onClose}
                                aria-label="Cerrar"
                                className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                        <div className="px-5 sm:px-6 pb-6">
                            {guide.intro && (
                                <p className="mb-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-line">{guide.intro}</p>
                            )}
                            <div
                                className="relative w-full overflow-hidden rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/50"
                                style={{ aspectRatio: ASPECT[guide.ratio] || '1 / 1' }}
                            >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={guide.image_url} alt={guide.title} className="absolute inset-0 w-full h-full object-contain" />
                            </div>
                            <a
                                href={guide.image_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline"
                            >
                                <Maximize2 className="w-3.5 h-3.5" /> Ver la imagen en grande
                            </a>
                        </div>
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>,
        document.body,
    );
}
