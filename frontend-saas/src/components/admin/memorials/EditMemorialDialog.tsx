'use client';

/**
 * Admin → Memoriales → «Editar memorial»: datos, diseño (los altares que incluye el plan elegido),
 * fotos y acceso, con vista previa en vivo.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Calendar, Check, ExternalLink, KeyRound, Loader2, Lock, Monitor, RefreshCw, Route, Settings2, Smartphone, X } from 'lucide-react';
import FormFileUpload from '@/components/forms/FormFileUpload';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { apiRequest } from '@/lib/admin/api';
import { getMemorialBaseUrl } from '@/lib/publicUrls';
import { getPublicMemorialPath } from '@/lib/memorialUrls';
import { MEMORIAL_SCENARIOS, normalizeMemorialBg } from '@/lib/memorialDesign';
import {
    formatPrice, paidCredit, priceForMemorial, planWithScenario, scenariosOf, useMemorialPlans, type MemorialPlanFeatures,
} from '@/lib/memorialPlans';

export interface AdminMemorial {
    id: number;
    id_recuerdo: string;
    /** Mensajes de la familia/visitas: con alguno el memorial no se puede eliminar. */
    dedications_count?: number;
    pet_name: string;
    pet_image_url: string | null;
    customer_name: string;
    customer_location?: string | null;
    /** «¿Cómo nos conociste?» */
    heard_from?: string | null;
    tenant_name: string;
    tenant_slug: string;
    tenant_id: number;
    short_code?: string | null;
    plan_price?: number | null;
    plan_currency?: string | null;
    plan_billing?: string | null;
    renewal_price?: number | null;
    is_founder?: boolean;
    /** Comparte el contrato de otro memorial (plan y vigencia se cambian en ese) */
    principal_id?: number | null;
    renewable?: boolean;
    plan: string | null;
    status: string;
    valid_until: string | null;
    dedicatoria: string | null;
    main_image_url: string | null;
    lista_imagenes: string[] | null;
    diseno?: {
        color_fondo?: string;
        particulas?: string;
        tema?: string;
        tipo_diseno?: string;
    } | null;
    access_key?: string | null;
    created_at: string;
    /** Seguimiento de la última orden de la mascota; null si el memorial no tiene orden. */
    tracking_url?: string | null;
    /** Solo sin publicar: pase temporal para la vista previa. */
    preview_key?: string | null;
    order_number?: string | null;
}

export interface AssignablePlan {
    id: number;
    name: string;
    name_db: string;
    features?: Partial<MemorialPlanFeatures> | null;
}

const SCENARIO_LOOK: Record<string, { icon: string; bg: string }> = {
    normal: { icon: '🕯️', bg: 'linear-gradient(135deg,#fdfbf7,#ebe0cd)' },
    altar: { icon: '🏛️', bg: 'radial-gradient(circle at 50% 30%,#78350f,#0d0c11 75%)' },
    cielo: { icon: '☁️', bg: 'linear-gradient(180deg,#7dd3fc,#f0f9ff)' },
    constelacion: { icon: '🌌', bg: 'radial-gradient(circle at 50% 25%,#3b4a8c,#050712 80%)' },
};

// Diseños antiguos: ya no se ofrecen, solo se muestran en los memoriales que los tienen guardados.
const OLD_LAYOUTS: Record<string, string> = {
    editorial: 'Editorial', carta: 'Carta', cinematico: 'Cinemático', galeria: 'Galería', minimalista: 'Minimalista',
};

const THEMES = [
    { id: 'claro', label: 'Claro', color: '#FDFBF7' },
    { id: 'oscuro', label: 'Oscuro', color: '#0a192f' },
    { id: 'cielo', label: 'Cielo', color: '#7dd3fc' },
    { id: 'nocturno', label: 'Cosmos', color: '#1b2448' },
    { id: 'otono', label: 'Atardecer', color: '#fdba74' },
    { id: 'jardin', label: 'Bosque', color: '#a7f3d0' },
    { id: 'esmeralda', label: 'Esmeralda', color: '#064e3b' },
    { id: 'dorado', label: 'Dorado', color: '#b45309' },
    { id: 'rosado', label: 'Rosado', color: '#9f1239' },
    { id: 'safiro', label: 'Zafiro', color: '#1e3a8a' },
    { id: 'orange', label: 'Naranja', color: '#c2410c' },
];

