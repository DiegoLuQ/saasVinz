"use client";

/**
 * Configuración → WhatsApp automático → «Modo de envío».
 * Producción = los avisos salen a todas las familias. Prueba = solo a los números de la
 * lista (vacía = a nadie). Guardado en sys_saas_config.evoapi_connection.delivery; si nunca
 * se guardó rige el servidor (producción = a todos, otro ambiente = EVOAPI_TEST_ALLOWED_TO).
 * API: GET/PUT /api/internal/creator/whatsapp/delivery.
 */
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FlaskConical, Loader2, Plus, Radio, Save, Send, X } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatChileDate, formatChileTime } from '@/lib/dates';
import { formatPhone } from '@/lib/admin/whatsappEvo';
import EvoAccordion from './EvoAccordion';

type Mode = 'live' | 'test';
interface Delivery {
    mode: Mode;
    numbers: string[];
    source: 'admin' | 'env';
    environment: 'production' | 'test';
    max_numbers: number;
    updated_at?: string | null;
}

const KEY = ['creator-whatsapp-delivery'];
const input = 'flex-1 bg-[#0a192f] border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-emerald-500 font-mono';

export default function EvoDeliveryCard({ onSaved }: { onSaved?: () => void }) {
    const qc = useQueryClient();
    const { data } = useQuery<Delivery>({ queryKey: KEY, queryFn: () => apiRequest('/api/internal/creator/whatsapp/delivery') });
    const [mode, setMode] = useState<Mode | null>(null);
    const [numbers, setNumbers] = useState<string[] | null>(null);
    const [draft, setDraft] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

    if (!data) return <div className="flex items-center gap-2 text-white/50"><Loader2 size={16} className="animate-spin" /> Cargando modo de envío…</div>;

    const curMode = mode ?? data.mode;
    const curNumbers = numbers ?? data.numbers;
    const dirty = curMode !== data.mode || curNumbers.join(',') !== data.numbers.join(',') || data.source === 'env';

    const add = () => {
        const v = draft.trim();
        if (!v) return;
        if (curNumbers.length >= data.max_numbers) { setMsg({ ok: false, text: `Máximo ${data.max_numbers} números` }); return; }
        setNumbers([...curNumbers, v]);
        setDraft('');
        setMsg(null);
    };

    const save = async () => {
        setBusy(true); setMsg(null);
        try {
            const list = draft.trim() ? [...curNumbers, draft.trim()] : curNumbers;
            const r = (await apiRequest('/api/internal/creator/whatsapp/delivery', { method: 'PUT', body: { mode: curMode, numbers: list } })) as Delivery;
            qc.setQueryData(KEY, r);
            setMode(null); setNumbers(null); setDraft('');
            setMsg({ ok: true, text: r.mode === 'live' ? 'Guardado: los avisos salen a todas las familias.' : 'Guardado: solo se envía a los números de prueba.' });
            onSaved?.();
        } catch (e: unknown) {
            setMsg({ ok: false, text: e instanceof Error ? e.message : 'No se pudo guardar' });
        } finally { setBusy(false); }
    };

    const badge = data.mode === 'live'
        ? <span className="text-[10px] uppercase font-bold px-2.5 py-1 rounded-full whitespace-nowrap text-emerald-400 bg-emerald-500/10">Producción</span>
        : <span className="text-[10px] uppercase font-bold px-2.5 py-1 rounded-full whitespace-nowrap text-amber-300 bg-amber-500/10">Prueba</span>;

    const Option = ({ value, icon, title, text }: { value: Mode; icon: React.ReactNode; title: string; text: string }) => (
        <button type="button" onClick={() => { setMode(value); setMsg(null); }}
            className={`text-left rounded-xl border px-4 py-3 transition-colors ${curMode === value
                ? (value === 'live' ? 'border-emerald-500/60 bg-emerald-500/10' : 'border-amber-500/60 bg-amber-500/10')
                : 'border-white/10 bg-[#0a192f] hover:border-white/20'}`}>
            <div className="flex items-center gap-2 font-bold text-sm">{icon} {title}</div>
            <div className="text-xs text-white/50 mt-1">{text}</div>
        </button>
    );

    return (
        <EvoAccordion id="delivery" help="delivery" icon={<Send size={18} />} title="Modo de envío" defaultOpen={data.source === 'env'}
            subtitle={data.mode === 'live' ? 'Los avisos salen a todas las familias'
                : `Solo a ${data.numbers.length ? data.numbers.map(formatPhone).join(', ') : 'nadie'}`}
            badge={badge}>
            <div className="grid md:grid-cols-2 gap-3">
                <Option value="live" icon={<Radio size={15} className="text-emerald-400" />} title="Producción"
                    text="Moon responde y los avisos de etapa salen a todas las familias." />
                <Option value="test" icon={<FlaskConical size={15} className="text-amber-300" />} title="Prueba"
                    text="Solo se envía a los números de la lista. Al resto no le llega nada (el código se activa igual)." />
            </div>

            {curMode === 'live' && data.environment === 'test' && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200 flex gap-2">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    <span>Este servidor no es producción. Si su base tiene datos de familias reales, les llegarán mensajes de verdad.</span>
                </div>
            )}

            {curMode === 'test' && (
                <div className="space-y-2">
                    <div className="text-xs font-bold text-white/60">Números de prueba ({curNumbers.length}/{data.max_numbers})</div>
                    {curNumbers.length === 0 && <div className="text-xs text-amber-300">Sin números: no se enviará a nadie.</div>}
                    <div className="flex flex-wrap gap-2">
                        {curNumbers.map((n, i) => (
                            <span key={`${n}-${i}`} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 pl-3 pr-1.5 py-1 text-xs font-mono">
                                {formatPhone(n) || n}
                                <button type="button" onClick={() => setNumbers(curNumbers.filter((_, j) => j !== i))}
                                    className="p-0.5 rounded-full hover:bg-white/15 text-white/60" aria-label={`Quitar ${n}`}>
                                    <X size={12} />
                                </button>
                            </span>
                        ))}
                    </div>
                    <div className="flex gap-2">
                        <input className={input} value={draft} placeholder="+56 9 1234 5678" inputMode="tel"
                            onChange={e => setDraft(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
                        <button type="button" onClick={add} className="px-3 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-bold flex items-center gap-1.5">
                            <Plus size={14} /> Agregar
                        </button>
                    </div>
                </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={save} disabled={busy || !dirty}
                    className="px-4 py-2 rounded-xl text-sm font-bold bg-emerald-500 hover:bg-emerald-400 text-black flex items-center gap-2 disabled:opacity-40">
                    {busy ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Guardar
                </button>
                <span className="text-xs text-white/40">
                    {data.source === 'env'
                        ? 'Aún no se guarda aquí: rige el servidor (.env). Al guardar, manda lo de esta pantalla.'
                        : data.updated_at ? `Guardado el ${formatChileDate(data.updated_at)} ${formatChileTime(data.updated_at)}` : null}
                </span>
                {msg && <span className={`text-xs ${msg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{msg.text}</span>}
            </div>
        </EvoAccordion>
    );
}
