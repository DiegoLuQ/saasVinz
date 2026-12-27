"use client";

import { vinzerPromoUrl, buildPublicFormUrl } from '@/lib/publicUrls';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { catalogSessionId, trackCatalogEvent, type CatalogEventKind } from '@/lib/catalogEvents';
import localFont from 'next/font/local';
import { DEFAULT_CATALOG_INTRO } from '@/lib/catalogDefaults';
import { planFitsWeight, type WeightTier } from '@/lib/publicFormConfig';
import FormVideoPlayer from '@/components/public/FormVideoPlayer';
import { badgeIcon, type CatalogHero, type CatalogTheme } from '@/lib/catalogThemes';
import {
    ArrowRight, Check, ChevronDown, Facebook, Feather, Globe, Heart, Info, Instagram, Mail, MapPin, MessageCircle, Phone, Play, Plus, Search, Share2, X,
    PawPrint,
} from 'lucide-react';

// Fuentes autoalojadas (OFL, variables, subconjunto latino) en src/fonts.
// Con next/font/google el build en Docker fallaba cuando Google entregaba URLs
// "/l/font?kit=…&skey=…" que Turbopack no procesa; así el build no depende de Google.
const serif = localFont({
    src: '../../../fonts/CormorantGaramond-Variable-latin.woff2',
    weight: '300 700',
    display: 'swap',
    variable: '--cat-serif',
});
const sans = localFont({
    src: '../../../fonts/PlusJakartaSans-Variable-latin.woff2',
    weight: '200 800',
    display: 'swap',
    variable: '--cat-sans',
});

export interface PublicPlanItem {
    name: string;
    description?: string | null;
    image_url?: string | null;
    is_optional?: boolean;
}

export interface PublicPlan {
    id: number;
    name: string;
    description?: string | null;
    price: number;
    price_label?: string | null;
    important_note?: string | null;
    is_featured?: boolean;
    image_url?: string | null;
    /** Precio por tramo de peso {"<id tramo>": precio} (crematorios con tabla por plan) */
    weight_prices?: Record<string, number> | null;
    /** Peso máximo de la mascota en kg: se oculta en tamaños mayores */
    max_weight?: number | null;
    min_weight?: number | null;
    services: PublicPlanItem[];
    products: PublicPlanItem[];
}

export interface PublicCatalogTenant {
    name: string;
    slug?: string;
    logo?: string | null;
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    city?: string | null;
    social?: Record<string, string> | null;
    tagline?: string | null;
    intro?: string | null;
    whatsapp?: string | null;
}

interface Props {
    tenant: PublicCatalogTenant;
    plans: PublicPlan[];
    getImageUrl: (url?: string | null) => string | null;
    onShare: () => void;
    copiedLink: boolean;
    catalogToken?: string;
    /** Tramos de peso del crematorio; vacío = tamaños genéricos */
    weightTiers?: WeightTier[];
    /** Mensaje del crematorio en este enlace (se muestra en negrita antes de los planes) */
    message?: string | null;
    /** «Potenciado por vinzer.cl» en el pie (false = plan con marca blanca) */
    showVinzerBrand?: boolean;
    /** Botón «Solicitar este plan» (Configuración → Formulario y Pesos); false = solo WhatsApp */
    showRequestButton?: boolean;
    /** Formulario oficial personalizado (id) que abre «Solicitar este plan»; null = el principal */
    formPreset?: string | null;
    /** Video de bienvenida configurado por el SuperAdmin para este crematorio */
    catalogVideo?: {
        source: 'upload' | 'vimeo' | 'cloudflare';
        url: string;
        duration?: number;
        button_text?: string;
    } | null;
    /** Tema asignado por Vinzer (PRO / ULTRA): portada con imagen + diseño de planes. null = diseño de siempre */
    theme?: CatalogTheme | null;
    /** Textos de la portada con tema (título, frase y 4 sellos del crematorio) */
    hero?: CatalogHero | null;
}

// Paleta cálida y luminosa, igual para todos los tenants: el catálogo lo abren
// familias en duelo, así que prima la calma sobre el estilo "tienda".
const THEME = {
    '--cat-bg': '#fbf9f6',
    '--cat-card': '#ffffff',
    '--cat-sand': '#f3eee6',
    '--cat-line': '#ebe3d6',
    '--cat-gold': '#a67c37',
    '--cat-gold-deep': '#8a6428', // contraste AA sobre blanco (botones y texto pequeño)
    '--cat-ink': '#2b2724',
    '--cat-muted': '#6f665e',
} as React.CSSProperties;

// Con tema (lib/catalogThemes.ts): fondo claro levemente lavanda, azul noche para títulos y
// botones y el mismo dorado para los precios; la portada aporta el color.
const THEMED = {
    '--cat-bg': '#f8f7fb',
    '--cat-card': '#ffffff',
    '--cat-sand': '#f1eef6',
    '--cat-line': '#e6e2ee',
    '--cat-gold': '#a67c37',
    '--cat-gold-deep': '#8a6428',
    '--cat-ink': '#1b2a4e',
    '--cat-muted': '#5d6275',
    '--cat-script': "'Great Vibes', var(--cat-serif), cursive",
} as React.CSSProperties;

/** true = catálogo con tema (las piezas compartidas toman el estilo de la portada con imagen). */
const ThemedCtx = createContext(false);

// Color de cada ícono de los sellos (portada con tema)
const BADGE_COLORS: Record<string, string> = {
    heart: 'text-sky-500', shield: 'text-sky-700', leaf: 'text-emerald-500', map: 'text-sky-600',
    clock: 'text-indigo-500', star: 'text-amber-500', paw: 'text-amber-600', eye: 'text-teal-600',
};

/** Huella rellena (encabezado «Nuestros Planes» y panel de tamaños con tema). */
const PawSolid = ({ size = 28, className = '' }: { size?: number; className?: string }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
        <ellipse cx="5.2" cy="10.2" rx="2.1" ry="2.6" transform="rotate(-18 5.2 10.2)" />
        <ellipse cx="9.3" cy="5.6" rx="2.2" ry="2.8" transform="rotate(-6 9.3 5.6)" />
        <ellipse cx="14.7" cy="5.6" rx="2.2" ry="2.8" transform="rotate(6 14.7 5.6)" />
        <ellipse cx="18.8" cy="10.2" rx="2.1" ry="2.6" transform="rotate(18 18.8 10.2)" />
        <path d="M12 11.2c-2.6 0-6.2 4.1-6.2 6.9 0 1.8 1.3 2.7 2.9 2.7 1.4 0 2.2-.7 3.3-.7s1.9.7 3.3.7c1.6 0 2.9-.9 2.9-2.7 0-2.8-3.6-6.9-6.2-6.9Z" />
    </svg>
);

/** Logo de WhatsApp (botón «Consultar por WhatsApp»). */
const WhatsAppIcon = ({ size = 15 }: { size?: number }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91A9.85 9.85 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.23 8.23 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24a8.24 8.24 0 0 1 8.24 8.25c0 4.54-3.7 8.23-8.24 8.23Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23a7.46 7.46 0 0 1-1.38-1.72c-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.13-.15.17-.25.25-.42.08-.16.04-.31-.02-.43-.06-.13-.56-1.35-.77-1.85-.2-.48-.41-.42-.56-.43h-.48a.92.92 0 0 0-.66.31c-.23.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.24 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.16-.48-.29Z" />
    </svg>
);

const SEARCH_THRESHOLD = 6;
const COLLAPSED_ITEMS = 6; // ítems visibles antes de "Ver más" (en grilla 2 columnas)
const TILE_ITEMS = 4; // ítems visibles en el diseño «Tarjetas»

// Tamaños de mascota para cotizar: el precio de cremación depende del peso.
// Respaldo si el crematorio no definió sus tramos de peso en Configuración.
const PET_SIZES = [
    { key: 'mini', label: 'Aves / Menos de 1 kg', name: 'Aves', range: 'Menos de 1 kg', price: 0 },
    { key: 'small', label: 'Pequeño (1 a 10 kg)', name: 'Pequeño', range: '1 – 10 kg', price: 0 },
    { key: 'medium', label: 'Mediano (10 a 25 kg)', name: 'Mediano', range: '10 – 25 kg', price: 0 },
    { key: 'large', label: 'Grande (25 a 45 kg)', name: 'Grande', range: '25 – 45 kg', price: 0 },
    { key: 'giant', label: 'Gigante (+45 kg)', name: 'Gigante', range: 'Desde 45 kg', price: 0 },
] as const;

/** Opción del selector de tamaño (tarjeta): nombre, rango, ícono y ejemplos del crematorio. */
interface SizeOption {
    key: string;
    label: string;
    display: string;
    name: string;
    range: string;
    price: number;
    icon?: string | null;
    examples?: string | null;
}
const DEFAULT_SIZE = 'small';

