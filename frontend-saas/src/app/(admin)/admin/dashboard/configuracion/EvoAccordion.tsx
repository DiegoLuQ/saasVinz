"use client";

/**
 * Sección plegable de «WhatsApp automático». Cabecera = título + resumen + insignia;
 * `actions` (botones a la derecha) no pliegan la sección. Recuerda abierta/cerrada
 * en este navegador (localStorage `vz_evo_acc_<id>`).
 */
import React, { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { EvoHelpButton, EvoHelpPanel, type EvoHelpId } from './EvoHelp';

export default function EvoAccordion({ id, icon, title, subtitle, badge, actions, defaultOpen = false, help, children }: {
    id: string;
    /** Botón «?» con la explicación de la sección (textos en EvoHelp.tsx) */
    help?: EvoHelpId;
    icon?: React.ReactNode;
    title: string;
    subtitle?: React.ReactNode;
    badge?: React.ReactNode;
    actions?: React.ReactNode;
    defaultOpen?: boolean;
    children: React.ReactNode;
}) {
    const storeKey = `vz_evo_acc_${id}`;
    // Se monta después de cargar los datos (solo cliente), así que leer localStorage aquí es seguro
    const [open, setOpen] = useState(() => {
        try {
            const saved = window.localStorage.getItem(storeKey);
            if (saved === '1' || saved === '0') return saved === '1';
        } catch { /* sin localStorage */ }
        return defaultOpen;
    });
    const panelId = useId();
    const [helpOpen, setHelpOpen] = useState(false);

    const toggle = () => {
        setOpen(o => {
            try { window.localStorage.setItem(storeKey, o ? '0' : '1'); } catch { /* modo privado */ }
            return !o;
        });
    };

    return (
        <section className={`rounded-2xl border transition-colors ${open ? 'bg-white/[0.06] border-white/15' : 'bg-white/5 border-white/10 hover:border-white/15'}`}>
            <div className="flex items-center gap-3 px-5 py-4">
                <button type="button" onClick={toggle} aria-expanded={open} aria-controls={panelId}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left">
                    {icon && <span className="shrink-0 w-9 h-9 rounded-xl bg-white/5 flex items-center justify-center text-emerald-400">{icon}</span>}
                    <span className="min-w-0">
                        <span className="block font-bold">{title}</span>
                        {subtitle && <span className="block text-xs text-white/40 mt-0.5 truncate">{subtitle}</span>}
                    </span>
                </button>
                {badge}
                {actions}
                {help && <EvoHelpButton open={helpOpen} onToggle={() => setHelpOpen(o => !o)} />}
                <button type="button" onClick={toggle} aria-label={open ? 'Contraer' : 'Expandir'}
                    className="shrink-0 p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/5">
                    <ChevronDown size={18} className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
                </button>
            </div>
            {/* La ayuda se ve aunque la sección esté cerrada */}
            {help && helpOpen && <div className="px-5 pb-4"><EvoHelpPanel id={help} onClose={() => setHelpOpen(false)} /></div>}
            <div id={panelId} className={`grid transition-[grid-template-rows] duration-200 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
                <div className="overflow-hidden">
                    <div className="px-5 pb-5 pt-5 space-y-5 border-t border-white/5">{children}</div>
                </div>
            </div>
        </section>
    );
}
