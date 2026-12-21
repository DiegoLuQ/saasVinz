"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X, ArrowRight } from 'lucide-react';
import { ConfigSearchEntry, searchConfigEntries } from '@/lib/tenant/configSearch';

interface ConfigSearchBarProps {
    onSelect: (entry: ConfigSearchEntry) => void;
}

/**
 * Buscador «¿Qué quieres configurar?» del Centro de Configuración.
 * Filtra al instante y navega directo a la sección/tarjeta seleccionada.
 */
export function ConfigSearchBar({ onSelect }: ConfigSearchBarProps) {
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [activeIdx, setActiveIdx] = useState(0);
    const containerRef = useRef<HTMLDivElement>(null);

    const results = useMemo(() => searchConfigEntries(query), [query]);

    useEffect(() => {
        const onClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        };
        document.addEventListener('mousedown', onClickOutside);
        return () => document.removeEventListener('mousedown', onClickOutside);
    }, []);

    const pick = (entry: ConfigSearchEntry) => {
        onSelect(entry);
        setQuery('');
        setActiveIdx(0);
        setOpen(false);
    };

    const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (!results.length) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIdx(i => (i + 1) % results.length);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx(i => (i - 1 + results.length) % results.length);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (results[activeIdx]) pick(results[activeIdx]);
        } else if (e.key === 'Escape') {
            setOpen(false);
        }
    };

    return (
        <div ref={containerRef} className="relative w-full md:w-80 lg:w-96">
            <div className="relative">
                <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                    type="text"
                    value={query}
                    onFocus={() => setOpen(true)}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setActiveIdx(0);
                        setOpen(true);
                    }}
                    onKeyDown={onKeyDown}
                    placeholder="¿Qué quieres configurar? (ej: logo, comuna, folio)"
                    aria-label="Buscar en configuración"
                    className="w-full h-11 rounded-2xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 pl-10 pr-9 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition-all"
                />
                {query && (
                    <button
                        type="button"
                        onClick={() => {
                            setQuery('');
                            setActiveIdx(0);
                            setOpen(false);
                        }}
                        aria-label="Limpiar búsqueda"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    >
                        <X size={14} />
                    </button>
                )}
            </div>

            {open && query.trim().length > 0 && (
                <div className="absolute right-0 left-0 mt-2 z-50 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden max-h-80 overflow-y-auto">
                    {results.length > 0 ? (
                        <ul className="divide-y divide-slate-100 dark:divide-white/5">
                            {results.map((entry, idx) => (
                                <li key={entry.id}>
                                    <button
                                        type="button"
                                        onClick={() => pick(entry)}
                                        onMouseEnter={() => setActiveIdx(idx)}
                                        className={`w-full text-left px-4 py-3 flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                                            idx === activeIdx
                                                ? 'bg-primary/10 dark:bg-primary/15'
                                                : 'hover:bg-slate-50 dark:hover:bg-white/5'
                                        }`}
                                    >
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="text-xs font-bold text-slate-900 dark:text-white">{entry.title}</span>
                                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-white/60">
                                                    {entry.sectionLabel}
                                                </span>
                                            </div>
                                            <p className="text-[11px] text-slate-500 dark:text-white/50 mt-0.5 truncate">
                                                {entry.description}
                                            </p>
                                        </div>
                                        <ArrowRight size={14} className="shrink-0 mt-1 text-slate-400" />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-white/50">
                            No encontramos ajustes para «{query}».
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
