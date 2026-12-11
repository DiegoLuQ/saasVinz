"use client";

/**
 * Modal «paso a paso» de WhatsApp automático (genérico). Cada guía arma sus pasos con datos
 * reales (`state` ok / todo / bad); los que no se pueden comprobar llevan `manual: true` y se
 * marcan con un check. Lo marcado a mano y «Configuración lista» quedan en este navegador
 * (localStorage `vz_<storeId>`). Guías: General (Configuración → WhatsApp automático), Moon,
 * Chip dedicado y Alertas a grupos (ficha del crematorio → WhatsApp).
 */
import React, { useState } from 'react';
import { CheckCircle2, Circle, Copy, ListChecks, Loader2, RefreshCw, X, XCircle } from 'lucide-react';

export type GuideState = 'ok' | 'todo' | 'bad';
export type GuideStep = {
    id: string;
    title: string;
    /** Ignorado en los pasos manuales (los decide el check) */
    state?: GuideState;
    manual?: boolean;
    body: React.ReactNode;
};

const storeKey = (id: string) => `vz_${id}`;

function load(id: string): { manual: Record<string, boolean>; confirmedAt: string | null } {
    if (typeof window === 'undefined') return { manual: {}, confirmedAt: null };
    try {
        const raw = JSON.parse(localStorage.getItem(storeKey(id)) || '{}');
        return { manual: raw.manual || {}, confirmedAt: raw.confirmedAt || null };
    } catch {
        return { manual: {}, confirmedAt: null };
    }
}

/** ¿La guía ya se marcó como lista en este navegador? */
export function guideConfirmedAt(id: string): string | null {
    return load(id).confirmedAt;
}

export function CopyValue({ label, value }: { label: string; value: string | null | undefined }) {
    const [done, setDone] = useState(false);
    if (!value) return null;
    return (
        <div className="flex items-center gap-2 text-xs">
            <span className="text-white/40 w-28 shrink-0">{label}</span>
            <span className="font-mono text-white/90 break-all">{value}</span>
            <button type="button" onClick={() => { navigator.clipboard?.writeText(value).catch(() => undefined); setDone(true); setTimeout(() => setDone(false), 1500); }}
                className="text-white/50 hover:text-white flex items-center gap-1 shrink-0">
                <Copy size={11} /> {done ? 'Copiado' : 'Copiar'}
            </button>
        </div>
    );
}

/** Botón que abre una guía; muestra «… lista ✓» cuando se marcó como lista. */
export function GuideButton({ confirmed, onClick, label = 'Guía paso a paso' }: { confirmed: boolean; onClick: () => void; label?: string }) {
    return (
        <button type="button" onClick={onClick}
            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 flex items-center gap-1.5 shrink-0">
            <ListChecks size={12} /> {confirmed ? 'Configuración lista ✓' : label}
        </button>
    );
}

export default function SetupGuide({ storeId, title, subtitle, steps, refreshing, onRefresh, onClose, onConfirmed }: {
    storeId: string;
    title: string;
    subtitle?: string;
    steps: GuideStep[];
    refreshing?: boolean;
    onRefresh?: () => void;
    onClose: () => void;
    onConfirmed?: () => void;
}) {
    const [manual, setManual] = useState<Record<string, boolean>>(() => load(storeId).manual);
    const [confirmedAt, setConfirmedAt] = useState<string | null>(() => load(storeId).confirmedAt);
    const save = (m: Record<string, boolean>, c: string | null) => {
        setManual(m); setConfirmedAt(c);
        try { localStorage.setItem(storeKey(storeId), JSON.stringify({ manual: m, confirmedAt: c })); } catch { /* sin almacenamiento */ }
    };

    const resolved = steps.map(s => ({ ...s, state: (s.manual ? (manual[s.id] ? 'ok' : 'todo') : (s.state || 'todo')) as GuideState }));
    const done = resolved.filter(s => s.state === 'ok').length;
    const allOk = done === resolved.length;

    return (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
            <div className="bg-[#0d1b30] border border-white/10 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
                <div className="px-6 py-4 border-b border-white/10 flex items-start justify-between gap-3">
                    <div>
                        <h3 className="font-bold">{title}</h3>
                        <p className="text-xs text-white/40 mt-0.5">{subtitle ? `${subtitle} · ` : ''}{done} de {resolved.length} listos</p>
                    </div>
                    <div className="flex items-center gap-2">
                        {onRefresh && (
                            <button type="button" onClick={onRefresh} disabled={refreshing}
                                className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 flex items-center gap-1.5 disabled:opacity-40">
                                {refreshing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Comprobar de nuevo
                            </button>
                        )}
                        <button type="button" onClick={onClose} className="text-white/50 hover:text-white"><X size={18} /></button>
                    </div>
                </div>
                <div className="h-1 bg-white/5"><div className="h-1 bg-emerald-500 transition-all" style={{ width: `${(done / resolved.length) * 100}%` }} /></div>

                <ol className="overflow-y-auto px-6 py-4 space-y-3">
                    {resolved.map((s, i) => (
                        <li key={s.id} className={`rounded-xl border px-4 py-3 ${s.state === 'ok' ? 'border-emerald-500/20 bg-emerald-500/5' : s.state === 'bad' ? 'border-rose-500/30 bg-rose-500/5' : 'border-white/10'}`}>
                            <div className="flex items-start gap-3">
                                {s.state === 'ok' ? <CheckCircle2 size={18} className="text-emerald-400 shrink-0 mt-0.5" />
                                    : s.state === 'bad' ? <XCircle size={18} className="text-rose-400 shrink-0 mt-0.5" />
                                        : <Circle size={18} className="text-white/30 shrink-0 mt-0.5" />}
                                <div className="flex-1 min-w-0">
                                    <p className="text-sm font-bold">{i + 1}. {s.title}</p>
                                    <div className="text-xs text-white/60 mt-1 leading-relaxed">{s.body}</div>
                                    {s.manual && (
                                        <label className="mt-2 flex items-center gap-2 text-xs cursor-pointer w-fit">
                                            <input type="checkbox" className="w-4 h-4 accent-emerald-500" checked={!!manual[s.id]}
                                                onChange={e => save({ ...manual, [s.id]: e.target.checked }, e.target.checked ? confirmedAt : null)} />
                                            Listo, ya está hecho
                                        </label>
                                    )}
                                </div>
                            </div>
                        </li>
                    ))}
                </ol>

                <div className="px-6 py-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                    <p className={`text-xs ${allOk ? 'text-emerald-300' : 'text-white/40'}`}>
                        {confirmedAt && allOk ? `Configuración marcada como lista el ${new Date(confirmedAt).toLocaleString('es-CL')}.`
                            : allOk ? 'Todos los pasos están listos.' : 'Completa los pasos pendientes; los automáticos se comprueban solos.'}
                    </p>
                    <button type="button" disabled={!allOk}
                        onClick={() => { save(manual, new Date().toISOString()); onConfirmed?.(); onClose(); }}
                        className="px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-black disabled:opacity-40">
                        <CheckCircle2 size={14} /> Configuración lista
                    </button>
                </div>
            </div>
        </div>
    );
}
