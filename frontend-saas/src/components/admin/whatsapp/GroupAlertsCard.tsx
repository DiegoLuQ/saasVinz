"use client";

/**
 * Ficha del crematorio → WhatsApp → «Alertas al grupo del equipo» (PRO y ULTRA; publica el bot
 * administrador del grupo en EvoAPI, los grupos los asigna EvoAPI a cada crematorio).
 * Los grupos vienen de EvoAPI: los de este crematorio (GET /v1/accounts/{code}/groups o asignados
 * a su cuenta) y los compartidos «Global» (GET /v1/broadcast/groups, pensados para los grupos del
 * dueño del SaaS). También se puede escribir el código a mano. Nunca se acepta el grupo de otro
 * crematorio. Se muestra la URL exacta a la que se publica.
 * «Probar» publica la tarjeta de ejemplo de cada evento. Backend: app/services/whatsapp_group_alerts.py.
 */
import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { AlertTriangle, CheckCircle2, Copy, Eye, Globe2, ListChecks, Loader2, Megaphone, QrCode, RefreshCw, Send, Users } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { formatChileDate, formatChileTime } from '@/lib/dates';
import { GROUP_BLOCK_LABEL, GROUP_DELIVERY_LABEL, type EvoGroup, type EvoTenant, type GroupHealth } from '@/lib/admin/whatsappEvo';
import { GroupMembers, HealthBadge, HistoryList, PreviewModal } from './GroupAlertsExtras';
import GroupSetupGuide, { guideConfirmedAt } from './GroupSetupGuide';

const card = 'bg-white/5 border border-white/10 rounded-2xl p-6 space-y-4';
const select = 'bg-[#0a192f] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500 max-w-[260px]';
const btn = 'px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 transition-all disabled:opacity-40';

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;

