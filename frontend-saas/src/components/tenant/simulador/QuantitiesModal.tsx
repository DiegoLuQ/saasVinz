"use client";

/**
 * Paso previo a la simulación: cuántos planes de cada tipo se simulan al mes. Vienen por
 * defecto del periodo elegido (mes anterior, promedio de 3 / 6 / 12 meses o mes en curso).
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Calculator, Loader2, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { WINDOWS, dec, toQty } from '@/lib/tenant/priceSimulator';
import { card, ghostBtn, inputCls, muted, primaryBtn, strong } from './ui';

export interface QtyRow { key: string; name: string; tag?: string; base: number; value: string; /** Pasan a otros planes (se descuentan). */ taken?: number; /** Llegan desde otros planes. */ gained?: number }
export interface MoveDraft { id: number; source: string; to: string; qty: string }
const MAX_MOVES = 10;

const net = (r: QtyRow) => Math.max(0, toQty(r.value) - (r.taken ?? 0)) + (r.gained ?? 0);

export default function QuantitiesModal({
    rows, months, period, loading, running, error, demand, onDemand, onMonths, onChange, onReset, onRun, onClose, moves, plans, onAddMove, onMove,
}: {
    rows: QtyRow[]; months: number; period: string | null; loading: boolean; running: boolean; error: string | null;
    demand: string; onDemand: (v: string) => void;
    onMonths: (m: number) => void; onChange: (key: string, v: string) => void; onReset: () => void;
    onRun: () => void; onClose: () => void;
    moves: MoveDraft[]; plans: { key: string; name: string }[]; onAddMove: () => void;
    /** Sin cambios (null) = quitar esa fila. */
    onMove: (id: number, patch: Partial<MoveDraft> | null) => void;
}) {
    const total = rows.reduce((s, r) => s + net(r), 0);
    const baseTotal = rows.reduce((s, r) => s + r.base, 0);
    return createPortal(
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/70 p-3 sm:p-4" onClick={running ? undefined : onClose}>
            <div role="dialog" aria-modal="true" aria-labelledby="qty-title" onClick={e => e.stopPropagation()}
                className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-900">
                <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-white/10">
                    <div>
                        <p id="qty-title" className={`text-lg font-black ${strong}`}>¿Cuántos planes simulamos al mes?</p>
                        <p className={`text-xs ${muted}`}>Partimos de tus ventas reales. Cambia las cantidades que quieras probar.</p>
                    </div>
                    <button onClick={onClose} disabled={running} aria-label="Cerrar" className={`rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-white/10 ${muted}`}><X size={18} /></button>
                </div>

                <div className="flex-1 space-y-4 overflow-y-auto p-5">
                    <div className="flex flex-wrap items-end gap-3">
                        <label className="min-w-[200px] flex-1">
                            <span className={`text-xs font-bold ${muted}`}>Cantidades según</span>
                            <select value={months} onChange={e => onMonths(Number(e.target.value))} className={`${inputCls} mt-1`}>
                                {WINDOWS.map(w => <option key={w.value} value={w.value}>{w.label}</option>)}
                            </select>
                        </label>
                        <button type="button" onClick={onReset} className={ghostBtn}><RotateCcw size={14} /> Restablecer</button>
                    </div>
                    {period && <p className={`text-xs ${muted}`}>Periodo: <strong className={strong}>{period}</strong></p>}

                    {loading ? <div className="flex justify-center py-10"><Loader2 className="animate-spin text-slate-400" /></div> : (
                        <div className={`${card} overflow-hidden`}>
                            <div className={`grid grid-cols-[1fr_64px_92px_56px] gap-2 border-b border-slate-200 px-3 py-2 text-[11px] font-bold uppercase dark:border-white/10 ${muted}`}>
                                <span>Plan</span><span className="text-right">Hoy</span><span className="text-right">Simular</span><span className="text-right">%</span>
                            </div>
                            {rows.map(r => (
                                <div key={r.key} className="grid grid-cols-[1fr_64px_92px_56px] items-center gap-2 border-b border-slate-100 px-3 py-2 text-sm last:border-0 dark:border-white/5">
                                    <span className={`min-w-0 break-words font-semibold ${strong}`}>{r.name}
                                        {r.tag && <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300">{r.tag}</span>}
                                        {(!!r.taken || !!r.gained) && <span className={`block text-xs font-normal ${muted}`}>{[r.taken && `${dec(r.taken)} pasan a otro plan`, r.gained && `llegan ${dec(r.gained)}`].filter(Boolean).join(', ')}: quedan {dec(net(r))}</span>}
                                    </span>
                                    <span className={`text-right tabular-nums ${muted}`}>{dec(r.base)}</span>
                                    <input inputMode="decimal" aria-label={`Cantidad al mes de ${r.name}`} value={r.value}
                                        onChange={e => onChange(r.key, e.target.value.replace(/[^\d.,]/g, '').slice(0, 7))}
                                        className={`${inputCls} !px-2 text-right tabular-nums`} />
                                    <span className={`text-right text-xs font-bold tabular-nums ${muted}`}>{total ? dec((100 * net(r)) / total) : 0} %</span>
                                </div>
                            ))}
                            <div className={`grid grid-cols-[1fr_64px_92px_56px] gap-2 bg-slate-50 px-3 py-2.5 text-sm font-black dark:bg-white/5 ${strong}`}>
                                <span>Total al mes</span><span className="text-right tabular-nums">{dec(baseTotal)}</span>
                                <span className="pr-2 text-right tabular-nums">{dec(total)}</span><span />
                            </div>
                        </div>
                    )}

                    {!loading && plans.length > 1 && (
                        <div>
                            <p className={`text-sm font-bold ${strong}`}>¿Algunas familias elegirían otro plan? (opcional)</p>
                            <p className={`text-xs ${muted}`}>Por ejemplo, 10 dejan el plan que subió y pasan a uno más barato. Pagan el precio del otro plan en el mismo peso.</p>
                            <div className="mt-2 space-y-2">
                                {moves.map(m => (
                                    <div key={m.id} className="grid grid-cols-[72px_1fr_auto] items-center gap-2 sm:grid-cols-[72px_1fr_auto_1fr_auto]">
                                        <input inputMode="decimal" aria-label="Cuántas familias cambian al mes" placeholder="10" value={m.qty}
                                            onChange={e => onMove(m.id, { qty: e.target.value.replace(/[^\d.,]/g, '').slice(0, 7) })} className={`${inputCls} !px-2 text-right`} />
                                        <select aria-label="Plan que dejan" value={m.source} onChange={e => onMove(m.id, { source: e.target.value })} className={inputCls}>
                                            <option value="">de este plan…</option>
                                            {plans.map(p => <option key={p.key} value={p.key}>de {p.name}</option>)}
                                        </select>
                                        <span className={`hidden text-xs font-bold sm:block ${muted}`}>pasan a</span>
                                        <select aria-label="Plan al que pasan" value={m.to} onChange={e => onMove(m.id, { to: e.target.value })} className={`${inputCls} col-start-2 sm:col-start-auto`}>
                                            <option value="">a este plan…</option>
                                            {plans.filter(p => p.key !== m.source).map(p => <option key={p.key} value={p.key}>a {p.name}</option>)}
                                        </select>
                                        <button type="button" onClick={() => onMove(m.id, null)} aria-label="Quitar cambio de plan" className={`p-2 hover:text-rose-600 ${muted}`}><Trash2 size={15} /></button>
                                    </div>
                                ))}
                                {moves.length < MAX_MOVES && <button type="button" onClick={onAddMove} className={ghostBtn}><Plus size={14} /> Agregar cambio de plan</button>}
                            </div>
                        </div>
                    )}

                    <label className="block">
                        <span className={`text-sm font-bold ${strong}`}>¿Cambiará la cantidad de órdenes? (opcional)</span>
                        <span className={`block text-xs ${muted}`}>Si subes precios podrías vender menos. Escribe −5 para probar perder un 5 % de las órdenes.</span>
                        <span className="mt-1.5 flex items-center gap-2">
                            <input inputMode="text" aria-label="Cambio en la cantidad de órdenes, en %" value={demand} placeholder="0"
                                onChange={e => onDemand(e.target.value.replace(/[^\d.,-]/g, '').slice(0, 6))} className={`${inputCls} !w-24 text-right`} />
                            <span className={`text-sm font-bold ${muted}`}>%</span>
                        </span>
                    </label>
                    {error && <p role="alert" className="text-sm font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
                </div>

                <div className="flex flex-col-reverse gap-2 border-t border-slate-200 px-5 py-4 dark:border-white/10 sm:flex-row sm:justify-end">
                    <button onClick={onClose} disabled={running} className={ghostBtn}>Volver a los precios</button>
                    <button onClick={onRun} disabled={running || loading || total <= 0} className={primaryBtn}>
                        {running ? <Loader2 size={16} className="animate-spin" /> : <Calculator size={16} />} Hacer simulación
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}
