'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight, CheckCircle2, ChevronRight, ImageIcon, Maximize2, MessageCircle, Play, X } from 'lucide-react';
import { VinzerNavbar } from './VinzerNavbar';
import { VinzerFooter } from './VinzerFooter';
import { useVinzerTheme } from './guide-shared';
import { VINZER_WHATSAPP } from '@/lib/vinzer/planCta';
import type { TourContent, TourModule } from '@/lib/vinzer/tourContent';

/**
 * vinzer.cl/tour. Textos de la página en el código; video y módulos (título, texto, captura) los edita el
 * SuperAdmin en Admin → Sitio web vinzer.cl → Tour. Estructura (SEO_MASTER_VINZER_V2 §3.10): H1 →
 * «De la solicitud a la entrega del servicio» (los módulos como pasos) → video → «Conoce los módulos de
 * la plataforma» → CTA. Cada color tiene su versión clara y oscura en `palette()`: en modo claro nada
 * usa celestes pálidos sobre blanco.
 */

const whatsapp = (text: string) => `${VINZER_WHATSAPP}${encodeURIComponent(text)}`;

function palette(isLight: boolean) {
    return {
        page: isLight ? 'bg-[#F8FAFC] text-slate-900' : 'bg-[#020210] text-white',
        strong: isLight ? 'text-slate-900' : 'text-white',
        body: isLight ? 'text-slate-600' : 'text-slate-300',
        soft: isLight ? 'text-slate-500' : 'text-slate-400',
        accent: isLight ? 'text-[#0369A1]' : 'text-[#19B5FE]',
        kicker: isLight
            ? 'bg-sky-50 text-[#0369A1] border-sky-200'
            : 'bg-[#19B5FE]/10 text-[#19B5FE] border-[#19B5FE]/30',
        card: isLight
            ? 'bg-white border-slate-200 shadow-[0_10px_40px_-20px_rgba(15,23,42,0.25)]'
            : 'bg-[#071120] border-white/10',
        cardHover: isLight ? 'hover:border-sky-300 hover:shadow-lg' : 'hover:border-[#19B5FE]/40 hover:bg-[#0b1a30]',
        chip: isLight ? 'bg-slate-100 text-slate-700 border-slate-200' : 'bg-white/5 text-slate-300 border-white/10',
        stepNum: isLight ? 'bg-[#0284C7] text-white' : 'bg-[#19B5FE] text-[#020210]',
        frame: isLight ? 'bg-slate-100 border-slate-200' : 'bg-black/40 border-white/10',
        check: isLight ? 'text-emerald-600' : 'text-emerald-400',
        secondaryBtn: isLight
            ? 'bg-white hover:bg-slate-50 text-slate-800 border-slate-300'
            : 'bg-white/5 hover:bg-white/10 text-white border-white/15',
        divider: isLight ? 'border-slate-200' : 'border-white/10',
    };
}

type Palette = ReturnType<typeof palette>;