const formatCLP = (value: number) => `$${Math.round(value).toLocaleString('es-CL')}`;

/** Tramos del crematorio como opciones del selector ("Pequeño (Hasta 4 kg) · +$10.000"). */
const tierSizes = (tiers: WeightTier[]): SizeOption[] => tiers.map(t => {
    const base = t.label ? `${t.label} (${t.range_text})` : t.range_text;
    const tierPrice = t.price != null ? Number(t.price) : 0;
    return {
        key: String(t.id),
        label: base,
        display: tierPrice > 0 ? `${base} · +${formatCLP(tierPrice)}` : base,
        name: t.label || t.range_text,
        range: t.range_text,
        price: tierPrice,
        icon: t.icon_url,
        examples: t.examples,
    };
});

/** Precio propio del plan (etiqueta del tenant o monto); null si no tiene. Nunca "$0". */
const priceText = (plan: PublicPlan): { main: string; isAmount: boolean } | null => {
    if (plan.price_label?.trim()) return { main: plan.price_label.trim(), isAmount: false };
    if (plan.price > 0) return { main: formatCLP(plan.price), isAmount: true };
    return null;
};

const planReference = (name: string) => (/^plan\b/i.test(name.trim()) ? `el ${name.trim()}` : `el plan ${name.trim()}`);

