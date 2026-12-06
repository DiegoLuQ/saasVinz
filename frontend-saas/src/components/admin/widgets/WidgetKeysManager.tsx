"use client";

import React, { useCallback, useEffect, useState } from 'react';
import {
    Activity, AlertTriangle, Check, ChevronDown, Clock, Code2, Copy, Eye, FileCode, Globe, Info,
    KeyRound, Link2, Loader2, Plus, Power, RefreshCw, ShieldCheck, Trash2,
} from 'lucide-react';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import { apiRequest } from '@/lib/admin/api';
import {
    WIDGET_SECTION_LABELS, type WidgetSection,
    buildFormEmbedFullPage, buildFormEmbedSnippet, buildRecentPetsStandaloneTemplate, buildSectionSnippet,
    buildStandaloneTemplate, formEmbedPreviewSrc, getWidgetBaseUrl, getWidgetEndpoints,
} from '@/lib/widget/embedTemplates';
import WidgetPreview, { type WidgetPreviewData } from './WidgetPreview';

interface ApiKey {
    id: number;
    name: string;
    api_key: string;
    allowed_domains: string[];
    is_active: boolean;
    last_used_at?: string | null;
    created_at: string;
}

interface WidgetInfo {
    tenant: { id: number; name: string; slug: string };
    can_use: boolean;
    plan_name: string | null;
    allowed_plans: string[];
    can_use_form_embed?: boolean;
    form_embed_allowed_plans?: string[];
}

type Tab = 'preview' | 'install' | 'keys' | 'api';

const errMsg = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;

function formatRelativeTime(iso?: string | null): string {
    if (!iso) return 'Sin uso todavía';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return 'Sin uso todavía';
    const diffMin = Math.floor(Math.max(0, Date.now() - d.getTime()) / 60000);
    if (diffMin < 1) return 'Usada hace segundos';
    if (diffMin < 60) return `Usada hace ${diffMin} min`;
    const h = Math.floor(diffMin / 60);
    if (h < 24) return `Usada hace ${h} h`;
    const days = Math.floor(h / 24);
    if (days < 30) return `Usada hace ${days} día${days === 1 ? '' : 's'}`;
    return `Usada el ${d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' })}`;
}

const fmtDate = (iso?: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' });
};

async function copyToClipboard(text: string): Promise<boolean> {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch { /* fallback */ }
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
    } catch {
        return false;
    }
}

function CopyButton({ value, label = 'Copiar', brand = false }: { value: string; label?: string; brand?: boolean }) {
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        if (await copyToClipboard(value)) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
        }
    };
    return (
        <button type="button" onClick={copy}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all shrink-0 ${brand
                ? 'bg-[#19B5FE] text-[#020210] shadow-lg shadow-[#19B5FE]/20 hover:brightness-110'
                : 'bg-white/5 border border-white/10 text-white/80 hover:bg-white/10'}`}>
            {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copiado' : label}
        </button>
    );
}

function CodeBlock({ code, file }: { code: string; file: string }) {
    return (
        <div className="rounded-xl border border-white/10 overflow-hidden min-w-0 bg-[#020308]">
            <div className="flex items-center justify-between px-3 py-2 bg-white/[0.03] border-b border-white/5">
                <span className="text-[10px] font-mono text-white/40">{file}</span>
                <CopyButton value={code} label="Copiar código" brand />
            </div>
            <pre className="p-4 text-[11px] text-[#7fd4ff] font-mono overflow-auto max-h-80 max-w-full whitespace-pre">{code}</pre>
        </div>
    );
}

function Chip({ on, children, onClick, disabled, title }: { on: boolean; children: React.ReactNode; onClick: () => void; disabled?: boolean; title?: string }) {
    return (
        <button type="button" onClick={onClick} disabled={disabled} title={title}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${on ? 'bg-white text-[#0b1220]' : disabled ? 'text-white/25 cursor-not-allowed' : 'text-white/60 hover:text-white hover:bg-white/5'}`}>
            {children}
        </button>
    );
}

