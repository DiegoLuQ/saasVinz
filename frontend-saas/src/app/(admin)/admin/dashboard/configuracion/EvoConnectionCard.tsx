"use client";

/**
 * Configuración → WhatsApp automático → «Conexión con EvoAPI».
 * URL del gateway + API Key + Admin Key + secreto del webhook. Las claves se guardan
 * cifradas en el backend (sys_saas_config.evoapi_connection) y aquí solo se ven ocultas;
 * dejar un campo vacío mantiene la clave guardada. «Probar» no guarda.
 * API: GET/PUT /api/internal/creator/whatsapp/connection, POST .../connection/test.
 */
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, KeyRound, Loader2, Plug, Save, XCircle } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatChileDate, formatChileTime } from '@/lib/dates';
import EvoAccordion from './EvoAccordion';

interface KeyInfo { set: boolean; hint: string | null }
interface Connection {
    source: 'db' | 'env';
    base_url: string | null;
    keys: Record<'api_key' | 'admin_key' | 'webhook_secret' | 'webhook_secret_fallback', KeyInfo>;
    updated_at: string | null;
    webhook_path: string;
}
interface Probe { ok: boolean; status: number; message: string }
interface TestResult { api_key: Probe | null; admin_key: Probe | null; error?: string }

const KEY = ['creator-whatsapp-connection'];
const input = 'w-full bg-[#0a192f] border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-emerald-500 font-mono';

const FIELDS: { key: keyof Connection['keys']; label: string; help: string; placeholder: string }[] = [
    { key: 'api_key', label: 'API Key (uso diario)', help: 'Envíos, vista previa y consultas.', placeholder: 'evo_live_…' },
    { key: 'admin_key', label: 'Admin Key (SuperAdmin)', help: 'Crear cuentas de crematorios, QR de chips ULTRA, cambio de canal.', placeholder: 'evo_admin_…' },
    { key: 'webhook_secret', label: 'Webhook Secret (HMAC)', help: 'Verifica que los avisos de entrega y mensajes vienen de EvoAPI.', placeholder: 'whsec_…' },
    { key: 'webhook_secret_fallback', label: 'Secreto anterior (opcional)', help: 'Solo durante una rotación de claves.', placeholder: 'whsec_…' },
];

