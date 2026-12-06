'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { useAdminTenants } from '@/hooks/useAdminBootstrap';
import { menuEntries, searchCommands, tenantEntries } from '@/lib/admin/commandSearch';

/** Evento para abrir el buscador desde cualquier botón (p. ej. el del Sidebar). */
export const OPEN_COMMAND_PALETTE = 'vz-admin-command-palette';
export const openCommandPalette = () => window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE));

/**
 * Buscador Ctrl+K (⌘K en Mac) del SuperAdmin: secciones del menú, pestañas de Configuración y
 * crematorios (lib/admin/commandSearch.ts). Montado una vez en el layout del dashboard.
 */
export default function CommandPalette() {
    const [open, setOpen] = useState(false);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setOpen(o => !o);
            }
        };
        const onOpen = () => setOpen(true);
        window.addEventListener('keydown', onKey);
        window.addEventListener(OPEN_COMMAND_PALETTE, onOpen);
        return () => {
            window.removeEventListener('keydown', onKey);
            window.removeEventListener(OPEN_COMMAND_PALETTE, onOpen);
        };
    }, []);

    // Se monta de nuevo en cada apertura: búsqueda y selección parten de cero.
    return open ? <PaletteDialog onClose={() => setOpen(false)} /> : null;
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
    const router = useRouter();
    const tenants = useAdminTenants();
    const [query, setQuery] = useState('');
    const [active, setActive] = useState(0);
    const listRef = useRef<HTMLUListElement>(null);

    const entries = useMemo(() => [...menuEntries(), ...tenantEntries(tenants)], [tenants]);
    const results = useMemo(() => searchCommands(entries, query), [entries, query]);

    useEffect(() => {
        listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' });
    }, [active]);

    const go = (href: string) => {
        onClose();
        router.push(href);
    };

    const onInputKey = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') onClose();
        else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(i + 1, results.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)); }
        else if (e.key === 'Enter' && results[active]) { e.preventDefault(); go(results[active].href); }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-start justify-center pt-[12vh] px-4" role="dialog" aria-modal="true" aria-label="Buscar en el panel">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
            <div className="relative w-full max-w-xl rounded-2xl border border-white/10 bg-[#0d1f3a] shadow-2xl overflow-hidden">
                <div className="flex items-center gap-3 px-4 border-b border-white/10">
                    <Search size={18} className="text-white/40 shrink-0" />
                    <input
                        autoFocus
                        value={query}
                        onChange={e => { setQuery(e.target.value); setActive(0); }}
                        onKeyDown={onInputKey}
                        placeholder="Buscar sección, pestaña o crematorio…"
                        className="flex-1 bg-transparent py-4 text-sm text-white placeholder:text-white/30 outline-none"
                        role="combobox"
                        aria-expanded="true"
                        aria-controls="vz-command-list"
                        aria-activedescendant={results[active] ? `vz-cmd-${active}` : undefined}
                    />
                    <kbd className="text-[10px] font-bold text-white/40 border border-white/10 rounded px-1.5 py-0.5">Esc</kbd>
                </div>
                <ul id="vz-command-list" ref={listRef} role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
                    {results.length === 0 && (
                        <li className="px-3 py-6 text-center text-sm text-white/40">Sin resultados para «{query}»</li>
                    )}
                    {results.map((r, i) => {
                        const Icon = r.icon;
                        const on = i === active;
                        return (
                            <li
                                key={r.href}
                                id={`vz-cmd-${i}`}
                                data-idx={i}
                                role="option"
                                aria-selected={on}
                                onMouseMove={() => setActive(i)}
                                onClick={() => go(r.href)}
                                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg cursor-pointer ${on ? 'bg-primary/15 text-white' : 'text-white/70'}`}
                            >
                                <Icon size={16} className={on ? 'text-primary' : 'text-white/40'} />
                                <span className="flex-1 text-sm font-medium truncate">{r.label}</span>
                                <span className="text-[11px] text-white/35 truncate max-w-[45%]">{r.group}</span>
                            </li>
                        );
                    })}
                </ul>
                <div className="flex items-center gap-4 px-4 py-2 border-t border-white/10 text-[10px] text-white/35">
                    <span><kbd className="font-bold">↑↓</kbd> moverse</span>
                    <span><kbd className="font-bold">Enter</kbd> abrir</span>
                    <span><kbd className="font-bold">Ctrl K</kbd> abrir / cerrar</span>
                </div>
            </div>
        </div>
    );
}
