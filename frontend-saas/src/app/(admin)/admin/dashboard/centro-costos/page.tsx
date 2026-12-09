"use client";

import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, FileText, History, Loader2, Pencil, Plus, Power, Trash2, WalletCards } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { fmtDate, todayIso } from '@/lib/admin/marketStudy';
import {
    DUE_META, EXPENSES_API, EXPENSES_KEY, clp, fileUrl, money, monthName, shiftMonth,
    type DueState, type Expense, type ExpensesMeta, type Summary,
} from '@/lib/admin/expenses';
import { ExpenseModal, HistoryModal, PaymentModal, useRefreshExpenses } from '@/components/admin/expenses/ExpenseModals';
import IncomeExpenseChart from '@/components/admin/expenses/IncomeExpenseChart';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

const cardCls = 'bg-white/5 border border-white/10 rounded-2xl';
const thCls = 'text-left text-[11px] font-bold uppercase tracking-wider text-white/40 px-4 py-3 whitespace-nowrap';
const tdCls = 'px-4 py-3 text-sm text-white/80 align-top';
const iconBtn = 'p-2 rounded-lg text-white/50 hover:bg-white/10 hover:text-white';
const payBtn = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-primary text-white hover:brightness-110 inline-flex items-center gap-1.5 whitespace-nowrap';

function Tile({ label, value, hint, tone = 'text-white', className = '' }: { label: string; value: string; hint?: React.ReactNode; tone?: string; className?: string }) {
    return (
        <div className={`${cardCls} p-4 sm:p-5 ${className}`}>
            <p className="text-xs text-white/50">{label}</p>
            <p className={`text-xl sm:text-2xl font-black mt-1 ${tone}`}>{value}</p>
            {hint && <p className="text-[11px] text-white/45 mt-1">{hint}</p>}
        </div>
    );
}

function DuePill({ state }: { state: DueState }) {
    return <span className={`inline-block px-2 py-0.5 rounded-full border text-[11px] font-bold whitespace-nowrap ${DUE_META[state].cls}`}>{DUE_META[state].label}</span>;
}

function previousHint(s: Summary): string {
    const prev = monthName(shiftMonth(s.month, -1));
    if (!s.previous_paid) return `Sin pagos en ${prev}`;
    // El mes en curso va a medias: un % contra el mes anterior completo engañaría.
    if (s.is_current || s.is_future) return `${prev}: ${clp(s.previous_paid)}`;
    const pct = Math.round(((s.paid - s.previous_paid) / s.previous_paid) * 100);
    return `${prev}: ${clp(s.previous_paid)} (${pct > 0 ? '+' : ''}${pct} %)`;
}

type ModalState = { kind: 'edit' | 'pay' | 'history' | 'delete' | 'toggle'; expense: Expense } | { kind: 'new' } | null;

