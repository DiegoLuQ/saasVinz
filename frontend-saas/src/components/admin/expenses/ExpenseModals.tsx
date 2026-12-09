"use client";

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Loader2, Paperclip, Pencil, Plus, Trash2, X } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { fmtDate, todayIso } from '@/lib/admin/marketStudy';
import {
    EXPENSES_API, EXPENSES_KEY, addMonths, clp, fileUrl, money,
    type Currency, type Expense, type ExpenseFields, type ExpensesMeta, type Payment,
} from '@/lib/admin/expenses';
import { MENU_BADGES_KEY } from '@/hooks/useAdminMenuBadges';
import { inputCls } from '@/components/admin/market/CrematoryForm';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

const primaryBtn = 'px-4 py-2.5 rounded-xl text-sm font-bold bg-primary text-white hover:brightness-110 disabled:opacity-40 flex items-center gap-2';
const ghostBtn = 'px-4 py-2.5 rounded-xl text-sm font-bold text-white/70 hover:bg-white/10';
const iconBtn = 'p-2 rounded-lg text-white/50 hover:bg-white/10 hover:text-white';

/** Tras cualquier cambio: lista, resumen, historial y contador del menú. */
export function useRefreshExpenses() {
    const qc = useQueryClient();
    return () => {
        qc.invalidateQueries({ queryKey: EXPENSES_KEY });
        qc.invalidateQueries({ queryKey: MENU_BADGES_KEY });
    };
}

function Shell({ title, onClose, children, footer, wide }: {
    title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean;
}) {
    return (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start sm:items-center justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label={title}>
            <div className={`w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} bg-[#0b1220] border border-white/10 rounded-2xl shadow-2xl my-8`}>
                <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-white/10">
                    <h2 className="text-lg font-bold text-white truncate">{title}</h2>
                    <button type="button" onClick={onClose} aria-label="Cerrar" className={iconBtn}><X size={18} /></button>
                </div>
                <div className="px-6 py-5 max-h-[70vh] overflow-y-auto">{children}</div>
                {footer && <div className="flex justify-end gap-2 px-6 py-4 border-t border-white/10">{footer}</div>}
            </div>
        </div>
    );
}