const EFFECTS = [
    { id: 'ninguna', label: 'Ninguno' },
    { id: 'estrellas', label: 'Estrellas' },
    { id: 'plumas', label: 'Plumas' },
    { id: 'flores', label: 'Pétalos' },
    { id: 'nieve', label: 'Nieve' },
];

const STATUSES = [
    { id: 'active', label: 'Activo', cls: 'text-emerald-300' },
    { id: 'pending', label: 'Pendiente de pago', cls: 'text-amber-300' },
    { id: 'expired', label: 'Vencido', cls: 'text-rose-300' },
    { id: 'archived', label: 'Archivado', cls: 'text-slate-300' },
];

const toForm = (m: AdminMemorial) => ({
    plan: (m.plan || '').toLowerCase(),
    valid_until: m.valid_until ? m.valid_until.split('T')[0] : '',
    status: m.status,
    pet_name: m.pet_name,
    pet_image_url: m.pet_image_url || '',
    main_image_url: m.main_image_url || '',
    dedicatoria: m.dedicatoria || '',
    tipo_diseno: m.diseno?.tipo_diseno || 'normal',
    tema: m.diseno?.tema || 'claro',
    particulas: m.diseno?.particulas || 'ninguna',
    color_fondo: normalizeMemorialBg(m.diseno?.color_fondo),
    access_key: m.access_key || '',
});
type FormState = ReturnType<typeof toForm>;

const previewUrl = (m: AdminMemorial, f: FormState) => {
    const params = new URLSearchParams({
        preview_layout: f.tipo_diseno,
        preview_theme: f.tema,
        preview_particles: f.particulas,
        // Siempre presente: vacío = previsualizar sin color propio
        preview_bg: f.color_fondo || '',
        ...(m.preview_key ? { preview_key: m.preview_key } : {}),
    });
    const slug = m.pet_name.toLowerCase().replace(/\s+/g, '-');
    return `${getMemorialBaseUrl()}/memorials/v/${m.tenant_slug}/${encodeURIComponent(slug)}/${m.id_recuerdo}?${params.toString()}`;
};

const inputCls = 'h-10 w-full rounded-lg border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:border-sky-400 [color-scheme:dark]';
const optionCls = 'bg-[#141927] text-white';

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
    return (
        <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
            <div>
                <h3 className="text-sm font-bold text-white">{title}</h3>
                {hint && <p className="mt-0.5 text-xs text-white/50">{hint}</p>}
            </div>
            {children}
        </section>
    );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <label className="block space-y-1.5">
            <span className="block text-xs font-semibold text-white/60">{label}</span>
            {children}
        </label>
    );
}

