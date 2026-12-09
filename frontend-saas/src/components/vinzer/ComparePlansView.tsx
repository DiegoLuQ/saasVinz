'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, Minus, Moon, Sparkles, Star, Sun } from 'lucide-react';
import { VinzerLogo } from '@/components/vinzer/VinzerLogo';
import { ComparePlansScroller } from '@/components/vinzer/ComparePlansScroller';
import { useVinzerTheme } from '@/components/vinzer/guide-shared';
import type { PlanCtaKind } from '@/lib/vinzer/planCta';

export type CompareCell = string | boolean;
export interface CompareRow { name: string; description?: string; cells: CompareCell[] }
export interface CompareSection { category: string; rows: CompareRow[] }
export interface ComparePlan {
    name: string;
    price: number;
    comparePrice: number | null;
    cta: { href: string; label: string; kind: PlanCtaKind; external: boolean };
}

const formatCLP = (value: number) => new Intl.NumberFormat('es-CL').format(Math.round(value));

/** Botón de cada plan, en claro y en oscuro (mismo criterio que las tarjetas de la landing). */
function ctaClass(kind: PlanCtaKind, isLight: boolean): string {
    switch (kind) {
        case 'free':
            return isLight ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'bg-emerald-400 hover:bg-emerald-300 text-[#020210]';
        case 'recommended':
            return isLight
                ? 'bg-[#0284C7] hover:bg-[#0369A1] text-white shadow-md shadow-sky-500/25'
                : 'bg-[#19B5FE] hover:brightness-110 text-[#020210] shadow-md shadow-[#19B5FE]/20';
        case 'sales':
            return isLight
                ? 'bg-amber-50 border border-amber-300 text-amber-800 hover:bg-amber-100'
                : 'bg-[#E0B84D]/10 border border-[#E0B84D]/40 text-[#E0B84D] hover:bg-[#E0B84D] hover:text-[#020210]';
        default:
            return isLight ? 'bg-slate-900 hover:bg-slate-800 text-white' : 'bg-white hover:bg-slate-200 text-[#020210]';
    }
}

