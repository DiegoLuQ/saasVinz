"use client";

import React from 'react';
import { Lock, ArrowUpRight } from 'lucide-react';

interface PlanLockedCardProps {
    title: string;
    description: string;
    onViewPlans: () => void;
    compact?: boolean;
}

/**
 * Se muestra en el Centro de Configuración cuando una sección o tarjeta
 * NO está incluida en el plan del crematorio (en lugar de ocultarla).
 * Ojo: nunca usar para restricciones por ROL (esas sí se siguen ocultando).
 */
export function PlanLockedCard({ title, description, onViewPlans, compact = false }: PlanLockedCardProps) {
    return (
        <div
            className={`rounded-3xl border border-amber-300/60 bg-amber-50/70 dark:border-amber-500/25 dark:bg-amber-500/[0.06] ${
                compact ? 'p-4 sm:p-5' : 'p-6 sm:p-8'
            } flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
        >
            <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <Lock size={18} />
                </div>
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">{title}</h3>
                        <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-500/30">
                            No incluido en tu plan
                        </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-white/60 mt-1 leading-relaxed">
                        {description}
                    </p>
                </div>
            </div>
            <button
                type="button"
                onClick={onViewPlans}
                className="shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
            >
                <span>Ver planes</span>
                <ArrowUpRight size={14} />
            </button>
        </div>
    );
}
