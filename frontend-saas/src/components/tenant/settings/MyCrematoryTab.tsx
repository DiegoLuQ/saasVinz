"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { BootstrapTenantData } from '@/hooks/useSessionBootstrap';
import {
    Building2,
    MapPin,
    Share2,
    Upload,
    Phone,
    Mail,
    Globe,
    Instagram,
    Facebook,
    Star,
    Save,
    Loader2,
    Palette,
    CheckCircle2,
    AlertCircle,
} from 'lucide-react';
import { Country, State, City } from 'country-state-city';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest, getImageUrl } from '@/lib/tenant/api';
import { getMainRootUrl } from '@/lib/publicUrls';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import { useTheme } from '@/app/(tenant)/tenant/context/ThemeContext';
import ImageCropper from '@/components/tenant/ImageCropper';
import { FormSelect, SelectOption } from './FormField';

const formatRUT = (rut: string) => {
    const value = rut.replace(/\./g, '').replace(/-/g, '');
    if (value.length <= 1) return value;
    const dv = value.slice(-1);
    let body = value.slice(0, -1);
    let formattedBody = '';
    while (body.length > 3) {
        formattedBody = '.' + body.slice(-3) + formattedBody;
        body = body.slice(0, -3);
    }
    formattedBody = body + formattedBody;
    return `${formattedBody}-${dv}`;
};

const slugify = (text: string) =>
    text
        .toString()
        .toLowerCase()
        .trim()
        .replace(/\s+/g, '-')
        .replace(/[^\w\-]+/g, '')
        .replace(/\-\-+/g, '-');

const labelCls = 'text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-muted-foreground flex items-center gap-1.5';
const inputCls = 'w-full bg-white border border-slate-200 text-slate-900 placeholder:text-slate-400 rounded-2xl py-2.5 px-4 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 transition-colors dark:bg-black/20 dark:border-white/10 dark:text-white dark:placeholder:text-white/30';
const hintCls = 'text-[11px] text-slate-500 dark:text-muted-foreground/70';

function Field({
    label,
    htmlFor,
    hint,
    counter,
    children,
}: {
    label: React.ReactNode;
    htmlFor?: string;
    hint?: React.ReactNode;
    counter?: string;
    children: React.ReactNode;
}) {
    return (
        <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
                <label htmlFor={htmlFor} className={labelCls}>
                    {label}
                </label>
                {counter && <span className="text-[10px] text-muted-foreground tabular-nums">{counter}</span>}
            </div>
            {children}
            {hint && <p className={hintCls}>{hint}</p>}
        </div>
    );
}

/** Datos del crematorio que edita esta sección (lo demás del tenant pasa tal cual). */
interface TenantForm {
    [key: string]: unknown;
    name?: string | null;
    short_name?: string | null;
    slug?: string | null;
    rut?: string | null;
    legal_rep_name?: string | null;
    legal_rep_rut?: string | null;
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    country?: string | null;
    region?: string | null;
    city?: string | null;
    timezone?: string | null;
    logo_url?: string | null;
    social_media?: Record<string, string> | null;
}

interface MyCrematoryTabProps {
    bootstrapTenant: BootstrapTenantData | null | undefined;
    highlightCard?: string | null;
}

/**
 * Sección «Mi crematorio»: unifica identidad legal, logo, slug, contacto
 * (un solo teléfono oficial sincronizado con EvoAPI), zona horaria,
 * redes sociales, enlace de reseñas de Google y tema visual del panel.
 */