export default function WidgetKeysManager({ tenantIdentifier }: { tenantIdentifier: string }) {
    const { showToast } = useToast();
    const [info, setInfo] = useState<WidgetInfo | null>(null);
    const [keys, setKeys] = useState<ApiKey[]>([]);
    const [preview, setPreview] = useState<WidgetPreviewData | null>(null);
    const [loading, setLoading] = useState(true);
    const [tab, setTab] = useState<Tab>('preview');

    const base = `/api/internal/creator/widgets/tenants/${encodeURIComponent(tenantIdentifier)}`;
    const widgetBase = getWidgetBaseUrl();

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const [infoRes, keysRes, previewRes] = await Promise.all([
                apiRequest(`${base}/widget-info`),
                apiRequest(`${base}/api-keys`),
                apiRequest(`${base}/preview`).catch(() => null),
            ]);
            setInfo(infoRes);
            setKeys(Array.isArray(keysRes) ? keysRes : []);
            setPreview(previewRes);
        } catch (e) {
            showToast(errMsg(e, 'No se pudo cargar el widget del crematorio'), 'error');
        } finally {
            setLoading(false);
        }
    }, [base, showToast]);

    useEffect(() => { load(); }, [load]);

    const createKey = async (name: string, domains: string[]) => {
        const created = await apiRequest(`${base}/api-keys`, { method: 'POST', body: { name: name || 'Sitio web', allowed_domains: domains } });
        setKeys(prev => [created, ...prev]);
        showToast('Clave creada', 'success');
    };
    const updateKey = async (id: number, patch: Partial<ApiKey>) => {
        try {
            const updated = await apiRequest(`${base}/api-keys/${id}`, { method: 'PATCH', body: patch });
            setKeys(prev => prev.map(k => (k.id === id ? updated : k)));
            showToast('Cambios guardados', 'success');
        } catch (e) {
            showToast(errMsg(e, 'No se pudo actualizar'), 'error');
        }
    };
    const rotateKey = async (id: number) => {
        try {
            const updated = await apiRequest(`${base}/api-keys/${id}/rotate`, { method: 'POST' });
            setKeys(prev => prev.map(k => (k.id === id ? updated : k)));
            showToast('Clave regenerada: hay que actualizar el código en el sitio.', 'success');
        } catch (e) {
            showToast(errMsg(e, 'No se pudo regenerar la clave'), 'error');
        }
    };
    const deleteKey = async (id: number) => {
        try {
            await apiRequest(`${base}/api-keys/${id}`, { method: 'DELETE' });
            setKeys(prev => prev.filter(k => k.id !== id));
            showToast('Clave eliminada', 'success');
        } catch (e) {
            showToast(errMsg(e, 'No se pudo eliminar'), 'error');
        }
    };

    if (loading) {
        return <div className="flex items-center justify-center py-16 text-white/50 gap-2"><Loader2 size={18} className="animate-spin" /> Cargando…</div>;
    }

    const activeKey = keys.find(k => k.is_active) || null;
    const domain = activeKey?.allowed_domains?.[0] || 'sitio-del-crematorio.cl';
    const formSrc = info?.can_use_form_embed && activeKey ? formEmbedPreviewSrc(activeKey.api_key, widgetBase) : null;
    const formBlocked = !info?.can_use_form_embed
        ? `El formulario incrustable está disponible en ${info?.form_embed_allowed_plans?.join(' / ') || 'ULTRA'}.`
        : 'Crea o activa una clave para ver el formulario.';

    const TABS: { id: Tab; label: string; icon: React.ElementType; badge?: number }[] = [
        { id: 'preview', label: 'Vista previa', icon: Eye },
        { id: 'install', label: 'Instalar en el sitio', icon: FileCode },
        { id: 'keys', label: 'Claves y dominios', icon: KeyRound, badge: keys.length },
        { id: 'api', label: 'API', icon: Link2 },
    ];

    return (
        <div className="space-y-6">
            {/* Estado */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <StatusTile ok={!!info?.can_use} title="Widget"
                    text={info?.can_use ? `Incluido en ${info.plan_name}` : `No incluido en ${info?.plan_name || 'su plan'} (${info?.allowed_plans.join(' / ')})`} />
                <StatusTile ok={!!info?.can_use_form_embed} title="Formulario incrustable"
                    text={info?.can_use_form_embed ? 'Disponible' : `Solo ${info?.form_embed_allowed_plans?.join(' / ') || 'ULTRA'}`} />
                <StatusTile ok={!!activeKey} title="Clave activa"
                    text={activeKey ? `${activeKey.name} · ${formatRelativeTime(activeKey.last_used_at)}` : 'Sin clave activa'} />
            </div>

            {info && !info.can_use && (
                <div className="flex items-start gap-2.5 text-[13px] text-amber-200/90 bg-amber-500/5 border border-amber-500/20 rounded-2xl p-4">
                    <Info size={16} className="shrink-0 mt-0.5 text-amber-400" />
                    Puedes crear claves y ver la vista previa, pero el widget no se mostrará en el sitio hasta que el crematorio tenga un plan que lo incluya.
                </div>
            )}

            <div className="flex items-center gap-1 border-b border-white/10 overflow-x-auto overflow-y-hidden no-scrollbar">
                {TABS.map(t => {
                    const Icon = t.icon;
                    const on = tab === t.id;
                    return (
                        <button key={t.id} type="button" onClick={() => setTab(t.id)}
                            className={`relative px-4 py-3 text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap transition-colors ${on ? 'text-white' : 'text-white/45 hover:text-white/80'}`}>
                            <Icon size={15} /> {t.label}
                            {t.badge !== undefined && <span className="text-[10px] px-1.5 rounded-full bg-white/10 text-white/60">{t.badge}</span>}
                            {on && <span className="absolute left-3 right-3 bottom-0 h-0.5 rounded-full bg-[#19B5FE]" />}
                        </button>
                    );
                })}
            </div>

            {tab === 'preview' && (preview ? (
                <WidgetPreview data={preview} domain={domain} formSrc={formSrc} formBlocked={formBlocked} />
            ) : (
                <p className="text-sm text-white/50 py-10 text-center">No se pudo cargar la vista previa.</p>
            ))}

            {tab === 'install' && (
                activeKey
                    ? <InstallPanel apiKey={activeKey} keys={keys} widgetBase={widgetBase} canUseFormEmbed={!!info?.can_use_form_embed} tenantName={info?.tenant.name || ''} />
                    : <EmptyKeys onGo={() => setTab('keys')} />
            )}

            {tab === 'keys' && (
                <KeysPanel keys={keys} onCreate={createKey} onUpdate={updateKey} onRotate={rotateKey} onDelete={deleteKey} />
            )}

            {tab === 'api' && (
                activeKey ? <ApiPanel apiKey={activeKey} widgetBase={widgetBase} /> : <EmptyKeys onGo={() => setTab('keys')} />
            )}
        </div>
    );
}

