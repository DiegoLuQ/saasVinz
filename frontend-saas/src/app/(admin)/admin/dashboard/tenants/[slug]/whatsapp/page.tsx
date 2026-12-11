"use client";

/**
 * Ficha del crematorio → WhatsApp: la cuenta EvoAPI del crematorio, gestionada solo por Vinzer.
 * Tres pestañas (?seccion=moon|chip|grupos): Moon (familias) = cuenta, modo y oferta de Moon;
 * Chip dedicado (ULTRA) = asistente, respaldo y QR del número propio; Alertas a grupos.
 * PRO = número compartido; ULTRA = chip propio (QR en la videollamada con el crematorio,
 * respaldo por el número compartido si el chip se cae). Suspender corta los envíos.
 * Backend: app/api/internal/creator/whatsapp/router.py.
 */
import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Loader2, MessageCircle, Pause, Play, QrCode, RefreshCw, Smartphone, Unplug } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatChileDate, formatChileTime } from '@/lib/dates';
import SentDataModal from '@/components/admin/whatsapp/SentDataModal';
import GroupAlertsCard from '@/components/admin/whatsapp/GroupAlertsCard';
import { GuideButton, guideConfirmedAt } from '@/components/admin/whatsapp/SetupGuide';
import { ChipGuide, chipGuideId, MoonGuide, moonGuideId } from '@/components/admin/whatsapp/WhatsappGuides';
import { channelBadge, formatPhone, MODE_LABEL, type EvoMode, type EvoTenant } from '@/lib/admin/whatsappEvo';

const card = 'bg-white/5 border border-white/10 rounded-2xl p-6 space-y-4';
const input = 'w-full bg-[#0a192f] border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-emerald-500';
const btn = 'px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 transition-all disabled:opacity-40';

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;
const qrSrc = (b64: string) => (b64.startsWith('data:') ? b64 : `data:image/png;base64,${b64}`);

type Section = 'moon' | 'chip' | 'grupos';
const SECTIONS: { id: Section; label: string }[] = [
    { id: 'moon', label: 'Moon (familias)' },
    { id: 'chip', label: 'Chip dedicado (ULTRA)' },
    { id: 'grupos', label: 'Alertas a grupos' },
];
function initialSection(): Section {
    if (typeof window === 'undefined') return 'moon';
    const s = new URLSearchParams(window.location.search).get('seccion') as Section | null;
    return s && SECTIONS.some(x => x.id === s) ? s : 'moon';
}