const socialUrl = (key: string, raw: string): string | null => {
    const value = raw.trim();
    if (!value) return null;
    if (/^https?:\/\//i.test(value)) return value;
    const handle = value.replace(/^@/, '');
    switch (key) {
        case 'instagram': return `https://instagram.com/${handle}`;
        case 'facebook': return `https://facebook.com/${handle.replace(/^(www\.)?(fb|facebook)\.com\//i, '')}`;
        case 'tiktok': return `https://www.tiktok.com/@${handle}`;
        case 'website': return `https://${value}`;
        default: return null;
    }
};

const SOCIAL_META: Record<string, { label: string; icon: React.ReactNode }> = {
    instagram: { label: 'Instagram', icon: <Instagram size={15} /> },
    facebook: { label: 'Facebook', icon: <Facebook size={15} /> },
    tiktok: { label: 'TikTok', icon: <span className="text-[11px] font-bold leading-none">TT</span> },
    website: { label: 'Sitio web', icon: <Globe size={15} /> },
};

interface PlanView {
    plan: PublicPlan;
    included: PublicPlanItem[];   // servicios + productos incluidos
    optional: PublicPlanItem[];
}

/** Catálogo público de planes: diseño sobrio y cálido; los datos son los de cada tenant. */
export default function PublicPlansCatalog({ tenant, plans, getImageUrl, onShare, copiedLink, catalogToken, weightTiers = [], message, showVinzerBrand = true, showRequestButton = true, catalogVideo, formPreset = null, theme = null, hero = null }: Props) {
    const [searchTerm, setSearchTerm] = useState('');
    const [videoModalOpen, setVideoModalOpen] = useState(false);
    // Con tema la barra superior va transparente sobre la portada y se vuelve vidrio al bajar
    const [scrolled, setScrolled] = useState(false);
    useEffect(() => {
        if (!theme) return;
        const onScroll = () => setScrolled(window.scrollY > 24);
        const raf = requestAnimationFrame(onScroll);
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', onScroll); };
    }, [theme]);
    const sizes = useMemo<SizeOption[]>(
        () => (weightTiers.length > 0 ? tierSizes(weightTiers) : PET_SIZES.map(s => ({ ...s, display: s.label, price: 0 }))),
        [weightTiers]
    );
    const [sizeKey, setSizeKey] = useState<string>(
        weightTiers.length > 0 ? String(weightTiers[0].id) : DEFAULT_SIZE
    );
    const currentSize = useMemo(
        () => sizes.find(s => s.key === sizeKey) ?? sizes[0],
        [sizes, sizeKey]
    );
    const sizeLabel = currentSize?.label ?? '';
    const tierPrice = currentSize?.price ?? 0;

    // Embudo del catálogo (lib/catalogEvents.ts): sesión anónima por enlace
    const [sessionId, setSessionId] = useState('');
    useEffect(() => {
        if (!catalogToken) return;
        const sid = catalogSessionId(catalogToken);
        setSessionId(sid);
        trackCatalogEvent({ slug: tenant.slug || '', token: catalogToken, kind: 'view', sessionId: sid });
    }, [catalogToken, tenant.slug]);
    const track = (kind: CatalogEventKind, planId?: number, weightTier: string = sizeLabel) => {
        if (catalogToken && sessionId) {
            trackCatalogEvent({ slug: tenant.slug || '', token: catalogToken, kind, sessionId, planId, weightTier });
        }
    };
    const selectSize = (size: SizeOption) => {
        setSizeKey(size.key);
        track('size_select', undefined, size.label);
    };

    const views = useMemo<PlanView[]>(() => plans.map(plan => ({
        plan,
        included: [...plan.services.filter(s => !s.is_optional), ...plan.products],
        optional: plan.services.filter(s => s.is_optional),
    })), [plans]);

    // Tamaño elegido: se ocultan los planes que no son para ese peso (mínimo / máximo del plan).
    const selectedTier = useMemo(() => weightTiers.find(t => String(t.id) === sizeKey), [weightTiers, sizeKey]);
    const filtered = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        const fitting = views.filter(({ plan }) => planFitsWeight(plan, selectedTier));
        if (!q) return fitting;
        return fitting.filter(({ plan }) =>
            plan.name.toLowerCase().includes(q) ||
            (plan.description || '').toLowerCase().includes(q) ||
            plan.services.some(s => s.name.toLowerCase().includes(q)) ||
            plan.products.some(s => s.name.toLowerCase().includes(q))
        );
    }, [views, searchTerm, selectedTier]);

    const whatsappUrl = (text: string) =>
        tenant.whatsapp ? `https://wa.me/${tenant.whatsapp}?text=${encodeURIComponent(text)}` : null;

    const generalWhatsApp = whatsappUrl(`Hola ${tenant.name}, estoy viendo sus planes y quisiera hacer una consulta. Tamaño de mi mascota: ${sizeLabel}.`);
    const logoUrl = getImageUrl(tenant.logo);
    const location = [tenant.address, tenant.city].filter(Boolean).join(', ');
    const socials = Object.entries(tenant.social || {})
        .map(([key, raw]) => ({ key, url: socialUrl(key, raw), meta: SOCIAL_META[key] }))
        .filter(s => s.url && s.meta);

    /** Datos de cada plan para el tamaño elegido (precio, WhatsApp, formulario y métricas). */
    const entryFor = (rawView: PlanView): PlanEntry => {
        // Tabla «precio por plan y peso»: el precio del plan es el del tamaño elegido.
        const tablePrice = rawView.plan.weight_prices?.[sizeKey];
        const view = tablePrice != null
            ? { ...rawView, plan: { ...rawView.plan, price: Number(tablePrice), price_label: null } }
            : rawView;
        const basePrice = view.plan.price || 0;
        const totalPrice = basePrice + tierPrice;
        const waText = tierPrice > 0 && basePrice > 0
            ? `Hola ${tenant.name}, quisiera consultar por ${planReference(view.plan.name)} para mi mascota de tamaño ${sizeLabel}. Total estimado en catálogo: ${formatCLP(totalPrice)} (Plan ${formatCLP(basePrice)} + Peso ${formatCLP(tierPrice)}).`
            : basePrice > 0
                ? `Hola ${tenant.name}, quisiera consultar por ${planReference(view.plan.name)} para mi mascota de tamaño ${sizeLabel} (Valor: ${formatCLP(basePrice)}).`
                : `Hola ${tenant.name}, quisiera consultar por ${planReference(view.plan.name)} para mi mascota de tamaño ${sizeLabel}.`;
        const formUrl = tenant.slug
            ? buildPublicFormUrl(tenant.slug, {
                  token: catalogToken,
                  plan_id: view.plan.id,
                  weight_tier: sizeKey,
                  cs: sessionId || undefined,
                  form: formPreset || undefined,
              })
            : null;
        return {
            view,
            cover: getImageUrl(view.plan.image_url),
            sizeLabel,
            tierPrice,
            waUrl: whatsappUrl(waText),
            formUrl: showRequestButton ? formUrl : null,
            onRequest: () => track('plan_request', view.plan.id),
            onWhatsApp: () => track('whatsapp', view.plan.id),
        };
    };

    /** Planes según el diseño: filas (siempre sin tema), tarjetas o destacado + tarjetas. */
    const renderPlans = () => {
        const entries = filtered.map(entryFor);
        const layout = theme?.layout || 'rows';
        // «Destacado» sin plan «Más solicitado» = tarjetas (no se inventa una recomendación)
        const featuredIdx = entries.findIndex(e => e.view.plan.is_featured);
        if ((layout === 'cards' || (layout === 'featured' && featuredIdx < 0)) && entries.length > 1) {
            return (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5 sm:gap-6">
                    {entries.map(e => <PlanTile key={e.view.plan.id} {...e} />)}
                </div>
            );
        }
        if (layout === 'featured' && entries.length > 1) {
            const top = entries[featuredIdx];
            const rest = entries.filter((_, i) => i !== featuredIdx);
            return (
                <div className="flex flex-col gap-8">
                    <PlanCard {...top} />
                    <div>
                        <p className="mb-4 text-center text-xs font-bold uppercase tracking-[0.2em] text-[var(--cat-muted)]">
                            Otras opciones
                        </p>
                        <div className={`grid grid-cols-1 sm:grid-cols-2 ${rest.length >= 3 ? 'xl:grid-cols-3' : ''} gap-5 sm:gap-6`}>
                            {rest.map(e => <PlanTile key={e.view.plan.id} {...e} />)}
                        </div>
                    </div>
                </div>
            );
        }
        return (
            <div className="flex flex-col gap-5">
                {entries.map(e => <PlanCard key={e.view.plan.id} {...e} />)}
            </div>
        );
    };

    /** Datos de contacto del pie (cada dato solo si existe), con los colores de cada pie. */
    const contactItems = (linkCls: string, iconCls: string) => (
        <>
            {location && (
                <li>
                    <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`flex items-start gap-2.5 ${linkCls}`}
                    >
                        <MapPin size={16} className={`mt-0.5 shrink-0 ${iconCls}`} /> {location}
                    </a>
                </li>
            )}
            {tenant.whatsapp && (
                <li>
                    <a href={generalWhatsApp!} onClick={() => track('whatsapp')} target="_blank" rel="noopener noreferrer" className={`flex items-center gap-2.5 ${linkCls}`}>
                        {theme ? <span className={`shrink-0 ${iconCls}`}><WhatsAppIcon size={16} /></span> : <MessageCircle size={16} className={`shrink-0 ${iconCls}`} />} WhatsApp +{tenant.whatsapp}
                    </a>
                </li>
            )}
            {tenant.phone && (
                <li>
                    <a href={`tel:${tenant.phone.replace(/[^\d+]/g, '')}`} className={`flex items-center gap-2.5 ${linkCls}`}>
                        <Phone size={16} className={`shrink-0 ${iconCls}`} /> {tenant.phone}
                    </a>
                </li>
            )}
            {tenant.email && (
                <li>
                    <a href={`mailto:${tenant.email}`} className={`flex items-center gap-2.5 break-all ${linkCls}`}>
                        <Mail size={16} className={`shrink-0 ${iconCls}`} /> {tenant.email}
                    </a>
                </li>
            )}
        </>
    );

    const vinzerSignature = (dark: boolean) => (
        <a
            href={vinzerPromoUrl('catalogo_planes')}
            target="_blank"
            rel="noopener"
            aria-label="Potenciado por Vinzer, software para crematorios"
            className={`group inline-flex items-baseline gap-1.5 transition-colors duration-300 ${
                dark
                    ? (showVinzerBrand ? 'text-white/70 hover:text-white' : 'text-white/45 hover:text-white/70')
                    : (showVinzerBrand ? 'text-[var(--cat-muted)] hover:text-[var(--cat-ink)]' : 'text-[var(--cat-muted)]/60 hover:text-[var(--cat-muted)]')
            }`}
        >
            <span className="text-[9px] uppercase tracking-[0.28em] font-medium">Potenciado por</span>
            <span className="text-[12px] font-semibold tracking-[0.06em]">
                vinzer<span className="text-[var(--cat-gold)]/70 group-hover:text-[var(--cat-gold)]">.</span>cl
            </span>
        </a>
    );

    const videoButton = catalogVideo ? (
        <button
            type="button"
            onClick={() => setVideoModalOpen(true)}
            className={theme
                ? 'inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/70 backdrop-blur-md border border-white/80 text-[var(--cat-ink)] text-[12px] font-semibold shadow-sm hover:bg-white transition-colors cursor-pointer'
                : 'inline-flex items-center gap-2.5 px-6 py-3 rounded-full bg-[var(--cat-gold-deep)] hover:bg-[var(--cat-gold)] text-white text-xs font-bold uppercase tracking-wider shadow-md hover:scale-[1.02] active:scale-[0.98] transition-all cursor-pointer'}
        >
            <Play size={14} className="fill-current" />
            <span>{catalogVideo.button_text || 'Ver video de bienvenida'}</span>
            {catalogVideo.duration ? (
                <span className="opacity-80 text-[11px] font-mono">({Math.round(catalogVideo.duration)}s)</span>
            ) : null}
        </button>
    ) : null;

    return (
        <ThemedCtx.Provider value={!!theme}>
        <div
            style={theme ? THEMED : THEME}
            className={`${serif.variable} ${sans.variable} min-h-screen flex flex-col bg-[var(--cat-bg)] text-[var(--cat-ink)] [font-family:var(--cat-sans)] antialiased selection:bg-[var(--cat-gold)]/20`}
        >
            {/* Fuente manuscrita de la frase (solo con tema; se carga en el navegador para no depender de Google en el build) */}
            {theme && (
                // eslint-disable-next-line @next/next/no-page-custom-font
                <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Great+Vibes&display=swap" precedence="default" />
            )}

            {/* Barra superior (con tema: transparente sobre la portada y vidrio al bajar) */}
            {(() => {
                const overImage = !!theme && !scrolled;
                return (
                    <header className={`sticky top-0 z-40 border-b transition-colors duration-300 ${
                        theme
                            ? (overImage ? 'bg-transparent border-transparent' : 'bg-white/80 backdrop-blur-md border-white/60 shadow-[0_6px_24px_-18px_rgba(27,42,78,0.5)]')
                            : 'bg-[var(--cat-bg)]/90 backdrop-blur-md border-[var(--cat-line)]'
                    }`}>
                        <div className={`w-full max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-12 flex items-center justify-between gap-3 ${theme ? 'h-[72px]' : 'h-16'}`}>
                            <div className="flex items-center gap-3 min-w-0">
                                {logoUrl ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={logoUrl} alt={tenant.name} className={`rounded-full object-contain bg-white p-1 shrink-0 ${theme ? 'w-11 h-11 shadow-md' : 'w-10 h-10 border border-[var(--cat-line)]'}`} />
                                ) : (
                                    <div className="w-10 h-10 rounded-full bg-[var(--cat-sand)] text-[var(--cat-gold-deep)] flex items-center justify-center shrink-0 [font-family:var(--cat-serif)] text-xl font-semibold">
                                        {tenant.name.charAt(0)}
                                    </div>
                                )}
                                <span className="min-w-0">
                                    <span className={`block [font-family:var(--cat-serif)] text-xl font-semibold truncate leading-tight transition-colors ${
                                        overImage ? 'text-white [text-shadow:0_1px_10px_rgba(0,0,0,0.45)] sm:text-[22px]' : ''
                                    }`}>{tenant.name}</span>
                                    {theme && (
                                        <span className={`hidden sm:block text-[11px] tracking-wide transition-colors ${overImage ? 'text-white/85 [text-shadow:0_1px_8px_rgba(0,0,0,0.45)]' : 'text-[var(--cat-muted)]'}`}>
                                            Crematorio de mascotas
                                        </span>
                                    )}
                                </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <button
                                    type="button"
                                    onClick={onShare}
                                    className={`h-10 px-3 sm:px-4 rounded-full flex items-center gap-2 text-sm font-medium transition-colors ${
                                        theme
                                            ? (overImage ? 'text-white hover:bg-white/15 [text-shadow:0_1px_8px_rgba(0,0,0,0.45)]' : 'text-[var(--cat-ink)] hover:bg-[var(--cat-sand)]')
                                            : 'border border-[var(--cat-line)] bg-white text-[var(--cat-muted)] hover:text-[var(--cat-ink)] hover:border-[var(--cat-gold)]/40'
                                    }`}
                                    title="Copiar enlace del catálogo"
                                >
                                    {copiedLink ? <Check size={16} className={theme ? '' : 'text-[var(--cat-gold-deep)]'} /> : <Share2 size={16} />}
                                    <span className="hidden sm:inline">{copiedLink ? 'Enlace copiado' : 'Compartir'}</span>
                                </button>
                                {generalWhatsApp && (
                                    <a
                                        href={generalWhatsApp}
                                        onClick={() => track('whatsapp')}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="h-10 px-3 sm:px-5 rounded-full bg-[var(--cat-ink)] text-white hover:brightness-125 flex items-center gap-2 text-sm font-semibold transition shadow-sm"
                                    >
                                        {theme ? <WhatsAppIcon size={16} /> : <MessageCircle size={16} />}
                                        <span className="hidden sm:inline">Escríbenos</span>
                                    </a>
                                )}
                            </div>
                        </div>
                    </header>
                );
            })()}

            {theme ? (
                <>
                    {/* Portada con tema: imagen de fondo (vertical en celular, horizontal en computador) bajo la
                        barra transparente; título + frase manuscrita al centro-izquierda (el motivo de la
                        imagen queda libre a la izquierda) y el selector de tamaño en vidrio a la derecha. */}
                    <section className="relative w-full overflow-hidden -mt-[72px]">
                        <picture>
                            <source media="(orientation: portrait)" srcSet={theme.portrait_url} />
                            <img src={theme.landscape_url} alt="" fetchPriority="high" decoding="async"
                                className="absolute inset-0 w-full h-full object-cover" />
                        </picture>
                        <div aria-hidden className="absolute inset-0 bg-white" style={{ opacity: Math.max(0, Math.min(70, theme.veil)) / 100 }} />
                        <div aria-hidden className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/25 to-transparent" />
                        <div aria-hidden className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-b from-transparent via-[var(--cat-bg)]/60 to-[var(--cat-bg)]" />
                        <div className={`relative w-full max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-12 pt-[104px] pb-32 sm:pb-36 min-[960px]:pt-[120px] min-[960px]:min-h-[600px] grid grid-cols-1 ${
                            plans.length > 0 ? 'min-[960px]:grid-cols-[1.25fr_0.85fr]' : ''
                        } items-center gap-6 min-[960px]:gap-8`}>
                            <div className="text-center rounded-[1.75rem] px-5 py-6 bg-white/55 backdrop-blur-md border border-white/70 min-[960px]:bg-transparent min-[960px]:backdrop-blur-none min-[960px]:border-transparent min-[960px]:py-0 min-[960px]:pr-0 min-[960px]:pl-[40%] [text-shadow:0_1px_18px_rgba(255,255,255,0.95)]">
                                <h1 className="[font-family:var(--cat-serif)] text-[34px] sm:text-[44px] lg:text-[50px] leading-[1.12] font-medium text-[var(--cat-ink)] text-balance">
                                    {hero?.title || tenant.name}
                                </h1>
                                {hero?.subtitle && (
                                    <p className="mt-3 [font-family:var(--cat-script)] text-[28px] sm:text-[34px] lg:text-[38px] leading-tight text-[var(--cat-ink)] text-balance">
                                        {hero.subtitle}
                                    </p>
                                )}
                                <svg aria-hidden viewBox="0 0 160 14" className="mx-auto mt-2 w-36 sm:w-44 text-sky-600/80">
                                    <path d="M3 10 C 48 1, 112 1, 157 9" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
                                </svg>
                                {videoButton && <div className="mt-5 flex justify-center">{videoButton}</div>}
                            </div>
                            {plans.length > 0 && (
                                <div className="w-full min-[960px]:max-w-[520px] min-[960px]:justify-self-end">
                                    <SizeSelector sizes={sizes} sizeKey={sizeKey} currentSize={currentSize} onSelect={selectSize} glass />
                                </div>
                            )}
                        </div>
                    </section>

                    {/* Sellos de confianza (los edita el crematorio; vacíos = por defecto) */}
                    {hero?.badges?.length ? (
                        <section aria-label="Por qué elegirnos" className="relative z-10 w-full max-w-[1240px] mx-auto px-4 sm:px-8 -mt-24 sm:-mt-28">
                            <ul className="grid grid-cols-2 lg:grid-cols-4 rounded-[2rem] bg-white/65 backdrop-blur-xl border border-white/90 shadow-[0_20px_50px_-28px_rgba(27,42,78,0.45)] px-2 py-2 sm:px-4 sm:py-3">
                                {hero.badges.map((b, i) => {
                                    const Icon = badgeIcon(b.icon);
                                    return (
                                        <li key={i} className="relative flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-3 px-2 py-3 sm:px-4 text-center sm:text-left">
                                            <Icon size={34} strokeWidth={1.6} fill="currentColor" fillOpacity={0.2}
                                                className={`shrink-0 drop-shadow-sm ${BADGE_COLORS[b.icon] || 'text-sky-600'}`} />
                                            <span className="min-w-0">
                                                <span className="block text-[13px] sm:text-[14px] font-semibold leading-snug text-[var(--cat-ink)]">{b.title}</span>
                                                {b.text && <span className="block text-[12px] sm:text-[13px] leading-snug text-[var(--cat-muted)]">{b.text}</span>}
                                            </span>
                                            {i < hero.badges.length - 1 && (
                                                <span aria-hidden className="hidden lg:block absolute right-0 top-1/2 -translate-y-1/2 h-10 w-px bg-[var(--cat-ink)]/15" />
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    ) : null}
                </>
            ) : (
            /* Contenedor Superior: Hero + Calculador en 2 columnas (>= 960px) y 1 columna en móvil/tablet */
            <section className="w-full max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-12 pt-8 pb-8 sm:pt-12 sm:pb-12">
                <div
                    className={`grid grid-cols-1 ${
                        plans.length > 0 ? 'min-[960px]:grid-cols-[1fr_1.15fr] xl:grid-cols-[1fr_1.2fr]' : ''
                    } items-center gap-8 min-[960px]:gap-12 xl:gap-16`}
                >
                    {/* Columna Izquierda: Centrada en móvil (< 960px), alineada a la izquierda en escritorio (>= 960px) */}
                    <div className="flex flex-col items-center text-center min-[960px]:items-start min-[960px]:text-left">
                        {logoUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                                src={logoUrl}
                                alt={`Logo de ${tenant.name}`}
                                className="mb-5 w-20 h-20 sm:w-24 sm:h-24 rounded-full object-contain bg-white border border-[var(--cat-line)] p-3 shadow-[0_12px_30px_-18px_rgba(43,39,36,0.45)]"
                            />
                        )}
                        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--cat-gold-deep)]">
                            Nuestros planes
                        </p>
                        <h1 className="mt-2.5 [font-family:var(--cat-serif)] text-4xl sm:text-5xl lg:text-[52px] font-semibold leading-tight text-[var(--cat-ink)]">
                            {tenant.name}
                        </h1>
                        {tenant.tagline && (
                            <p className="mt-2 [font-family:var(--cat-serif)] italic text-xl sm:text-2xl text-[var(--cat-gold-deep)]">
                                {tenant.tagline}
                            </p>
                        )}
                        <div className="mt-5 h-px w-16 bg-[var(--cat-gold)]/50 mx-auto min-[960px]:mx-0" />
                        <p className="mt-5 text-[15px] sm:text-base leading-relaxed text-[var(--cat-muted)] whitespace-pre-line max-w-2xl">
                            {tenant.intro || DEFAULT_CATALOG_INTRO}
                        </p>
                        {videoButton && <div className="mt-7 flex justify-center min-[960px]:justify-start">{videoButton}</div>}
                        <div className="mt-7 pt-5 border-t border-[var(--cat-line)] w-full max-w-xl flex flex-wrap items-center justify-center min-[960px]:justify-start gap-x-6 gap-y-2 text-xs font-medium text-[var(--cat-muted)]">
                            <span className="inline-flex items-center gap-1.5">
                                <Check size={14} className="text-[var(--cat-gold-deep)]" />
                                Atención cercana
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                                <Check size={14} className="text-[var(--cat-gold-deep)]" />
                                Certificación y trazabilidad
                            </span>
                        </div>
                    </div>

                    {/* Columna Derecha: Tarjeta del calculador/selector interactivo (3x2 si hay >=5 tamaños, 2x2 si <=4) */}
                    {plans.length > 0 && (
                        <SizeSelector sizes={sizes} sizeKey={sizeKey} currentSize={currentSize} onSelect={selectSize} />
                    )}
                </div>
            </section>
            )}

            {/* Mensaje del crematorio para este enlace (≤ 500): franja a todo el ancho de la
                pantalla, en la serif del catálogo; el texto se limita a ~75 caracteres por línea
                para que siga siendo cómodo de leer. */}
            {message?.trim() && (theme ? (
                <section aria-label="Mensaje del crematorio" className="w-full max-w-[1240px] mx-auto px-4 sm:px-8 mt-10">
                    <div className="rounded-[1.75rem] bg-white/70 border border-white shadow-[0_14px_40px_-28px_rgba(27,42,78,0.4)] px-5 sm:px-10 py-7 sm:py-8">
                        <Feather className="mx-auto mb-3 text-[var(--cat-gold)]" size={20} aria-hidden="true" />
                        <p className="mx-auto max-w-[68ch] text-center [font-family:var(--cat-serif)] text-[1.2rem] sm:text-[1.45rem] font-medium italic leading-[1.55] text-[var(--cat-ink)] whitespace-pre-line break-words">
                            {message.trim()}
                        </p>
                    </div>
                </section>
            ) : (
                <section aria-label="Mensaje del crematorio"
                    className="w-full mb-10 border-y border-[var(--cat-gold)]/25 bg-[var(--cat-gold)]/[0.06] px-4 sm:px-8 py-8 sm:py-10">
                    <Feather className="mx-auto mb-3 text-[var(--cat-gold)]/70" size={22} aria-hidden="true" />
                    <p className="mx-auto max-w-[68ch] text-center [font-family:var(--cat-serif)] text-[1.3rem] sm:text-[1.6rem] font-medium italic leading-[1.55] text-[var(--cat-ink)] whitespace-pre-line break-words">
                        {message.trim()}
                    </p>
                </section>
            ))}

            {/* Contenedor Inferior: Resultados / Planes */}
            <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-12 pb-16">
                {theme && plans.length > 0 && (
                    <div className="text-center mt-10 sm:mt-12 mb-8 sm:mb-10">
                        <PawSolid size={30} className="mx-auto text-[var(--cat-gold)]" />
                        <div className="mt-1 flex items-center justify-center gap-5">
                            <span aria-hidden className="hidden sm:block h-px w-24 lg:w-56 bg-gradient-to-r from-transparent to-[var(--cat-ink)]/25" />
                            <h2 className="[font-family:var(--cat-serif)] text-[34px] sm:text-[48px] font-medium leading-tight text-[var(--cat-ink)]">Nuestros Planes</h2>
                            <span aria-hidden className="hidden sm:block h-px w-24 lg:w-56 bg-gradient-to-l from-transparent to-[var(--cat-ink)]/25" />
                        </div>
                        <p className="mt-1.5 text-[15px] sm:text-[18px] text-[var(--cat-ink)]/85">
                            {tenant.tagline || 'Planes diseñados para un último adiós lleno de amor'}
                        </p>
                    </div>
                )}
                {plans.length > SEARCH_THRESHOLD && (
                    <div className="relative max-w-md mx-auto mb-8">
                        <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--cat-muted)]" size={17} />
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Buscar un plan o servicio…"
                            className="w-full bg-white border border-[var(--cat-line)] rounded-full pl-11 pr-10 py-3 text-sm placeholder:text-[var(--cat-muted)]/70 focus:outline-none focus:border-[var(--cat-gold)]/60 focus:ring-4 focus:ring-[var(--cat-gold)]/10 transition"
                        />
                        {searchTerm && (
                            <button onClick={() => setSearchTerm('')} className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[var(--cat-muted)] hover:text-[var(--cat-ink)]" aria-label="Limpiar búsqueda">
                                <X size={16} />
                            </button>
                        )}
                    </div>
                )}

                {filtered.length === 0 ? (
                    <div className="py-16 text-center">
                        <Feather className="mx-auto text-[var(--cat-gold)]/60" size={36} />
                        <h2 className="mt-4 [font-family:var(--cat-serif)] text-2xl font-semibold">
                            {plans.length === 0 ? 'Pronto publicaremos nuestros planes' : searchTerm.trim() ? 'No encontramos planes con esa búsqueda' : 'No hay planes para este tamaño'}
                        </h2>
                        <p className="mt-2 text-sm text-[var(--cat-muted)]">
                            {plans.length === 0 ? 'Escríbenos y te contamos nuestras opciones.' : searchTerm.trim() ? 'Prueba con otra palabra.' : 'Elige otro tamaño o escríbenos y te ayudamos.'}
                        </p>
                    </div>
                ) : (
                    renderPlans()
                )}
            </main>

            {/* Pie: datos de contacto del tenant (cada dato se muestra solo si existe) */}
            {theme ? (
                <footer className="mt-12 text-white">
                    {/* Onda superior */}
                    <svg aria-hidden viewBox="0 0 1440 60" preserveAspectRatio="none" className="block w-full h-10 sm:h-14 -mb-px text-[#1b2a4e]">
                        <path d="M0 40 C 240 0, 480 0, 720 26 C 960 52, 1200 52, 1440 18 L1440 60 L0 60 Z" fill="currentColor" />
                    </svg>
                    <div className="bg-[#1b2a4e]">
                        <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-12 py-12 grid gap-10 md:grid-cols-[1fr_1.2fr_1fr] md:items-center text-sm text-center md:text-left">
                            <div className="flex flex-col items-center">
                                {logoUrl && (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={logoUrl} alt="" className="mb-3 w-16 h-16 rounded-full object-contain bg-white p-2" />
                                )}
                                <p className="[font-family:var(--cat-serif)] text-[28px] sm:text-[32px] font-medium leading-tight text-center">{tenant.name}</p>
                                <p className="mt-0.5 text-[13px] text-white/70">Crematorio de mascotas</p>
                                {socials.length > 0 && (
                                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                                        {socials.map(s => (
                                            <a key={s.key} href={s.url!} target="_blank" rel="noopener noreferrer" aria-label={s.meta.label} title={s.meta.label}
                                                className="w-9 h-9 rounded-full border border-white/20 text-white/80 hover:text-white hover:border-white/50 flex items-center justify-center transition-colors">
                                                {s.meta.icon}
                                            </a>
                                        ))}
                                    </div>
                                )}
                            </div>
                            {(tenant.tagline || hero?.subtitle) ? (
                                <p className="[font-family:var(--cat-script)] text-[32px] sm:text-[40px] leading-[1.15] text-white text-center text-balance -rotate-2">
                                    {tenant.tagline || hero?.subtitle}
                                </p>
                            ) : <span />}
                            <ul className="space-y-3.5 text-white/90 text-[15px] flex flex-col items-center md:items-start md:border-l md:border-white/15 md:pl-10">
                                {contactItems('hover:text-white', 'text-white')}
                            </ul>
                        </div>
                        <div className="border-t border-white/10">
                            <div className="w-full max-w-[1440px] mx-auto px-4 py-4 flex justify-center">{vinzerSignature(true)}</div>
                        </div>
                    </div>
                </footer>
            ) : (
            <footer className="border-t border-[var(--cat-line)] bg-white">
                <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-12 py-10 grid gap-8 sm:grid-cols-2 text-sm">
                    <div>
                        <p className="[font-family:var(--cat-serif)] text-2xl font-semibold">{tenant.name}</p>
                        {tenant.tagline && <p className="mt-1 [font-family:var(--cat-serif)] italic text-[var(--cat-gold-deep)]">{tenant.tagline}</p>}
                        {socials.length > 0 && (
                            <div className="mt-4 flex flex-wrap gap-2">
                                {socials.map(s => (
                                    <a
                                        key={s.key}
                                        href={s.url!}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        aria-label={s.meta.label}
                                        title={s.meta.label}
                                        className="w-9 h-9 rounded-full border border-[var(--cat-line)] text-[var(--cat-muted)] hover:text-[var(--cat-gold-deep)] hover:border-[var(--cat-gold)]/50 flex items-center justify-center transition-colors"
                                    >
                                        {s.meta.icon}
                                    </a>
                                ))}
                            </div>
                        )}
                    </div>
                    <ul className="space-y-3 text-[var(--cat-muted)] sm:justify-self-end">
                        {contactItems('hover:text-[var(--cat-ink)]', 'text-[var(--cat-gold)]')}
                    </ul>
                </div>
                {/* Firma de Vinzer: leve en todos los planes (FREE la muestra un poco más visible) */}
                <div className="border-t border-[var(--cat-line)]">
                    <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-12 py-4 flex justify-center">
                        {vinzerSignature(false)}
                    </div>
                </div>
            </footer>
            )}

            {/* Modal de video conmemorativo (no invasivo, se activa solo a petición del usuario) */}
            {videoModalOpen && catalogVideo && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
                    onClick={() => setVideoModalOpen(false)}
                >
                    <div
                        className="relative w-full max-w-2xl bg-white rounded-3xl p-6 shadow-2xl space-y-4"
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between pb-3 border-b border-[var(--cat-line)]">
                            <div className="flex items-center gap-2 text-[var(--cat-ink)] font-semibold text-base">
                                <Heart size={16} className="text-[var(--cat-gold)] fill-[var(--cat-gold)]/15" />
                                <span>{tenant.name}</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setVideoModalOpen(false)}
                                className="p-1.5 rounded-full bg-[var(--cat-sand)] hover:bg-[var(--cat-line)] text-[var(--cat-muted)] hover:text-[var(--cat-ink)] transition-colors cursor-pointer"
                                aria-label="Cerrar video"
                            >
                                <X size={18} />
                            </button>
                        </div>
                        <FormVideoPlayer video={catalogVideo as any} autoPlay={true} />
                        <p className="text-center text-xs text-[var(--cat-muted)] font-medium">
                            {catalogVideo.button_text || 'Mensaje de bienvenida y compromiso conmemorativo'}
                        </p>
                    </div>
                </div>
            )}
        </div>
        </ThemedCtx.Provider>
    );
}

