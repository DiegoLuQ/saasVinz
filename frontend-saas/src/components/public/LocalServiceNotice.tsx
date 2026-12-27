"use client";

import React from 'react';
import { MapPin } from 'lucide-react';
import { localNoticeText, type PlanFormRules } from '@/lib/planFormRules';

/** «Debes traer a X a nuestro local…»: el plan elegido no incluye retiro y/o entrega. */
export default function LocalServiceNotice({ rules, petName, address, className = '' }: {
    rules: PlanFormRules;
    petName?: string;
    /** Dirección del crematorio; null = no la ha escrito */
    address?: string | null;
    className?: string;
}) {
    const text = localNoticeText(rules, petName);
    if (!text) return null;
    return (
        <div role="note" className={`rounded-3xl border border-amber-300/80 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-5 py-4 text-left flex items-start gap-3 ${className}`}>
            <MapPin size={18} className="shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" />
            <div className="min-w-0 text-sm leading-relaxed text-amber-950 dark:text-amber-100">
                <p>{text}</p>
                <p className="mt-1 font-bold">{address || 'Te indicaremos la dirección al contactarte.'}</p>
            </div>
        </div>
    );
}