export function MyCrematoryTab({ bootstrapTenant: bootstrapData, highlightCard }: MyCrematoryTabProps) {
    const bootstrapTenant = bootstrapData as TenantForm | null | undefined;
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const { themeMode, setThemeMode, colorScheme, setColorScheme } = useTheme();

    const [tenant, setTenant] = useState<TenantForm | null>(null);
    const [initialSlug, setInitialSlug] = useState('');
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [logoPreview, setLogoPreview] = useState<string | null>(null);
    const [selectedLogoFile, setSelectedLogoFile] = useState<File | null>(null);
    const [showCropper, setShowCropper] = useState(false);
    const [cropSource, setCropSource] = useState<string | null>(null);
    const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!bootstrapTenant) return;
        const defaultSocial = { facebook: '', instagram: '', tiktok: '', whatsapp: '', website: '', google_review: '' };
        setTenant({
            ...bootstrapTenant,
            country: bootstrapTenant.country || 'Chile',
            timezone: bootstrapTenant.timezone || 'America/Santiago',
            social_media: {
                ...defaultSocial,
                ...(bootstrapTenant.social_media || {}),
            },
        });
        setLogoPreview(bootstrapTenant.logo_url || null);
        setInitialSlug(bootstrapTenant.slug || '');
        setDirty(false);
    }, [bootstrapTenant]);

    useEffect(() => {
        if (!dirty) return;
        const onBeforeUnload = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [dirty]);

    useEffect(() => {
        if (!highlightCard) return;
        const el = document.getElementById(`card-${highlightCard}`);
        if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }, [highlightCard]);

    const updateTenant = (patch: Record<string, unknown>) => {
        setTenant(prev => ({ ...prev, ...patch }));
        setDirty(true);
        setStatusMsg(null);
    };

    const updateSocial = (patch: Record<string, string>) => {
        setTenant(prev => ({ ...prev, social_media: { ...(prev?.social_media || {}), ...patch } }));
        setDirty(true);
        setStatusMsg(null);
    };

    const countryIso = useMemo(
        () => Country.getAllCountries().find(c => c.name === (tenant?.country || 'Chile'))?.isoCode || '',
        [tenant?.country],
    );
    const stateIso = useMemo(
        () => (countryIso ? State.getStatesOfCountry(countryIso).find(s => s.name === (tenant?.region || ''))?.isoCode || '' : ''),
        [countryIso, tenant?.region],
    );
    const countryOptions: SelectOption[] = useMemo(
        () => Country.getAllCountries().map(c => ({ value: c.name, label: c.name })),
        [],
    );
    const regionOptions: SelectOption[] = useMemo(
        () => (countryIso ? State.getStatesOfCountry(countryIso).map(s => ({ value: s.name, label: s.name })) : []),
        [countryIso],
    );
    const cityOptions: SelectOption[] = useMemo(
        () => (countryIso && stateIso ? City.getCitiesOfState(countryIso, stateIso).map(c => ({ value: c.name, label: c.name })) : []),
        [countryIso, stateIso],
    );
    const timezoneOptions: SelectOption[] = useMemo(
        () => Intl.supportedValuesOf('timeZone').map(tz => ({ value: tz, label: tz })),
        [],
    );

    const handleLogoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            showToast('Por favor selecciona una imagen válida', 'error');
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            setCropSource(reader.result as string);
            setShowCropper(true);
        };
        reader.readAsDataURL(file);
    };

    const handleCropComplete = (croppedBlob: Blob) => {
        const file = new File([croppedBlob], 'logo.png', { type: 'image/png' });
        setSelectedLogoFile(file);
        setLogoPreview(URL.createObjectURL(croppedBlob));
        setDirty(true);
        setShowCropper(false);
        setCropSource(null);
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!tenant) return;
        setSaving(true);
        setStatusMsg(null);
        try {
            const payload = { ...tenant };
            if (selectedLogoFile) {
                const formData = new FormData();
                formData.append('file', selectedLogoFile);
                const res = await apiRequest('/api/internal/tenants/upload-logo', {
                    method: 'POST',
                    body: formData,
                });
                payload.logo_url = res.logo_url;
                setSelectedLogoFile(null);
            }
            if (!payload.email) payload.email = null;

            const updated = await apiRequest('/api/internal/tenants/me', {
                method: 'PATCH',
                body: JSON.stringify(payload),
            });
            setTenant({
                ...updated,
                social_media: {
                    facebook: '',
                    instagram: '',
                    tiktok: '',
                    whatsapp: '',
                    website: '',
                    google_review: '',
                    ...(updated.social_media || {}),
                },
            });
            setLogoPreview(updated.logo_url || null);
            setInitialSlug(updated.slug || '');
            setDirty(false);
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            setStatusMsg({ ok: true, text: 'Cambios guardados correctamente.' });
            showToast('Datos de tu crematorio actualizados', 'success');
        } catch (e) {
            const err = e as { message?: string; detail?: string };
            const msg = err?.detail || err?.message || 'Error al guardar los cambios';
            setStatusMsg({ ok: false, text: msg });
            showToast(msg, 'error');
        } finally {
            setSaving(false);
        }
    };

    if (!tenant) return null;

    const formHost = typeof window !== 'undefined' ? getMainRootUrl().replace(/^https?:\/\//, '') : 'vinzer.cl';

    return (
        <form onSubmit={handleSave} className="space-y-6">
            {statusMsg && (
                <div
                    className={`rounded-2xl border px-4 py-3 text-sm font-medium flex items-center gap-2 ${
                        statusMsg.ok
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:border-emerald-500/20 dark:text-emerald-300'
                            : 'bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-500/10 dark:border-rose-500/20 dark:text-rose-300'
                    }`}
                >
                    {statusMsg.ok ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                    <span>{statusMsg.text}</span>
                </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
                <div className="xl:col-span-2 space-y-6">
                    {/* Identidad y datos legales */}
                    <section
                        id="card-empresa"
                        className="glass-card rounded-3xl border border-slate-200 dark:border-white/10 p-6 space-y-5 scroll-mt-24"
                    >
                        <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-white/5">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                                    <Building2 size={18} />
                                </div>
                                <div className="min-w-0">
                                    <h2 className="text-base font-bold">Identidad y datos legales</h2>
                                    <p className="text-xs text-muted-foreground">Nombre, logo, URL pública y representante legal.</p>
                                </div>
                            </div>
                            <button
                                type="submit"
                                disabled={saving || !dirty}
                                className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-primary text-primary-foreground px-3.5 py-2 text-xs font-bold disabled:opacity-40 transition-all cursor-pointer"
                            >
                                {saving ? <Loader2 size={13} className="animate-spin" /> : statusMsg?.ok && !dirty ? <CheckCircle2 size={13} /> : <Save size={13} />}
                                <span>{saving ? 'Guardando…' : statusMsg?.ok && !dirty ? 'Guardado' : 'Guardar'}</span>
                            </button>
                        </div>

                        <div className="flex flex-col sm:flex-row items-center gap-5">
                            <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="group relative w-24 h-24 shrink-0 rounded-2xl bg-slate-100 dark:bg-white/5 border-2 border-dashed border-slate-300 dark:border-white/15 hover:border-primary flex items-center justify-center overflow-hidden transition-all cursor-pointer"
                                title="Cambiar logo"
                            >
                                {logoPreview ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={getImageUrl(logoPreview)} className="w-full h-full object-cover" alt="Logo" />
                                ) : (
                                    <span className="text-center p-2">
                                        <Upload className="mx-auto text-muted-foreground mb-1" size={20} />
                                        <span className="text-[10px] uppercase font-bold text-muted-foreground">Logo</span>
                                    </span>
                                )}
                                <span className="absolute inset-x-0 bottom-0 bg-black/60 text-white text-[10px] font-bold uppercase py-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    Cambiar
                                </span>
                            </button>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/*"
                                onChange={handleLogoSelect}
                                className="hidden"
                            />
                            <div className="text-center sm:text-left">
                                <p className="text-sm font-bold">Logo de tu crematorio</p>
                                <p className={hintCls}>
                                    Formato cuadrado (recomendado PNG con fondo transparente). Se usa en el panel, certificados, catálogo y vista previa al compartir por WhatsApp.
                                </p>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div className="md:col-span-2">
                                <Field label="Nombre del crematorio" htmlFor="mc-name">
                                    <input
                                        id="mc-name"
                                        value={tenant.name || ''}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            updateTenant({ name: val });
                                        }}
                                        className={inputCls}
                                    />
                                </Field>
                            </div>
                            <Field label="Nombre corto" htmlFor="mc-short" counter={`${(tenant.short_name || '').length}/18`}>
                                <input
                                    id="mc-short"
                                    maxLength={18}
                                    value={tenant.short_name || ''}
                                    onChange={(e) => updateTenant({ short_name: e.target.value })}
                                    className={inputCls}
                                />
                            </Field>
                        </div>

                        <Field
                            label="URL personalizada (slug)"
                            htmlFor="mc-slug"
                            hint={
                                <>
                                    Tu formulario público: <span className="text-primary font-semibold">{formHost}/{tenant.slug || '…'}/form</span>
                                </>
                            }
                        >
                            <input
                                id="mc-slug"
                                value={tenant.slug || ''}
                                onChange={(e) => updateTenant({ slug: slugify(e.target.value) })}
                                onBlur={(e) => {
                                    if (!e.target.value || !slugify(e.target.value)) {
                                        updateTenant({ slug: initialSlug });
                                    }
                                }}
                                className={`${inputCls} font-mono text-primary`}
                                placeholder="ej: mi-crematorio"
                            />
                        </Field>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <Field label="RUT empresa" htmlFor="mc-rut">
                                <input
                                    id="mc-rut"
                                    value={tenant.rut || ''}
                                    onChange={(e) => updateTenant({ rut: formatRUT(e.target.value) })}
                                    className={inputCls}
                                    placeholder="12.345.678-9"
                                />
                            </Field>
                            <Field label="Representante legal" htmlFor="mc-rep">
                                <input
                                    id="mc-rep"
                                    value={tenant.legal_rep_name || ''}
                                    onChange={(e) => updateTenant({ legal_rep_name: e.target.value })}
                                    className={inputCls}
                                />
                            </Field>
                            <Field label="RUT representante" htmlFor="mc-reprut">
                                <input
                                    id="mc-reprut"
                                    value={tenant.legal_rep_rut || ''}
                                    onChange={(e) => updateTenant({ legal_rep_rut: formatRUT(e.target.value) })}
                                    className={inputCls}
                                    placeholder="12.345.678-9"
                                />
                            </Field>
                        </div>
                    </section>

                    {/* Contacto y ubicación */}
                    <section
                        id="card-contacto"
                        className="glass-card rounded-3xl border border-slate-200 dark:border-white/10 p-6 space-y-5 scroll-mt-24"
                    >
                        <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-white/5">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
                                    <MapPin size={18} />
                                </div>
                                <div className="min-w-0">
                                    <h2 className="text-base font-bold">Contacto y ubicación</h2>
                                    <p className="text-xs text-muted-foreground">Un solo teléfono oficial: se usa en documentos, catálogo y WhatsApp automático (EvoAPI).</p>
                                </div>
                            </div>
                            <button
                                type="submit"
                                disabled={saving || !dirty}
                                className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-primary text-primary-foreground px-3.5 py-2 text-xs font-bold disabled:opacity-40 transition-all cursor-pointer"
                            >
                                {saving ? <Loader2 size={13} className="animate-spin" /> : statusMsg?.ok && !dirty ? <CheckCircle2 size={13} /> : <Save size={13} />}
                                <span>{saving ? 'Guardando…' : statusMsg?.ok && !dirty ? 'Guardado' : 'Guardar'}</span>
                            </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <Field
                                label={<><Phone size={12} /> Teléfono oficial</>}
                                htmlFor="mc-phone"
                                hint="Las familias ven este número y EvoAPI lo sincroniza automáticamente."
                            >
                                <input
                                    id="mc-phone"
                                    type="tel"
                                    autoComplete="tel"
                                    value={tenant.phone || ''}
                                    onChange={(e) => updateTenant({ phone: e.target.value })}
                                    className={inputCls}
                                    placeholder="+56 9 1234 5678"
                                />
                            </Field>
                            <Field label={<><Mail size={12} /> Correo de contacto</>} htmlFor="mc-email">
                                <input
                                    id="mc-email"
                                    type="email"
                                    autoComplete="email"
                                    value={tenant.email || ''}
                                    onChange={(e) => updateTenant({ email: e.target.value })}
                                    className={inputCls}
                                    placeholder="contacto@tucrematorio.cl"
                                />
                            </Field>
                        </div>

                        <Field label={<><MapPin size={12} /> Dirección</>} htmlFor="mc-address">
                            <input
                                id="mc-address"
                                value={tenant.address || ''}
                                onChange={(e) => updateTenant({ address: e.target.value })}
                                className={inputCls}
                                placeholder="Ej: Balmaceda 3726"
                            />
                        </Field>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <FormSelect
                                label="País"
                                value={tenant.country || 'Chile'}
                                options={countryOptions}
                                onChange={(val) => updateTenant({ country: val, region: '', city: '' })}
                            />
                            <FormSelect
                                label="Región"
                                value={tenant.region || ''}
                                options={regionOptions}
                                onChange={(val) => updateTenant({ region: val, city: '' })}
                                placeholder="Seleccionar región"
                            />
                            <FormSelect
                                label="Ciudad"
                                value={tenant.city || ''}
                                options={cityOptions}
                                onChange={(val) => updateTenant({ city: val })}
                                placeholder="Seleccionar ciudad"
                            />
                        </div>

                        <FormSelect
                            label="Zona horaria"
                            value={tenant.timezone || 'America/Santiago'}
                            options={timezoneOptions}
                            onChange={(val) => updateTenant({ timezone: val })}
                        />
                    </section>

                    {/* Redes sociales y enlace de Google */}
                    <section
                        id="card-redes"
                        className="glass-card rounded-3xl border border-slate-200 dark:border-white/10 p-6 space-y-5 scroll-mt-24"
                    >
                        <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-white/5">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-xl bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                                    <Share2 size={18} />
                                </div>
                                <div className="min-w-0">
                                    <h2 className="text-base font-bold">Redes y reseñas de Google</h2>
                                    <p className="text-xs text-muted-foreground">Enlaces públicos que ven las familias en tu catálogo, seguimiento y correos.</p>
                                </div>
                            </div>
                            <button
                                type="submit"
                                disabled={saving || !dirty}
                                className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-primary text-primary-foreground px-3.5 py-2 text-xs font-bold disabled:opacity-40 transition-all cursor-pointer"
                            >
                                {saving ? <Loader2 size={13} className="animate-spin" /> : statusMsg?.ok && !dirty ? <CheckCircle2 size={13} /> : <Save size={13} />}
                                <span>{saving ? 'Guardando…' : statusMsg?.ok && !dirty ? 'Guardado' : 'Guardar'}</span>
                            </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <Field label={<><Instagram size={12} /> Instagram</>} htmlFor="mc-ig">
                                <input
                                    id="mc-ig"
                                    value={tenant.social_media?.instagram || ''}
                                    onChange={(e) => updateSocial({ instagram: e.target.value })}
                                    className={inputCls}
                                    placeholder="@usuario"
                                />
                            </Field>
                            <Field label={<><Facebook size={12} /> Facebook</>} htmlFor="mc-fb">
                                <input
                                    id="mc-fb"
                                    value={tenant.social_media?.facebook || ''}
                                    onChange={(e) => updateSocial({ facebook: e.target.value })}
                                    className={inputCls}
                                    placeholder="fb.com/pagina"
                                />
                            </Field>
                            <Field label="TikTok" htmlFor="mc-tt">
                                <input
                                    id="mc-tt"
                                    value={tenant.social_media?.tiktok || ''}
                                    onChange={(e) => updateSocial({ tiktok: e.target.value })}
                                    className={inputCls}
                                    placeholder="@usuario"
                                />
                            </Field>
                            <Field label={<><Globe size={12} /> Página web</>} htmlFor="mc-web">
                                <input
                                    id="mc-web"
                                    value={tenant.social_media?.website || ''}
                                    onChange={(e) => updateSocial({ website: e.target.value })}
                                    className={inputCls}
                                    placeholder="https://…"
                                />
                            </Field>
                        </div>

                        <div className="rounded-2xl border border-amber-200/70 bg-amber-50/50 dark:border-amber-500/20 dark:bg-amber-500/5 p-4">
                            <Field
                                label={<><Star size={12} className="text-amber-500" /> Enlace de reseñas de Google</>}
                                htmlFor="mc-review"
                                hint='Lo encuentras en tu Perfil de Empresa de Google → "Pedir reseñas". Se usa en Seguimiento y en la invitación automática tras la entrega.'
                            >
                                <input
                                    id="mc-review"
                                    type="url"
                                    value={tenant.social_media?.google_review || ''}
                                    onChange={(e) => updateSocial({ google_review: e.target.value })}
                                    className={inputCls}
                                    placeholder="https://g.page/r/XXXXXXXX/review"
                                />
                            </Field>
                        </div>
                    </section>
                </div>

                {/* Columna derecha: Tema visual + botón guardar */}
                <div className="space-y-6 xl:sticky xl:top-24">
                    <div className="glass-card rounded-3xl border border-slate-200 dark:border-white/10 p-6 space-y-4">
                        <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
                                <Palette size={18} />
                            </div>
                            <div>
                                <p className="font-bold text-sm">Tema Visual</p>
                                <p className="text-[11px] text-muted-foreground">Personaliza la apariencia del panel</p>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label className={labelCls}>Modo de pantalla</label>
                            <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 dark:bg-black/20 rounded-xl font-bold">
                                {(['auto', 'light', 'dark'] as const).map(mode => (
                                    <button
                                        key={mode}
                                        type="button"
                                        onClick={() => setThemeMode(mode)}
                                        className={`py-2 px-2 rounded-lg text-[10px] uppercase transition-all cursor-pointer ${
                                            themeMode === mode
                                                ? 'bg-primary text-white font-black'
                                                : 'text-slate-600 hover:bg-white dark:text-white/50 dark:hover:bg-white/5'
                                        }`}
                                    >
                                        {mode === 'auto' ? 'Auto' : mode === 'light' ? 'Claro' : 'Oscuro'}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-white/5">
                            <label className={labelCls}>Color de acento</label>
                            <div className="grid grid-cols-3 gap-2">
                                {[
                                    { id: 'esmeralda', name: 'Esmeralda', color: '#10b981' },
                                    { id: 'oceano', name: 'Océano', color: '#0ea5e9' },
                                    { id: 'atardecer', name: 'Atardecer', color: '#fb923c' },
                                    { id: 'oro', name: 'Oro', color: '#facc15' },
                                    { id: 'monocromo', name: 'Monocromo', color: '#ffffff' },
                                    { id: 'turquesa', name: 'Turquesa', color: '#14b8a6' },
                                ].map(scheme => (
                                    <button
                                        key={scheme.id}
                                        type="button"
                                        onClick={() => setColorScheme(scheme.id)}
                                        className={`p-2 rounded-xl border transition-all flex flex-col items-center gap-1 cursor-pointer ${
                                            colorScheme === scheme.id
                                                ? 'bg-primary/10 border-primary text-slate-900 dark:text-white'
                                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 dark:bg-black/10 dark:border-white/5 dark:text-white/50 dark:hover:text-white'
                                        }`}
                                    >
                                        <div
                                            className="w-4 h-4 rounded-full border border-slate-300 dark:border-white/10"
                                            style={{ backgroundColor: scheme.color }}
                                        />
                                        <span className="text-[9px] font-extrabold uppercase tracking-wider">{scheme.name}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    <div className="glass-card rounded-3xl border border-slate-200 dark:border-white/10 p-5 space-y-3">
                        <p className="text-xs text-muted-foreground">
                            {dirty ? 'Tienes cambios sin guardar en los datos de tu crematorio.' : 'Todos los datos están al día.'}
                        </p>
                        <button
                            type="submit"
                            disabled={saving || !dirty}
                            className="w-full py-3 px-5 rounded-2xl bg-primary text-primary-foreground font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-primary/20 hover:opacity-95 disabled:opacity-40 transition-all cursor-pointer"
                        >
                            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                            <span>{saving ? 'Guardando…' : 'Guardar cambios'}</span>
                        </button>
                    </div>
                </div>
            </div>

            {showCropper && cropSource && (
                <ImageCropper
                    image={cropSource}
                    aspect={1}
                    onCropComplete={handleCropComplete}
                    onCancel={() => {
                        setShowCropper(false);
                        setCropSource(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    title="Recortar Logo (Cuadrado)"
                />
            )}
        </form>
    );
}