/** Lo que necesita cada tarjeta de plan (calculado en PublicPlansCatalog.entryFor). */
interface PlanEntry {
    view: PlanView;
    cover: string | null;
    waUrl: string | null;
    formUrl: string | null;
    sizeLabel: string;
    tierPrice?: number;
    onRequest?: () => void;
    onWhatsApp?: () => void;
}

/** Selector de tamaño (tarjetas por tramo). `glass` = sobre la portada con tema (compacto, 3 columnas). */
function SizeSelector({ sizes, sizeKey, currentSize, onSelect, glass = false }: {
    sizes: SizeOption[]; sizeKey: string; currentSize?: SizeOption; onSelect: (s: SizeOption) => void; glass?: boolean;
}) {
    if (glass) {
        return (
            <div className="w-full rounded-[1.75rem] p-4 sm:p-5 bg-white/70 backdrop-blur-xl border border-white/90 shadow-[0_24px_60px_-30px_rgba(27,42,78,0.55)]">
                <div className="flex items-start gap-3">
                    <PawSolid size={30} className="shrink-0 text-[#1f4fa3]" />
                    <div className="min-w-0">
                        <h2 id="pet-size-title" className="text-[15px] sm:text-[16px] font-bold leading-snug text-[var(--cat-ink)]">
                            ¿Cuál es el tamaño aproximado de tu mascota?
                        </h2>
                        <p className="mt-0.5 text-[11.5px] sm:text-[12px] leading-snug text-[var(--cat-muted)]">
                            Selecciona un rango para calcular automáticamente el valor final estimado en cada plan.
                        </p>
                    </div>
                </div>
                <div role="radiogroup" aria-labelledby="pet-size-title"
                    className={`mt-4 grid gap-2.5 ${sizes.length === 4 ? 'grid-cols-2' : sizes.length <= 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
                    {sizes.map(size => {
                        const active = size.key === sizeKey;
                        const hasDistinctRange = size.range && size.range !== size.name;
                        return (
                            <button key={size.key} type="button" role="radio" aria-checked={active} onClick={() => onSelect(size)}
                                className={`flex flex-col items-center justify-center gap-1 rounded-2xl px-2 py-3 text-center transition-all cursor-pointer ${
                                    active
                                        ? 'bg-sky-50/95 border-2 border-sky-300 shadow-[0_8px_22px_-14px_rgba(14,116,144,0.7)]'
                                        : 'bg-white/90 border border-white shadow-[0_6px_16px_-14px_rgba(27,42,78,0.5)] hover:-translate-y-0.5 hover:border-sky-200'
                                }`}>
                                <span className="flex h-8 w-8 items-center justify-center">
                                    {size.icon ? (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={size.icon} alt="" loading="lazy" className="h-8 w-8 object-contain" />
                                    ) : (
                                        <PawPrint size={22} className="text-[var(--cat-ink)]/80" aria-hidden="true" />
                                    )}
                                </span>
                                <span className="text-[13.5px] sm:text-[14.5px] font-bold leading-tight text-[var(--cat-ink)]">
                                    {hasDistinctRange ? size.range : size.name}
                                </span>
                                {hasDistinctRange && <span className="text-[11.5px] leading-tight text-[var(--cat-muted)]">{size.name}</span>}
                                {size.price > 0 && (
                                    <span className="mt-0.5 rounded-full bg-[var(--cat-sand)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--cat-gold-deep)]">
                                        + {formatCLP(size.price)}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
                {currentSize && (
                    <p className="mt-3.5 flex items-center justify-center gap-1.5 text-[12px] text-[var(--cat-ink)] text-center">
                        <Info size={14} className="shrink-0 fill-[var(--cat-ink)] text-white" />
                        <span>Mostrando planes para: <span className="font-semibold">{currentSize.name}{currentSize.range !== currentSize.name ? ` (${currentSize.range})` : ''}</span></span>
                    </p>
                )}
            </div>
        );
    }
    return (
        <div className="w-full rounded-3xl p-5 sm:p-8 text-center min-[960px]:text-left bg-white border border-[var(--cat-line)] shadow-[0_14px_36px_-22px_rgba(43,39,36,0.35)]">
            <h2 id="pet-size-title" className="[font-family:var(--cat-serif)] text-2xl sm:text-[28px] leading-snug font-semibold text-[var(--cat-ink)]">
                ¿Cuál es el tamaño aproximado de tu mascota?
            </h2>
            <p className="mt-1.5 text-xs sm:text-sm text-[var(--cat-muted)]">
                Selecciona un rango para calcular automáticamente el valor final estimado en cada plan.
            </p>
            <div
                role="radiogroup"
                aria-labelledby="pet-size-title"
                className={`mt-5 grid grid-cols-2 ${sizes.length >= 5 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3 sm:gap-3.5`}
            >
                {sizes.map(size => {
                    const active = size.key === sizeKey;
                    const hasDistinctRange = size.range && size.range !== size.name;
                    return (
                        <button
                            key={size.key}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => onSelect(size)}
                            className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl px-3 py-4 text-center transition-all cursor-pointer ${
                                active
                                    ? 'bg-[var(--cat-bg)] border-2 border-[var(--cat-gold-deep)] shadow-[0_10px_24px_-16px_rgba(138,100,40,0.75)]'
                                    : 'bg-white border border-[var(--cat-line)] hover:border-[var(--cat-gold)]/60 hover:-translate-y-0.5'
                            }`}
                        >
                            <span className="flex h-9 w-9 items-center justify-center">
                                {size.icon ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={size.icon} alt="" loading="lazy" className="h-9 w-9 object-contain" />
                                ) : (
                                    <PawPrint size={20} className={active ? 'text-[var(--cat-gold-deep)]' : 'text-[var(--cat-muted)]'} aria-hidden="true" />
                                )}
                            </span>
                            <span className="text-[14px] sm:text-[15px] font-bold leading-tight text-[var(--cat-ink)]">
                                {hasDistinctRange ? size.range : size.name}
                            </span>
                            {hasDistinctRange && (
                                <span className="text-[12px] font-medium text-[var(--cat-muted)]">
                                    {size.name}
                                </span>
                            )}
                            {size.price > 0 && (
                                <span className="mt-0.5 rounded-full bg-[var(--cat-sand)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--cat-gold-deep)]">
                                    + {formatCLP(size.price)}
                                </span>
                            )}
                            {size.examples && (
                                <span className="text-[11px] leading-snug text-[var(--cat-muted)] line-clamp-2">
                                    {size.examples}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>
            {currentSize && (
                <p className="mt-5 pt-4 border-t border-dashed border-[var(--cat-line)] text-xs sm:text-sm text-[var(--cat-muted)] text-center">
                    Mostrando planes para: <span className="font-semibold text-[var(--cat-gold-deep)]">{currentSize.name}{currentSize.range !== currentSize.name ? ` (${currentSize.range})` : ''}</span>
                </p>
            )}
        </div>
    );
}

/** Precio del plan para el tamaño elegido (total con recargo de peso, valor del plan, etiqueta o «Cotizar»). */
function PriceBox({ plan, sizeLabel, tierPrice = 0 }: { plan: PublicPlan; sizeLabel: string; tierPrice?: number }) {
    const themed = useContext(ThemedCtx);
    const price = priceText(plan);
    const basePrice = plan.price || 0;
    const isAmount = Boolean(price?.isAmount && basePrice > 0);
    const totalPrice = isAmount ? basePrice + tierPrice : 0;
    if (themed && isAmount) {
        // Con tema: etiqueta arriba, precio grande y el tamaño debajo (como la maqueta)
        return (
            <div className="p-4 sm:p-5 rounded-2xl bg-white border border-[var(--cat-line)]/70 shadow-[0_8px_22px_-18px_rgba(27,42,78,0.45)]">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--cat-muted)]">
                    {tierPrice > 0 ? 'Total estimado:' : 'Valor del plan:'}
                </p>
                <p className="mt-0.5 text-[28px] sm:text-[30px] font-bold leading-none tabular-nums text-[var(--cat-gold-deep)]">
                    {formatCLP(tierPrice > 0 ? totalPrice : basePrice)}
                </p>
                {tierPrice > 0 ? (
                    <div className="mt-2.5 pt-2 border-t border-[var(--cat-line)]/70 flex flex-col gap-0.5 text-[12px] text-[var(--cat-muted)]">
                        <div className="flex items-center justify-between gap-2">
                            <span>Plan base:</span>
                            <span className="font-medium text-[var(--cat-ink)]">{formatCLP(basePrice)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                            <span className="truncate">Peso ({sizeLabel}):</span>
                            <span className="shrink-0 font-medium text-[var(--cat-gold-deep)]">+ {formatCLP(tierPrice)}</span>
                        </div>
                    </div>
                ) : (
                    <p className="mt-2 text-[12px] text-[var(--cat-ink)]/80">
                        Para tamaño: <span className="font-semibold text-[var(--cat-ink)]">{sizeLabel}</span>
                    </p>
                )}
            </div>
        );
    }
    if (isAmount) {
        return (
            <div className="p-4 rounded-2xl bg-white border border-[var(--cat-line)] shadow-xs">
                {tierPrice > 0 ? (
                    <>
                        <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--cat-muted)]">
                                Total estimado:
                            </span>
                            <span className="text-2xl font-black tabular-nums text-[var(--cat-gold-deep)]">
                                {formatCLP(totalPrice)}
                            </span>
                        </div>
                        <div className="mt-2 pt-2 border-t border-[var(--cat-line)]/70 flex flex-col gap-0.5 text-[12px] text-[var(--cat-muted)]">
                            <div className="flex items-center justify-between">
                                <span>Plan base:</span>
                                <span className="font-medium text-[var(--cat-ink)]">{formatCLP(basePrice)}</span>
                            </div>
                            <div className="flex items-center justify-between text-[var(--cat-gold-deep)] font-semibold">
                                <span className="truncate pr-2">Peso ({sizeLabel}):</span>
                                <span className="shrink-0">+ {formatCLP(tierPrice)}</span>
                            </div>
                        </div>
                    </>
                ) : (
                    <>
                        <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--cat-muted)]">
                                Valor del plan:
                            </span>
                            <span className="text-2xl font-black tabular-nums text-[var(--cat-gold-deep)]">
                                {formatCLP(basePrice)}
                            </span>
                        </div>
                        <p className="mt-1.5 text-[12px] text-[var(--cat-muted)]">
                            Para tamaño: <span className="font-medium text-[var(--cat-ink)]">{sizeLabel}</span>
                        </p>
                    </>
                )}
            </div>
        );
    }
    if (price) {
        return (
            <div className="p-3.5 rounded-2xl bg-white border border-[var(--cat-line)] flex items-center justify-between gap-2">
                <span className="text-sm font-semibold uppercase tracking-wider text-[var(--cat-gold-deep)]">
                    {price.main}
                </span>
                <span className="text-xs text-[var(--cat-muted)]">
                    {sizeLabel}
                </span>
            </div>
        );
    }
    return <p className="text-sm font-semibold text-[var(--cat-gold-deep)]">Cotizar para: {sizeLabel}</p>;
}