export default function TenantWhatsappPage() {
    const slug = useParams().slug as string;
    const qc = useQueryClient();
    const key = ['creator-whatsapp-tenant', slug];
    const [showSent, setShowSent] = useState(false);
    const [section, setSectionState] = useState<Section>(initialSection);
    const [guide, setGuide] = useState<'moon' | 'chip' | null>(null);
    const [guideTick, setGuideTick] = useState(0); // fuerza releer «Configuración lista» al cerrar
    const setSection = (s: Section) => {
        setSectionState(s);
        const url = new URL(window.location.href);
        url.searchParams.set('seccion', s);
        window.history.replaceState(null, '', url.toString());
    };
    const { data: t, isLoading, isFetching } = useQuery<EvoTenant>({
        queryKey: key,
        queryFn: () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}`),
    });

    const [mode, setMode] = useState<EvoMode | null>(null);
    const [fallback, setFallback] = useState<boolean | null>(null);
    const [assistant, setAssistant] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [qr, setQr] = useState<{ img: string; until: number } | null>(null);
    const [now, setNow] = useState(() => Date.now());
    const [channel, setChannel] = useState<{ status: string | null; phone: string | null } | null>(null);
    const polling = useRef(false);

    const refresh = () => qc.invalidateQueries({ queryKey: key });

    // Mientras el QR está en pantalla: cuenta regresiva y consulta del chip cada 2 s
    useEffect(() => {
        if (!qr) return;
        const id = setInterval(async () => {
            setNow(Date.now());
            if (polling.current) return;
            polling.current = true;
            try {
                const st = await apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/channel`);
                setChannel(st);
                if (st.status === 'connected' || st.state === 'open') {
                    setQr(null);
                    setMsg({ ok: true, text: `Chip vinculado${st.phone ? ` (+${st.phone})` : ''}` });
                    refresh();
                }
            } catch { /* se reintenta en el siguiente tick */ } finally { polling.current = false; }
        }, 2000);
        return () => clearInterval(id);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [qr, slug]);

    if (isLoading) return <div className="flex items-center gap-2 text-white/50"><Loader2 size={16} className="animate-spin" /> Cargando…</div>;
    if (!t) return null;

    const curMode: EvoMode = mode ?? t.mode ?? t.suggested_mode;
    const curFallback = fallback ?? t.fallback_to_shared ?? true;
    const curAssistant = assistant ?? t.assistant_name ?? 'Moon';
    const dedicated = curMode === 'dedicated_ultra';
    const hasAccount = !!t.account_code;
    const ch = channel ?? t.channel;
    const chBadge = channelBadge(ch?.status);
    const secondsLeft = qr ? Math.max(0, Math.round((qr.until - now) / 1000)) : 0;

    const run = async (name: string, fn: () => Promise<unknown>, ok: string) => {
        setBusy(name); setMsg(null);
        try { await fn(); setMsg({ ok: true, text: ok }); refresh(); }
        catch (e) { setMsg({ ok: false, text: errText(e, 'No se pudo completar la acción') }); }
        finally { setBusy(null); }
    };

    const saveAccount = () => run('save', () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/account`, {
        method: 'POST', body: { mode: curMode, fallback_to_shared: curFallback, assistant_name: curAssistant.trim() || null },
    }).then(r => { qc.setQueryData(key, r); setMode(null); setFallback(null); setAssistant(null); }),
        hasAccount ? 'Cuenta actualizada en EvoAPI' : 'Cuenta creada en EvoAPI');

    const setStatus = (status: 'active' | 'suspended') => run(status, () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/account`, {
        method: 'PATCH', body: { status },
    }), status === 'suspended' ? 'WhatsApp suspendido: no se enviarán avisos' : 'WhatsApp reactivado');

    const connect = async () => {
        setBusy('qr'); setMsg(null);
        try {
            const r = await apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/channel/connect`, { method: 'POST' });
            if (!r.qr_base64) {
                setMsg({ ok: r.status === 'connected', text: r.status === 'connected' ? 'El chip ya está conectado' : 'EvoAPI no devolvió un QR' });
                refresh();
            } else {
                setQr({ img: qrSrc(r.qr_base64), until: Date.now() + (r.expires_in || 60) * 1000 });
                setNow(Date.now());
            }
        } catch (e) { setMsg({ ok: false, text: errText(e, 'No se pudo generar el QR') }); }
        finally { setBusy(null); }
    };

    const setMoonOffer = (enabled: boolean) => run('moon', () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/moon-offer`, {
        method: 'PUT', body: { enabled },
    }).then(r => qc.setQueryData(key, r)), enabled ? 'Moon se vuelve a ofrecer a las familias' : 'Moon ya no se ofrece a las familias de este crematorio');

    const syncWorkflow = () => run('workflow', () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/workflow/sync`, { method: 'POST' })
        .then(r => qc.setQueryData(key, (old: EvoTenant | undefined) => ({ ...(old || {}), ...(r as EvoTenant) }))),
        'Flujo operativo enviado a EvoAPI');

    const checkChannel = () => run('status', async () => {
        setChannel(await apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/channel`));
    }, 'Estado del chip actualizado');

    const disconnect = () => {
        if (busy !== 'confirm-unlink') { setBusy('confirm-unlink'); return; }
        run('unlink', async () => {
            setChannel(await apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/channel/disconnect`, { method: 'POST' }));
        }, 'Chip desvinculado');
    };

    const stateBadge = hasAccount
        ? (t.active_mode ? { label: 'Enviando', cls: 'text-emerald-400 bg-emerald-500/10' }
            : t.status === 'suspended' ? { label: 'Suspendido', cls: 'text-rose-400 bg-rose-500/10' }
                : { label: 'Inactivo', cls: 'text-amber-300 bg-amber-500/10' })
        : { label: 'Sin cuenta', cls: 'text-white/40 bg-white/5' };

    return (
        <div className="space-y-6 max-w-4xl">
            <div className="flex flex-wrap items-center gap-2">
                {SECTIONS.map(s => (
                    <button key={s.id} type="button" onClick={() => setSection(s.id)}
                        className={`px-4 py-2 rounded-xl text-sm font-bold transition-colors ${section === s.id ? 'bg-emerald-500 text-black' : 'bg-white/5 text-white/60 hover:bg-white/10'}`}>
                        {s.label}
                    </button>
                ))}
                {section !== 'grupos' && (
                    <span className="ml-auto" key={guideTick}>
                        <GuideButton confirmed={!!guideConfirmedAt(section === 'moon' ? moonGuideId(slug) : chipGuideId(slug))}
                            onClick={() => setGuide(section === 'moon' ? 'moon' : 'chip')} />
                    </span>
                )}
            </div>
            {guide === 'moon' && (
                <MoonGuide tenant={t} refreshing={isFetching} onRefresh={refresh}
                    onClose={() => { setGuide(null); setGuideTick(x => x + 1); }} onConfirmed={() => setGuideTick(x => x + 1)} />
            )}
            {guide === 'chip' && (
                <ChipGuide tenant={t} refreshing={isFetching} onRefresh={refresh}
                    onClose={() => { setGuide(null); setGuideTick(x => x + 1); }} onConfirmed={() => setGuideTick(x => x + 1)} />
            )}

            {section === 'moon' && <>
            <div className={card}>
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <h3 className="text-lg font-black flex items-center gap-2"><MessageCircle size={20} className="text-emerald-400" /> WhatsApp automático</h3>
                        <p className="text-sm text-white/40 mt-1">
                            Lo configura Vinzer. El crematorio solo ve el estado en su panel (Configuración → WhatsApp).
                        </p>
                    </div>
                    <div className="flex flex-col items-end gap-2 shrink-0">
                        <span className={`text-[10px] uppercase font-bold px-2.5 py-1 rounded-full ${stateBadge.cls}`}>{stateBadge.label}</span>
                        <button type="button" onClick={() => setShowSent(true)}
                            className="text-xs font-bold px-3 py-1.5 rounded-lg border border-white/10 text-white/70 hover:bg-white/5 hover:text-white">
                            Ver lo que enviamos a EvoAPI
                        </button>
                    </div>
                </div>
                {showSent && <SentDataModal slug={slug} onClose={() => setShowSent(false)} />}

                {!t.configured && (
                    <p className="text-sm text-rose-300 flex gap-2"><AlertTriangle size={16} /> Falta configurar EvoAPI en el backend (admin key).</p>
                )}
                {!t.plan_allows && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 flex gap-2">
                        <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                        <span>
                            El plan {t.plan_name || t.plan || ''} no incluye «WhatsApp automático»: aunque tenga cuenta, sus avisos siguen por wa.me.
                            Se activa en Planes → Configurar características.
                        </span>
                    </div>
                )}

                {hasAccount && (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
                        <p className="text-[10px] uppercase font-bold text-emerald-300/80">Número asignado · desde aquí salen los avisos y a este escribe la familia</p>
                        {t.sender?.phone ? (
                            <p className="mt-1 text-lg font-black font-mono text-emerald-300">
                                {formatPhone(t.sender.phone)}
                                <span className="ml-2 text-xs font-sans font-bold text-white/50">{t.sender.channel_name || t.sender.channel}{t.sender.status ? ` · ${channelBadge(t.sender.status).label}` : ''}</span>
                            </p>
                        ) : (
                            <p className="mt-1 text-sm text-amber-200">EvoAPI no informó un número activo para esta cuenta.</p>
                        )}
                    </div>
                )}

                {hasAccount && (
                    <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
                        <div><span className="text-white/40">Cuenta:</span> <span className="font-mono">{t.account_code}</span></div>
                        <div><span className="text-white/40">Referencia:</span> <span className="font-mono">{t.external_ref}</span></div>
                        <div><span className="text-white/40">Modo:</span> {t.mode ? MODE_LABEL[t.mode] : '—'}</div>
                        <div><span className="text-white/40">Sincronizado:</span> {t.synced_at ? `${formatChileDate(t.synced_at)} ${formatChileTime(t.synced_at)}` : '—'}</div>
                    </div>
                )}

                {hasAccount && (
                    <div className="rounded-xl border border-white/10 px-4 py-3 flex flex-wrap items-center gap-3">
                        <div className="flex-1 min-w-[220px] text-sm">
                            <div className="font-bold">Flujo operativo en EvoAPI</div>
                            {t.workflow?.error ? (
                                <div className="text-xs text-rose-300 mt-0.5 flex gap-1.5"><AlertTriangle size={13} className="shrink-0 mt-0.5" /> No se pudo enviar: {t.workflow.error}. Se reintenta solo cada 10 min.</div>
                            ) : t.workflow?.synced_at ? (
                                <div className="text-xs text-white/50 mt-0.5">
                                    {t.workflow.stages ?? 0} etapas · enviado {formatChileDate(t.workflow.synced_at)} {formatChileTime(t.workflow.synced_at)}
                                </div>
                            ) : (
                                <div className="text-xs text-amber-200 mt-0.5">Aún no se ha enviado.</div>
                            )}
                            <div className="text-[11px] text-white/30 mt-0.5">Se envía solo al guardar el Flujo Operativo del crematorio; la última etapa activa va como final.</div>
                        </div>
                        <button onClick={syncWorkflow} disabled={!!busy}
                            className="px-3 py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15 flex items-center gap-2 disabled:opacity-40">
                            {busy === 'workflow' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Sincronizar flujo
                        </button>
                    </div>
                )}

                {hasAccount && (
                    <div className={`rounded-xl border px-4 py-3 flex flex-wrap items-center gap-3 ${t.offer_moon === false ? 'border-amber-500/30 bg-amber-500/5' : 'border-white/10'}`}>
                        <div className="flex-1 min-w-[220px] text-sm">
                            <div className="font-bold">Ofrecer Moon a las familias</div>
                            <div className="text-xs text-white/50 mt-0.5">
                                {t.offer_moon === false
                                    ? 'Apagado: el formulario y los correos de este crematorio no muestran el QR ni el botón «Activar los avisos». La cuenta, los avisos a familias que ya activaron y las alertas al grupo siguen igual.'
                                    : 'Encendido: al enviar el formulario la familia ve el QR / botón para activar los avisos con Moon (también en los correos).'}
                            </div>
                        </div>
                        <label className="flex items-center gap-2 text-sm cursor-pointer">
                            {busy === 'moon' && <Loader2 size={13} className="animate-spin" />}
                            <input type="checkbox" className="w-4 h-4 accent-emerald-500" checked={t.offer_moon !== false}
                                disabled={!!busy} onChange={e => setMoonOffer(e.target.checked)} />
                            {t.offer_moon === false ? 'Apagado' : 'Encendido'}
                        </label>
                    </div>
                )}
            </div>

            <div className={card}>
                <h4 className="font-bold">{hasAccount ? 'Cuenta' : 'Crear cuenta'}</h4>
                <div className="grid sm:grid-cols-2 gap-3">
                    {(['shared_pro', 'dedicated_ultra'] as EvoMode[]).map(m => (
                        <label key={m} className={`rounded-xl border p-4 cursor-pointer transition-all ${curMode === m ? 'border-emerald-500/60 bg-emerald-500/10' : 'border-white/10 hover:border-white/20'}`}>
                            <div className="flex items-center gap-2 font-bold text-sm">
                                <input type="radio" name="mode" className="accent-emerald-500" checked={curMode === m} onChange={() => setMode(m)} />
                                {MODE_LABEL[m]}
                                {t.suggested_mode === m && <span className="text-[10px] uppercase text-emerald-400">Según plan</span>}
                            </div>
                            <p className="text-xs text-white/40 mt-1.5">
                                {m === 'shared_pro'
                                    ? 'Plan PRO. Número de Vinzer: solo avisos de fases a las familias (texto oficial + BAJA). Sin grupos.'
                                    : 'Plan ULTRA. Un solo número, el chip del crematorio: avisos a las familias (texto libre) y alertas al grupo del equipo. El compartido solo entra como respaldo si el chip se cae.'}
                            </p>
                        </label>
                    ))}
                </div>
                {t.suggested_mode === 'dedicated_ultra' && curMode === 'shared_pro' && (
                    <p className="text-xs text-amber-200 flex gap-2"><AlertTriangle size={14} className="shrink-0 mt-0.5" />
                        Este crematorio es ULTRA: le corresponde su chip propio. Con el número compartido pierde el texto libre y las alertas al grupo del equipo.
                    </p>
                )}
                <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                        <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Teléfono de atención del crematorio</label>
                        {/* Es el WhatsApp oficial del propio crematorio (su perfil): no se elige ni se escribe aquí */}
                        <div className={`${input} flex items-center justify-between gap-2 opacity-80`}>
                            <span className="font-mono">{t.tenant_phone ? formatPhone(t.tenant_phone) : 'Sin teléfono en el perfil'}</span>
                            {hasAccount && t.tenant_phone_synced === false && (
                                <span className="text-[10px] text-amber-300">pendiente de enviar a EvoAPI</span>
                            )}
                        </div>
                        <p className="text-[11px] text-white/30 mt-1">
                            Se edita en el perfil del crematorio (Configuración → General). Se envía solo a EvoAPI y {t.assistant_name || 'Moon'} lo da a la familia para hablar con una persona.
                        </p>
                    </div>
                    <div>
                        <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Nombre del angelito</label>
                        {dedicated ? (
                            <>
                                <div className={`${input} opacity-80`}>{curAssistant || 'Moon'}</div>
                                <p className="text-[11px] text-white/30 mt-1">
                                    Con chip propio se edita en la pestaña{' '}
                                    <button type="button" onClick={() => setSection('chip')} className="underline hover:text-white/60">Chip dedicado</button>.
                                </p>
                            </>
                        ) : (
                            <>
                                <input className={`${input} opacity-50 cursor-not-allowed`} value="Moon" disabled
                                    title="En el número compartido (PRO) el angelito siempre es «Moon». Editable solo con chip propio (ULTRA)." />
                                <p className="text-[11px] text-white/30 mt-1">🔒 Fijo en el número compartido (PRO): «Moon». Editable solo con chip propio (ULTRA).</p>
                            </>
                        )}
                    </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                    <button onClick={saveAccount} disabled={!!busy || !t.configured} className={`${btn} bg-emerald-500 hover:bg-emerald-400 text-black`}>
                        {busy === 'save' ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                        {hasAccount ? 'Guardar cambios' : 'Crear cuenta en EvoAPI'}
                    </button>
                    {hasAccount && (t.status === 'suspended' ? (
                        <button onClick={() => setStatus('active')} disabled={!!busy} className={`${btn} bg-white/10 hover:bg-white/15`}>
                            {busy === 'active' ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} Reactivar
                        </button>
                    ) : (
                        <button onClick={() => setStatus('suspended')} disabled={!!busy} className={`${btn} bg-rose-500/15 hover:bg-rose-500/25 text-rose-300`}>
                            {busy === 'suspended' ? <Loader2 size={14} className="animate-spin" /> : <Pause size={14} />} Suspender
                        </button>
                    ))}
                </div>
                {hasAccount && t.mode && t.mode !== curMode && (
                    <p className="text-xs text-amber-300">Cambiar de modo actualiza la cuenta existente (misma referencia {t.external_ref}).</p>
                )}
            </div>
            </>}

            {section === 'chip' && !(hasAccount && t.mode === 'dedicated_ultra') && (
                <div className={card}>
                    <h4 className="font-bold flex items-center gap-2"><Smartphone size={18} /> Chip dedicado (ULTRA)</h4>
                    <p className="text-sm text-white/50">
                        {hasAccount
                            ? 'Este crematorio usa el número compartido de Vinzer. Para darle su propio número, en la pestaña Moon (familias) elige «Chip propio (ULTRA)» y guarda.'
                            : 'Primero crea la cuenta en la pestaña Moon (familias) con «Chip propio (ULTRA)».'}
                    </p>
                    <button type="button" onClick={() => setSection('moon')} className={`${btn} bg-white/10 hover:bg-white/15 w-fit`}>Ir a Moon (familias)</button>
                </div>
            )}

            {section === 'chip' && hasAccount && t.mode === 'dedicated_ultra' && (
                <div className={card}>
                    <h4 className="font-bold">Asistente y respaldo</h4>
                    <div className="grid sm:grid-cols-2 gap-3">
                        <div>
                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Nombre del angelito / asistente</label>
                            <input className={input} value={curAssistant} maxLength={30} onChange={e => setAssistant(e.target.value)} placeholder="Moon" />
                            <p className="text-[11px] text-white/30 mt-1">Se presenta a la familia y firma los avisos desde el chip propio. Vacío = «Moon».</p>
                        </div>
                        <label className="flex items-start gap-3 rounded-xl border border-white/10 p-3 cursor-pointer h-fit mt-5">
                            <input type="checkbox" className="w-4 h-4 mt-0.5 accent-emerald-500" checked={curFallback} onChange={e => setFallback(e.target.checked)} />
                            <span className="text-sm">
                                Respaldo por el número de Vinzer
                                <span className="block text-xs text-white/40">Si el chip se desconecta, el aviso sale con la plantilla oficial por el número compartido.</span>
                            </span>
                        </label>
                    </div>
                    <button onClick={saveAccount} disabled={!!busy || !t.configured} className={`${btn} bg-emerald-500 hover:bg-emerald-400 text-black w-fit`}>
                        {busy === 'save' ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Guardar
                    </button>
                </div>
            )}

            {section === 'chip' && hasAccount && t.mode === 'dedicated_ultra' && (
                <div className={card}>
                    <div className="flex items-center justify-between gap-3">
                        <h4 className="font-bold flex items-center gap-2"><Smartphone size={18} /> Chip del crematorio</h4>
                        <span className={`text-[10px] uppercase font-bold px-2.5 py-1 rounded-full ${chBadge.cls}`}>{chBadge.label}</span>
                    </div>
                    <div className="text-sm text-white/60 space-y-1">
                        <div>Canal: <span className="font-mono">{t.channel_name || '—'}</span></div>
                        <div>Número vinculado: {ch?.phone ? <span className="font-mono">+{ch.phone}</span> : '—'}</div>
                    </div>

                    {qr ? (
                        <div className="flex flex-col sm:flex-row gap-6 items-center rounded-xl border border-white/10 p-4">
                            <img src={qr.img} alt="QR para vincular el WhatsApp" className={`w-56 h-56 bg-white rounded-xl p-2 ${secondsLeft === 0 ? 'opacity-30' : ''}`} />
                            <div className="space-y-3 text-sm">
                                <ol className="list-decimal list-inside text-white/70 space-y-1">
                                    <li>En el celular del crematorio abre WhatsApp.</li>
                                    <li>Ajustes → Dispositivos vinculados → Vincular un dispositivo.</li>
                                    <li>Escanea este código.</li>
                                </ol>
                                {secondsLeft > 0
                                    ? <p className="text-white/40 flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Esperando escaneo · {secondsLeft} s</p>
                                    : <p className="text-amber-300">El código venció. Genera uno nuevo.</p>}
                                <div className="flex gap-2">
                                    <button onClick={connect} disabled={!!busy} className={`${btn} bg-white/10 hover:bg-white/15`}>
                                        {busy === 'qr' ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Nuevo código
                                    </button>
                                    <button onClick={() => setQr(null)} className={`${btn} text-white/50 hover:text-white/80`}>Cerrar</button>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-wrap gap-2">
                            <button onClick={connect} disabled={!!busy} className={`${btn} bg-emerald-500 hover:bg-emerald-400 text-black`}>
                                {busy === 'qr' ? <Loader2 size={14} className="animate-spin" /> : <QrCode size={14} />} Generar QR
                            </button>
                            <button onClick={checkChannel} disabled={!!busy} className={`${btn} bg-white/10 hover:bg-white/15`}>
                                {busy === 'status' ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Consultar estado
                            </button>
                            <button onClick={disconnect} disabled={!!busy && busy !== 'confirm-unlink'}
                                className={`${btn} ${busy === 'confirm-unlink' ? 'bg-rose-500 text-white' : 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300'}`}>
                                {busy === 'unlink' ? <Loader2 size={14} className="animate-spin" /> : <Unplug size={14} />}
                                {busy === 'confirm-unlink' ? 'Confirmar desvincular' : 'Desvincular chip'}
                            </button>
                            {busy === 'confirm-unlink' && <button onClick={() => setBusy(null)} className="text-xs text-white/40 hover:text-white/70">Cancelar</button>}
                        </div>
                    )}
                    <p className="text-xs text-white/30">El QR dura unos 60 segundos: genéralo durante la videollamada con el crematorio.</p>
                </div>
            )}

            {section === 'grupos' && !hasAccount && (
                <div className={card}>
                    <p className="text-sm text-white/50">Las alertas a grupos necesitan la cuenta de WhatsApp automático: créala en la pestaña Moon (familias).</p>
                </div>
            )}

            {section === 'grupos' && hasAccount && !t.group_alerts?.plan_allows && (
                <div className={card}>
                    <p className="text-sm text-amber-200">El plan de este crematorio no incluye las alertas a grupos (PRO y ULTRA las tienen).</p>
                </div>
            )}

            {section === 'grupos' && hasAccount && (t.mode === 'dedicated_ultra' || t.group_alerts?.plan_allows) && (
                <GroupAlertsCard slug={slug} tenant={t}
                    onSaved={r => qc.setQueryData(key, (old: EvoTenant | undefined) => ({ ...(old || {}), ...r }))} />
            )}

            {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{msg.text}</p>}

            <p className="text-xs text-white/30">
                Canal compartido y lista de todos los crematorios: <Link href="/dashboard/configuracion" className="underline hover:text-white/60">Configuración → WhatsApp automático</Link>.
            </p>
        </div>
    );
}