function ProbeLine({ label, p }: { label: string; p: Probe | null }) {
    if (!p) return <div className="text-xs text-white/40">{label}: sin probar (falta la clave)</div>;
    return (
        <div className={`text-xs flex items-center gap-1.5 ${p.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
            {p.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />} {label}: {p.message}
        </div>
    );
}

export default function EvoConnectionCard({ onSaved }: { onSaved?: () => void }) {
    const qc = useQueryClient();
    const { data } = useQuery<Connection>({ queryKey: KEY, queryFn: () => apiRequest('/api/internal/creator/whatsapp/connection') });
    const [url, setUrl] = useState<string | null>(null);
    const [keys, setKeys] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState<'save' | 'test' | null>(null);
    const [test, setTest] = useState<TestResult | null>(null);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [copied, setCopied] = useState(false);

    if (!data) return <div className="flex items-center gap-2 text-white/50"><Loader2 size={16} className="animate-spin" /> Cargando conexión…</div>;

    const curUrl = url ?? data.base_url ?? '';
    const webhook = typeof window !== 'undefined' ? `${window.location.origin.replace('//admin.', '//')}${data.webhook_path}` : data.webhook_path;
    const body = { base_url: curUrl.trim(), ...Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)) };

    const doTest = async () => {
        setBusy('test'); setMsg(null); setTest(null);
        try {
            setTest(await apiRequest('/api/internal/creator/whatsapp/connection/test', { method: 'POST', body }));
        } catch (e: unknown) {
            setMsg({ ok: false, text: e instanceof Error ? e.message : 'No se pudo probar' });
        } finally { setBusy(null); }
    };

    const doSave = async () => {
        setBusy('save'); setMsg(null);
        try {
            const r = (await apiRequest('/api/internal/creator/whatsapp/connection', { method: 'PUT', body })) as Connection;
            qc.setQueryData(KEY, r);
            setUrl(null); setKeys({});
            setMsg({ ok: true, text: 'Conexión guardada. Vinzer ya usa estas claves.' });
            onSaved?.();
        } catch (e: unknown) {
            setMsg({ ok: false, text: e instanceof Error ? e.message : 'No se pudo guardar' });
        } finally { setBusy(null); }
    };

    return (
        <EvoAccordion id="connection" help="connection" icon={<Plug size={18} />} title="Conexión con EvoAPI"
            defaultOpen={data.source !== 'db'}
            subtitle={data.base_url || 'URL, API Key, Admin Key y secreto del webhook (se guardan cifrados)'}
            badge={
                <span className={`text-[10px] uppercase font-bold px-2.5 py-1 rounded-full whitespace-nowrap ${data.source === 'db' ? 'text-emerald-400 bg-emerald-500/10' : 'text-amber-300 bg-amber-500/10'}`}>
                    {data.source === 'db' ? 'Guardada en Vinzer' : 'Sin guardar'}
                </span>
            }>
            <p className="text-sm text-white/40">Pega aquí las claves que entrega EvoAPI. Se guardan cifradas y nunca se muestran completas.</p>

            <div>
                <label className="text-xs uppercase font-bold text-white/40 mb-1 block">URL del gateway</label>
                <input className={input} value={curUrl} onChange={e => setUrl(e.target.value)} placeholder="https://wsp-evoapi.vinzer.cl" />
            </div>

            <div className="grid md:grid-cols-2 gap-4">
                {FIELDS.map(f => {
                    const info = data.keys[f.key];
                    return (
                        <div key={f.key}>
                            <label className="text-xs uppercase font-bold text-white/40 mb-1 flex items-center gap-1.5">
                                <KeyRound size={12} /> {f.label}
                            </label>
                            <input
                                type="password" autoComplete="new-password" className={input}
                                value={keys[f.key] || ''} onChange={e => setKeys(k => ({ ...k, [f.key]: e.target.value }))}
                                placeholder={info.set ? `Guardada (${info.hint}) · escribe para reemplazar` : f.placeholder}
                            />
                            <p className="text-[11px] text-white/30 mt-1">{f.help}</p>
                        </div>
                    );
                })}
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0a192f] px-4 py-3 text-xs space-y-1">
                <div className="text-white/40 uppercase font-bold">Webhook para registrar en EvoAPI</div>
                <div className="flex items-center gap-2">
                    <span className="font-mono text-white/80 break-all">{webhook}</span>
                    <button
                        onClick={() => { navigator.clipboard?.writeText(webhook); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
                        className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 shrink-0" title="Copiar"
                    >
                        {copied ? <CheckCircle2 size={13} className="text-emerald-400" /> : <Copy size={13} />}
                    </button>
                </div>
                <div className="text-white/30">En producción debe ser la dirección pública https del backend; el secreto es el mismo «Webhook Secret» de arriba.</div>
            </div>

            {test && (
                <div className="space-y-1">
                    {test.error ? <div className="text-xs text-rose-400">{test.error}</div> : <>
                        <ProbeLine label="API Key" p={test.api_key} />
                        <ProbeLine label="Admin Key" p={test.admin_key} />
                    </>}
                </div>
            )}
            {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{msg.text}</p>}

            <div className="flex flex-wrap items-center gap-3">
                <button onClick={doTest} disabled={!!busy || !curUrl.trim()}
                    className="px-4 py-2 rounded-xl text-sm font-bold bg-white/10 hover:bg-white/15 flex items-center gap-2 disabled:opacity-40">
                    {busy === 'test' ? <Loader2 size={14} className="animate-spin" /> : <Plug size={14} />} Probar conexión
                </button>
                <button onClick={doSave} disabled={!!busy || !curUrl.trim() || (!data.keys.api_key.set && !keys.api_key?.trim())}
                    className="px-4 py-2 rounded-xl text-sm font-bold bg-emerald-500 hover:bg-emerald-400 text-black flex items-center gap-2 disabled:opacity-40">
                    {busy === 'save' ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Guardar conexión
                </button>
                {data.updated_at && <span className="text-xs text-white/30">Última vez: {formatChileDate(data.updated_at)} {formatChileTime(data.updated_at)}</span>}
            </div>
        </EvoAccordion>
    );
}
