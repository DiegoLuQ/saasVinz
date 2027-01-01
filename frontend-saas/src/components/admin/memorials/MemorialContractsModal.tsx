'use client';

/** Admin → Memoriales → «Fundadores y renovaciones» (backend services/memorial_contracts_admin.py). */
import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatPrice } from '@/lib/memorialPlans';

interface Total { count: number; amount: number }
interface Overview {
    campaign: { enabled: boolean; limit: number; used: number; held: number; remaining: number; available: boolean };
    founders: { id: number | null; pet_name: string; plan: string; price: number | null; used_at: string }[];
    pending: { id: number; pet_name: string; pets: number; customer_name: string | null; plan: string; valid_until: string; grace_until: string | null; renewal_price: number | null; state: 'soon' | 'grace' | 'limited' }[];
    renewals: { total: Total; month: Total; recent: { id: string; pet_name: string; plan: string; amount: number; paid_at: string; manual: boolean; valid_until: string | null }[] };
    sales: { total: Total; month: Total };
}

const STATE: Record<string, [string, string]> = {
    soon: ['Por vencer', 'bg-sky-500/15 text-sky-300'],
    grace: ['En gracia', 'bg-amber-500/15 text-amber-300'],
    limited: ['Conservación limitada', 'bg-rose-500/15 text-rose-300'],
};
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('es-CL') : '—');
const URL = '/api/internal/creator/memorials/contracts';

function Tile({ label, value, hint }: { label: string; value: string; hint: string }) {
    return (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <p className="text-xs font-semibold text-white/60">{label}</p>
            <p className="mt-1 text-2xl font-black tabular-nums">{value}</p>
            <p className="mt-0.5 text-xs text-white/50">{hint}</p>
        </div>
    );
}

