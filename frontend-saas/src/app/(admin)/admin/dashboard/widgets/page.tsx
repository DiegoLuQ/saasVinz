"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, ChevronDown, ClipboardList, Code2, Heart, Search, Sparkles } from 'lucide-react';
import { useAdminTenants } from '@/hooks/useAdminBootstrap';
import WidgetKeysManager from '@/components/admin/widgets/WidgetKeysManager';

type Picked = { id: number; name: string; slug: string; plan?: string };

const DELIVERABLES = [
    { icon: Sparkles, title: 'Catálogo', text: 'Planes, servicios y productos con precios reales.' },
    { icon: Search, title: 'Seguimiento', text: 'La familia busca su código y ve la etapa.' },
    { icon: Heart, title: 'Últimas mascotas', text: 'Homenaje con fotos autorizadas.' },
    { icon: ClipboardList, title: 'Formulario', text: 'El ingreso de la mascota dentro del sitio.' },
];

function TenantPicker({ tenants, selected, onPick }: {
    tenants: Picked[]; selected: Picked | null; onPick: (t: Picked) => void;
}) {
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState('');
    const box = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);

    const filtered = useMemo(() => {
        const s = q.trim().toLowerCase();
        return s ? tenants.filter(t => t.name?.toLowerCase().includes(s) || t.slug?.toLowerCase().includes(s)) : tenants;
    }, [tenants, q]);

    return (
        <div ref={box} className="relative w-full sm:w-80">
            <button type="button" onClick={() => setOpen(o => !o)}
                className="w-full flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-white/5 border border-white/10 hover:bg-white/10 text-left transition-all">
                <Building2 size={16} className="text-primary shrink-0" />
                <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold text-white truncate">{selected ? selected.name : 'Elegir crematorio'}</span>
                    {selected && <span className="block text-[11px] text-white/40 truncate">/{selected.slug} · {selected.plan}</span>}
                </span>
                <ChevronDown size={16} className={`text-white/40 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <div className="absolute right-0 z-30 mt-2 w-full sm:w-96 rounded-2xl border border-white/10 bg-[#0b1020] shadow-2xl p-2">
                    <div className="relative mb-2">
                        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/30" />
                        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar crematorio…"
                            className="w-full bg-black/30 border border-white/10 rounded-xl py-2 pl-9 pr-3 text-sm outline-none focus:border-primary/50" />
                    </div>
                    <div className="max-h-80 overflow-y-auto no-scrollbar space-y-0.5">
                        {filtered.length === 0 && <p className="text-white/40 text-sm text-center py-4">Sin resultados</p>}
                        {filtered.map(t => (
                            <button key={t.id} type="button" onClick={() => { onPick(t); setOpen(false); setQ(''); }}
                                className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-2 ${selected?.id === t.id ? 'bg-primary/15' : 'hover:bg-white/5'}`}>
                                <span className="min-w-0">
                                    <span className="block text-sm font-bold text-white truncate">{t.name}</span>
                                    <span className="block text-[11px] text-white/40">/{t.slug}</span>
                                </span>
                                <span className="text-[10px] font-black uppercase tracking-wider text-white/45 bg-white/5 px-2 py-0.5 rounded-full shrink-0">{t.plan}</span>
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

export default function AdminWidgetsPage() {
    const rawTenants = useAdminTenants();
    const tenants: Picked[] = useMemo(
        () => rawTenants.map(t => ({ id: t.id, name: t.name, slug: t.slug, plan: t.plan })),
        [rawTenants],
    );
    const [selected, setSelected] = useState<Picked | null>(null);

    return (
        <div className="space-y-6 max-w-7xl mx-auto animate-fade-in pb-20 px-3 sm:px-4 md:px-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-white/5">
                <div>
                    <div className="bg-primary/10 text-primary text-[10px] font-black uppercase tracking-[0.2em] px-2 py-0.5 rounded w-fit mb-2">
                        Integraciones
                    </div>
                    <h1 className="text-2xl sm:text-3xl md:text-4xl font-black text-white tracking-tight flex items-center gap-3">
                        <Code2 className="text-primary" size={30} /> Widgets Web
                    </h1>
                    <p className="text-white/40 text-sm font-medium mt-2">
                        Lo que el crematorio puede mostrar en su propio sitio, con su vista previa y el código para instalarlo.
                    </p>
                </div>
                <TenantPicker tenants={tenants} selected={selected} onPick={setSelected} />
            </div>

            {selected ? (
                <div className="glass-card rounded-[2rem] p-4 sm:p-7 border-white/5 min-w-0">
                    <WidgetKeysManager key={selected.id} tenantIdentifier={selected.slug} />
                </div>
            ) : (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        {DELIVERABLES.map(d => {
                            const Icon = d.icon;
                            return (
                                <div key={d.title} className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
                                    <Icon size={18} className="text-[#38BDF8] mb-2" />
                                    <p className="text-sm font-bold text-white">{d.title}</p>
                                    <p className="text-xs text-white/45 mt-0.5">{d.text}</p>
                                </div>
                            );
                        })}
                    </div>
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-white/40 mb-3">Elige un crematorio</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                            {tenants.map(t => (
                                <button key={t.id} type="button" onClick={() => setSelected(t)}
                                    className="text-left rounded-2xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.06] hover:border-primary/30 p-4 flex items-center gap-3 transition-all">
                                    <span className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0"><Building2 size={18} /></span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-sm font-bold text-white truncate">{t.name}</span>
                                        <span className="block text-[11px] text-white/40 truncate">/{t.slug}</span>
                                    </span>
                                    <span className="text-[10px] font-black uppercase tracking-wider text-white/45 bg-white/5 px-2 py-0.5 rounded-full">{t.plan}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