export default function CostCenterPage() {
    const refresh = useRefreshExpenses();
    const { showToast } = useToast();
    const [month, setMonth] = useState(() => todayIso().slice(0, 7));
    const [showInactive, setShowInactive] = useState(false);
    const [modal, setModal] = useState<ModalState>(null);

    const { data: meta, error: metaError } = useQuery<ExpensesMeta>({ queryKey: [...EXPENSES_KEY, 'meta'], queryFn: () => apiRequest(`${EXPENSES_API}/meta`) });
    const { data: expenses, error: listError } = useQuery<Expense[]>({ queryKey: [...EXPENSES_KEY, 'list'], queryFn: () => apiRequest(EXPENSES_API) });
    const { data: s, error: summaryError, isPlaceholderData } = useQuery<Summary>({
        queryKey: [...EXPENSES_KEY, 'summary', month],
        queryFn: () => apiRequest(`${EXPENSES_API}/summary?month=${month}`),
        placeholderData: prev => prev,
    });

    const change = useMutation({
        mutationFn: ({ kind, expense: e }: { kind: 'delete' | 'toggle'; expense: Expense }) => kind === 'delete'
            ? apiRequest(`${EXPENSES_API}/${e.id}`, { method: 'DELETE' })
            : apiRequest(`${EXPENSES_API}/${e.id}`, {
                method: 'PUT',
                body: {
                    name: e.name, category: e.category, frequency: e.frequency, currency: e.currency, amount: e.amount,
                    start_date: e.start_date, next_payment_on: e.next_payment_on, notes: e.notes, is_active: !e.is_active,
                },
            }),
        onSuccess: (_d, v) => { refresh(); showToast(v.kind === 'delete' ? 'Gasto eliminado' : v.expense.is_active ? 'Gasto dado de baja' : 'Gasto reactivado', 'success'); },
        onError: (e: Error) => showToast(e.message, 'error'),
        onSettled: () => setModal(null),
    });

    const error = metaError || listError || summaryError;
    if (error && !(meta && expenses && s)) return <div className="p-8 text-red-300">{(error as Error).message}</div>;
    if (!meta || !expenses || !s) return <div className="p-8 flex justify-center"><Loader2 className="animate-spin text-primary" size={28} /></div>;

    const catLabel = (k: string) => meta.categories.find(c => c.key === k)?.label ?? k;
    const freqLabel = (k: string) => meta.frequencies.find(f => f.key === k)?.label ?? k;
    const byId = (id: number) => expenses.find(e => e.id === id);
    const inactive = expenses.filter(e => !e.is_active).length;
    const rows = expenses.filter(e => e.is_active || showInactive);
    const maxCat = Math.max(1, ...s.by_category.map(c => c.paid + c.pending));
    // El historial se abre con los datos frescos de la lista (cambia el próximo pago al registrar).
    const current = modal && 'expense' in modal ? byId(modal.expense.id) ?? modal.expense : null;

    return (
        <div className="p-4 sm:p-8 max-w-7xl mx-auto space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight flex items-center gap-3"><WalletCards className="text-primary" size={28} /> Centro de costos</h1>
                    <p className="text-white/50 mt-2 text-sm max-w-2xl">Lo que gasta Vinzer cada mes, qué falta pagar y cuánto queda después de los ingresos.</p>
                </div>
                <button type="button" onClick={() => setModal({ kind: 'new' })} className="px-4 py-2.5 rounded-xl text-sm font-bold bg-primary text-white hover:brightness-110 flex items-center gap-2"><Plus size={16} /> Agregar gasto</button>
            </div>

            <div className="flex items-center gap-1">
                <button type="button" className={iconBtn} aria-label="Mes anterior" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={18} /></button>
                <span className="min-w-40 text-center font-bold text-white first-letter:uppercase inline-block" aria-live="polite">{monthName(month)}</span>
                <button type="button" className={iconBtn} aria-label="Mes siguiente" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={18} /></button>
                {month !== todayIso().slice(0, 7) && <button type="button" onClick={() => setMonth(todayIso().slice(0, 7))} className="ml-2 text-xs font-bold text-primary hover:underline">Ir al mes actual</button>}
                {isPlaceholderData && <Loader2 size={15} className="animate-spin text-white/40 ml-2" />}
            </div>

            <div className={`space-y-6 ${isPlaceholderData ? 'opacity-60' : ''}`}>
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
                    <Tile label="Pagado en el mes" value={clp(s.paid)} hint={previousHint(s)} />
                    <Tile label="Por pagar" value={clp(s.pending)} hint={s.overdue ? `${clp(s.overdue)} vencido` : s.is_current || s.is_future ? 'Nada vencido' : 'Mes cerrado'} tone={s.overdue ? 'text-red-300' : undefined} />
                    <Tile label="Costo mensual promedio" value={clp(s.monthly_average)} hint="Gastos activos hoy; anual ÷ 12" />
                    <Tile label="Ingresos del mes" value={clp(s.income.total)} hint={`Suscripciones ${clp(s.income.subscriptions)} · créditos IA ${clp(s.income.ai_credits)}`} />
                    <Tile label="Resultado" className="col-span-2 lg:col-span-1" value={clp(s.result)} hint={s.pending ? `${clp(s.result - s.pending)} si pagas lo pendiente` : 'Ingresos − gastos pagados'} tone={s.result < 0 ? 'text-red-300' : 'text-emerald-300'} />
                </div>

                <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
                    <div className={`${cardCls} p-5`}>
                        <IncomeExpenseChart series={s.series} selected={s.month} onSelect={setMonth} />
                        <p className="mt-3 text-[11px] text-white/45">Ingresos: cobros confirmados y compras de créditos IA aprobadas, sin crematorios demo. No incluye memoriales vendidos a familias, que se cobran fuera del sistema.</p>
                    </div>
                    <div className={`${cardCls} p-5`}>
                        <h2 className="text-white font-bold">Por categoría</h2>
                        <p className="text-xs text-white/50 mt-1">Pagado más pendiente del mes</p>
                        {!s.by_category.length ? <p className="py-8 text-sm text-white/45">Sin gastos en este mes.</p> : (
                            <ul className="mt-4 space-y-3">
                                {s.by_category.map(c => (
                                    <li key={c.category}>
                                        <div className="flex justify-between gap-3 text-sm"><span className="text-white/80 truncate">{catLabel(c.category)}</span><span className="text-white font-bold tabular-nums">{clp(c.paid + c.pending)}</span></div>
                                        <div className="h-2 mt-1.5"><div className="h-full rounded-r bg-[#3987e5]" style={{ width: `${((c.paid + c.pending) / maxCat) * 100}%` }} /></div>
                                        {c.pending > 0 && <p className="text-[11px] text-white/45 mt-1">{clp(c.pending)} por pagar</p>}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>

                <div className="grid gap-4 lg:grid-cols-2 items-start">
                    <div className={`${cardCls} p-5`}>
                        <h2 className="text-white font-bold">Por pagar</h2>
                        {!s.pending_items.length ? <p className="py-6 text-sm text-white/45">No hay pagos pendientes en este mes.</p> : (
                            <ul className="mt-2 divide-y divide-white/5">
                                {s.pending_items.map(p => {
                                    const e = byId(p.expense_id);
                                    return (
                                        <li key={`${p.expense_id}-${p.due_on}`} className="py-3 flex flex-wrap items-center gap-3">
                                            <div className="flex-1 min-w-[140px]">
                                                <p className="text-sm font-bold text-white">{p.name}</p>
                                                <p className="text-xs text-white/50 mt-0.5">{fmtDate(p.due_on)} <span className="ml-1"><DuePill state={p.state} /></span></p>
                                            </div>
                                            <div className="text-right text-sm font-bold text-white tabular-nums">{clp(p.amount_clp)}{p.currency !== 'CLP' && <span className="block text-xs font-normal text-white/45">{money(p.amount, p.currency)}</span>}</div>
                                            {p.payable && e && <button type="button" className={payBtn} onClick={() => setModal({ kind: 'pay', expense: e })}><Check size={13} /> Pagado</button>}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                    <div className={`${cardCls} p-5`}>
                        <h2 className="text-white font-bold">Pagos del mes</h2>
                        {!s.payments.length ? <p className="py-6 text-sm text-white/45">No hay pagos registrados en este mes.</p> : (
                            <ul className="mt-2 divide-y divide-white/5">
                                {s.payments.map(p => (
                                    <li key={p.id} className="py-3 flex items-center gap-3">
                                        <div className="flex-1 min-w-0">
                                            <p className="text-sm font-bold text-white truncate">{p.expense_name}</p>
                                            <p className="text-xs text-white/50 mt-0.5">{fmtDate(p.paid_on)} · {catLabel(p.category)}</p>
                                        </div>
                                        <div className="text-right text-sm font-bold text-white tabular-nums">{clp(p.amount_clp)}{p.currency !== 'CLP' && <span className="block text-xs font-normal text-white/45">{money(p.amount, p.currency)}</span>}</div>
                                        {p.has_file
                                            ? <a href={fileUrl(p.id)} target="_blank" rel="noopener noreferrer" className={iconBtn} title={`Ver ${p.file_name}`} aria-label={`Ver boleta o factura de ${p.expense_name}`}><FileText size={16} /></a>
                                            : <span className="w-8" />}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>
            </div>

            <div className={`${cardCls} overflow-hidden`}>
                <div className="px-5 pt-5 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-white font-bold">Gastos registrados</h2>
                    {inactive > 0 && <label className="text-xs text-white/60 flex items-center gap-2"><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} /> Mostrar dados de baja ({inactive})</label>}
                </div>
                {!rows.length ? (
                    <p className="px-5 py-10 text-center text-sm text-white/45">Agrega tu primer gasto: servidor, dominio, OpenRouter, contador, arriendo…</p>
                ) : (
                    <div className="relative overflow-x-auto mt-3">
                        <table className="w-full min-w-[820px]">
                            <thead><tr className="border-b border-white/10">
                                <th className={thCls}>Gasto</th><th className={thCls}>Se paga</th><th className={`${thCls} text-right`}>Valor</th>
                                <th className={`${thCls} text-right`}>Promedio al mes</th><th className={thCls}>Próximo pago</th><th className={thCls}><span className="sr-only">Acciones</span></th>
                            </tr></thead>
                            <tbody>
                                {rows.map(e => (
                                    <tr key={e.id} className={`border-b border-white/5 last:border-0 ${e.is_active ? '' : 'opacity-60'}`}>
                                        <td className={`${tdCls} max-w-xs`}>
                                            <p className="font-bold text-white">{e.name}</p>
                                            <p className="text-xs text-white/50">{catLabel(e.category)} · desde {fmtDate(e.start_date)}</p>
                                            {e.notes && <p className="text-xs text-white/45 mt-1 line-clamp-2" title={e.notes}>{e.notes}</p>}
                                        </td>
                                        <td className={tdCls}>{freqLabel(e.frequency)}</td>
                                        <td className={`${tdCls} text-right tabular-nums whitespace-nowrap`}><span className="font-bold text-white">{money(e.amount, e.currency)}</span>{e.currency !== 'CLP' && <span className="block text-xs text-white/45">≈ {clp(e.amount_clp)}</span>}</td>
                                        <td className={`${tdCls} text-right tabular-nums`}>{e.monthly_clp ? clp(e.monthly_clp) : '—'}</td>
                                        <td className={`${tdCls} whitespace-nowrap`}>
                                            {!e.is_active ? 'Dado de baja' : !e.next_payment_on ? 'Pagado' : <>{fmtDate(e.next_payment_on)}{e.due_state && e.due_state !== 'scheduled' && <span className="block mt-1"><DuePill state={e.due_state} /></span>}</>}
                                        </td>
                                        <td className={tdCls}>
                                            <div className="flex items-center justify-end">
                                                {e.is_active && e.next_payment_on && <button type="button" className={`${payBtn} mr-1`} onClick={() => setModal({ kind: 'pay', expense: e })}>Registrar pago</button>}
                                                <button type="button" className={iconBtn} title={`Pagos (${e.payments_count})`} aria-label={`Pagos de ${e.name}`} onClick={() => setModal({ kind: 'history', expense: e })}><History size={16} /></button>
                                                <button type="button" className={iconBtn} title="Editar" aria-label={`Editar ${e.name}`} onClick={() => setModal({ kind: 'edit', expense: e })}><Pencil size={16} /></button>
                                                <button type="button" className={iconBtn} title={e.is_active ? 'Dar de baja' : 'Reactivar'} aria-label={`${e.is_active ? 'Dar de baja' : 'Reactivar'} ${e.name}`} onClick={() => setModal({ kind: 'toggle', expense: e })}><Power size={16} /></button>
                                                {e.payments_count === 0 && <button type="button" className={iconBtn} title="Eliminar" aria-label={`Eliminar ${e.name}`} onClick={() => setModal({ kind: 'delete', expense: e })}><Trash2 size={16} /></button>}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {modal?.kind === 'new' && <ExpenseModal meta={meta} onClose={() => setModal(null)} />}
            {modal?.kind === 'edit' && current && <ExpenseModal expense={current} meta={meta} onClose={() => setModal(null)} />}
            {modal?.kind === 'pay' && current && <PaymentModal expense={current} meta={meta} onClose={() => setModal(null)} />}
            {modal?.kind === 'history' && current && <HistoryModal expense={current} meta={meta} onClose={() => setModal(null)} />}
            {(modal?.kind === 'delete' || modal?.kind === 'toggle') && current && (
                <ConfirmModal isOpen onClose={() => setModal(null)} isLoading={change.isPending}
                    onConfirm={() => change.mutate({ kind: modal.kind as 'delete' | 'toggle', expense: current })}
                    variant={modal.kind === 'delete' ? 'danger' : 'warning'}
                    title={modal.kind === 'delete' ? `Eliminar ${current.name}` : `${current.is_active ? 'Dar de baja' : 'Reactivar'} ${current.name}`}
                    confirmText={modal.kind === 'delete' ? 'Eliminar' : current.is_active ? 'Dar de baja' : 'Reactivar'}
                    message={modal.kind === 'delete' ? 'No tiene pagos registrados. Se elimina definitivamente.'
                        : current.is_active ? 'Deja de aparecer como pendiente y de sumar al promedio. Sus pagos anteriores se conservan.'
                            : `Vuelve a contar desde su próximo pago (${fmtDate(current.next_payment_on)}). Si esa fecha ya pasó, edítala después.`} />
            )}
        </div>
    );
}