export default function GroupAlertsCard({ slug, tenant, onSaved }: {
    slug: string;
    tenant: EvoTenant;
    onSaved: (t: EvoTenant) => void;
}) {
    const ga = tenant.group_alerts;
    const qc = useQueryClient();
    const groupsQ = useQuery<{ groups: EvoGroup[]; health: Record<string, GroupHealth>; publish_url?: string | null; checked_at: string }>({
        queryKey: ['creator-whatsapp-groups', slug],
        queryFn: () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/groups`),
        retry: false,
        staleTime: 60_000,
        enabled: !!tenant.account_code,
    });
    const [enabled, setEnabled] = useState<boolean | null>(null);
    const [routes, setRoutes] = useState<Record<string, string | null> | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [qrFor, setQrFor] = useState<string | null>(null);
    const [membersFor, setMembersFor] = useState<string | null>(null);
    const [guide, setGuide] = useState(false);
    const [confirmedAt, setConfirmedAt] = useState<string | null>(() => guideConfirmedAt(slug));
    const [preview, setPreview] = useState<string | null>(null);
    const [manualFor, setManualFor] = useState<string | null>(null); // evento con el código escrito a mano
    const healthQ = useQuery<{ publish_url?: string | null }>({
        queryKey: ['creator-whatsapp-group-health', slug],
        queryFn: () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/group-alerts/health`),
        retry: false,
        staleTime: 300_000,
        enabled: !!tenant.account_code && groupsQ.isError,
    });
    if (!ga) return null;

    const groups = groupsQ.data?.groups ?? [];
    const ownGroups = groups.filter(g => g.scope !== 'global');
    const globalGroups = groups.filter(g => g.scope === 'global');
    const publishUrl = groupsQ.data?.publish_url ?? healthQ.data?.publish_url ?? null;
    const byCode = Object.fromEntries(groups.map(g => [g.group_code, g]));
    const curEnabled = enabled ?? ga.enabled;
    const curRoutes = routes ?? ga.routes;
    const dirty = curEnabled !== ga.enabled || Object.keys(curRoutes).some(k => (curRoutes[k] || null) !== (ga.routes[k] || null));

    const run = async (name: string, fn: () => Promise<EvoTenant>, ok: string) => {
        setBusy(name); setMsg(null);
        try {
            onSaved(await fn());
            setEnabled(null); setRoutes(null);
            setMsg({ ok: true, text: ok });
        } catch (e) {
            setMsg({ ok: false, text: errText(e, 'No se pudo completar la acción') });
            // Un envío fallido igual queda en el historial (y puede marcar el grupo como roto)
            qc.invalidateQueries({ queryKey: ['creator-whatsapp-tenant', slug] });
            groupsQ.refetch();
        }
        finally { setBusy(null); }
    };

    const save = () => run('save', () => apiRequest(`/api/internal/creator/whatsapp/tenants/${slug}/group-alerts`, {
        method: 'PUT', body: { enabled: curEnabled, routes: curRoutes },
    }), 'Alertas al grupo guardadas');

    const test = async (key: string, name: string) => {
        setBusy(`test:${key}`); setMsg(null);
        try {
            const r: EvoTenant & { test_result?: { http_status?: number } } = await apiRequest(
                `/api/internal/creator/whatsapp/tenants/${slug}/group-alerts/test?event=${encodeURIComponent(key)}`, { method: 'POST' });
            onSaved(r);
            setMsg({ ok: true, text: `HTTP ${r.test_result?.http_status ?? 200} · Tarjeta de prueba «${name}» publicada en el grupo` });
        } catch (e) {
            setMsg({ ok: false, text: errText(e, 'No se pudo completar la acción') });
            qc.invalidateQueries({ queryKey: ['creator-whatsapp-tenant', slug] });
            groupsQ.refetch();
        } finally { setBusy(null); }
    };

    const anySending = ga.catalog.some(e => !e.blocked);
    const names = Object.fromEntries(ga.catalog.map(e => [e.key, e.name]));
    // Conexión de cada evento con su grupo: la calcula el backend al listar los grupos. Si EvoAPI
    // no respondió, solo se sabe lo guardado (ruta rota por un rechazo).
    const healthOf = (key: string, code: string | null, brokenErr?: string | null): GroupHealth | undefined => {
        const saved = ga.routes[key] || null;
        if ((code || null) !== saved) return undefined; // cambio sin guardar
        if (groupsQ.data?.health) return groupsQ.data.health[key];
        if (!saved) return { state: 'none', reason: 'no_group' };
        if (groupsQ.isError) return brokenErr
            ? { state: 'bad', reason: 'send_rejected', error: brokenErr }
            : { state: 'unknown', reason: 'evoapi_unreachable' };
        return undefined;
    };
    const copy = (text: string) => { navigator.clipboard?.writeText(text).catch(() => undefined); };

    return (
        <div className={card}>
            <div className="flex items-start justify-between gap-3">
                <div>
                    <h4 className="font-bold flex items-center gap-2"><Users size={18} /> Alertas al grupo del equipo</h4>
                    <p className="text-xs text-white/40 mt-1">
                        Cada evento publica una tarjeta en el grupo de WhatsApp que elijas (la publica el bot administrador del grupo en EvoAPI). Contrato y encendido
                        global: <Link href="/dashboard/configuracion" className="underline hover:text-white/70">Configuración → WhatsApp automático</Link>.
                    </p>
                </div>
                <div className="flex flex-col items-end gap-2 shrink-0">
                    <span className={`text-[10px] uppercase font-bold px-2.5 py-1 rounded-full ${anySending ? 'text-emerald-400 bg-emerald-500/10' : 'text-white/40 bg-white/5'}`}>
                        {anySending ? 'Enviando' : 'Apagada'}
                    </span>
                    <button type="button" onClick={() => setGuide(true)}
                        className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 flex items-center gap-1.5">
                        <ListChecks size={12} /> {confirmedAt ? 'Configuración lista ✓' : 'Guía paso a paso'}
                    </button>
                </div>
            </div>

            {ga.blocked && (
                <p className="text-sm text-amber-200 flex gap-2"><AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    {ga.blocked === 'not_in_plan'
                        ? 'El plan no incluye «Alerta al grupo de WhatsApp» (Planes → Configurar características → Operaciones).'
                        : GROUP_BLOCK_LABEL[ga.blocked]}
                </p>
            )}

            {/* Grupos de la cuenta en EvoAPI */}
            <div className="rounded-xl border border-white/10 px-4 py-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs uppercase font-bold text-white/40">Grupos en EvoAPI</span>
                    <button type="button" onClick={() => groupsQ.refetch()} disabled={groupsQ.isFetching}
                        className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 flex items-center gap-1.5 disabled:opacity-40">
                        {groupsQ.isFetching ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Actualizar
                    </button>
                </div>
                {groupsQ.isLoading ? (
                    <p className="text-xs text-white/40 flex items-center gap-2"><Loader2 size={12} className="animate-spin" /> Consultando EvoAPI…</p>
                ) : groupsQ.isError ? (
                    <p className="text-xs text-rose-300">No se pudo consultar los grupos ({errText(groupsQ.error, 'EvoAPI no respondió')}). Se mantienen los grupos guardados.</p>
                ) : !ownGroups.length && !globalGroups.length ? (
                    <p className="text-xs text-amber-200">
                        Sin grupo asignado en EvoAPI. EvoAPI crea el grupo y lo vincula a este crematorio; luego pulsa Actualizar.{' '}
                        <button type="button" onClick={() => setGuide(true)} className="underline font-bold">Ver el paso a paso</button>
                    </p>
                ) : (
                    <div className="space-y-1.5">
                        {[...ownGroups, ...globalGroups].map((g, i) => (
                            <div key={g.group_code} className="text-xs">
                                {i === 0 && ownGroups.length > 0 && <p className="text-[10px] uppercase font-bold text-white/30 mb-1">Exclusivos de este crematorio</p>}
                                {i === ownGroups.length && globalGroups.length > 0 && (
                                    <p className="text-[10px] uppercase font-bold text-violet-300/80 mt-3 mb-1 flex items-center gap-1">
                                        <Globe2 size={11} /> Compartidos (Global) · solo para tus grupos de dueño, nunca para los crematorios
                                    </p>
                                )}
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold">{g.name}</span>
                                    <span className="font-mono text-white/35">{g.group_code}</span>
                                    {g.participants != null && <span className="text-white/40">{g.participants} participantes</span>}
                                    {g.scope === 'global' && (
                                        <span className="text-[10px] uppercase font-bold text-violet-300" title="Grupo sin dueño en EvoAPI: pueden publicar varios crematorios o programas">Compartido</span>
                                    )}
                                    {g.is_managed_broadcast && (
                                        <span className="text-[10px] uppercase font-bold text-emerald-300" title="Lo administra EvoAPI y publica su bot admin">Administrado por EvoAPI</span>
                                    )}
                                    {g.is_admin === false && !g.is_managed_broadcast && (
                                        <span className="text-[10px] uppercase font-bold text-amber-300" title="El chip no es administrador del grupo">Chip sin admin</span>
                                    )}
                                    {g.announce_only && (
                                        <span className="text-[10px] uppercase font-bold text-sky-300 flex items-center gap-1" title="Solo los administradores escriben">
                                            <Megaphone size={11} /> Solo anuncios
                                        </span>
                                    )}
                                    <button type="button" onClick={() => setMembersFor(membersFor === g.group_code ? null : g.group_code)}
                                        className="text-white/50 hover:text-white flex items-center gap-1">
                                        <Users size={11} /> {membersFor === g.group_code ? 'Ocultar miembros' : 'Ver miembros'}
                                    </button>
                                    {g.invite_url && (
                                        <>
                                            <button type="button" onClick={() => copy(g.invite_url!)} className="text-white/50 hover:text-white flex items-center gap-1">
                                                <Copy size={11} /> Copiar invitación
                                            </button>
                                            <button type="button" onClick={() => setQrFor(qrFor === g.group_code ? null : g.group_code)}
                                                className="text-white/50 hover:text-white flex items-center gap-1">
                                                <QrCode size={11} /> QR
                                            </button>
                                        </>
                                    )}
                                </div>
                                {membersFor === g.group_code && <GroupMembers slug={slug} group={g.group_code} />}
                                {qrFor === g.group_code && g.invite_url && (
                                    <div className="mt-2 flex items-center gap-3">
                                        <div className="bg-white p-2 rounded-lg"><QRCodeSVG value={g.invite_url} size={132} /></div>
                                        <p className="text-white/40 max-w-xs">El personal escanea este QR para unirse al grupo. Conviene activar «Aprobar nuevos participantes» en WhatsApp.</p>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>

            <div className="rounded-xl border border-white/10 px-4 py-2.5 text-xs flex flex-wrap items-center gap-2">
                <span className="uppercase font-bold text-white/40">Se envía a</span>
                {publishUrl ? (
                    <>
                        <span className="font-mono text-white/80 break-all"><b className="text-emerald-300">POST</b> {publishUrl}</span>
                        <button type="button" onClick={() => copy(publishUrl)} className="text-white/50 hover:text-white flex items-center gap-1"><Copy size={11} /> Copiar</button>
                    </>
                ) : <span className="text-white/40">EvoAPI sin URL configurada</span>}
                <span className="basis-full text-[11px] text-white/30">
                    Con la URL y la API Key de Configuración → WhatsApp automático → General (las mismas para todos los crematorios).
                </span>
            </div>

            <label className="flex items-center gap-2 text-sm cursor-pointer w-fit">
                <input type="checkbox" className="w-4 h-4 accent-emerald-500" checked={curEnabled} onChange={e => setEnabled(e.target.checked)} />
                Alertas activadas en este crematorio
            </label>

            <div className="rounded-xl border border-white/10 divide-y divide-white/5">
                {ga.catalog.map(ev => {
                    const last = ga.last[ev.key];
                    const value = curRoutes[ev.key] || '';
                    const saved = ga.routes[ev.key];
                    // Un grupo guardado que EvoAPI ya no lista se sigue mostrando (para no perderlo en silencio)
                    const missing = !!value && !groupsQ.isError && !groupsQ.isLoading && !byCode[value];
                    return (
                        <div key={ev.key} className="px-3 py-2.5 flex flex-wrap items-center gap-3">
                            <div className="flex-1 min-w-[200px] text-sm">
                                {ev.name}
                                {ev.status === 'soon' && <span className="ml-2 text-[10px] uppercase font-bold text-amber-300">Próximamente</span>}
                                <span className="block text-[11px] text-white/35">
                                    {ev.blocked ? GROUP_BLOCK_LABEL[ev.blocked] : `Se envía a ${byCode[ev.group_code || '']?.name || ev.group_code}`}
                                    {last && (
                                        <span className={last.ok ? 'text-emerald-300/80' : 'text-rose-300'}>
                                            {' · '}Último{last.test ? ' (prueba)' : ''}: {formatChileDate(last.at)} {formatChileTime(last.at)}{' '}
                                            {last.ok ? GROUP_DELIVERY_LABEL[last.delivery || 'accepted'].toLowerCase()
                                                : `falló: ${last.error}`}
                                            {last.attempts && last.attempts > 1 ? ` (${last.attempts} intentos)` : ''}
                                        </span>
                                    )}
                                </span>
                                <HealthBadge health={healthOf(ev.key, value || null, ev.broken?.error)} />
                                {missing && !healthOf(ev.key, value || null, ev.broken?.error) && (
                                    <span className="block text-[11px] text-amber-300">No aparece en la lista de EvoAPI: guarda y pulsa «Probar» para confirmar que existe.</span>
                                )}
                                {value && byCode[value]?.scope === 'global' && (
                                    <span className="block text-[11px] text-violet-300 flex items-center gap-1">
                                        <Globe2 size={11} /> Grupo compartido: úsalo solo para tus propios grupos, nunca para que un crematorio vea datos de otro.
                                    </span>
                                )}
                            </div>
                            {manualFor === ev.key ? (
                                <div className="flex items-center gap-1.5">
                                    <input className={`${select} font-mono w-[200px]`} autoFocus placeholder="grp_codigo_del_grupo" maxLength={80}
                                        value={value} onChange={e => setRoutes({ ...curRoutes, [ev.key]: e.target.value.replace(/\s/g, '') || null })} />
                                    <button type="button" onClick={() => setManualFor(null)} className="text-[11px] text-white/50 hover:text-white">Lista</button>
                                </div>
                            ) : (
                                <select className={select} value={value}
                                    onChange={e => {
                                        if (e.target.value === '__manual__') { setManualFor(ev.key); return; }
                                        setRoutes({ ...curRoutes, [ev.key]: e.target.value || null });
                                    }}>
                                    <option value="">No enviar</option>
                                    {ownGroups.length > 0 && (
                                        <optgroup label="Exclusivos de este crematorio">
                                            {ownGroups.map(g => <option key={g.group_code} value={g.group_code}>{g.name}</option>)}
                                        </optgroup>
                                    )}
                                    {globalGroups.length > 0 && (
                                        <optgroup label="Compartidos (Global) · solo dueño">
                                            {globalGroups.map(g => <option key={g.group_code} value={g.group_code}>{g.name}</option>)}
                                        </optgroup>
                                    )}
                                    {value && !byCode[value] && <option value={value}>{value} (escrito a mano)</option>}
                                    <option value="__manual__">✎ Escribir código a mano…</option>
                                </select>
                            )}
                            <button type="button" onClick={() => setPreview(ev.key)} disabled={!saved}
                                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/15 flex items-center gap-1.5 disabled:opacity-40"
                                title={saved ? 'Ver el JSON que se enviaría a EvoAPI (no publica nada)' : 'Elige y guarda un grupo primero'}>
                                <Eye size={12} /> Vista previa
                            </button>
                            <button onClick={() => test(ev.key, ev.name)} disabled={!!busy || dirty || !ev.can_test}
                                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/15 flex items-center gap-1.5 disabled:opacity-40"
                                title={ev.mode === 'pull' ? 'Lo publica EvoAPI en sus horarios: revisa la vista previa' : dirty ? 'Guarda primero' : !ev.can_test ? 'Necesita el plan, la cuenta activa y un grupo elegido' : 'Publica la tarjeta de ejemplo en ese grupo'}>
                                {busy === `test:${ev.key}` ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Probar
                            </button>
                        </div>
                    );
                })}
            </div>

            <div className="flex flex-wrap gap-2">
                <button onClick={save} disabled={!!busy || !dirty} className={`${btn} bg-emerald-500 hover:bg-emerald-400 text-black`}>
                    {busy === 'save' ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Guardar
                </button>
            </div>

            {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{msg.text}</p>}

            <HistoryList history={ga.history || []} names={names} />

            {preview && <PreviewModal slug={slug} event={preview} onClose={() => setPreview(null)} />}
            {guide && (
                <GroupSetupGuide slug={slug} tenant={tenant} groups={groups} groupsError={groupsQ.isError}
                    groupsLoading={groupsQ.isFetching} onRefresh={() => groupsQ.refetch()}
                    onClose={() => setGuide(false)} onConfirmed={() => setConfirmedAt(guideConfirmedAt(slug))} />
            )}
        </div>
    );
}