export function ComparePlansView({ plans, sections, highlightCol, pct, launch, whatsappBase }: {
    plans: ComparePlan[];
    sections: CompareSection[];
    highlightCol: number;
    pct: number;
    launch: boolean;
    whatsappBase: string;
}) {
    const { isLight, toggleTheme } = useVinzerTheme();
    const accent = isLight ? 'text-[#0284C7]' : 'text-[#19B5FE]';
    const muted = isLight ? 'text-slate-500' : 'text-slate-400';
    const strong = isLight ? 'text-slate-900' : 'text-white';
    // Fondos opacos: la primera columna es fija y las filas pasan por debajo.
    const cardBg = isLight ? 'bg-white' : 'bg-[#0b0a24]';
    const line = isLight ? 'border-slate-200' : 'border-white/10';
    const softLine = isLight ? 'border-slate-100' : 'border-white/5';
    const hlCol = isLight ? 'bg-sky-50/70' : 'bg-[#19B5FE]/[0.05]';
    const hlEdge = isLight ? 'border-x border-sky-200' : 'border-x border-[#19B5FE]/20';

    const renderCell = (val: CompareCell, hl: boolean) => {
        if (typeof val === 'boolean') {
            return val ? (
                <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full ${
                    isLight ? 'bg-emerald-100 text-emerald-600' : 'bg-emerald-400/15 text-emerald-300'
                }`}>
                    <Check size={13} strokeWidth={3} aria-hidden />
                    <span className="sr-only">Incluido</span>
                </span>
            ) : (
                <span className={`inline-flex items-center justify-center w-6 h-6 ${isLight ? 'text-slate-300' : 'text-slate-600'}`}>
                    <Minus size={14} aria-hidden />
                    <span className="sr-only">No incluido</span>
                </span>
            );
        }
        return (
            <span className={`text-xs leading-snug ${hl ? `${accent} font-bold` : isLight ? 'text-slate-700 font-medium' : 'text-[#C0C0C0] font-medium'}`}>
                {val}
            </span>
        );
    };

    return (
        <div className={`min-h-screen font-sans antialiased overflow-x-hidden relative pb-20 transition-colors duration-500 ${
            isLight
                ? 'bg-[#f8fafc] text-[#0F172A] selection:bg-[#0284C7]/20'
                : 'bg-[#020210] text-white selection:bg-[#19B5FE]/30'
        }`}>
            {/* Luces de fondo */}
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-7xl h-screen pointer-events-none z-0" aria-hidden>
                <div className={`absolute top-[-10%] left-[-10%] w-[500px] h-[500px] blur-[150px] rounded-full ${isLight ? 'bg-sky-300/25' : 'bg-[#19B5FE]/10'}`} />
                <div className={`absolute top-[30%] right-[-10%] w-[600px] h-[600px] blur-[170px] rounded-full ${isLight ? 'bg-amber-200/25' : 'bg-[#E0B84D]/5'}`} />
            </div>

            <header className={`relative z-10 max-w-7xl mx-auto px-6 h-20 flex items-center justify-between gap-4 border-b ${softLine}`}>
                <Link href="/" aria-label="Ir al inicio de Vinzer">
                    <VinzerLogo size="md" />
                </Link>
                <div className="flex items-center gap-3">
                    <Link
                        href="/#planes"
                        className={`hidden sm:inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest transition-colors ${
                            isLight ? 'text-slate-500 hover:text-slate-900' : 'text-slate-400 hover:text-white'
                        }`}
                    >
                        <ArrowLeft size={14} /> Volver a los planes
                    </Link>
                    <button
                        type="button"
                        onClick={toggleTheme}
                        aria-label={isLight ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
                        className={`w-10 h-10 inline-flex items-center justify-center rounded-full border transition-colors ${
                            isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                        }`}
                    >
                        {isLight ? <Moon size={16} /> : <Sun size={16} />}
                    </button>
                </div>
            </header>

            <main className="relative z-10 max-w-7xl mx-auto px-6 mt-12 md:mt-16">
                <div className="text-center max-w-3xl mx-auto mb-12 space-y-4">
                    <div className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border ${
                        isLight ? 'bg-amber-50 border-amber-200 text-amber-700' : 'bg-[#E0B84D]/10 border-[#E0B84D]/20 text-[#E0B84D]'
                    }`}>
                        <Star size={12} />
                        <span className="text-[10px] font-black uppercase tracking-widest">Comparativa completa</span>
                    </div>
                    <h1 className={`text-3xl md:text-5xl font-heading font-black leading-tight ${strong}`}>
                        Encuentra el plan adecuado para tu crematorio
                    </h1>
                    <p className={`text-sm md:text-base leading-relaxed ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                        Conoce las diferencias y límites de cada plan: son los mismos que aplica la plataforma. El plan gratuito
                        se activa al crear tu cuenta; los planes pagados se contratan con nuestro equipo por WhatsApp.
                    </p>
                    {pct > 0 && launch && (
                        <div className={`mx-auto max-w-xl flex items-start gap-3 text-left px-4 py-3 rounded-2xl border ${
                            isLight ? 'bg-emerald-50 border-emerald-200' : 'bg-emerald-400/[0.07] border-emerald-400/25'
                        }`}>
                            <Sparkles size={16} className={`shrink-0 mt-0.5 ${isLight ? 'text-emerald-600' : 'text-emerald-300'}`} />
                            <p className={`text-[12px] leading-relaxed ${isLight ? 'text-emerald-900' : 'text-emerald-100'}`}>
                                <strong>Precio de lanzamiento: {pct} % de descuento pagando anual.</strong>{' '}
                                Lo mantienes para siempre mientras sigas con tu plan anual.
                            </p>
                        </div>
                    )}
                </div>

                {plans.length === 0 ? (
                    <div className={`rounded-3xl border p-10 text-center text-sm ${cardBg} ${line} ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
                        No pudimos cargar los planes en este momento.{' '}
                        <a href={`${whatsappBase}${encodeURIComponent('Hola, quiero conocer los planes y precios de Vinzer.')}`} target="_blank" rel="noopener noreferrer" className={`${accent} font-bold underline`}>
                            Escríbenos por WhatsApp
                        </a>.
                    </div>
                ) : (
                    <>
                        <div className={`xl:hidden flex items-center justify-center gap-2 mb-3 text-[10px] font-bold uppercase tracking-widest ${muted}`}>
                            Desliza para comparar los {plans.length} planes
                            <ArrowRight size={12} />
                        </div>

                        <ComparePlansScroller className={`w-full rounded-3xl border ${cardBg} ${line} ${
                            isLight ? 'shadow-xl shadow-slate-200/70' : 'shadow-2xl shadow-black/40'
                        }`}>
                            <table className="w-full min-w-[880px] border-collapse text-left">
                                <caption className="sr-only">Comparación de planes de Vinzer</caption>
                                <thead>
                                    <tr className={`border-b ${line}`}>
                                        <th scope="col" className={`p-6 align-bottom w-[26%] min-w-[180px] sticky left-0 z-20 ${cardBg}`}>
                                            <span className={`text-[10px] font-black uppercase tracking-widest ${muted}`}>Característica</span>
                                        </th>
                                        {plans.map((p, i) => {
                                            const hl = i === highlightCol;
                                            return (
                                                <th
                                                    key={p.name}
                                                    scope="col"
                                                    {...(hl ? { 'data-highlight-col': '' } : {})}
                                                    className={`relative px-4 pt-8 pb-6 text-center align-bottom snap-center ${hl ? `${hlCol} ${hlEdge}` : ''}`}
                                                >
                                                    {hl && (
                                                        <>
                                                            <div className={`absolute top-0 inset-x-0 h-1 ${isLight ? 'bg-[#0284C7]' : 'bg-[#19B5FE]'}`} />
                                                            <span className={`absolute top-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest whitespace-nowrap ${
                                                                isLight ? 'bg-[#0284C7] text-white' : 'bg-[#19B5FE] text-[#020210]'
                                                            }`}>
                                                                <Star size={9} fill="currentColor" /> Recomendado
                                                            </span>
                                                        </>
                                                    )}
                                                    <div className="flex flex-col items-center gap-1 pt-2">
                                                        <h2 className={`text-base font-black ${strong}`}>{p.name}</h2>
                                                        {p.comparePrice ? (
                                                            <span className={`text-[11px] line-through tabular-nums ${muted}`}>${formatCLP(p.comparePrice)}</span>
                                                        ) : null}
                                                        <p className={`tabular-nums ${strong}`}>
                                                            <span className="text-2xl font-black">{p.price > 0 ? `$${formatCLP(p.price)}` : '$0'}</span>
                                                            <span className={`ml-1 text-[10px] font-bold ${muted}`}>CLP / mes</span>
                                                        </p>
                                                        <a
                                                            href={p.cta.href}
                                                            {...(p.cta.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                                                            className={`mt-3 w-full max-w-[170px] inline-flex items-center justify-center min-h-[40px] px-3 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all ${ctaClass(p.cta.kind, isLight)}`}
                                                        >
                                                            {p.cta.label}
                                                        </a>
                                                    </div>
                                                </th>
                                            );
                                        })}
                                    </tr>
                                </thead>

                                <tbody>
                                    {sections.map((section) => (
                                        <React.Fragment key={section.category}>
                                            <tr>
                                                <th
                                                    scope="colgroup"
                                                    colSpan={plans.length + 1}
                                                    className={`px-6 pt-7 pb-3 border-b text-left ${line} ${isLight ? 'bg-slate-50' : 'bg-white/[0.03]'}`}
                                                >
                                                    <span className={`sticky left-6 inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-widest ${
                                                        isLight ? 'text-amber-700' : 'text-[#E0B84D]'
                                                    }`}>
                                                        <span className={`w-1.5 h-1.5 rounded-full ${isLight ? 'bg-amber-500' : 'bg-[#E0B84D]'}`} />
                                                        {section.category}
                                                    </span>
                                                </th>
                                            </tr>
                                            {section.rows.map((row) => (
                                                <tr key={row.name} className={`group border-b ${softLine}`}>
                                                    <th
                                                        scope="row"
                                                        className={`px-6 py-4 align-middle text-left font-normal sticky left-0 z-10 transition-colors ${cardBg} ${
                                                            isLight ? 'group-hover:bg-slate-50' : 'group-hover:bg-[#12113a]'
                                                        }`}
                                                    >
                                                        <div className={`text-[13px] font-semibold ${strong}`}>{row.name}</div>
                                                        {row.description && (
                                                            <div className={`hidden md:block text-[11px] mt-1 leading-snug max-w-xs ${muted}`}>{row.description}</div>
                                                        )}
                                                    </th>
                                                    {row.cells.map((cell, i) => {
                                                        const hl = i === highlightCol;
                                                        return (
                                                            <td
                                                                key={i}
                                                                className={`px-4 py-4 text-center align-middle transition-colors ${hl ? `${hlCol} ${hlEdge}` : ''} ${
                                                                    isLight ? 'group-hover:bg-slate-50' : 'group-hover:bg-white/[0.03]'
                                                                }`}
                                                            >
                                                                {renderCell(cell, hl)}
                                                            </td>
                                                        );
                                                    })}
                                                </tr>
                                            ))}
                                        </React.Fragment>
                                    ))}
                                </tbody>
                            </table>
                        </ComparePlansScroller>
                    </>
                )}

                <div className={`mt-16 rounded-[2rem] border p-8 md:p-12 text-center max-w-4xl mx-auto space-y-5 ${cardBg} ${line} ${
                    isLight ? 'shadow-lg shadow-slate-200/60' : ''
                }`}>
                    <h2 className={`text-xl md:text-2xl font-black ${strong}`}>¿Necesitas ayuda para elegir?</h2>
                    <p className={`text-sm max-w-2xl mx-auto leading-relaxed ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                        Si tu crematorio tiene necesidades especiales, requiere más usuarios o mayor cupo mensual, podemos crear una cotización personalizada adaptada a tu escala.
                    </p>
                    <div className="flex flex-wrap justify-center gap-3 pt-2">
                        <a
                            href={`${whatsappBase}${encodeURIComponent('Hola, quiero hablar con un asesor sobre los planes de Vinzer.')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`inline-flex items-center justify-center min-h-[44px] px-7 rounded-xl text-xs font-black uppercase tracking-widest transition-all ${ctaClass('recommended', isLight)}`}
                        >
                            Hablar con un asesor
                        </a>
                        <Link
                            href="/#faqs"
                            className={`inline-flex items-center justify-center min-h-[44px] px-7 rounded-xl border text-xs font-black uppercase tracking-widest transition-all ${
                                isLight ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-white hover:bg-white/10'
                            }`}
                        >
                            Ver preguntas frecuentes
                        </Link>
                    </div>
                </div>
            </main>
        </div>
    );
}