/** El memorial real a su ancho (escritorio o teléfono), reducido para caber en el panel. */
function Preview({ url }: { url: string }) {
    const [mode, setMode] = useState<'desktop' | 'mobile'>('desktop');
    const box = useRef<HTMLDivElement>(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    useEffect(() => {
        if (!box.current) return;
        const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
        ro.observe(box.current);
        return () => ro.disconnect();
    }, []);
    const width = mode === 'desktop' ? 1280 : 390;
    const scale = Math.min(1, size.w / width);
    return (
        <div className="flex h-[70vh] flex-col overflow-hidden rounded-2xl border border-white/10 bg-black/40 lg:h-full">
            <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
                <span className="text-xs font-semibold text-white/60">Vista previa</span>
                <div className="flex gap-1 rounded-lg bg-black/40 p-1">
                    {([['desktop', 'Escritorio', Monitor], ['mobile', 'Teléfono', Smartphone]] as const).map(([id, label, Icon]) => (
                        <button key={id} type="button" onClick={() => setMode(id)} aria-pressed={mode === id}
                            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold ${mode === id ? 'bg-sky-500 text-white' : 'text-white/50 hover:text-white'}`}>
                            <Icon size={13} /> {label}
                        </button>
                    ))}
                </div>
            </div>
            <div ref={box} className="relative min-h-0 flex-1 overflow-hidden">
                {size.w > 0 && (
                    <iframe src={url} title="Vista previa del memorial" className="absolute top-0 border-0 bg-[#faf9f6]"
                        style={{ width, height: size.h / scale, transform: `scale(${scale})`, transformOrigin: 'top left', left: (size.w - width * scale) / 2 }} />
                )}
            </div>
        </div>
    );
}

/** Mismo juego que el backend (services/memorial_pin.py): sin 0/O ni 1/I/L. */
const PIN_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newPin = () => {
    const limit = 256 - (256 % PIN_CHARS.length); // descarta el sobrante para no favorecer letras
    let pin = '';
    while (pin.length < 6) {
        const [n] = crypto.getRandomValues(new Uint8Array(1));
        if (n < limit) pin += PIN_CHARS[n % PIN_CHARS.length];
    }
    return pin;
};

export default function EditMemorialDialog({ memorial, plans, onClose, onSaved, showToast }: {
    memorial: AdminMemorial;
    plans: AssignablePlan[];
    onClose: () => void;
    onSaved: () => void | Promise<void>;
    showToast: (message: string, type?: 'success' | 'error') => void;
}) {
    const [form, setForm] = useState<FormState>(() => toForm(memorial));
    const patch = (p: Partial<FormState>) => setForm((prev) => ({ ...prev, ...p }));
    const [saving, setSaving] = useState(false);
    const [renewing, setRenewing] = useState(false);
    const vinzerPlans = useMemorialPlans();

    // ── Plan elegido: qué altares incluye y cuánto cobrar ──
    const savedPlan = (memorial.plan || '').toLowerCase();
    const savedScenario = memorial.diseno?.tipo_diseno || 'normal';
    // Planes antiguos (normal, pro, mensual…) se rigen por Partner, igual que en el servidor
    const planFor = (key: string) => plans.find((p) => p.name_db === key) || plans.find((p) => p.name_db === 'partner');
    const plan = planFor(form.plan);
    const allowed = scenariosOf(plan?.features);
    // Solo al subir de plan (bajar no se cobra)
    const rank = (key: string) => vinzerPlans.findIndex((p) => p.key === key);
    const target = rank(form.plan) > rank(savedPlan) ? vinzerPlans[rank(form.plan)] : undefined;
    const contract = {
        price: memorial.plan_price, currency: memorial.plan_currency, billing: memorial.plan_billing, status: memorial.status, is_founder: memorial.is_founder,
    };
    const credit = target ? paidCredit(contract, target.currency) : 0;
    const targetPrice = target ? priceForMemorial(target, contract) : 0;

    // Mejora regalada: no suma ingreso y conserva precio, vigencia y renovación. Un pendiente aún no paga su plan.
    const [gift, setGift] = useState(false);
    const canGift = !!target && memorial.status !== 'pending' && form.status === 'active';
    const gifting = canGift && gift;
    const keptRenewal = memorial.plan_billing === 'biennial' ? memorial.renewal_price : null;
    const renewal = keptRenewal ?? (memorial.plan_billing === 'one_time' ? null : target?.renewal_price);

    const changePlan = (key: string) => {
        setGift(false);
        const scenarios = scenariosOf(planFor(key)?.features);
        setForm((prev) => {
            // El diseño ya guardado se respeta; uno recién elegido que el plan nuevo no incluye se deshace
            if (prev.tipo_diseno === savedScenario || scenarios.includes(prev.tipo_diseno)) return { ...prev, plan: key };
            const saved = toForm(memorial);
            return { ...prev, plan: key, tipo_diseno: saved.tipo_diseno, tema: saved.tema, particulas: saved.particulas };
        });
    };

    const themes = THEMES.some((t) => t.id === form.tema) ? THEMES : [...THEMES, { id: form.tema, label: form.tema, color: '#64748b' }];
    const effects = EFFECTS.some((e) => e.id === form.particulas) ? EFFECTS : [...EFFECTS, { id: form.particulas, label: form.particulas }];
    const gallery = (memorial.lista_imagenes || []).filter((img) => img && img.startsWith('http'));

    const uploadPhoto = async (base64: string | null) => {
        if (!base64) { patch({ pet_image_url: '' }); return; }
        try {
            const blob = await (await fetch(base64)).blob();
            const body = new FormData();
            body.append('file', new File([blob], 'pet-image.webp', { type: 'image/webp' }));
            const res = await apiRequest('/api/internal/upload/image', {
                method: 'POST', headers: { 'X-Tenant-ID': String(memorial.tenant_id) }, body,
            });
            patch({ pet_image_url: res.url });
        } catch {
            showToast('No se pudo subir la imagen. Intenta de nuevo.', 'error');
        }
    };

    // Pago de renovación confirmado: +2 años (1 si el contrato es anual) al precio congelado y correo a la familia
    const renew = async () => {
        setRenewing(true);
        try {
            const r = await apiRequest(`/api/internal/creator/memorials/${memorial.id}/renew`, { method: 'POST' });
            const until = String(r?.valid_until || '').split('T')[0];
            patch({ valid_until: until, status: 'active' });
            await onSaved();
            showToast(`Renovado hasta el ${until}. Se avisó a la familia.`, 'success');
        } catch (e) {
            showToast((e as { message?: string } | null)?.message || 'No se pudo renovar', 'error');
        } finally {
            setRenewing(false);
        }
    };

    const save = async () => {
        setSaving(true);
        try {
            await apiRequest(`/api/internal/creator/memorials/${memorial.id}`, {
                method: 'PATCH',
                body: JSON.stringify({
                    plan: form.plan,
                    ...(gifting ? { payment_amount: 0 } : {}),
                    valid_until: form.valid_until || null,
                    status: form.status,
                    pet_name: form.pet_name,
                    pet_image_url: form.pet_image_url || null,
                    main_image_url: form.main_image_url || null,
                    dedicatoria: form.dedicatoria || null,
                    access_key: form.access_key || null,
                    // El backend combina el diseño: se conservan portada y demás
                    // claves elegidas por la familia. null = sin color propio.
                    diseno: {
                        tipo_diseno: form.tipo_diseno, tema: form.tema,
                        particulas: form.particulas, color_fondo: form.color_fondo || null,
                    },
                }),
            });
            await onSaved();
            showToast('Cambios guardados', 'success');
            onClose();
        } catch (e) {
            showToast((e as { message?: string } | null)?.message || 'No se pudieron guardar los cambios', 'error');
        } finally {
            setSaving(false);
        }
    };

    const base = getMemorialBaseUrl();
    const publicUrl = `${base}${getPublicMemorialPath({ id_recuerdo: memorial.id_recuerdo, tenantSlug: memorial.tenant_slug, petName: memorial.pet_name, shortCode: memorial.short_code })}`;
    const linkCls = 'inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 text-xs font-semibold text-white hover:bg-white/10';

    return (
        <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
            <DialogContent className="flex h-[94vh] w-[96vw] max-w-[1400px] flex-col gap-0 overflow-hidden border-white/10 bg-[#0f121d] p-0 text-white sm:max-w-[1400px]">
                <header className="flex flex-wrap items-center gap-3 border-b border-white/10 py-3 pl-5 pr-14">
                    <div className="min-w-0 flex-1">
                        <DialogTitle className="truncate text-lg font-bold">Memorial de {memorial.pet_name}</DialogTitle>
                        <DialogDescription className="truncate text-xs text-white/50">{[memorial.customer_name, memorial.customer_location, memorial.tenant_name, memorial.heard_from && `Nos conoció por: ${memorial.heard_from}`].filter(Boolean).join(' · ')}</DialogDescription>
                    </div>
                    <a href={`${base}/memorials/m/${memorial.id_recuerdo}/gestion`} target="_blank" rel="noreferrer" className={linkCls}><Settings2 size={14} /> Gestión familiar</a>
                    {memorial.tracking_url && (
                        <a href={memorial.tracking_url} target="_blank" rel="noreferrer" className={linkCls} title={`Orden ${memorial.order_number || ''}`}><Route size={14} /> Ver seguimiento</a>
                    )}
                    <a href={publicUrl} target="_blank" rel="noreferrer" className={linkCls}><ExternalLink size={14} /> Ver memorial</a>
                </header>

                <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:overflow-hidden">
                    <div className="space-y-4 p-4 sm:p-5 lg:min-h-0 lg:overflow-y-auto">
                        <Section title="Datos y plan">
                            <div className="grid gap-4 sm:grid-cols-3">
                                <Field label="Nombre de la mascota">
                                    <input value={form.pet_name} onChange={(e) => patch({ pet_name: e.target.value })} className={inputCls} />
                                </Field>
                                <Field label="Estado">
                                    <select value={form.status} onChange={(e) => patch({ status: e.target.value })}
                                        className={`${inputCls} font-semibold ${STATUSES.find((s) => s.id === form.status)?.cls || ''}`}>
                                        {STATUSES.map((s) => <option key={s.id} value={s.id} className={optionCls}>{s.label}</option>)}
                                    </select>
                                </Field>
                                <Field label="Plan del memorial">
                                    <select value={form.plan} onChange={(e) => changePlan(e.target.value)} className={inputCls}>
                                        {!plans.some((p) => p.name_db === form.plan) && <option value={form.plan} className={optionCls}>{form.plan ? `${form.plan} (antiguo, rige ${plan?.name || 'Partner'})` : 'Sin plan'}</option>}
                                        {plans.map((p) => <option key={p.id} value={p.name_db} className={optionCls}>{p.name}</option>)}
                                    </select>
                                </Field>
                            </div>
                            {target && !gifting && (
                                <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-sm text-amber-200">
                                    Cobrar <b>${formatPrice(Math.max(0, targetPrice - credit))} {target.currency}</b>
                                    {credit > 0 && ` (el plan vale $${formatPrice(targetPrice)} y ya pagó $${formatPrice(credit)})`}
                                </p>
                            )}
                            {canGift && (
                                <label className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm ${gifting ? 'border-emerald-400/40 bg-emerald-400/10' : 'border-white/10 bg-white/[0.03]'}`}>
                                    <input type="checkbox" checked={gift} onChange={(e) => setGift(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-500" />
                                    <span>
                                        <b>Regalar la mejora (no cobrar)</b>
                                        <span className="mt-0.5 block text-xs text-white/60">
                                            No se registra como ingreso.
                                            {credit > 0 && ` Conserva el precio que pagó: $${formatPrice(credit)}.`}
                                            {renewal != null && (keptRenewal != null
                                                ? ` Su renovación sigue en $${formatPrice(renewal)} cada 2 años.`
                                                : ` Después de 2 años renueva por $${formatPrice(renewal)}.`)}
                                            {' '}La familia recibe un correo con su plan nuevo.
                                        </span>
                                    </span>
                                </label>
                            )}
                        </Section>

                        <Section title="Altar" hint={plan ? `El plan ${plan.name.replace(/^plan\s+/i, '')} incluye ${allowed.length} de ${MEMORIAL_SCENARIOS.length} altares.` : undefined}>
                            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                                {MEMORIAL_SCENARIOS.map((sc) => {
                                    const active = form.tipo_diseno === sc.id;
                                    const included = allowed.includes(sc.id);
                                    // El que ya tiene guardado se mantiene aunque el plan no lo incluya
                                    const locked = !included && savedScenario !== sc.id;
                                    const upPlan = included ? undefined : planWithScenario(vinzerPlans, sc.id);
                                    return (
                                        <button key={sc.id} type="button" disabled={locked} aria-pressed={active}
                                            onClick={() => { if (!active) patch({ tipo_diseno: sc.id, tema: sc.defaultTheme, particulas: sc.defaultParticles }); }}
                                            className={`overflow-hidden rounded-xl border-2 text-left transition-colors ${active ? 'border-sky-400 bg-sky-400/10' : 'border-white/10 bg-black/20'} ${locked ? 'cursor-not-allowed' : 'hover:border-sky-400/60'}`}>
                                            <span className={`relative flex h-16 items-center justify-center text-2xl ${locked ? 'opacity-40' : ''}`} style={{ background: SCENARIO_LOOK[sc.id].bg }}>
                                                {SCENARIO_LOOK[sc.id].icon}
                                                {active && <span className="absolute right-1.5 top-1.5 rounded-full bg-sky-500 p-1 text-white"><Check size={11} strokeWidth={3} /></span>}
                                            </span>
                                            <span className="block px-2.5 py-2">
                                                <span className={`block text-xs font-bold ${locked ? 'text-white/50' : 'text-white'}`}>{sc.name}</span>
                                                <span className={`mt-0.5 flex items-center gap-1 text-[11px] ${included ? 'text-emerald-300' : 'text-amber-300'}`}>
                                                    {included ? 'Incluido' : <><Lock size={10} className="shrink-0" /> {upPlan ? `Desde ${upPlan.name}` : 'No incluido'}</>}
                                                </span>
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                            {OLD_LAYOUTS[savedScenario] && (
                                <button type="button" onClick={() => patch({ tipo_diseno: savedScenario })}
                                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs ${form.tipo_diseno === savedScenario ? 'border-sky-400 bg-sky-400/10' : 'border-white/10 hover:border-sky-400/60'}`}>
                                    <span>Diseño anterior: <b>{OLD_LAYOUTS[savedScenario]}</b>. Si lo cambias y guardas, no podrás volver a elegirlo.</span>
                                    {form.tipo_diseno === savedScenario && <Check size={14} className="shrink-0 text-sky-400" />}
                                </button>
                            )}

                            <div className="space-y-2">
                                <p className="text-xs font-semibold text-white/60">Color</p>
                                <div className="flex flex-wrap gap-x-2 gap-y-3">
                                    {themes.map((t) => {
                                        const active = form.tema === t.id;
                                        return (
                                            <button key={t.id} type="button" onClick={() => patch({ tema: t.id })} aria-pressed={active} className="flex w-16 flex-col items-center gap-1.5">
                                                <span className={`h-8 w-8 rounded-full border border-white/20 ${active ? 'ring-2 ring-sky-400 ring-offset-2 ring-offset-[#0f121d]' : ''}`} style={{ background: t.color }} />
                                                <span className={`text-[11px] ${active ? 'font-bold text-white' : 'text-white/50'}`}>{t.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field label="Efecto">
                                    <select value={form.particulas} onChange={(e) => patch({ particulas: e.target.value })} className={inputCls}>
                                        {effects.map((e) => <option key={e.id} value={e.id} className={optionCls}>{e.label}</option>)}
                                    </select>
                                </Field>
                                <div className="space-y-1.5">
                                    <span className="block text-xs font-semibold text-white/60">Fondo propio (opcional)</span>
                                    <div className="flex items-center gap-2">
                                        <input type="color" aria-label="Color de fondo propio" value={/^#[0-9a-f]{6}$/i.test(form.color_fondo) ? form.color_fondo : '#ffffff'}
                                            onChange={(e) => patch({ color_fondo: e.target.value })} className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-white/10 bg-transparent p-1" />
                                        <span className="flex-1 text-xs text-white/60">{form.color_fondo || 'Usa el del color elegido'}</span>
                                        {form.color_fondo && (
                                            <button type="button" onClick={() => patch({ color_fondo: '' })} className="inline-flex items-center gap-1 text-xs text-white/60 hover:text-white"><X size={12} /> Quitar</button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </Section>

                        <Section title="Mensaje y fotos">
                            <Field label="Mensaje de despedida">
                                <textarea value={form.dedicatoria} onChange={(e) => patch({ dedicatoria: e.target.value })} rows={4}
                                    placeholder="Escribe el mensaje…" className={`${inputCls} h-auto resize-y py-2 leading-relaxed`} />
                            </Field>
                            <div className="grid gap-5 sm:grid-cols-[180px_1fr]">
                                <div className="space-y-1.5">
                                    <span className="block text-xs font-semibold text-white/60">Foto de la mascota</span>
                                    <FormFileUpload onFileSelect={uploadPhoto} preview={form.pet_image_url || null} accept="image/*" />
                                </div>
                                <div className="space-y-1.5">
                                    <span className="block text-xs font-semibold text-white/60">Foto de portada</span>
                                    {gallery.length ? (
                                        <div className="grid max-h-48 grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-5">
                                            {gallery.map((img, i) => (
                                                <button key={img} type="button" onClick={() => patch({ main_image_url: img })} aria-label={`Usar la foto ${i + 1} como portada`} aria-pressed={form.main_image_url === img}
                                                    className={`relative aspect-square overflow-hidden rounded-lg border-2 ${form.main_image_url === img ? 'border-sky-400' : 'border-white/10 hover:border-white/40'}`}>
                                                    <img src={img} alt="" loading="lazy" className="h-full w-full object-cover" />
                                                    {form.main_image_url === img && <span className="absolute right-1 top-1 rounded-full bg-sky-500 p-0.5"><Check size={10} strokeWidth={3} /></span>}
                                                </button>
                                            ))}
                                        </div>
                                    ) : <p className="text-xs text-white/50">El memorial todavía no tiene fotos en su galería.</p>}
                                </div>
                            </div>
                        </Section>

                        <Section title="Acceso y vigencia">
                            <div className="grid gap-4 sm:grid-cols-2">
                                <div className="space-y-1.5">
                                    <span className="block text-xs font-semibold text-white/60">PIN de la familia</span>
                                    <div className="flex gap-2">
                                        <input value={form.access_key} maxLength={6} placeholder="LUNA24" aria-label="PIN de la familia"
                                            onChange={(e) => patch({ access_key: e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6) })}
                                            className={`${inputCls} font-mono text-base font-bold tracking-[0.2em]`} />
                                        <button type="button" onClick={() => patch({ access_key: newPin() })}
                                            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-xs font-semibold hover:bg-white/10"><KeyRound size={13} /> Nuevo</button>
                                    </div>
                                    <p className="text-xs text-white/40">Lo usa la familia para entrar a su gestión.</p>
                                </div>
                                <div className="space-y-1.5">
                                    <span className="block text-xs font-semibold text-white/60">Vence el</span>
                                    <div className="flex gap-2">
                                        <input type="date" aria-label="Fecha de vencimiento" value={form.valid_until} onChange={(e) => patch({ valid_until: e.target.value })} className={inputCls} />
                                        {form.valid_until && (
                                            <button type="button" onClick={() => patch({ valid_until: '' })} className="h-10 shrink-0 rounded-lg border border-white/10 px-3 text-xs font-semibold hover:bg-white/10">Quitar</button>
                                        )}
                                    </div>
                                    <p className="text-xs text-white/40">{form.valid_until ? (memorial.plan_billing === 'biennial' ? 'Desde esa fecha tiene 90 días más completo; después, una versión reducida.' : 'Después de esa fecha se muestra una versión reducida.') : 'Sin fecha: no vence nunca.'}</p>
                                    {!memorial.principal_id && (memorial.plan_billing === 'yearly' || memorial.renewable) && (
                                        <button type="button" onClick={renew} disabled={renewing}
                                            title="Pago confirmado: extiende la vigencia al precio congelado y avisa a la familia"
                                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50">
                                            {renewing ? <RefreshCw size={12} className="animate-spin" /> : <Calendar size={12} />} {memorial.plan_billing === 'yearly' ? 'Renovar 1 año' : `Renovar 2 años${memorial.renewal_price ? ` · $${formatPrice(memorial.renewal_price)}` : ''}`}
                                        </button>
                                    )}
                                </div>
                            </div>
                        </Section>
                    </div>

                    <div className="p-4 pt-0 sm:p-5 sm:pt-0 lg:min-h-0 lg:pl-0 lg:pt-5">
                        <Preview url={previewUrl(memorial, form)} />
                    </div>
                </div>

                <footer className="flex items-center justify-end gap-3 border-t border-white/10 bg-black/20 px-5 py-3">
                    <button type="button" onClick={onClose} disabled={saving} className="h-10 rounded-lg px-4 text-sm font-semibold text-white/60 hover:text-white">Cancelar</button>
                    <button type="button" onClick={save} disabled={saving || !form.pet_name.trim()}
                        className="inline-flex h-10 items-center gap-2 rounded-lg bg-sky-500 px-6 text-sm font-bold text-white hover:bg-sky-400 disabled:opacity-50">
                        {saving && <Loader2 size={15} className="animate-spin" />} Guardar cambios
                    </button>
                </footer>
            </DialogContent>
        </Dialog>
    );
}
