"use client";

/**
 * Configuración → «WhatsApp automático (EvoAPI)», en 4 pestañas: General (estado, interruptor
 * de la conexión, claves, modo de envío), Moon compartido (PRO: canal compartido + sus
 * crematorios), Chips dedicados (ULTRA: crematorios con chip propio) y Alertas a grupos
 * (eventos PUSH + crematorios con la alerta). Cada crematorio se gestiona en su ficha → WhatsApp.
 * Backend: app/api/internal/creator/whatsapp/router.py.
 */
import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Building2, CheckCircle2, Loader2, MessageCircle, Phone, RefreshCw, Repeat, XCircle } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatChileDate, formatChileTime } from '@/lib/dates';
import { channelBadge, MODE_LABEL, type EvoOverview, type EvoTenant } from '@/lib/admin/whatsappEvo';
import EvoConnectionCard from './EvoConnectionCard';
import EvoStatusCard from './EvoStatusCard';
import EvoDeliveryCard from './EvoDeliveryCard';
import EvoAccordion from './EvoAccordion';
import PushEventsCatalog from './PushEventsCatalog';
import { GuideButton, guideConfirmedAt } from '@/components/admin/whatsapp/SetupGuide';
import { GeneralGuide, generalGuideId } from '@/components/admin/whatsapp/WhatsappGuides';

const KEY = ['creator-whatsapp-overview'];

type Tab = 'general' | 'pro' | 'ultra' | 'groups';
const TABS: { id: Tab; label: string; hint: string }[] = [
    { id: 'general', label: 'General', hint: 'Conexión, estado y modo de envío' },
    { id: 'pro', label: 'Moon compartido (PRO)', hint: 'Número de Vinzer que avisa a las familias' },
    { id: 'ultra', label: 'Chips dedicados (ULTRA)', hint: 'Número propio de cada crematorio' },
    { id: 'groups', label: 'Alertas a grupos', hint: 'Push de EvoAPI al grupo de cada crematorio' },
];
const TAB_STORE = 'vz_evo_tab';

/** ¿El crematorio va en esta pestaña? (sin cuenta = según el modo sugerido por su plan) */
function inTab(t: EvoTenant, tab: Tab) {
    const mode = t.mode || t.suggested_mode;
    if (tab === 'pro') return mode === 'shared_pro';
    if (tab === 'ultra') return mode === 'dedicated_ultra';
    if (tab === 'groups') return !!t.group_alerts?.plan_allows || !!t.group_alerts?.enabled;
    return true;
}

type Filter = 'all' | 'active' | 'no_account' | 'chip_down' | 'suspended';
const FILTERS: { id: Filter; label: string }[] = [
    { id: 'all', label: 'Todos' },
    { id: 'active', label: 'Activos' },
    { id: 'no_account', label: 'Sin cuenta' },
    { id: 'chip_down', label: 'Chip desconectado' },
    { id: 'suspended', label: 'Suspendidos' },
];

function chipDown(t: EvoTenant) {
    return t.mode === 'dedicated_ultra' && !!t.channel?.status && !['connected', 'open'].includes(t.channel.status);
}

function matches(t: EvoTenant, f: Filter) {
    if (f === 'active') return !!t.active_mode;
    if (f === 'no_account') return !t.account_code;
    if (f === 'chip_down') return chipDown(t);
    if (f === 'suspended') return t.status === 'suspended';
    return true;
}

function Check({ ok, label }: { ok: boolean; label: string }) {
    return (
        <div className="flex items-center gap-2 text-sm">
            {ok ? <CheckCircle2 size={15} className="text-emerald-400" /> : <XCircle size={15} className="text-rose-400" />}
            <span className={ok ? 'text-white/80' : 'text-white/50'}>{label}</span>
        </div>
    );
}

function when(iso?: string | null) {
    return iso ? `${formatChileDate(iso)} ${formatChileTime(iso)}` : '—';
}