function Field({ label, hint, className = '', children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
    return (
        <label className={`block ${className}`}>
            <span className="block text-[11px] font-bold uppercase tracking-wider text-white/45 mb-1.5">{label}</span>
            {children}
            {hint && <span className="block text-[11px] text-white/40 mt-1">{hint}</span>}
        </label>
    );
}

const validAmount = (v: string, currency: Currency) => Number(v) > 0 && (currency === 'USD' || Number.isInteger(Number(v)));

/** Crear o editar un gasto. */
export function ExpenseModal({ expense, meta, onClose }: { expense?: Expense; meta: ExpensesMeta; onClose: () => void }) {
    const refresh = useRefreshExpenses();
    const { showToast } = useToast();
    const [form, setForm] = useState<Omit<ExpenseFields, 'amount'>>(() => expense ? {
        name: expense.name, category: expense.category, frequency: expense.frequency, currency: expense.currency,
        start_date: expense.start_date, next_payment_on: expense.next_payment_on, notes: expense.notes, is_active: expense.is_active,
    } : {
        name: '', category: 'software', frequency: 'monthly', currency: 'CLP',
        start_date: todayIso(), next_payment_on: addMonths(todayIso(), 1), notes: null, is_active: true,
    });
    const [amount, setAmount] = useState(expense ? String(expense.amount) : '');
    // Al crear, el próximo pago se propone desde el inicio + un período, hasta que se edite a mano.
    const [nextTouched, setNextTouched] = useState(Boolean(expense));
    const set = (patch: Partial<ExpenseFields>) => setForm(prev => {
        const next = { ...prev, ...patch };
        if (!nextTouched && next.start_date && ('start_date' in patch || 'frequency' in patch)) {
            next.next_payment_on = addMonths(next.start_date, meta.frequencies.find(f => f.key === next.frequency)?.months ?? 0);
        }
        return next;
    });

    const oneTimePaid = form.frequency === 'one_time' && Boolean(expense?.payments_count) && !form.next_payment_on;
    const valid = form.name.trim().length >= 2 && validAmount(amount, form.currency) && form.start_date && (form.next_payment_on || oneTimePaid);
    const save = useMutation({
        mutationFn: () => apiRequest(expense ? `${EXPENSES_API}/${expense.id}` : EXPENSES_API, {
            method: expense ? 'PUT' : 'POST', body: { ...form, amount: Number(amount) },
        }),
        onSuccess: () => { refresh(); showToast(expense ? 'Gasto actualizado' : 'Gasto agregado', 'success'); onClose(); },
        onError: (e: Error) => showToast(e.message, 'error'),
    });

    return (
        <Shell title={expense ? 'Editar gasto' : 'Nuevo gasto'} onClose={onClose} footer={<>
            <button type="button" onClick={onClose} className={ghostBtn}>Cancelar</button>
            <button type="button" disabled={!valid || save.isPending} onClick={() => save.mutate()} className={primaryBtn}>
                {save.isPending && <Loader2 size={15} className="animate-spin" />} Guardar
            </button>
        </>}>
            <div className="grid grid-cols-2 gap-4">
                <Field label="Nombre" className="col-span-2">
                    <input className={inputCls} value={form.name} maxLength={120} autoFocus placeholder="Ej: OpenRouter" onChange={e => set({ name: e.target.value })} />
                </Field>
                <Field label="Categoría">
                    <select className={inputCls} value={form.category} onChange={e => set({ category: e.target.value })}>
                        {meta.categories.map(c => <option key={c.key} value={c.key} className="bg-[#0b1220]">{c.label}</option>)}
                    </select>
                </Field>
                <Field label="Se paga">
                    <select className={inputCls} value={form.frequency} onChange={e => set({ frequency: e.target.value })}>
                        {meta.frequencies.map(f => <option key={f.key} value={f.key} className="bg-[#0b1220]">{f.label}</option>)}
                    </select>
                </Field>
                <Field label="Moneda">
                    <select className={inputCls} value={form.currency} onChange={e => set({ currency: e.target.value as Currency })}>
                        <option value="CLP" className="bg-[#0b1220]">CLP (pesos)</option>
                        <option value="USD" className="bg-[#0b1220]">USD (dólares)</option>
                    </select>
                </Field>
                <Field label="Valor" hint={form.currency === 'USD' && Number(amount) > 0 ? `≈ ${clp(Number(amount) * meta.usd_clp_rate)} (dólar a ${clp(meta.usd_clp_rate)})` : undefined}>
                    <input type="number" min={0} step={form.currency === 'USD' ? '0.01' : '1'} className={inputCls} value={amount} onChange={e => setAmount(e.target.value)} />
                </Field>
                <Field label="Fecha de inicio">
                    <input type="date" className={inputCls} value={form.start_date} onChange={e => set({ start_date: e.target.value })} />
                </Field>
                <Field label="Próximo pago" hint={oneTimePaid ? 'Ya está pagado' : undefined}>
                    <input type="date" className={inputCls} value={form.next_payment_on ?? ''} min={form.start_date}
                        onChange={e => { setNextTouched(true); set({ next_payment_on: e.target.value || null }); }} />
                </Field>
                <Field label="Observación" className="col-span-2">
                    <textarea className={inputCls} rows={3} maxLength={1000} value={form.notes ?? ''} placeholder="Ej: IA para imágenes y textos" onChange={e => set({ notes: e.target.value || null })} />
                </Field>
            </div>
            {expense && expense.payments_count > 0 && <p className="mt-4 text-xs text-white/45">Los pagos ya registrados no cambian.</p>}
        </Shell>
    );
}

/** Registrar un pago (del próximo vencimiento, o anterior / extra) o corregir uno. */
export function PaymentModal({ expense, payment, meta, onClose }: { expense: Expense; payment?: Payment; meta: ExpensesMeta; onClose: () => void }) {
    const refresh = useRefreshExpenses();
    const { showToast } = useToast();
    const canCover = !payment && expense.is_active && Boolean(expense.next_payment_on);
    const [covers, setCovers] = useState(canCover);
    const [paidOn, setPaidOn] = useState(payment?.paid_on ?? todayIso());
    const [amount, setAmount] = useState(String(payment?.amount ?? expense.amount));
    const [rate, setRate] = useState(String(payment?.exchange_rate ?? meta.usd_clp_rate));
    const [notes, setNotes] = useState(payment?.notes ?? '');
    const [file, setFile] = useState<File | null>(null);
    const [removeFile, setRemoveFile] = useState(false);
    const currency = payment?.currency ?? expense.currency;
    const total = Number(amount) * (currency === 'USD' ? Number(rate) : 1);
    const valid = validAmount(amount, currency) && (currency === 'CLP' || Number(rate) > 0) && paidOn && paidOn <= todayIso();

    const save = useMutation({
        mutationFn: () => {
            const body = new FormData();
            body.append('paid_on', paidOn);
            body.append('amount', amount);
            if (currency === 'USD') body.append('exchange_rate', rate);
            if (covers && expense.next_payment_on) body.append('due_on', expense.next_payment_on);
            if (notes.trim()) body.append('notes', notes.trim());
            if (file) body.append('file', file);
            if (removeFile) body.append('remove_file', 'true');
            return apiRequest(payment ? `${EXPENSES_API}/payments/${payment.id}` : `${EXPENSES_API}/${expense.id}/payments`, { method: payment ? 'PUT' : 'POST', body });
        },
        onSuccess: () => { refresh(); showToast(payment ? 'Pago corregido' : 'Pago registrado', 'success'); onClose(); },
        onError: (e: Error) => showToast(e.message, 'error'),
    });
    const pickFile = (f: File | undefined) => {
        if (!f) return;
        if (f.size > 10 * 1024 * 1024) { showToast('El archivo supera 10 MB', 'error'); return; }
        setFile(f);
        setRemoveFile(false);
    };
    const currentFile = payment?.has_file && !removeFile ? payment.file_name : null;

    return (
        <Shell title={`${payment ? 'Corregir pago' : 'Registrar pago'} · ${expense.name}`} onClose={onClose} footer={<>
            <button type="button" onClick={onClose} className={ghostBtn}>Cancelar</button>
            <button type="button" disabled={!valid || save.isPending} onClick={() => save.mutate()} className={primaryBtn}>
                {save.isPending && <Loader2 size={15} className="animate-spin" />} {payment ? 'Guardar' : 'Registrar pago'}
            </button>
        </>}>
            <div className="grid grid-cols-2 gap-4">
                {canCover && (
                    <fieldset className="col-span-2 space-y-2 text-sm text-white/80">
                        <legend className="sr-only">Qué pago es</legend>
                        <label className="flex items-center gap-2"><input type="radio" name="covers" checked={covers} onChange={() => setCovers(true)} /> Vencimiento del {fmtDate(expense.next_payment_on)}</label>
                        <label className="flex items-center gap-2"><input type="radio" name="covers" checked={!covers} onChange={() => setCovers(false)} /> Pago anterior o extra (no mueve el próximo pago)</label>
                    </fieldset>
                )}
                <Field label={`Monto pagado (${currency})`}>
                    <input type="number" min={0} step={currency === 'USD' ? '0.01' : '1'} className={inputCls} value={amount} onChange={e => setAmount(e.target.value)} />
                </Field>
                <Field label="Fecha del pago">
                    <input type="date" max={todayIso()} className={inputCls} value={paidOn} onChange={e => setPaidOn(e.target.value)} />
                </Field>
                {currency === 'USD' && (
                    <Field label="Dólar usado (CLP)" className="col-span-2" hint={total > 0 ? `Total: ${clp(total)}. Usa el valor que te cobró el banco.` : undefined}>
                        <input type="number" min={0} step="0.01" className={inputCls} value={rate} onChange={e => setRate(e.target.value)} />
                    </Field>
                )}
                <div className="col-span-2">
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-white/45 mb-1.5">Boleta o factura (opcional)</span>
                    <div className="flex items-center gap-2">
                        <label className="flex-1 min-w-0 flex items-center gap-2 px-3 py-2 rounded-xl border border-dashed border-white/20 text-sm text-white/70 hover:border-primary/60 cursor-pointer focus-within:border-primary">
                            <Paperclip size={15} className="shrink-0" />
                            <span className="truncate">{file?.name ?? currentFile ?? 'PDF, JPG, PNG o WebP · máx. 10 MB'}</span>
                            <input type="file" className="sr-only" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={e => { pickFile(e.target.files?.[0]); e.target.value = ''; }} />
                        </label>
                        {(file || currentFile) && (
                            <button type="button" className={iconBtn} aria-label="Quitar archivo" title="Quitar archivo" onClick={() => file ? setFile(null) : setRemoveFile(true)}><X size={16} /></button>
                        )}
                    </div>
                </div>
                <Field label="Nota" className="col-span-2">
                    <input className={inputCls} value={notes} maxLength={1000} placeholder="Ej: N° de factura, tarjeta usada" onChange={e => setNotes(e.target.value)} />
                </Field>
            </div>
        </Shell>
    );
}

/** Pagos de un gasto: ver boleta, corregir, eliminar. */
export function HistoryModal({ expense, meta, onClose }: { expense: Expense; meta: ExpensesMeta; onClose: () => void }) {
    const refresh = useRefreshExpenses();
    const { showToast } = useToast();
    const [editing, setEditing] = useState<Payment | 'new' | null>(null);
    const [confirmId, setConfirmId] = useState<number | null>(null);
    const { data, isLoading, error } = useQuery<Payment[]>({
        queryKey: [...EXPENSES_KEY, 'payments', expense.id],
        queryFn: () => apiRequest(`${EXPENSES_API}/${expense.id}/payments`),
    });
    const remove = useMutation({
        mutationFn: (id: number) => apiRequest(`${EXPENSES_API}/payments/${id}`, { method: 'DELETE' }),
        onSuccess: () => { refresh(); showToast('Pago eliminado', 'success'); },
        onError: (e: Error) => showToast(e.message, 'error'),
        onSettled: () => setConfirmId(null),
    });

    if (editing) return <PaymentModal expense={expense} payment={editing === 'new' ? undefined : editing} meta={meta} onClose={() => setEditing(null)} />;
    return (
        <Shell title={`Pagos · ${expense.name}`} onClose={onClose} wide
            footer={<button type="button" onClick={() => setEditing('new')} className={primaryBtn}><Plus size={15} /> Registrar pago</button>}>
            {isLoading ? <div className="py-8 flex justify-center"><Loader2 className="animate-spin text-primary" /></div>
                : error ? <p className="text-sm text-red-300">{(error as Error).message}</p>
                    : !data?.length ? <p className="py-8 text-center text-sm text-white/45">Aún no hay pagos registrados.</p>
                        : (
                            <ul className="divide-y divide-white/5">
                                {data.map(p => (
                                    <li key={p.id} className="py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                                        <div className="flex-1 min-w-[180px]">
                                            <p className="text-sm font-bold text-white">{fmtDate(p.paid_on)}</p>
                                            <p className="text-xs text-white/45">{p.due_on ? `Vencimiento ${fmtDate(p.due_on)}` : 'Pago anterior o extra'}{p.notes ? ` · ${p.notes}` : ''}</p>
                                        </div>
                                        <div className="text-right">
                                            <p className="text-sm font-bold text-white tabular-nums">{clp(p.amount_clp)}</p>
                                            {p.exchange_rate && <p className="text-xs text-white/45">{money(p.amount, p.currency)} × {clp(p.exchange_rate)}</p>}
                                        </div>
                                        {confirmId === p.id ? (
                                            <div className="flex items-center gap-1">
                                                <button type="button" onClick={() => setConfirmId(null)} className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-white/70 hover:bg-white/10">Cancelar</button>
                                                <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(p.id)} className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-red-500 text-white disabled:opacity-50">Eliminar pago</button>
                                            </div>
                                        ) : (
                                            <div className="flex items-center">
                                                {p.has_file && <a href={fileUrl(p.id)} target="_blank" rel="noopener noreferrer" className={iconBtn} title={`Ver ${p.file_name}`} aria-label="Ver boleta o factura"><FileText size={16} /></a>}
                                                <button type="button" className={iconBtn} title="Corregir" aria-label="Corregir pago" onClick={() => setEditing(p)}><Pencil size={16} /></button>
                                                <button type="button" className={iconBtn} title="Eliminar" aria-label="Eliminar pago" onClick={() => setConfirmId(p.id)}><Trash2 size={16} /></button>
                                            </div>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
        </Shell>
    );
}