export default function MemorialContractsModal({ onClose }: { onClose: () => void }) {
    const [data, setData] = useState<Overview | null>(null);
    const [tab, setTab] = useState<'pending' | 'renewals' | 'founders'>('pending');
    const [limit, setLimit] = useState('');
    const [enabled, setEnabled] = useState(true);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

    useEffect(() => {
        apiRequest(URL)
            .then((d: Overview) => { setData(d); setLimit(String(d.campaign.limit)); setEnabled(d.campaign.enabled); })
            .catch((e: Error) => setMsg({ ok: false, text: e.message }));
    }, []);

    const save = async () => {
        setSaving(true);
        setMsg(null);
        try {
            const campaign = await apiRequest(`${URL}/campaign`, { method: 'PUT', body: { enabled, limit: Number(limit) } });
            setData((d) => (d ? { ...d, campaign } : d));
            setMsg({ ok: true, text: 'Campaña guardada.' });
        } catch (e) {
            setMsg({ ok: false, text: e instanceof Error ? e.message : 'No se pudo guardar.' });
        } finally {
            setSaving(false);
        }
    };
    const c = data?.campaign;
    const dirty = !!c && (enabled !== c.enabled || Number(limit) !== c.limit);
    const empty = (text: string) => <p className="py-8 text-center text-sm text-white/50">{text}</p>;

    return (
        <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm sm:items-center" onClick={onClose}>
            <div role="dialog" aria-modal="true" aria-label="Fundadores y renovaciones" onClick={(e) => e.stopPropagation()}
                className="w-full max-w-4xl rounded-3xl border border-white/10 bg-[#070b14] p-5 text-white shadow-2xl sm:p-7">
                <div className="mb-5 flex items-start justify-between gap-4">
                    <div>
                        <h2 className="text-lg font-black sm:text-xl">Fundadores y renovaciones</h2>
                        <p className="mt-1 text-xs text-white/60 sm:text-sm">Los precios (normal, fundador y renovación) se cambian en «Planes y precios».</p>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full p-2 text-white/60 hover:bg-white/10 hover:text-white"><X size={18} /></button>
                </div>
                {!data && !msg && <Loader2 className="mx-auto my-10 animate-spin text-white/40" />}
                {msg && <p role="status" className={`mb-4 rounded-xl px-4 py-3 text-sm ${msg.ok ? 'bg-emerald-500/10 text-emerald-300' : 'bg-rose-500/10 text-rose-300'}`}>{msg.text}</p>}
                {data && c && (
                    <>
                        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                            <div className="flex flex-wrap items-end justify-between gap-4">
                                <div>
                                    <p className="text-sm font-bold">Precio fundador: {c.available ? 'activo' : c.enabled ? 'cupos completos' : 'apagado'}</p>
                                    <p className="mt-0.5 text-xs text-white/60">
                                        {c.used} de {c.limit} cupos usados · quedan {c.remaining}{c.held > 0 && ` · ${c.held} reservado${c.held === 1 ? '' : 's'} mientras pagan`}
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-3">
                                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                                        <input type="checkbox" className="h-5 w-5 accent-emerald-500" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Campaña activa
                                    </label>
                                    <label className="flex items-center gap-2 text-sm">Cupos
                                        <input type="number" min={1} max={10000} value={limit} onChange={(e) => setLimit(e.target.value)}
                                            className="h-10 w-24 rounded-lg border border-white/15 bg-black/40 px-3 text-sm font-bold" />
                                    </label>
                                    <button type="button" onClick={save} disabled={!dirty || saving || !Number(limit)}
                                        className="inline-flex h-10 items-center gap-2 rounded-lg bg-sky-600 px-4 text-sm font-bold hover:bg-sky-500 disabled:opacity-40">
                                        {saving && <Loader2 size={14} className="animate-spin" />} Guardar
                                    </button>
                                </div>
                            </div>
                            <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
                                <div className="h-full rounded-full bg-emerald-400" style={{ width: `${Math.min(100, (c.used / c.limit) * 100)}%` }} />
                            </div>
                        </section>
                        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <Tile label="Renovaciones por cobrar" value={String(data.pending.length)}
                                hint={`$${formatPrice(data.pending.reduce((a, p) => a + (p.renewal_price || 0), 0))} si renuevan todas`} />
                            <Tile label="Ingresos por renovaciones" value={`$${formatPrice(data.renewals.total.amount)}`}
                                hint={`${data.renewals.total.count} en total · este mes $${formatPrice(data.renewals.month.amount)}`} />
                            <Tile label="Ingresos por compras y mejoras" value={`$${formatPrice(data.sales.total.amount)}`}
                                hint={`${data.sales.total.count} en total · este mes $${formatPrice(data.sales.month.amount)}`} />
                        </div>
                        <div role="tablist" className="mt-5 flex flex-wrap gap-2 border-b border-white/10 pb-3">
                            {([['pending', `Por renovar (${data.pending.length})`], ['renewals', `Renovados (${data.renewals.total.count})`], ['founders', `Fundadores (${data.founders.length})`]] as const).map(([k, label]) => (
                                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                                    className={`rounded-lg px-3 py-2 text-sm font-bold ${tab === k ? 'bg-white/15 text-white' : 'text-white/60 hover:text-white'}`}>{label}</button>
                            ))}
                        </div>
                        <ul className="max-h-[42vh] divide-y divide-white/5 overflow-y-auto">
                            {tab === 'pending' && (data.pending.length ? data.pending.map((p) => (
                                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                                    <div>
                                        <p className="text-sm font-bold">{p.pet_name}{p.pets > 1 && ` y ${p.pets - 1} más`} <span className="font-medium text-white/60">· {p.plan}</span></p>
                                        <p className="text-xs text-white/60">{p.customer_name || 'Sin cliente'} · {p.state === 'soon' ? `vence el ${day(p.valid_until)}` : `venció el ${day(p.valid_until)}, gracia hasta el ${day(p.grace_until)}`}</p>
                                    </div>
                                    <div className="text-right">
                                        <p className="text-sm font-bold tabular-nums">${formatPrice(p.renewal_price || 0)}</p>
                                        <span className={`mt-1 inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${STATE[p.state][1]}`}>{STATE[p.state][0]}</span>
                                    </div>
                                </li>
                            )) : empty('Ningún memorial vence en los próximos 90 días.'))}
                            {tab === 'renewals' && (data.renewals.recent.length ? data.renewals.recent.map((r) => (
                                <li key={r.id} className="flex items-center justify-between gap-2 py-3">
                                    <div>
                                        <p className="text-sm font-bold">{r.pet_name} <span className="font-medium text-white/60">· {r.plan}</span></p>
                                        <p className="text-xs text-white/60">{day(r.paid_at)} · {r.manual ? 'confirmado a mano' : 'en línea'}{r.valid_until && ` · vigente hasta el ${day(r.valid_until)}`}</p>
                                    </div>
                                    <p className="text-sm font-bold tabular-nums">${formatPrice(r.amount)}</p>
                                </li>
                            )) : empty('Todavía no hay renovaciones.'))}
                            {tab === 'founders' && (data.founders.length ? data.founders.map((f, i) => (
                                <li key={f.id ?? `x${i}`} className="flex items-center justify-between gap-2 py-3">
                                    <div>
                                        <p className="text-sm font-bold">{f.pet_name} <span className="font-medium text-white/60">· {f.plan}</span></p>
                                        <p className="text-xs text-white/60">{day(f.used_at)}</p>
                                    </div>
                                    {f.price != null && <p className="text-sm font-bold tabular-nums">${formatPrice(f.price)}</p>}
                                </li>
                            )) : empty('Todavía no hay memoriales fundadores.'))}
                        </ul>
                        {tab === 'pending' && data.pending.length > 0 && (
                            <p className="mt-3 text-xs text-white/50">Si te pagan por WhatsApp, busca el memorial en la lista, ábrelo con «Editar» y usa «Renovar 2 años».</p>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