/** «Solicitar este plan» + «Consultar por WhatsApp». */
function PlanActions({ formUrl, waUrl, featured, onRequest, onWhatsApp }: {
    formUrl: string | null; waUrl: string | null; featured: boolean; onRequest?: () => void; onWhatsApp?: () => void;
}) {
    const themed = useContext(ThemedCtx);
    if (themed) {
        return (
            <div className="flex flex-col gap-2.5">
                {formUrl && (
                    <a href={formUrl} onClick={onRequest}
                        className={`w-full rounded-full py-3 px-4 flex items-center justify-center gap-2 text-[14px] font-bold text-white transition-all active:scale-[0.98] ${
                            featured
                                ? 'bg-gradient-to-b from-[#d9ad62] to-[#b6843a] shadow-[0_8px_18px_-8px_rgba(166,124,55,0.7)] hover:brightness-105'
                                : 'bg-[var(--cat-ink)] shadow-[0_8px_18px_-10px_rgba(27,42,78,0.8)] hover:brightness-125'
                        }`}>
                        <span>Solicitar este plan</span>
                        <ArrowRight size={16} />
                    </a>
                )}
                {waUrl && (
                    <a href={waUrl} onClick={onWhatsApp} target="_blank" rel="noopener noreferrer"
                        className={`w-full rounded-full py-2.5 px-4 flex items-center justify-center gap-2 text-[13.5px] font-semibold transition-colors ${
                            formUrl
                                ? 'bg-white border border-[var(--cat-ink)]/25 text-[var(--cat-ink)] hover:border-[var(--cat-ink)]/60'
                                : 'bg-[var(--cat-ink)] text-white hover:brightness-125'
                        }`}>
                        <WhatsAppIcon size={15} />
                        Consultar por WhatsApp
                    </a>
                )}
            </div>
        );
    }
    return (
        <div className="flex flex-col gap-2.5">
            {formUrl && (
                <a
                    href={formUrl}
                    onClick={onRequest}
                    className={`w-full rounded-full py-3.5 px-4 flex items-center justify-center gap-2 text-[14px] font-bold transition-all shadow-sm active:scale-[0.98] ${
                        featured
                            ? 'bg-[var(--cat-gold-deep)] text-white hover:bg-[#735220] shadow-[0_4px_14px_-3px_rgba(138,100,40,0.4)]'
                            : 'bg-[var(--cat-ink)] text-white hover:brightness-75'
                    }`}
                >
                    <span>Solicitar este plan</span>
                    <ArrowRight size={16} />
                </a>
            )}
            {waUrl && (
                <a
                    href={waUrl}
                    onClick={onWhatsApp}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`w-full rounded-full py-2.5 px-4 flex items-center justify-center gap-2 text-[13.5px] font-medium transition-colors ${
                        formUrl
                            ? 'bg-white border border-[var(--cat-line)] text-[var(--cat-muted)] hover:text-[var(--cat-ink)] hover:border-[var(--cat-gold)]/50'
                            : featured
                                ? 'bg-[var(--cat-gold-deep)] text-white hover:bg-[#735220]'
                                : 'bg-white text-[var(--cat-gold-deep)] border border-[var(--cat-gold)]/60 hover:bg-[var(--cat-gold-deep)] hover:text-white'
                    }`}
                >
                    <MessageCircle size={15} />
                    Consultar por WhatsApp
                </a>
            )}
        </div>
    );
}