export default function VinzerTourClient({ content }: { content: TourContent }) {
    const { theme, isLight, toggleTheme } = useVinzerTheme();
    const p = palette(isLight);
    const modules = content.modules;
    const videoUrl = content.video_url;
    const chapters = modules.filter((m) => m.video_time);
    const [zoom, setZoom] = useState<TourModule | null>(null);

    useEffect(() => {
        if (!zoom) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(null); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [zoom]);

    return (
        <div className={`min-h-screen font-sans antialiased transition-colors duration-500 ${p.page}`}>
            <VinzerNavbar theme={theme} toggleTheme={toggleTheme} />

            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-7xl h-[560px] pointer-events-none z-0 overflow-hidden">
                <div className={`absolute top-[8%] left-[12%] w-[460px] h-[460px] blur-[160px] rounded-full ${isLight ? 'bg-sky-300/25' : 'bg-[#19B5FE]/10'}`} />
                <div className={`absolute top-[18%] right-[8%] w-[380px] h-[380px] blur-[170px] rounded-full ${isLight ? 'bg-amber-200/30' : 'bg-[#E0B84D]/5'}`} />
            </div>

            <main className="relative z-10 pt-28 pb-24">
                {/* Hero */}
                <section className="max-w-5xl mx-auto px-4 sm:px-6 text-center space-y-6">
                    <nav aria-label="Ruta" className={`text-xs font-semibold ${p.soft}`}>
                        <Link href="/" className="hover:underline">Inicio</Link>
                        <span className="mx-2">/</span>
                        <span className={p.strong}>Tour</span>
                    </nav>
                    <span className={`inline-flex items-center px-3.5 py-1.5 rounded-full border text-[11px] font-black uppercase tracking-widest ${p.kicker}`}>
                        Tour de la plataforma
                    </span>
                    <h1 className={`text-4xl sm:text-5xl md:text-6xl font-black tracking-tight leading-[1.08] ${p.strong}`}>
                        Conoce cómo <span className={p.accent}>Vinzer</span> organiza la gestión de tu crematorio
                    </h1>
                    <p className={`text-base sm:text-lg max-w-3xl mx-auto leading-relaxed ${p.body}`}>
                        Recorre las pantallas de Vinzer: cómo se recibe una solicitud, cómo avanza cada orden por etapas con
                        fotos y notas, qué ve la familia en su seguimiento y cómo se emiten los documentos.
                    </p>
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                        <Link
                            href="/#demo"
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-sm font-bold shadow-lg shadow-sky-600/25 transition-colors"
                        >
                            Solicitar una demostración <ArrowRight size={16} />
                        </Link>
                        {videoUrl ? (
                            <a href="#video-demo" className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl border text-sm font-bold transition-colors ${p.secondaryBtn}`}>
                                <Play size={15} /> Ver el video
                            </a>
                        ) : (
                            <Link href="/comparar-planes" className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl border text-sm font-bold transition-colors ${p.secondaryBtn}`}>
                                Ver planes
                            </Link>
                        )}
                    </div>
                </section>

                {/* De la solicitud a la entrega: los módulos como pasos (índice de la página) */}
                {modules.length > 0 && (
                    <section aria-labelledby="tour-pasos" className="max-w-6xl mx-auto px-4 sm:px-6 mt-20">
                        <h2 id="tour-pasos" className={`text-2xl sm:text-3xl font-black tracking-tight text-center ${p.strong}`}>
                            De la solicitud a la entrega del servicio
                        </h2>
                        <p className={`mt-2 text-sm text-center ${p.soft}`}>Elige una etapa para ir directo a su pantalla.</p>
                        <ol className={`mt-8 grid gap-3 sm:grid-cols-2 ${modules.length >= 5 ? 'lg:grid-cols-5' : modules.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
                            {modules.map((m, i) => (
                                <li key={m.id}>
                                    <a href={`#${m.id}`} className={`group h-full flex flex-col gap-3 p-4 rounded-2xl border transition-all ${p.card} ${p.cardHover}`}>
                                        <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm font-black ${p.stepNum}`}>{i + 1}</span>
                                        <span className={`text-sm font-bold leading-snug ${p.strong}`}>{m.short_label || m.title}</span>
                                        <span className={`text-xs leading-relaxed ${p.soft}`}>{m.subtitle}</span>
                                        <span className={`mt-auto inline-flex items-center gap-1 text-xs font-bold ${p.accent}`}>
                                            Ver pantalla <ChevronRight size={14} className="transition-transform group-hover:translate-x-0.5" />
                                        </span>
                                    </a>
                                </li>
                            ))}
                        </ol>
                    </section>
                )}

                {/* Video (solo si el admin configuró uno) */}
                {videoUrl && (
                    <section id="video-demo" aria-labelledby="tour-video" className="max-w-5xl mx-auto px-4 sm:px-6 mt-20 scroll-mt-28">
                        <div className={`p-5 sm:p-8 rounded-3xl border ${p.card}`}>
                            <h2 id="tour-video" className={`text-2xl sm:text-3xl font-black tracking-tight ${p.strong}`}>
                                Recorre las herramientas de Vinzer
                            </h2>
                            <p className={`mt-1 text-sm ${p.soft}`}>Un recorrido en video por la plataforma.</p>
                            <div className="mt-6 relative aspect-video w-full rounded-2xl overflow-hidden bg-black">
                                <iframe
                                    src={videoUrl}
                                    title="Video del recorrido por Vinzer, software para crematorios de mascotas"
                                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                                    allowFullScreen
                                    className="absolute inset-0 w-full h-full"
                                    loading="lazy"
                                />
                            </div>
                            {chapters.length > 0 && (
                                <div className={`mt-6 pt-6 border-t grid grid-cols-2 sm:grid-cols-4 gap-3 ${p.divider}`}>
                                    {chapters.map((m) => (
                                        <a key={m.id} href={`#${m.id}`} className={`p-3 rounded-xl border transition-all ${p.chip} ${p.cardHover}`}>
                                            <span className={`block text-[11px] font-mono font-bold ${p.accent}`}>{m.video_time}</span>
                                            <span className={`block text-xs font-bold mt-1 ${p.strong}`}>{m.short_label || m.title}</span>
                                        </a>
                                    ))}
                                </div>
                            )}
                        </div>
                    </section>
                )}

                {/* Módulos */}
                <section aria-labelledby="tour-modulos" className="max-w-6xl mx-auto px-4 sm:px-6 mt-24 space-y-10">
                    <h2 id="tour-modulos" className={`text-3xl sm:text-4xl font-black tracking-tight text-center ${p.strong}`}>
                        Conoce los módulos de la plataforma
                    </h2>
                    {modules.map((m, i) => (
                        <ModuleCard key={m.id} module={m} index={i} p={p} onZoom={() => setZoom(m)} />
                    ))}
                </section>

                {/* CTA final */}
                <section aria-labelledby="tour-cta" className="max-w-5xl mx-auto px-4 sm:px-6 mt-24">
                    <div className={`p-8 sm:p-12 rounded-3xl border text-center space-y-5 ${isLight
                        ? 'bg-gradient-to-br from-sky-50 to-white border-sky-200 shadow-xl shadow-sky-100'
                        : 'bg-gradient-to-br from-[#0b1a30] to-[#071120] border-[#19B5FE]/25'}`}>
                        <h2 id="tour-cta" className={`text-3xl sm:text-4xl font-black tracking-tight ${p.strong}`}>
                            ¿Quieres verlo aplicado a tu crematorio?
                        </h2>
                        <p className={`text-sm sm:text-base leading-relaxed max-w-2xl mx-auto ${p.body}`}>
                            Coordinemos una demostración en vivo con nuestro equipo para resolver las dudas de tu crematorio y ver
                            qué plan se ajusta a tu volumen mensual.
                        </p>
                        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                            <a
                                href={whatsapp('Hola, revisé el tour de Vinzer y quiero coordinar una demostración.')}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-lg shadow-emerald-600/20 transition-colors"
                            >
                                <MessageCircle size={17} /> Coordinar por WhatsApp
                            </a>
                            <Link href="/#demo" className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl border text-sm font-bold transition-colors ${p.secondaryBtn}`}>
                                Completar el formulario <ChevronRight size={16} />
                            </Link>
                        </div>
                        <p className={`text-xs ${p.soft}`}>
                            ¿Quieres comparar antes? <Link href="/comparar-planes" className={`font-bold underline underline-offset-4 ${p.accent}`}>Ver planes</Link>
                        </p>
                    </div>
                </section>
            </main>

            <VinzerFooter theme={theme} />

            {/* Captura ampliada */}
            <AnimatePresence>
                {zoom && (
                    <motion.div
                        role="dialog"
                        aria-modal="true"
                        aria-label={`Captura ampliada: ${zoom.title}`}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={() => setZoom(null)}
                        className="fixed inset-0 z-[60] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 sm:p-8 cursor-zoom-out"
                    >
                        <div onClick={(e) => e.stopPropagation()} className="relative max-w-5xl w-full bg-slate-900 rounded-2xl border border-white/10 overflow-hidden shadow-2xl cursor-default">
                            <button
                                onClick={() => setZoom(null)}
                                className="absolute top-3 right-3 z-20 w-10 h-10 rounded-full bg-black/60 text-white hover:bg-black flex items-center justify-center"
                                aria-label="Cerrar"
                                autoFocus
                            >
                                <X size={20} />
                            </button>
                            <div className="relative aspect-[16/10] w-full bg-black">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={zoom.image_url} alt={zoom.image_alt || zoom.title} className="w-full h-full object-contain" />
                            </div>
                            <div className="p-4 sm:p-5 bg-slate-950 border-t border-white/10 text-left">
                                <p className="text-base font-bold text-white">{zoom.title}</p>
                                {zoom.image_caption && <p className="mt-1 text-xs text-slate-300 leading-relaxed">{zoom.image_caption}</p>}
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

function ModuleCard({ module: m, index, p, onZoom }: { module: TourModule; index: number; p: Palette; onZoom: () => void }) {
    const imageFirst = index % 2 === 1;
    return (
        <article id={m.id} className={`scroll-mt-28 p-6 sm:p-10 rounded-3xl border ${p.card}`}>
            <div className="grid lg:grid-cols-2 gap-8 lg:gap-12 items-center">
                <div className={`space-y-4 ${imageFirst ? 'lg:order-2' : ''}`}>
                    <div className="flex items-center gap-3">
                        <span className={`w-9 h-9 rounded-xl flex items-center justify-center text-sm font-black ${p.stepNum}`}>{index + 1}</span>
                        {m.badge && <span className={`text-[11px] font-bold uppercase tracking-widest ${p.accent}`}>{m.badge}</span>}
                    </div>
                    <h3 className={`text-2xl sm:text-3xl font-black tracking-tight leading-tight ${p.strong}`}>{m.title}</h3>
                    {m.subtitle && <p className={`text-base font-semibold ${p.body}`}>{m.subtitle}</p>}
                    <p className={`text-sm leading-relaxed ${p.body}`}>{m.description}</p>
                    {m.highlights.length > 0 && (
                        <ul className="space-y-2 pt-1">
                            {m.highlights.map((h) => (
                                <li key={h} className={`flex items-start gap-2.5 text-sm ${p.strong}`}>
                                    <CheckCircle2 size={17} className={`shrink-0 mt-0.5 ${p.check}`} />
                                    <span>{h}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                    {m.tags.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-2">
                            {m.tags.map((t) => (
                                <span key={t} className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border ${p.chip}`}>{t}</span>
                            ))}
                        </div>
                    )}
                </div>

                <figure className={`space-y-3 ${imageFirst ? 'lg:order-1' : ''}`}>
                    {m.image_url ? (
                        <button
                            type="button"
                            onClick={onZoom}
                            aria-label={`Ampliar captura: ${m.title}`}
                            className={`group relative block aspect-[16/10] w-full rounded-2xl overflow-hidden border cursor-zoom-in ${p.frame}`}
                        >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={m.image_url} alt={m.image_alt || m.title} loading="lazy" className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
                            <span className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/70 text-white text-[11px] font-semibold opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity">
                                <Maximize2 size={13} /> Ampliar
                            </span>
                        </button>
                    ) : (
                        <div className={`aspect-[16/10] w-full rounded-2xl border border-dashed flex flex-col items-center justify-center gap-2 text-xs font-semibold ${p.frame} ${p.soft}`}>
                            <ImageIcon size={22} /> Captura próximamente
                        </div>
                    )}
                    {m.image_caption && <figcaption className={`text-xs leading-relaxed px-1 ${p.soft}`}>{m.image_caption}</figcaption>}
                </figure>
            </div>
        </article>
    );
}