function StatusTile({ ok, title, text }: { ok: boolean; title: string; text: string }) {
    return (
        <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-3.5 flex items-start gap-3 min-w-0">
            <span className={`mt-1 w-2.5 h-2.5 rounded-full shrink-0 ${ok ? 'bg-emerald-400 shadow-[0_0_10px] shadow-emerald-400/60' : 'bg-white/20'}`} />
            <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-white/40">{title}</p>
                <p className="text-sm text-white/85 truncate" title={text}>{text}</p>
            </div>
        </div>
    );
}

function EmptyKeys({ onGo }: { onGo: () => void }) {
    return (
        <div className="rounded-3xl border border-dashed border-white/10 p-10 text-center">
            <KeyRound size={36} className="mx-auto text-white/15 mb-3" />
            <p className="text-white/60 text-sm">Para instalar el widget se necesita una clave activa con el dominio del sitio.</p>
            <button type="button" onClick={onGo} className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-bold hover:brightness-110">
                <Plus size={16} /> Crear clave
            </button>
        </div>
    );
}

type InstallKind = WidgetSection | 'form';

function InstallPanel({ apiKey, keys, widgetBase, canUseFormEmbed, tenantName }: {
    apiKey: ApiKey; keys: ApiKey[]; widgetBase: string; canUseFormEmbed: boolean; tenantName: string;
}) {
    const active = keys.filter(k => k.is_active);
    const [keyId, setKeyId] = useState(apiKey.id);
    const key = active.find(k => k.id === keyId) || apiKey;
    const [kind, setKind] = useState<InstallKind>('all');
    const [limit, setLimit] = useState(8);
    const [color, setColor] = useState('');
    const [formTheme, setFormTheme] = useState<'light' | 'dark'>('light');
    const [formPage, setFormPage] = useState(false);
    const [advanced, setAdvanced] = useState(false);

    const code = kind === 'form'
        ? (formPage ? buildFormEmbedFullPage(key.api_key, widgetBase, formTheme, tenantName) : buildFormEmbedSnippet(key.api_key, widgetBase, formTheme))
        : buildSectionSnippet(key.api_key, kind, { base: widgetBase, limit, color });
    const standalone = kind === 'pets'
        ? buildRecentPetsStandaloneTemplate(key.api_key, widgetBase, limit)
        : buildStandaloneTemplate(key.api_key, widgetBase);

    return (
        <div className="space-y-5">
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
                <div className="space-y-4 min-w-0">
                    <div className="space-y-2">
                        <p className="text-xs font-bold uppercase tracking-wider text-white/45">¿Qué quieres mostrar?</p>
                        <div className="flex flex-wrap gap-1 p-1 bg-black/30 rounded-xl border border-white/10 w-fit max-w-full">
                            {(Object.keys(WIDGET_SECTION_LABELS) as WidgetSection[]).map(s => (
                                <Chip key={s} on={kind === s} onClick={() => setKind(s)}>{WIDGET_SECTION_LABELS[s]}</Chip>
                            ))}
                            <Chip on={kind === 'form'} onClick={() => setKind('form')} disabled={!canUseFormEmbed} title={canUseFormEmbed ? undefined : 'Solo ULTRA'}>
                                Formulario {!canUseFormEmbed && '· ULTRA'}
                            </Chip>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs">
                        {kind === 'pets' && (
                            <label className="flex items-center gap-2 text-white/60">Cantidad
                                <select value={limit} onChange={e => setLimit(Number(e.target.value))} className="bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-white/85">
                                    {[4, 8, 12, 16, 24].map(n => <option key={n} value={n}>{n}</option>)}
                                </select>
                            </label>
                        )}
                        {kind !== 'form' ? (
                            <label className="flex items-center gap-2 text-white/60">Color de acento
                                <input type="color" value={color || '#19b5fe'} onChange={e => setColor(e.target.value)} className="w-7 h-7 rounded-md bg-transparent border border-white/10" />
                                {color && <button type="button" onClick={() => setColor('')} className="text-white/40 hover:text-white">Quitar</button>}
                            </label>
                        ) : (
                            <>
                                <div className="flex gap-1 p-1 bg-black/30 rounded-lg border border-white/10">
                                    <Chip on={!formPage} onClick={() => setFormPage(false)}>Fragmento</Chip>
                                    <Chip on={formPage} onClick={() => setFormPage(true)}>Página completa</Chip>
                                </div>
                                <div className="flex gap-1 p-1 bg-black/30 rounded-lg border border-white/10">
                                    <Chip on={formTheme === 'light'} onClick={() => setFormTheme('light')}>Claro</Chip>
                                    <Chip on={formTheme === 'dark'} onClick={() => setFormTheme('dark')}>Oscuro</Chip>
                                </div>
                            </>
                        )}
                        {active.length > 1 && (
                            <label className="flex items-center gap-2 text-white/60">Clave
                                <select value={key.id} onChange={e => setKeyId(Number(e.target.value))} className="bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-white/85">
                                    {active.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
                                </select>
                            </label>
                        )}
                    </div>

                    <CodeBlock code={code} file={kind === 'form' && formPage ? 'index.html' : 'pegar-en-el-sitio.html'} />
                </div>

                <ol className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3 text-sm text-white/70 h-fit">
                    <li className="flex gap-3"><span className="step">1</span> Copia el código.</li>
                    <li className="flex gap-3"><span className="step">2</span>
                        <span>Pégalo en la página del sitio donde quieres que aparezca (bloque «HTML personalizado» en WordPress, Wix, etc.).</span></li>
                    <li className="flex gap-3"><span className="step">3</span>
                        <span>El sitio debe estar en los dominios de la clave: <strong className="text-white/90 break-all">{key.allowed_domains.join(', ')}</strong> (con o sin «www.»).</span></li>
                    <li className="flex gap-3 text-white/50 text-xs"><ShieldCheck size={15} className="shrink-0 text-emerald-400" />
                        Se actualiza solo: planes, productos y precios nuevos aparecen en ~1 minuto.</li>
                    <style>{'.step{flex:none;width:22px;height:22px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;background:rgba(25,181,254,.15);color:#7dd3fc}'}</style>
                </ol>
            </div>

            {kind !== 'form' && kind !== 'tracking' && (
                <div className="rounded-2xl border border-white/10">
                    <button type="button" onClick={() => setAdvanced(v => !v)} className="w-full flex items-center justify-between px-4 py-3 text-sm font-bold text-white/60 hover:text-white">
                        <span className="flex items-center gap-2"><Code2 size={15} /> Avanzado: plantilla HTML/CSS/JS sin script externo</span>
                        <ChevronDown size={16} className={`transition-transform ${advanced ? 'rotate-180' : ''}`} />
                    </button>
                    {advanced && (
                        <div className="px-4 pb-4 space-y-3">
                            <p className="text-xs text-amber-200/80 flex items-start gap-2">
                                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                                El diseño queda copiado en el sitio: no recibe mejoras de Vinzer (los datos sí se actualizan). Úsala solo si el sitio no permite cargar scripts externos.
                            </p>
                            <CodeBlock code={standalone} file="vinzer-widget-completo.html" />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

function KeysPanel({ keys, onCreate, onUpdate, onRotate, onDelete }: {
    keys: ApiKey[];
    onCreate: (name: string, domains: string[]) => Promise<void>;
    onUpdate: (id: number, patch: Partial<ApiKey>) => void;
    onRotate: (id: number) => void;
    onDelete: (id: number) => void;
}) {
    const { showToast } = useToast();
    const [showForm, setShowForm] = useState(keys.length === 0);
    const [name, setName] = useState('Sitio web');
    const [domains, setDomains] = useState('');
    const [creating, setCreating] = useState(false);

    const create = async () => {
        const list = domains.split(/[\n,]/).map(d => d.trim()).filter(Boolean);
        if (!list.length) return showToast('Agrega al menos un dominio', 'error');
        setCreating(true);
        try {
            await onCreate(name.trim(), list);
            setShowForm(false);
            setName('Sitio web');
            setDomains('');
        } catch (e) {
            showToast(errMsg(e, 'No se pudo crear la clave'), 'error');
        } finally {
            setCreating(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-white/50 max-w-xl">
                    Cada clave funciona solo en sus dominios. Es pública por diseño (va en el código del sitio): la protección son los dominios y poder desactivarla al instante.
                </p>
                {!showForm && (
                    <button type="button" onClick={() => setShowForm(true)}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white font-bold text-sm hover:brightness-110">
                        <Plus size={16} /> Nueva clave
                    </button>
                )}
            </div>

            {showForm && (
                <div className="rounded-2xl p-5 border border-primary/25 bg-primary/[0.04] space-y-4">
                    <h4 className="font-bold flex items-center gap-2 text-white"><KeyRound size={16} className="text-primary" /> Nueva clave</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <label className="space-y-1.5 block">
                            <span className="text-xs font-bold uppercase tracking-wider text-white/50">Nombre interno</span>
                            <input value={name} onChange={e => setName(e.target.value)} placeholder="Sitio web principal"
                                className="w-full bg-black/20 border border-white/10 rounded-xl py-2.5 px-3 text-sm outline-none focus:border-primary/50" />
                        </label>
                        <label className="space-y-1.5 block">
                            <span className="text-xs font-bold uppercase tracking-wider text-white/50">Dominio del sitio (uno por línea)</span>
                            <textarea value={domains} onChange={e => setDomains(e.target.value)} rows={2} placeholder="mi-crematorio.cl"
                                className="w-full bg-black/20 border border-white/10 rounded-xl py-2.5 px-3 text-sm outline-none focus:border-primary/50 font-mono" />
                        </label>
                    </div>
                    <p className="text-[12px] text-white/45 flex items-start gap-2"><ShieldCheck size={14} className="shrink-0 mt-0.5 text-emerald-400" />
                        Basta con «mi-crematorio.cl»: la versión con «www.» queda incluida. No se aceptan comodines ni IPs.</p>
                    <div className="flex gap-2 justify-end">
                        {keys.length > 0 && <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2.5 rounded-xl text-sm font-bold text-white/60 hover:text-white">Cancelar</button>}
                        <button type="button" onClick={create} disabled={creating}
                            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-white font-bold text-sm disabled:opacity-50 hover:brightness-110">
                            {creating ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />} Crear clave
                        </button>
                    </div>
                </div>
            )}

            {keys.map(k => (
                <KeyCard key={k.id} apiKey={k}
                    onToggle={() => onUpdate(k.id, { is_active: !k.is_active })}
                    onSaveDomains={d => onUpdate(k.id, { allowed_domains: d })}
                    onRotate={() => onRotate(k.id)} onDelete={() => onDelete(k.id)} />
            ))}
        </div>
    );
}

function KeyCard({ apiKey, onToggle, onSaveDomains, onRotate, onDelete }: {
    apiKey: ApiKey;
    onToggle: () => void;
    onSaveDomains: (domains: string[]) => void;
    onRotate: () => void;
    onDelete: () => void;
}) {
    const saved = (apiKey.allowed_domains || []).join('\n');
    const [domainsText, setDomainsText] = useState(saved);
    const [savedFrom, setSavedFrom] = useState(saved);
    if (saved !== savedFrom) { setSavedFrom(saved); setDomainsText(saved); }
    const [confirm, setConfirm] = useState<'rotate' | 'delete' | null>(null);

    const parsed = domainsText.split(/[\n,]/).map(d => d.trim()).filter(Boolean);
    const changed = parsed.join(',') !== (apiKey.allowed_domains || []).join(',');
    const used = Boolean(apiKey.last_used_at);

    return (
        <div className={`rounded-2xl border p-5 space-y-4 min-w-0 transition-opacity ${apiKey.is_active ? 'border-white/10 bg-white/[0.02]' : 'border-white/5 opacity-60'}`}>
            <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-bold text-white">{apiKey.name}</h4>
                        <span className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full ${apiKey.is_active ? 'bg-emerald-500/15 text-emerald-400' : 'bg-white/10 text-white/40'}`}>
                            {apiKey.is_active ? 'Activa' : 'Inactiva'}
                        </span>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-white/45 mt-1 flex-wrap">
                        <span className="inline-flex items-center gap-1"><Activity size={12} className={used ? 'text-emerald-400' : 'text-white/30'} /> {formatRelativeTime(apiKey.last_used_at)}</span>
                        {apiKey.created_at && <span className="inline-flex items-center gap-1"><Clock size={11} /> Creada el {fmtDate(apiKey.created_at)}</span>}
                    </div>
                </div>
                <div className="flex items-center gap-1.5">
                    <IconBtn onClick={onToggle} title={apiKey.is_active ? 'Desactivar' : 'Activar'}><Power size={15} /></IconBtn>
                    <IconBtn onClick={() => setConfirm('rotate')} title="Regenerar clave"><RefreshCw size={15} /></IconBtn>
                    <IconBtn onClick={() => setConfirm('delete')} title="Eliminar" danger><Trash2 size={15} /></IconBtn>
                </div>
            </div>

            {confirm && (
                <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl p-3 border ${confirm === 'delete' ? 'bg-red-500/5 border-red-500/20' : 'bg-amber-500/5 border-amber-500/20'}`}>
                    <span className={`text-sm flex items-start gap-2 ${confirm === 'delete' ? 'text-red-200' : 'text-amber-200'}`}>
                        <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                        {confirm === 'delete'
                            ? '¿Eliminar esta clave? El widget dejará de funcionar en el sitio.'
                            : '¿Regenerar la clave? La actual deja de funcionar de inmediato y hay que actualizar el código del sitio.'}
                    </span>
                    <div className="flex gap-2 shrink-0 self-end sm:self-auto">
                        <button type="button" onClick={() => setConfirm(null)} className="px-3 py-1.5 rounded-lg text-xs font-bold text-white/60 hover:text-white">Cancelar</button>
                        <button type="button" onClick={() => { const c = confirm; setConfirm(null); if (c === 'delete') onDelete(); else onRotate(); }}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${confirm === 'delete' ? 'bg-red-500 text-white' : 'bg-amber-500 text-[#020210]'}`}>
                            {confirm === 'delete' ? 'Eliminar' : 'Regenerar'}
                        </button>
                    </div>
                </div>
            )}

            <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5 min-w-0">
                    <span className="text-xs font-bold uppercase tracking-wider text-white/45">Clave pública</span>
                    <div className="flex items-center gap-2">
                        <code className="flex-1 min-w-0 truncate bg-black/30 border border-white/10 rounded-xl py-2.5 px-3 text-xs text-white/80 font-mono" title={apiKey.api_key}>{apiKey.api_key}</code>
                        <CopyButton value={apiKey.api_key} />
                    </div>
                </div>
                <div className="space-y-1.5 min-w-0">
                    <span className="text-xs font-bold uppercase tracking-wider text-white/45 flex items-center gap-1.5"><Globe size={12} /> Dominios autorizados</span>
                    <textarea value={domainsText} onChange={e => setDomainsText(e.target.value)} rows={Math.max(1, Math.min(4, parsed.length || 1))}
                        className="w-full bg-black/20 border border-white/10 rounded-xl py-2.5 px-3 text-sm outline-none focus:border-primary/50 font-mono resize-y" />
                    {changed && (
                        <div className="flex items-center justify-end gap-3">
                            {!parsed.length && <span className="text-[11px] text-amber-300/80">Debe quedar al menos un dominio.</span>}
                            <button type="button" onClick={() => onSaveDomains(parsed)} disabled={!parsed.length}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-bold disabled:opacity-40">
                                <Check size={13} /> Guardar dominios
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

function IconBtn({ children, onClick, title, danger }: { children: React.ReactNode; onClick: () => void; title: string; danger?: boolean }) {
    return (
        <button type="button" onClick={onClick} title={title} aria-label={title}
            className={`p-2 rounded-lg transition-all ${danger ? 'text-red-400/80 hover:bg-red-500/10 hover:text-red-300' : 'text-white/60 bg-white/5 border border-white/10 hover:bg-white/10 hover:text-white'}`}>
            {children}
        </button>
    );
}

function ApiPanel({ apiKey, widgetBase }: { apiKey: ApiKey; widgetBase: string }) {
    const endpoints = getWidgetEndpoints(apiKey.api_key, widgetBase);
    return (
        <div className="space-y-3">
            <p className="text-sm text-white/50">
                Para desarrolladores que quieran armar su propio diseño. Responden JSON y solo aceptan llamadas desde los dominios de la clave.
            </p>
            {endpoints.map(ep => (
                <div key={ep.label} className="bg-black/20 border border-white/10 rounded-xl p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-[#19B5FE]/15 text-[#19B5FE]">{ep.method}</span>
                            <span className="text-xs font-bold text-white">{ep.label}</span>
                        </div>
                        <CopyButton value={ep.url} />
                    </div>
                    <code className="block text-[11px] text-white/60 font-mono break-all">{ep.url}</code>
                    <p className="text-[11px] text-white/40">{ep.description}</p>
                </div>
            ))}
        </div>
    );
}