/** Diseño «Tarjetas»: tarjeta vertical (foto arriba, lo que incluye, precio y botones abajo). */
function PlanTile({ view, cover, waUrl, formUrl, sizeLabel, tierPrice = 0, onRequest, onWhatsApp }: PlanEntry) {
    const { plan, included, optional } = view;
    const [expanded, setExpanded] = useState(false);
    const featured = Boolean(plan.is_featured);
    const shown = expanded ? included : included.slice(0, TILE_ITEMS);
    const hiddenCount = Math.max(0, included.length - TILE_ITEMS) + optional.length;
    const themed = useContext(ThemedCtx);
    return (
        <article
            className={`relative flex flex-col h-full rounded-3xl bg-[var(--cat-card)] overflow-hidden transition-shadow ${
                themed && !featured
                    ? 'rounded-[1.75rem] bg-white/85 border border-white shadow-[0_16px_44px_-28px_rgba(27,42,78,0.45)]'
                    : featured
                    ? 'border-2 border-[var(--cat-gold)] shadow-[0_18px_40px_-20px_rgba(166,124,55,0.45)]'
                    : 'border border-[var(--cat-line)] shadow-[0_10px_30px_-22px_rgba(43,39,36,0.35)] hover:shadow-[0_16px_36px_-22px_rgba(43,39,36,0.4)]'
            }`}
        >
            <div className="relative aspect-[16/10] bg-[var(--cat-sand)] shrink-0">
                {featured && (
                    <span className="absolute top-3.5 left-3.5 z-10 px-3.5 py-1 rounded-full bg-[var(--cat-gold-deep)] text-white text-xs font-semibold tracking-wide shadow-md">
                        Más solicitado
                    </span>
                )}
                {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt={plan.name} className="absolute inset-0 w-full h-full object-cover" loading="lazy" />
                ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-[var(--cat-gold)]/40">
                        <Feather size={44} strokeWidth={1.25} />
                    </div>
                )}
            </div>
            <div className="flex-1 flex flex-col p-5 sm:p-6">
                <h2 className="[font-family:var(--cat-serif)] text-[24px] sm:text-[26px] leading-tight font-semibold text-[var(--cat-ink)]">
                    {plan.name}
                </h2>
                {plan.description && (
                    <p className={`mt-1.5 text-[13.5px] leading-relaxed text-[var(--cat-muted)] ${expanded ? '' : 'line-clamp-2'}`}>{plan.description}</p>
                )}
                {plan.important_note && (
                    <div className="mt-3 flex items-start gap-2 rounded-2xl border border-[var(--cat-gold)]/35 bg-[#fbf3e4] px-3 py-2 text-[12.5px] leading-snug text-[var(--cat-ink)]">
                        <Info size={15} className="mt-px shrink-0 text-[var(--cat-gold-deep)]" />
                        <p className={expanded ? '' : 'line-clamp-2'}><span className="font-semibold">Importante:</span> {plan.important_note}</p>
                    </div>
                )}
                {included.length > 0 && (
                    <ul className="mt-4 pt-4 border-t border-[var(--cat-line)] space-y-2">
                        {shown.map((item, i) => (
                            <li key={`${item.name}-${i}`} className="flex items-start gap-2 text-[13.5px] leading-snug text-[var(--cat-ink)]">
                                <Check size={15} strokeWidth={2.25} className="mt-0.5 shrink-0 text-[var(--cat-gold)]" />
                                <span>{item.name}</span>
                            </li>
                        ))}
                        {expanded && optional.map((item, i) => (
                            <li key={`opt-${item.name}-${i}`} className="flex items-start gap-2 text-[13px] leading-snug text-[var(--cat-muted)]">
                                <Plus size={14} className="mt-0.5 shrink-0 text-[var(--cat-gold)]" />
                                <span>{item.name} <span className="text-[11px]">(opcional)</span></span>
                            </li>
                        ))}
                    </ul>
                )}
                {(hiddenCount > 0 || (plan.description || '').length > 120) && (
                    <button
                        type="button"
                        onClick={() => setExpanded(e => !e)}
                        aria-expanded={expanded}
                        className="mt-3 self-start inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--cat-gold-deep)] hover:underline cursor-pointer"
                    >
                        {expanded ? 'Ver menos' : hiddenCount > 0 ? `Ver más (+${hiddenCount})` : 'Ver más'}
                        <ChevronDown size={15} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
                    </button>
                )}
                <div className="mt-auto pt-5 flex flex-col gap-3">
                    <PriceBox plan={plan} sizeLabel={sizeLabel} tierPrice={tierPrice} />
                    <PlanActions formUrl={formUrl} waUrl={waUrl} featured={featured} onRequest={onRequest} onWhatsApp={onWhatsApp} />
                </div>
            </div>
        </article>
    );
}