export default function WhatsappEvoSettings() {
    const qc = useQueryClient();
    const { data, isLoading, isFetching, refetch } = useQuery<EvoOverview>({
        queryKey: KEY,
        queryFn: () => apiRequest('/api/internal/creator/whatsapp/overview'),
        staleTime: 30_000,
    });
    const [target, setTarget] = useState('');
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [resyncing, setResyncing] = useState(false);
    const [filter, setFilter] = useState<Filter>('all');
    const [creating, setCreating] = useState<string | null>(null);
    const [rowMsg, setRowMsg] = useState<{ slug: string; ok: boolean; text: string } | null>(null);
    const [resyncMsg, setResyncMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [tab, setTabState] = useState<Tab>(() => {
        if (typeof window === 'undefined') return 'general';
        const saved = localStorage.getItem(TAB_STORE) as Tab | null;
        return saved && TABS.some(t => t.id === saved) ? saved : 'general';
    });
    const [guide, setGuide] = useState(false);
    const [guideTick, setGuideTick] = useState(0);
    const setTab = (t: Tab) => { setTabState(t); try { localStorage.setItem(TAB_STORE, t); } catch { /* sin almacenamiento */ } };

    if (isLoading) return <div className="flex items-center gap-2 text-white/50"><Loader2 size={16} className="animate-spin" /> Cargando…</div>;
    if (!data) return null;

    const active = data.health?.active_shared_channel || data.shared_channel?.channel || null;
    const others = data.shared_instances.filter(i => i !== active);
    const pick = target || others[0] || '';

    const doSwitch = async () => {
        if (!confirming) { setConfirming(true); return; }
        setBusy(true); setMsg(null);
        try {
            await apiRequest('/api/internal/creator/whatsapp/shared-channel/switch', { method: 'POST', body: { target_instance: pick } });
            setMsg({ ok: true, text: `Canal compartido cambiado a ${pick}` });
            qc.invalidateQueries({ queryKey: KEY });
        } catch (e: unknown) {
            setMsg({ ok: false, text: e instanceof Error ? e.message : 'No se pudo cambiar el canal' });
        } finally { setBusy(false); setConfirming(false); }
    };

    const scoped = data.tenants.filter(t => inTab(t, tab));
    const withAccount = scoped.filter(t => t.account_code);
    const chipDownCount = scoped.filter(chipDown).length;
    const checksOk = [data.configured, data.admin_configured, data.webhook_secret_configured, !!data.health && !data.health_error].filter(Boolean).length;
    const pending = scoped.filter(t => !t.account_code);
    const tenantsTitle = tab === 'pro' ? 'Crematorios con Moon compartido' : tab === 'ultra' ? 'Crematorios con chip dedicado'
        : tab === 'groups' ? 'Crematorios con alertas a grupos' : 'Crematorios';

    const createPro = async (t: EvoTenant) => {
        setCreating(t.slug); setRowMsg(null);
        try {
            await apiRequest(`/api/internal/creator/whatsapp/tenants/${t.slug}/account`, {
                method: 'POST', body: { mode: 'shared_pro', fallback_to_shared: false },
            });
            setRowMsg({ slug: t.slug, ok: true, text: 'Cuenta creada' });
            qc.invalidateQueries({ queryKey: KEY });
        } catch (e: unknown) {
            setRowMsg({ slug: t.slug, ok: false, text: e instanceof Error ? e.message : 'No se pudo crear' });
        } finally { setCreating(null); }
    };

    const doResync = async () => {
        setResyncing(true); setResyncMsg(null);
        try {
            const r = (await apiRequest('/api/internal/creator/whatsapp/resync-accounts', { method: 'POST' })) as
                { synced: { slug: string }[]; failed: { slug: string; error: string }[] };
            setResyncMsg({
                ok: r.failed.length === 0,
                text: `${r.synced.length} cuenta(s) sincronizadas${r.failed.length ? ` · fallaron: ${r.failed.map(f => `${f.slug} (${f.error})`).join(', ')}` : ''}`,
            });
            qc.invalidateQueries({ queryKey: KEY });
        } catch (e: unknown) {
            setResyncMsg({ ok: false, text: e instanceof Error ? e.message : 'No se pudo sincronizar' });
        } finally { setResyncing(false); }
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
                {TABS.map(t => (
                    <button key={t.id} type="button" onClick={() => setTab(t.id)} title={t.hint}
                        className={`px-4 py-2 rounded-xl text-sm font-bold transition-colors ${tab === t.id ? 'bg-emerald-500 text-black' : 'bg-white/5 text-white/60 hover:bg-white/10'}`}>
                        {t.label}
                    </button>
                ))}
                {tab === 'general' && (
                    <span className="ml-auto" key={guideTick}>
                        <GuideButton confirmed={!!guideConfirmedAt(generalGuideId)} onClick={() => setGuide(true)} />
                    </span>
                )}
            </div>
            {guide && (
                <GeneralGuide data={data} refreshing={isFetching} onRefresh={() => refetch()}
                    onClose={() => { setGuide(false); setGuideTick(x => x + 1); }} onConfirmed={() => setGuideTick(x => x + 1)} />
            )}
            {data.enabled === false && tab !== 'general' && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 flex gap-2">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    La conexión con EvoAPI está desactivada (pestaña General): nada de esto se envía hasta activarla.
                </div>
            )}

            {tab === 'general' && <>
            <EvoStatusCard />
            <EvoConnectionCard onSaved={() => qc.invalidateQueries({ queryKey: KEY })} />
            <EvoDeliveryCard onSaved={() => qc.invalidateQueries({ queryKey: KEY })} />

            <EvoAccordion id="integration" help="integration" icon={<MessageCircle size={18} />} title="Estado de la integración"
                defaultOpen={checksOk < 4}
                subtitle="Claves, webhooks, gateway y recuperación de eventos"
                badge={<span className={`text-[10px] uppercase font-bold px-2.5 py-1 rounded-full whitespace-nowrap ${checksOk === 4 ? 'text-emerald-400 bg-emerald-500/10' : 'text-amber-300 bg-amber-500/10'}`}>{checksOk}/4 OK</span>}
                actions={
                    <button onClick={() => refetch()} className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/60" title="Actualizar">
                        <RefreshCw size={15} className={isFetching ? 'animate-spin' : ''} />
                    </button>
                }>
                <p className="text-sm text-white/40">
                    Avisos de etapa que salen solos. PRO usa el número compartido de Vinzer; ULTRA, un chip propio que se vincula desde la ficha del crematorio.
                </p>

                <div className="grid md:grid-cols-2 gap-3">
                    <Check ok={data.configured} label="URL y API Key guardadas" />
                    <Check ok={data.admin_configured} label="Admin Key guardada (crear cuentas, QR)" />
                    <Check ok={data.webhook_secret_configured} label="Secreto de webhooks configurado" />
                    <Check ok={!!data.health && !data.health_error} label={data.health_error ? `Gateway: ${data.health_error}` : 'Gateway responde'} />
                </div>

                <div className="text-xs text-white/40 space-y-1">
                    <div>Recuperación de eventos: {when(data.recovered_at)}</div>
                </div>

                {data.delivery?.mode === 'test' && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 flex gap-2">
                        <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                        <span>
                            Modo prueba: solo se envía a {data.test_allowed_to.length ? data.test_allowed_to.join(', ') : 'nadie'}. Se cambia en «Modo de envío».
                        </span>
                    </div>
                )}
            </EvoAccordion>
            </>}

            {tab === 'pro' && <EvoAccordion id="shared" help="shared" icon={<Phone size={18} />} title="Número compartido (PRO)"
                subtitle={`Canal activo: ${active || '—'} · cambio manual al respaldo`}
                badge={data.shared_channel?.status ? (
                    <span className={`text-[10px] uppercase font-bold px-2.5 py-1 rounded-full whitespace-nowrap ${channelBadge(data.shared_channel.status).cls}`}>
                        {channelBadge(data.shared_channel.status).label}
                    </span>
                ) : undefined}>
                <div className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="text-white/50">Canal activo:</span>
                    <span className="font-mono font-bold">{active || '—'}</span>
                    {data.shared_channel?.status && (
                        <span className={`text-[10px] uppercase font-bold px-2 py-1 rounded-full ${channelBadge(data.shared_channel.status).cls}`}>
                            {channelBadge(data.shared_channel.status).label}
                        </span>
                    )}
                    {data.shared_channel?.checked_at && <span className="text-white/30 text-xs">{when(data.shared_channel.checked_at)}</span>}
                </div>
                {!!data.health?.channels?.length && (
                    <div className="space-y-1">
                        {data.health.channels.map(c => (
                            <div key={c.name} className="flex items-center gap-3 text-xs text-white/60">
                                <span className="font-mono w-44 truncate">{c.name}</span>
                                <span className={`uppercase font-bold px-2 py-0.5 rounded-full ${channelBadge(c.state).cls}`}>{channelBadge(c.state).label}</span>
                                {c.phone && <span className="font-mono">+{c.phone}</span>}
                            </div>
                        ))}
                    </div>
                )}
                <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-white/5">
                    <span className="text-sm text-white/50">Cambiar a respaldo:</span>
                    <select value={pick} onChange={e => { setTarget(e.target.value); setConfirming(false); }}
                        className="bg-[#0a192f] border border-white/10 rounded-xl px-3 py-2 text-sm">
                        {data.shared_instances.map(i => <option key={i} value={i}>{i}{i === active ? ' (activo)' : ''}</option>)}
                    </select>
                    <button onClick={doSwitch} disabled={busy || !pick || pick === active || !data.admin_configured}
                        className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 disabled:opacity-40 ${confirming ? 'bg-amber-500 text-black' : 'bg-white/10 hover:bg-white/15'}`}>
                        {busy ? <Loader2 size={14} className="animate-spin" /> : <Repeat size={14} />}
                        {confirming ? 'Confirmar cambio' : 'Cambiar canal'}
                    </button>
                    {confirming && <button onClick={() => setConfirming(false)} className="text-xs text-white/40 hover:text-white/70">Cancelar</button>}
                </div>
                <p className="text-xs text-white/30">Úsalo si WhatsApp bloquea o desconecta el número principal: todos los crematorios PRO pasan a enviar por el respaldo.</p>
                {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{msg.text}</p>}
            </EvoAccordion>}

            {tab === 'ultra' && (
                <p className="text-sm text-white/50 px-1">
                    Cada crematorio ULTRA envía los avisos a sus familias desde su propio número (chip). En su ficha → WhatsApp → «Chip dedicado»
                    se vincula el número con QR, se edita el nombre del asistente y se ven los grupos de ese número.
                </p>
            )}

            {tab === 'groups' && <PushEventsCatalog />}

            {tab !== 'general' && <EvoAccordion id={`tenants_${tab}`} help="tenants" icon={<Building2 size={18} />} title={tenantsTitle} defaultOpen
                subtitle={`${withAccount.length} con cuenta · ${pending.length} sin cuenta${chipDownCount ? ` · ${chipDownCount} con chip desconectado` : ''}`}
                badge={chipDownCount ? <span className="text-[10px] uppercase font-bold px-2.5 py-1 rounded-full whitespace-nowrap text-rose-400 bg-rose-500/10">{chipDownCount} chip caído</span> : undefined}>
                <div className="flex flex-wrap items-center justify-end gap-3">
                    <button onClick={doResync} disabled={resyncing || !data.admin_configured || withAccount.length === 0}
                        title="Vuelve a crear en EvoAPI las cuentas de estos crematorios (por ejemplo, si EvoAPI se reinició o se cambió de cuenta)"
                        className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15 flex items-center gap-2 disabled:opacity-40">
                        {resyncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Volver a sincronizar cuentas
                    </button>
                </div>
                {resyncMsg && <p className={`text-sm ${resyncMsg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{resyncMsg.text}</p>}
                <div className="flex flex-wrap gap-2">
                    {FILTERS.map(f => {
                        const n = scoped.filter(t => matches(t, f.id)).length;
                        return (
                            <button key={f.id} onClick={() => setFilter(f.id)}
                                className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${filter === f.id ? 'bg-emerald-500 text-black' : 'bg-white/5 text-white/60 hover:bg-white/10'}`}>
                                {f.label} ({n})
                            </button>
                        );
                    })}
                </div>
                {scoped.length === 0 && <p className="text-sm text-white/40">Ningún crematorio en esta sección.</p>}
                <div className="divide-y divide-white/5">
                    {[...withAccount, ...pending].filter(t => matches(t, filter)).length === 0 && (
                        <p className="text-sm text-white/40 py-3">Ningún crematorio en este filtro.</p>
                    )}
                    {[...withAccount, ...pending].filter(t => matches(t, filter)).map(t => {
                        const badge = t.account_code
                            ? (t.active_mode ? { label: 'Activo', cls: 'text-emerald-400 bg-emerald-500/10' }
                                : t.status === 'suspended' ? { label: 'Suspendido', cls: 'text-rose-400 bg-rose-500/10' }
                                    : { label: t.plan_allows ? 'Inactivo' : 'Plan sin WhatsApp', cls: 'text-amber-300 bg-amber-500/10' })
                            : { label: 'Sin cuenta', cls: 'text-white/40 bg-white/5' };
                        return (
                            <Link key={t.id} href={`/dashboard/tenants/${t.slug}/whatsapp${tab === 'groups' ? '?seccion=grupos' : tab === 'ultra' ? '?seccion=chip' : tab === 'pro' ? '?seccion=moon' : ''}`}
                                className="flex items-center gap-3 py-3 hover:bg-white/[0.03] px-2 -mx-2 rounded-lg">
                                <div className="flex-1 min-w-0">
                                    <div className="font-bold text-sm truncate">{t.name}</div>
                                    <div className="text-xs text-white/40 truncate">
                                        {t.plan_name || t.plan || '—'} · {t.mode ? MODE_LABEL[t.mode] : MODE_LABEL[t.suggested_mode] + ' (sugerido)'}
                                        {t.mode === 'dedicated_ultra' && t.channel?.status && ` · chip ${channelBadge(t.channel.status).label.toLowerCase()}`}
                                        {tab === 'groups' && ` · ${t.group_alerts?.routes?.form_submission ? `grupo ${t.group_alerts.routes.form_submission}` : 'sin grupo'}${t.group_alerts?.enabled ? '' : ' · desactivadas'}`}
                                    </div>
                                </div>
                                {rowMsg?.slug === t.slug && (
                                    <span className={`text-xs ${rowMsg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{rowMsg.text}</span>
                                )}
                                {!t.account_code && t.plan_allows && t.suggested_mode === 'shared_pro' && (
                                    <button
                                        onClick={e => { e.preventDefault(); e.stopPropagation(); createPro(t); }}
                                        disabled={creating === t.slug || !data.admin_configured}
                                        title="Crea su cuenta en el número compartido de Vinzer (no necesita QR)"
                                        className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-black flex items-center gap-1.5 disabled:opacity-40">
                                        {creating === t.slug && <Loader2 size={12} className="animate-spin" />} Crear cuenta PRO
                                    </button>
                                )}
                                {!t.account_code && t.plan_allows && t.suggested_mode === 'dedicated_ultra' && (
                                    <span className="text-[11px] text-white/40">Abrir para vincular chip →</span>
                                )}
                                <span className={`text-[10px] uppercase font-bold px-2 py-1 rounded-full ${chipDown(t) ? 'text-rose-400 bg-rose-500/10' : badge.cls}`}>
                                    {chipDown(t) ? 'Chip desconectado' : badge.label}
                                </span>
                            </Link>
                        );
                    })}
                </div>
            </EvoAccordion>}
        </div>
    );
}
