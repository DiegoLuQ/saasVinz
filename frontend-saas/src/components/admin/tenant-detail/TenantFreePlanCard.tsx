"use client";

/**
 * Ficha del crematorio → Facturación: plan gratis por años o para siempre (fundador, socio, cortesía).
 * sys_tenants.billing_exempt; conserva topes y créditos del plan, no se cobra ni se bloquea.
 */
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gift } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import ConfirmationModal from '@/components/admin/ConfirmationModal';

interface Info {
    active: boolean;
    labels: { key: string; name: string }[];
    max_years: number;
    exempt: { label: string; label_name: string; until: string | null; note: string | null; by: string; at: string } | null;
    plan_id: number | null;
    plan: string | null;
}
interface Plan { id: number; name: string; price: number }

const date = (iso: string) => new Date(iso).toLocaleDateString('es-CL', { timeZone: 'America/Santiago' });
const input = 'w-full bg-[#0f2642] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-primary';

export default function TenantFreePlanCard({ slug, name, plans, onChanged }: { slug: string; name?: string; plans: Plan[]; onChanged: () => void }) {
    const url = `/api/internal/creator/tenants/${slug}/billing-exempt`;
    const key = ['creator-tenant-billing-exempt', slug];
    const { showToast } = useToast();
    const qc = useQueryClient();
    const { data, isError } = useQuery<Info>({ queryKey: key, queryFn: () => apiRequest(url), enabled: !!slug });
    const [open, setOpen] = useState(false);
    const [ask, setAsk] = useState<'grant' | 'revoke' | null>(null);
    const [form, setForm] = useState({ label: 'fundador', years: '', plan: '', amount: '', note: '' });
    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

    const paid = plans.filter((p) => p.price > 0);
    const planId = form.plan || (paid.some((p) => p.id === data?.plan_id) ? String(data?.plan_id) : '');
    const planName = paid.find((p) => String(p.id) === planId)?.name;
    const time = form.years ? `por ${form.years} año${form.years === '1' ? '' : 's'}` : 'para siempre';
    const amount = Number(form.amount) || 0;

    const save = useMutation({
        mutationFn: (grant: boolean) => apiRequest(url, grant ? {
            method: 'PUT',
            body: { label: form.label, years: form.years ? Number(form.years) : null, plan_id: Number(planId), amount, note: form.note || null },
        } : { method: 'DELETE' }) as Promise<Info>,
        onSuccess: (r) => {
            qc.setQueryData(key, r);
            showToast(r.active ? 'Plan gratis activado' : 'Se quitó el plan gratis', 'success');
            setAsk(null);
            setOpen(false);
            onChanged();
        },
        onError: (e) => showToast((e as Error).message || 'No se pudo guardar', 'error'),
    });

    const ex = data?.exempt;
    return (
        <div className={`rounded-2xl border px-5 py-4 space-y-4 ${data?.active ? 'border-emerald-500/40 bg-emerald-500/[0.08]' : 'border-white/10 bg-white/5'}`}>
            <div className="flex flex-wrap items-center gap-4">
                <Gift size={20} className={`shrink-0 ${data?.active ? 'text-emerald-400' : 'text-white/40'}`} />
                <div className="flex-1 min-w-[220px]">
                    <p className="text-sm font-bold text-white">Plan gratis (fundador o socio)</p>
                    <p className="text-xs text-white/70 mt-0.5">
                        {isError ? 'No se pudo cargar. Recarga la página.'
                            : ex && data?.active ? `${ex.label_name}: plan ${data.plan} gratis ${ex.until ? `hasta el ${date(ex.until)}` : 'para siempre'}. Lo dio ${ex.by} el ${date(ex.at)}.${ex.note ? ` Nota: ${ex.note}` : ''}`
                                : ex?.until ? `Terminó el ${date(ex.until)}: ahora paga normal.`
                                    : 'No se cobra ni se bloquea. Conserva los límites y créditos de su plan.'}
                    </p>
                </div>
                {ex && <button type="button" onClick={() => setAsk('revoke')} className="px-4 py-2 rounded-xl border border-white/15 text-sm font-bold text-white hover:bg-white/10">Quitar</button>}
                <button type="button" disabled={!data} onClick={() => setOpen((o) => !o)} className="px-4 py-2 rounded-xl bg-primary text-sm font-bold text-white disabled:opacity-50">{open ? 'Cerrar' : ex ? 'Cambiar' : 'Dar plan gratis'}</button>
            </div>

            {open && data && (
                <div className="grid sm:grid-cols-2 gap-3 border-t border-white/10 pt-4 text-xs font-semibold text-white/80">
                    <label className="space-y-1">Tipo
                        <select value={form.label} onChange={set('label')} className={input}>{data.labels.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}</select>
                    </label>
                    <label className="space-y-1">Tiempo
                        <select value={form.years} onChange={set('years')} className={input}>
                            <option value="">Para siempre</option>
                            {Array.from({ length: data.max_years }, (_, i) => <option key={i} value={i + 1}>{i + 1} {i ? 'años' : 'año'}</option>)}
                        </select>
                    </label>
                    <label className="space-y-1">Plan
                        <select value={planId} onChange={set('plan')} className={input}>
                            <option value="" disabled>Elige un plan</option>
                            {paid.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                    </label>
                    <label className="space-y-1">Pagó por esto (CLP, opcional)
                        <input inputMode="numeric" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value.replace(/\D/g, '').slice(0, 9) }))} placeholder="0" className={input} />
                    </label>
                    <label className="space-y-1 sm:col-span-2">Nota interna (opcional)
                        <input value={form.note} maxLength={300} onChange={set('note')} className={input} />
                    </label>
                    <button type="button" disabled={!planId} onClick={() => setAsk('grant')} className="sm:col-span-2 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-bold text-white disabled:opacity-50">Activar plan gratis</button>
                </div>
            )}

            <ConfirmationModal
                isOpen={ask !== null}
                onClose={() => !save.isPending && setAsk(null)}
                onConfirm={() => save.mutate(ask === 'grant')}
                loading={save.isPending}
                type={ask === 'grant' ? 'info' : 'warning'}
                title={ask === 'grant' ? `¿Dar ${planName} gratis ${time}?` : '¿Quitar el plan gratis?'}
                confirmText={ask === 'grant' ? 'Activar' : 'Quitar'}
                message={ask === 'grant'
                    ? <p>{name || slug} tendrá el plan {planName} sin costo {time}. Si tiene pago automático, se cancela.{amount > 0 ? ` Se registra un pago de $${amount.toLocaleString('es-CL')}.` : ''}</p>
                    : <p>{name || slug} conserva su plan, pero vuelve a pagar. Vence en la fecha que tenía antes; si ya pasó, hoy, con sus días de gracia.</p>}
            />
        </div>
    );
}