/** Diseño «Filas» (el de siempre; también el plan grande del diseño «Destacado»). */
function PlanCard({ view, cover, waUrl, formUrl, sizeLabel, tierPrice = 0, onRequest, onWhatsApp }: PlanEntry) {
    const { plan, included, optional } = view;
    // Tarjeta horizontal: muestra los primeros ítems en 2 columnas y "Ver más" despliega el resto.
    const [expanded, setExpanded] = useState(false);
    const featured = Boolean(plan.is_featured);
    const longDesc = (plan.description || '').length > 160;
    const hiddenCount = Math.max(0, included.length - COLLAPSED_ITEMS) + optional.length;
    const canExpand = hiddenCount > 0 || longDesc;
    const visible = expanded ? included : included.slice(0, COLLAPSED_ITEMS);
    const themed = useContext(ThemedCtx);

    return (
        <article
            className={`relative w-full flex flex-col min-[960px]:flex-row overflow-hidden transition-shadow ${
                themed
                    ? `rounded-[1.75rem] bg-white/85 border ${featured ? 'border-[var(--cat-gold)]/60' : 'border-white'} shadow-[0_16px_44px_-28px_rgba(27,42,78,0.45)] hover:shadow-[0_20px_50px_-28px_rgba(27,42,78,0.55)]`
                    : `rounded-3xl bg-[var(--cat-card)] ${featured
                        ? 'border-2 border-[var(--cat-gold)] shadow-[0_18px_40px_-20px_rgba(166,124,55,0.45)]'
                        : 'border border-[var(--cat-line)] shadow-[0_10px_30px_-22px_rgba(43,39,36,0.35)] hover:shadow-[0_16px_36px_-22px_rgba(43,39,36,0.4)]'}`
            }`}
        >
            {/* Columna Izquierda: Portada compacta */}
            <div className={`relative w-full shrink-0 aspect-[16/10] sm:aspect-[2/1] min-[960px]:aspect-auto bg-[var(--cat-sand)] ${
                themed ? 'min-[960px]:w-56 xl:w-60 min-[960px]:min-h-[200px]' : 'min-[960px]:w-64 xl:w-72 min-[960px]:min-h-[240px]'
            }`}>
                {featured && (
                    <span className="absolute top-3.5 left-3.5 z-10 px-3.5 py-1 rounded-full bg-[var(--cat-gold-deep)] text-white text-xs font-semibold tracking-wide shadow-md whitespace-nowrap">
                        Más solicitado
                    </span>
                )}
                {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt={plan.name} className="absolute inset-0 w-full h-full object-cover" loading="lazy" />
                ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-[var(--cat-gold)]/40">
                        <Feather size={48} strokeWidth={1.25} />
                    </div>
                )}
            </div>

            {/* Columna Central: Nombre, descripción y qué incluye (en 2 o 3 sub-columnas en pantallas anchas) */}
            <div className={`flex-1 flex flex-col min-w-0 ${themed ? 'p-5 sm:px-7 sm:py-6' : 'p-6 sm:p-8'}`}>
                <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className={`[font-family:var(--cat-serif)] leading-tight text-[var(--cat-ink)] ${themed ? 'text-[26px] sm:text-[30px] font-medium' : 'text-[26px] sm:text-[30px] font-semibold'}`}>
                        {plan.name}
                    </h2>
                </div>

                {plan.description && (
                    <p className={`mt-2 text-[14px] sm:text-[15px] leading-relaxed text-[var(--cat-muted)] ${longDesc && !expanded ? 'line-clamp-2' : ''}`}>
                        {plan.description}
                    </p>
                )}

                {plan.important_note && (
                    <div className={`mt-3 flex items-start gap-2.5 border text-[13px] leading-snug text-[var(--cat-ink)] ${
                        themed ? 'rounded-full border-amber-200/80 bg-[#fdf3df] px-4 py-1.5' : 'rounded-2xl border-[var(--cat-gold)]/35 bg-[#fbf3e4] px-3.5 py-2.5'
                    }`}>
                        <Info size={16} className={`mt-px shrink-0 ${themed ? 'text-[var(--cat-ink)]' : 'text-[var(--cat-gold-deep)]'}`} />
                        <p><span className="font-semibold">Importante:</span> {plan.important_note}</p>
                    </div>
                )}

                {included.length > 0 && (
                    <div className={themed ? 'mt-3.5' : 'mt-4 pt-4 border-t border-[var(--cat-line)]'}>
                        <p className={`text-[12px] font-bold uppercase tracking-wider mb-2.5 ${themed ? 'text-[var(--cat-ink)]' : 'text-[var(--cat-muted)]'}`}>
                            Incluye
                        </p>
                        <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-2">
                            {visible.map((item, i) => (
                                <li key={`${item.name}-${i}`} className="flex items-start gap-2 text-[13.5px] leading-snug text-[var(--cat-ink)]">
                                    <Check size={15} strokeWidth={2.25} className="mt-0.5 shrink-0 text-[var(--cat-gold)]" />
                                    <span>{item.name}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {expanded && optional.length > 0 && (
                    <div className="mt-4 rounded-2xl bg-[var(--cat-sand)]/60 px-4 py-3">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--cat-muted)] mb-2">Opcionales</p>
                        <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-1.5">
                            {optional.map((item, i) => (
                                <li key={`${item.name}-${i}`} className="flex items-start gap-2 text-[13px] leading-snug text-[var(--cat-muted)]">
                                    <Plus size={14} className="mt-0.5 shrink-0 text-[var(--cat-gold)]" />
                                    <span>{item.name}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {canExpand && (
                    <button
                        type="button"
                        onClick={() => setExpanded(e => !e)}
                        aria-expanded={expanded}
                        className="mt-3.5 self-start inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--cat-gold-deep)] hover:underline cursor-pointer"
                    >
                        {expanded ? 'Ver menos' : hiddenCount > 0 ? `Ver más (+${hiddenCount})` : 'Ver más'}
                        <ChevronDown size={15} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
                    </button>
                )}
            </div>

            {/* Columna Derecha: Precio estimado y Botones de acción */}
            <div className={`w-full min-[960px]:w-76 xl:w-84 shrink-0 flex flex-col justify-between gap-4 ${
                themed ? 'p-5 sm:p-6' : 'p-6 sm:p-7 border-t min-[960px]:border-t-0 min-[960px]:border-l border-[var(--cat-line)] bg-[var(--cat-bg)]/50'
            }`}>
                <PriceBox plan={plan} sizeLabel={sizeLabel} tierPrice={tierPrice} />
                <PlanActions formUrl={formUrl} waUrl={waUrl} featured={featured} onRequest={onRequest} onWhatsApp={onWhatsApp} />
            </div>
        </article>
    );
}
