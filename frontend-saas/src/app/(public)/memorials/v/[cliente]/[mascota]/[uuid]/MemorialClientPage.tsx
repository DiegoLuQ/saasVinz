"use client";

import { useState, useEffect, useRef, useMemo } from 'react';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import LimitReachedModal from '@/components/memorial/LimitReachedModal';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import {
    Heart,
    Globe,
    Calendar,
    User,
    Loader2,
    Send,
    ShieldCheck,
    Lock,
    Instagram,
    Check,
    Quote,
    ArrowLeft,
    Sparkles,
    Copy,
    ExternalLink,
    Flower2,
    Flame,
    PawPrint,
    Cloud as CloudIcon,
    Star,
    MessageSquareHeart
} from 'lucide-react';
import { getTranslations, type Locale } from '@/lib/translations';
import { HuellasFooter } from '@/components/public/HuellasFooter';
import dynamic from 'next/dynamic';
import DedicationModal from '@/components/memorial/DedicationModal';
import Snowflakes from '@/components/memorial/Snowflakes';
import TwinklingStars from '@/components/memorial/TwinklingStars';
import { ExpirationModal } from '@/components/memorial/ExpirationModal';
import PendingMemorial from '@/components/memorial/PendingMemorial';
import MemorialTimeline from '@/components/memorial/MemorialTimeline';
import MemorialVoiceVideo from '@/components/memorial/MemorialVoiceVideo';
import MemorialMusicButton, { type MemorialMusicHandle } from '@/components/memorial/MemorialMusicButton';
import RitualSummary from '@/components/memorial/RitualSummary';
import FloatingPetals from '@/components/memorial/FloatingPetals';
import type { RitualKind, RitualState } from '@/lib/memorialRituals';

const RITUAL_MIN_INTERVAL_MS = 3000;
import { publicApiRequest } from '@/lib/api/public';
import CelestialBackground from '@/components/memorial/CelestialBackground';
import MemorialEntranceEffect from '@/components/memorial/MemorialEntranceEffect';
import {
    normalizeMemorialBg,
    getMemorialEpitaph,
    pageBackgroundHex,
    MAX_MEMORIAL_COMMENTS,
    normalizeScenarioId,
} from '@/lib/memorialDesign';

const NormalLayout = dynamic(() => import('@/components/memorial/layouts/NormalLayout'), { loading: () => <div className="min-h-[60vh] opacity-0" /> });
const AltarLayout = dynamic(() => import('@/components/memorial/layouts/AltarLayout'), { loading: () => <div className="min-h-[60vh] opacity-0" /> });
const EditorialLayout = dynamic(() => import('@/components/memorial/layouts/EditorialLayout'), { loading: () => <div className="min-h-[60vh] opacity-0" /> });
const CartaLayout = dynamic(() => import('@/components/memorial/layouts/CartaLayout'), { loading: () => <div className="min-h-[60vh] opacity-0" /> });
const CieloLayout = dynamic(() => import('@/components/memorial/layouts/CieloLayout'), { loading: () => <div className="min-h-[60vh] opacity-0" /> });
const CinematicoLayout = dynamic(() => import('@/components/memorial/layouts/CinematicoLayout'), { loading: () => <div className="min-h-[60vh] opacity-0" /> });
const ConstelacionLayout = dynamic(() => import('@/components/memorial/layouts/ConstelacionLayout'), { loading: () => <div className="min-h-[60vh] opacity-0" /> });
const GaleriaLayout = dynamic(() => import('@/components/memorial/layouts/GaleriaLayout'), { loading: () => <div className="min-h-[60vh] opacity-0" /> });

/** Mensajes que se muestran de una vez; el resto con «Ver más». */
const FEED_PAGE = 12;

export default function MemorialClientPage({ initialData, uuid: uuidProp }: { initialData?: any; uuid?: string }) {
    const params = useParams();
    const router = useRouter();
    const searchParams = useSearchParams();
    // Enlace corto (/<crematorio>/<mascota>-<código>): el UUID llega como prop; enlace largo: de la URL
    const uuid = (uuidProp || params.uuid) as string;

    const [loading, setLoading] = useState(!initialData);
    const [memorial, setMemorial] = useState<any>(initialData);

    // Enlace largo antiguo → se muestra el corto en la barra (sin recargar). La previsualización
    // del SuperAdmin (?preview_layout) conserva el largo.
    useEffect(() => {
        const code = memorial?.short_code;
        if (!code || typeof window === 'undefined') return;
        if (!window.location.pathname.startsWith('/memorials/v/') || searchParams.has('preview_layout')) return;
        const cliente = String(params.cliente || 'memorial');
        const mascota = String(params.mascota || 'mascota');
        window.history.replaceState(window.history.state, '', `/${cliente}/${mascota}-${code}${window.location.search}${window.location.hash}`);
    }, [memorial?.short_code, params.cliente, params.mascota, searchParams]);

    const computedDiseno = useMemo(() => {
        if (!memorial) return {};
        const d = memorial.diseno || {};
        // preview_bg presente (aunque vacío) manda: el admin previsualiza "sin color".
        const rawBg = searchParams.has('preview_bg') ? searchParams.get('preview_bg') : d.color_fondo;
        return {
            color_fondo: normalizeMemorialBg(rawBg),
            particulas: searchParams.get('preview_particles') || d.particulas || 'ninguna',
            tema: searchParams.get('preview_theme') || d.tema || 'claro',
            tipo_diseno: searchParams.get('preview_layout') || d.tipo_diseno || 'normal',
            portada_url: d.portada_url || '',
            captions: (d.captions && typeof d.captions === 'object') ? d.captions : {},
        };
    }, [memorial, searchParams]);

    const computedMemorial = useMemo(() => {
        if (!memorial) return null;
        return {
            ...memorial,
            diseno: computedDiseno
        };
    }, [memorial, computedDiseno]);
    const [dedicatorias, setDedicatorias] = useState<any[]>(initialData?.dedicatorias || []);
    const [newDedication, setNewDedication] = useState({ nombre: '', mensaje: '' });
    // Gesto opcional que acompaña al mensaje (la vela va aparte, con su botón)
    const [dedGesture, setDedGesture] = useState<'flor' | 'estrella' | 'beso' | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<{ message: string; status?: number; pending?: { petName?: string | null; payable: boolean } } | null>(null);
    const [showSuccessModal, setShowSuccessModal] = useState(false);
    const [selectedDedication, setSelectedDedication] = useState<any>(null);
    const [isDedicationModalOpen, setIsDedicationModalOpen] = useState(false);
    const [showContactModal, setShowContactModal] = useState(false);
    const [showShareModal, setShowShareModal] = useState(false);

    const [copiedLink, setCopiedLink] = useState(false);
    const [scrolled, setScrolled] = useState(false);
    const [showScrollTop, setShowScrollTop] = useState(false);
    const [locale, setLocale] = useState<Locale>('es');
    const [showExpirationModal, setShowExpirationModal] = useState(false);
    // Mensajes y línea de tiempo van en pestañas para no recargar la página
    const [section, setSection] = useState<'mensajes' | 'historia'>('mensajes');
    // Mensajes de a FEED_PAGE para no dibujar (ni cargar fotos de) 100 tarjetas de una vez
    const [feedVisible, setFeedVisible] = useState(FEED_PAGE);
    const [expirationStatus, setExpirationStatus] = useState<string>('expired');

    useEffect(() => {
        // Sync with PublicHeader changes
        const syncLocale = () => {
            const saved = localStorage.getItem('preferred_locale') as Locale | null;
            if (saved === 'es' || saved === 'en') setLocale(saved);
        };
        syncLocale(); // Initial sync
        window.addEventListener('localeChange', syncLocale);
        window.addEventListener('storage', syncLocale);
        return () => {
            window.removeEventListener('localeChange', syncLocale);
            window.removeEventListener('storage', syncLocale);
        };
    }, []);

    const t = getTranslations(locale);

    useEffect(() => {
        const handleScroll = () => {
            setScrolled(window.scrollY > 50);
            setShowScrollTop(window.scrollY > 400);
        };
        window.addEventListener('scroll', handleScroll, { passive: true });
        return () => window.removeEventListener('scroll', handleScroll);
    }, []);

    useEffect(() => {
        if (uuid && !initialData) {
            fetchData();
        }
    }, [uuid]);

    const fetchData = async () => {
        try {
            const previewKey = searchParams.get('preview_key'); // pase del SuperAdmin para uno sin publicar
            const data = await publicApiRequest(`/api/internal/memorials/${uuid}${previewKey ? `?preview=${encodeURIComponent(previewKey)}` : ''}`);
            if (data?.error) { // publicApiRequest no lanza: privado, archivado, sin pagar, inexistente o sin conexión
                const d = data.error;
                setError(d?.code === 'pending_payment'
                    ? { message: d.message, status: data.status, pending: { petName: d.pet_name, payable: !!d.payable } }
                    : { message: d, status: data.status });
                setLoading(false);
                return;
            }
            setMemorial(data);
            setDedicatorias(data.dedicatorias || []);
            setLoading(false);
        } catch (err: any) {
            setError({ message: err.message, status: err.status });
            setLoading(false);
        }
    };

    // Check for expiration
    useEffect(() => {
        if (memorial) {
            const rawStatus = memorial.status ? String(memorial.status).toLowerCase() : '';
            // Normalize status if needed (e.g. 'expirado' -> 'expired')
            const status = rawStatus === 'expirado' ? 'expired' : rawStatus;

            // `expired` lo calcula el backend (incluye los 90 días de gracia)
            const isExpired = memorial.expired === true || status === 'expired';
            const isArchived = status === 'archived';

            // La vista previa del admin (iframe con preview_*) no debe quedar tapada
            const isAdminPreview = searchParams.has('preview_layout');

            if (!isAdminPreview && (isExpired || isArchived)) {
                setExpirationStatus(status);
                setShowExpirationModal(true);
            }
        }
    }, [memorial, searchParams]);

    // State for Limit Reached Modal
    const [showLimitModal, setShowLimitModal] = useState(false);

    // Rituales (velas, flores, estrellas, besos): lo que llega del backend con el
    // memorial, más lo que el visitante va sumando en esta visita.
    const [ritualOverride, setRitualOverride] = useState<RitualState | null>(null);
    const ritualView: RitualState = ritualOverride || {
        counts: memorial?.ritual_counts || {},
        stars: memorial?.lit_stars || [],
    };

    // Gestos que este visitante ya hizo (p. ej. la vela encendida): se recuerdan
    // en su navegador para que la vela siga prendida al volver o recargar.
    const ritualDidKey = `memorial_rituals_did_${uuid}`;
    const [ritualDid, setRitualDid] = useState<Partial<Record<RitualKind, boolean>>>({});
    // Un gesto por tipo cada RITUAL_MIN_INTERVAL_MS: los clics seguidos (p. ej. «beso al cielo»)
    // mantienen la animación pero no disparan una petición por clic.
    const ritualLastRef = useRef<Partial<Record<RitualKind, number>>>({});
    // Melodía: al encender la vela empieza a sonar (en todos los diseños)
    const musicRef = useRef<MemorialMusicHandle>(null);
    useEffect(() => {
        try {
            const raw = localStorage.getItem(ritualDidKey);
            if (raw) setRitualDid(JSON.parse(raw));
        } catch { /* almacenamiento no disponible */ }
    }, [ritualDidKey]);

    const handleSubmitDedication = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newDedication.nombre || !newDedication.mensaje) return;

        setIsSubmitting(true);
        try {
            const response = await publicApiRequest(`/api/internal/memorials/${uuid}/dedicatorias`, {
                method: 'POST',
                body: JSON.stringify({
                    mensajero: newDedication.nombre,
                    mensaje: newDedication.mensaje
                })
            });

            if (response.error) {
                const msg = (response.error || '').toLowerCase();
                if (msg.includes('límite') || msg.includes('limite') || msg.includes('limit')) {
                    setShowLimitModal(true);
                } else {
                    alert(response.error);
                }
                return;
            }

            // El gesto elegido suma a los contadores; la estrella lleva el nombre de quien escribe
            if (dedGesture) sendRitual(dedGesture, dedGesture === 'estrella' ? newDedication.nombre : undefined);
            setNewDedication({ nombre: '', mensaje: '' });
            setDedGesture(null);
            setShowSuccessModal(true);
            // Con publicación automática el mensaje ya está visible: recargar la lista
            if (response?.estado === 'aprobado') fetchData();
        } catch (err: any) {
            console.error("Error creating dedication:", err);
            alert("Error de conexión. Por favor reintente.");
        } finally {
            setIsSubmitting(false);
        }
    };

    // Helper to detect brightness for custom background colors
    const isColorDark = (hex?: string) => {
        if (!hex || hex.length < 6) return false;
        try {
            const color = hex.replace('#', '');
            const r = parseInt(color.substring(0, 2), 16);
            const g = parseInt(color.substring(2, 4), 16);
            const b = parseInt(color.substring(4, 6), 16);
            const brightness = (r * 299 + g * 587 + b * 114) / 1000;
            return brightness < 128;
        } catch (e) {
            return false;
        }
    };

    // Determine actual theme name (considering custom background color)
    const temaActual = useMemo(() => {
        const customBg = computedMemorial?.diseno?.color_fondo;
        if (customBg && customBg.trim() !== '') {
            return isColorDark(customBg) ? 'oscuro' : 'claro';
        }
        return computedMemorial?.diseno?.tema || 'claro';
    }, [computedMemorial?.diseno?.tema, computedMemorial?.diseno?.color_fondo]);

    // Configuración centralizada de temas
    const themeConfig = useMemo(() => {
        const customTheme = computedMemorial?.diseno?.theme_config;
        
        const configs: Record<string, any> = {
            claro: {
                bg: 'bg-[#FDFBF7]',
                text: 'text-slate-900',
                card: 'bg-white border-slate-300 shadow-md',
                accent: 'text-slate-700',
                accentHover: 'hover:text-slate-800',
                particle: '#64748b',
                footerBorder: 'border-slate-200',
                vinzer: 'bg-slate-100 border-slate-200 text-slate-800',
                input: 'border-slate-300 text-slate-900 placeholder:text-slate-400 opacity-100',
                button: 'bg-slate-900 text-white hover:bg-slate-800',
                dark: false
            },
            oscuro: {
                bg: 'bg-[#0a192f]',
                text: 'text-white',
                card: 'bg-white/5 border-white/10',
                accent: 'text-slate-400',
                accentHover: 'hover:text-white',
                particle: '#ffffff',
                footerBorder: 'border-white/5',
                vinzer: 'bg-white/5 border-white/5 text-white',
                input: 'border-white/10 text-white placeholder:text-white/30',
                button: 'bg-[#c3b091] text-[#0a192f] hover:opacity-90',
                dark: true
            },
            cielo: {
                bg: 'bg-[#eff8ff]',
                text: 'text-slate-900',
                card: 'bg-white/90 border-sky-200 shadow-md',
                accent: 'text-sky-700',
                accentHover: 'hover:text-sky-900',
                particle: '#38bdf8',
                footerBorder: 'border-sky-200',
                vinzer: 'bg-sky-50 border-sky-200 text-sky-900',
                input: 'border-sky-300 text-slate-900 placeholder:text-slate-400',
                button: 'bg-sky-700 text-white hover:bg-sky-800',
                dark: false
            },
            nocturno: {
                bg: 'bg-[#070b1d]',
                text: 'text-white',
                card: 'bg-white/5 border-white/10',
                accent: 'text-amber-300',
                accentHover: 'hover:text-amber-100',
                particle: '#fde68a',
                footerBorder: 'border-white/10',
                vinzer: 'bg-white/5 border-white/10 text-white',
                input: 'border-white/15 text-white placeholder:text-white/35',
                button: 'bg-amber-400 text-slate-950 hover:bg-amber-300',
                dark: true
            },
            otono: {
                bg: 'bg-[#FDF8F2]',
                text: 'text-amber-950',
                card: 'bg-white border-amber-200 shadow-md',
                accent: 'text-amber-700',
                accentHover: 'hover:text-amber-900',
                particle: '#d97706',
                footerBorder: 'border-amber-200',
                vinzer: 'bg-amber-50 border-amber-200 text-amber-900',
                input: 'border-amber-300 text-amber-950 placeholder:text-amber-400',
                button: 'bg-amber-800 text-white hover:bg-amber-900',
                dark: false
            },
            jardin: {
                bg: 'bg-[#F4FAF6]',
                text: 'text-emerald-950',
                card: 'bg-white border-emerald-200 shadow-md',
                accent: 'text-emerald-700',
                accentHover: 'hover:text-emerald-900',
                particle: '#10b981',
                footerBorder: 'border-emerald-200',
                vinzer: 'bg-emerald-50 border-emerald-200 text-emerald-900',
                input: 'border-emerald-300 text-emerald-950 placeholder:text-emerald-400',
                button: 'bg-emerald-800 text-white hover:bg-emerald-900',
                dark: false
            },
            esmeralda: {
                bg: 'bg-[#064e3b]',
                text: 'text-emerald-50',
                card: 'bg-emerald-900/40 border-emerald-700/30',
                accent: 'text-emerald-300',
                accentHover: 'hover:text-emerald-100',
                particle: '#a7f3d0',
                footerBorder: 'border-white/5',
                vinzer: 'bg-white/5 border-white/5 text-emerald-50',
                input: 'border-emerald-700/30 text-white placeholder:text-emerald-100/30',
                button: 'bg-emerald-500 text-emerald-950 hover:bg-emerald-400',
                dark: true
            },
            dorado: {
                bg: 'bg-[#451a03]',
                text: 'text-amber-50',
                card: 'bg-amber-900/40 border-amber-700/30',
                accent: 'text-amber-300',
                accentHover: 'hover:text-amber-100',
                particle: '#fde68a',
                footerBorder: 'border-white/5',
                vinzer: 'bg-white/5 border-white/5 text-amber-50',
                input: 'border-amber-700/30 text-white placeholder:text-amber-100/30',
                button: 'bg-amber-500 text-amber-950 hover:bg-amber-400',
                dark: true
            },
            rosado: {
                bg: 'bg-[#500724]',
                text: 'text-pink-50',
                card: 'bg-pink-900/40 border-pink-700/30',
                accent: 'text-pink-300',
                accentHover: 'hover:text-pink-100',
                particle: '#fbcfe8',
                footerBorder: 'border-white/5',
                vinzer: 'bg-white/5 border-white/5 text-pink-50',
                input: 'border-pink-700/30 text-white placeholder:text-pink-100/30',
                button: 'bg-pink-500 text-pink-950 hover:bg-pink-400',
                dark: true
            },
            safiro: {
                bg: 'bg-[#1e3a8a]',
                text: 'text-blue-50',
                card: 'bg-blue-900/40 border-blue-700/30',
                accent: 'text-blue-300',
                accentHover: 'hover:text-blue-100',
                particle: '#bfdbfe',
                footerBorder: 'border-white/5',
                vinzer: 'bg-white/5 border-white/5 text-blue-50',
                input: 'border-blue-700/30 text-white placeholder:text-blue-100/30',
                button: 'bg-blue-500 text-blue-950 hover:bg-blue-400',
                dark: true
            },
            orange: {
                bg: 'bg-[#7c2d12]',
                text: 'text-orange-50',
                card: 'bg-orange-900/40 border-orange-700/30',
                accent: 'text-orange-300',
                accentHover: 'hover:text-orange-100',
                particle: '#ffedd5',
                footerBorder: 'border-white/5',
                vinzer: 'bg-white/5 border-white/5 text-orange-50',
                input: 'border-orange-700/30 text-white placeholder:text-orange-100/30',
                button: 'bg-orange-500 text-orange-950 hover:bg-orange-400',
                dark: true
            }
        };

        const base = configs[temaActual] || configs.claro;

        if (customTheme) {
            const isDark = customTheme.mode === 'dark' || (customTheme.mode !== 'light' && isColorDark(customTheme.text_color));
            const selectedBase = isDark ? configs.oscuro : configs.claro;
            return {
                ...selectedBase,
                dark: isDark,
                isCustom: true,
                titleColor: customTheme.title_color,
                subtitleColor: customTheme.subtitle_color,
                textColor: customTheme.text_color,
                accentColor: customTheme.accent_color,
                particle: customTheme.subtitle_color || selectedBase.particle
            };
        }

        return base;
    }, [temaActual, computedMemorial?.diseno?.theme_config]);

    const particles = useMemo(() => {
        const p = computedMemorial?.diseno?.particulas;
        if (!p || p === 'ninguna' || !themeConfig) return null;
        return (
            <>
                {(p === 'nieve' || p === 'plumas') && <Snowflakes color={themeConfig.particle} />}
                {(p === 'estrellas' || p === 'corazones' || p === 'burbujas') && <TwinklingStars color={themeConfig.particle} />}
                {(p === 'flores' || p === 'petalos') && <FloatingPetals />}
            </>
        );
    }, [computedMemorial?.diseno?.particulas, themeConfig?.particle]);

    const { mascota, tenant_info, tenant_status, diseno, branding, lista_imagenes } = computedMemorial || {};
    const planName = computedMemorial?.plan?.toUpperCase() || tenant_info?.subscription_plan?.name?.toUpperCase() || 'PRO';
    const isUltra = planName.includes('ULTRA') || planName.includes('PARAISO');

    // Retrato IA del crematorio (última ilustración guardada): aparece solo cuando existe,
    // aparte del cupo de fotos del plan; con diseno.retrato_principal es la foto principal.
    const aiPortrait: string | null = typeof memorial?.ai_portrait === 'string' && memorial.ai_portrait.startsWith('http')
        ? memorial.ai_portrait : null;
    const portraitIsMain = !!aiPortrait && diseno?.retrato_principal === true;

    // Prioritize listed images from memorial, fallback to pet's general images
    const galleryImages = useMemo(() => {
        if (!memorial) return [];
        const raw = (lista_imagenes && lista_imagenes.length > 0)
            ? lista_imagenes
            : (mascota?.images || []);
        const photos: string[] = raw
            .filter((url: string) => url && url.trim() !== '' && url !== '#' && url.startsWith('http'))
            .slice(0, memorial?.img_limit || 5);
        if (!aiPortrait || photos.includes(aiPortrait)) return photos;
        return portraitIsMain ? [aiPortrait, ...photos] : [...photos, aiPortrait];
    }, [memorial, lista_imagenes, mascota?.images, aiPortrait, portraitIsMain]);

    // Prioritize explicit cover portrait (main_image_url) if set, otherwise fallback to gallery/pet image
    const randomMainImage = useMemo(() => {
        if (portraitIsMain) return aiPortrait;
        if (memorial?.main_image_url && String(memorial.main_image_url).startsWith('http')) {
            return memorial.main_image_url;
        }
        if (galleryImages.length > 0) {
            return galleryImages[0];
        }
        return memorial?.main_image_url || mascota?.image_url || null;
    }, [galleryImages, memorial?.main_image_url, mascota?.image_url, portraitIsMain, aiPortrait]);

    // Helper to ensure URLs are absolute and don't break as relative links
    const ensureAbsoluteUrl = (url?: string) => {
        if (!url || url === "#") return "#";
        const trimmed = url.trim();
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
        return `https://${trimmed}`;
    };

    const formatInstagramUrl = (handleOrUrl?: string) => {
        if (!handleOrUrl) return "#";
        const trimmed = handleOrUrl.trim();
        if (trimmed.startsWith("http")) return ensureAbsoluteUrl(trimmed);
        return `https://instagram.com/${trimmed.replace('@', '')}`;
    };

    // Interleave photos and dedications for a better rhythm
    const layoutShowsGallery = ['galeria', 'cinematico', 'constelacion', 'carta']
        .includes(computedMemorial?.diseno?.tipo_diseno || 'normal');

    const mixedItems = useMemo(() => {
        const result: { type: 'image' | 'dedication', data: any }[] = [];
        const dedics = [...dedicatorias];
        const imgs = layoutShowsGallery ? [] : [...galleryImages];

        while (dedics.length > 0 || imgs.length > 0) {
            if (dedics.length > 0) result.push({ type: 'dedication', data: dedics.shift() });
            if (dedics.length > 0) result.push({ type: 'dedication', data: dedics.shift() });
            if (imgs.length > 0) result.push({ type: 'image', data: imgs.shift() });

            if (dedics.length === 0 && imgs.length > 0) {
                while (imgs.length > 0) result.push({ type: 'image', data: imgs.shift() });
            }
        }
        return result;
    }, [dedicatorias, galleryImages, layoutShowsGallery]);

    const formRef = useRef<HTMLDivElement>(null);
    const scrollToForm = () => {
        // El formulario vive en la pestaña «Mensajes»
        setSection('mensajes');
        setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    };

    // Mensajes que permite el plan del memorial (Partner 20, Recuerdo 30, Eterno 50, Infinito 100)
    const dedicationLimit: number = memorial?.dedication_limit ?? MAX_MEMORIAL_COMMENTS;

    const canAddMore = dedicatorias.length < dedicationLimit;

    const isDarkMode = !!themeConfig?.dark;

    // Nunca mostrar texto de relleno ni publicidad como epitafio
    const memorialView = useMemo(() => {
        if (!computedMemorial) return null;
        return {
            ...computedMemorial,
            msg_despedida: getMemorialEpitaph(computedMemorial.msg_despedida, mascota?.name, uuid, locale),
        };
    }, [computedMemorial, mascota?.name, uuid, locale]);

    if (loading) {
        return (
            <div suppressHydrationWarning className="min-h-screen bg-[#020617] flex flex-col items-center justify-center space-y-6 relative overflow-hidden">
                <div className="absolute w-[500px] h-[500px] rounded-full bg-amber-400/10 blur-[120px] pointer-events-none animate-pulse" />
                <div className="relative z-10 flex flex-col items-center gap-4">
                    <div className="relative w-16 h-16 rounded-full flex items-center justify-center bg-amber-400/10 border border-amber-400/30 shadow-[0_0_35px_rgba(245,158,11,0.35)]">
                        <span className="text-2xl animate-pulse">🕊️</span>
                    </div>
                    <div className="space-y-1 text-center">
                        <p className="text-amber-100 font-serif text-lg tracking-[0.2em] uppercase font-light">
                            {locale === 'es' ? 'Un Recuerdo Eterno' : 'An Eternal Memory'}
                        </p>
                        <p className="text-amber-200/50 text-xs tracking-widest uppercase font-mono animate-pulse">
                            {locale === 'es' ? 'Encendiendo su luz...' : 'Igniting their light...'}
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    // Sin pagar: el servidor no entrega el memorial, así que no hay nada que cerrar ni ver detrás
    if (error?.pending) return <PendingMemorial uuid={uuid} locale={locale} {...error.pending} />;

    // Suspendido por Vinzer: no es «privado», la familia no puede abrirlo con su PIN
    if (error?.status === 403 && /archivado/i.test(error.message)) {
        return (
            <div suppressHydrationWarning className="min-h-screen bg-[#020617] flex flex-col items-center justify-center p-6 text-center">
                <Heart size={64} className="text-amber-500/20 mb-6" />
                <h1 className="text-4xl font-serif text-white mb-4">Memorial no disponible</h1>
                <p className="text-slate-400 max-w-md">Este memorial no está publicado en este momento.</p>
            </div>
        );
    }

    if (error?.status === 403) {
        return (
            <div suppressHydrationWarning className="min-h-screen bg-[#020617] flex flex-col items-center justify-center p-6 text-center">
                <Lock size={64} className="text-amber-500/20 mb-6" />
                <h1 className="text-4xl font-serif text-white mb-4">Memorial Privado</h1>
                <p className="text-muted-foreground max-w-md mb-8">Este memorial está protegido. Solo la familia tiene acceso con su PIN.</p>
                <button
                    onClick={() => router.push(`/memorials/m/${uuid}/login`)}
                    className="bg-primary/10 hover:bg-primary/20 text-primary px-8 py-3 rounded-full font-bold uppercase tracking-widest transition-all border border-primary/20"
                >
                    Ir a Gestión Familiar
                </button>
            </div>
        );
    }

    if (error || !memorial) {
        return (
            <div suppressHydrationWarning className="min-h-screen bg-[#020617] flex flex-col items-center justify-center p-6 text-center">
                <Heart size={64} className="text-red-500/20 mb-6" />
                <h1 className="text-4xl font-serif text-white mb-4">Memorial no encontrado</h1>
                <p className="text-muted-foreground max-w-md">{error?.message || "El enlace es incorrecto o el memorial ha sido retirado."}</p>
            </div>
        );
    }

    // --- RENDER LOGIC ---

    const handleShare = async () => {
        const shareData = {
            title: `Homenaje a ${mascota?.name}`,
            text: `Un recuerdo eterno para ${mascota?.name} 🕊️`,
            url: typeof window !== 'undefined' ? window.location.href : '',
        };
        if (typeof navigator !== 'undefined' && navigator.share) {
            try {
                await navigator.share(shareData);
            } catch { /* User cancelled */ }
        } else {
            setShowShareModal(true);
        }
    };

    const sendRitual = async (kind: RitualKind, name?: string) => {
        const now = Date.now();
        if (now - (ritualLastRef.current[kind] || 0) < RITUAL_MIN_INTERVAL_MS) return;
        ritualLastRef.current[kind] = now;
        const base = ritualOverride || ritualView;
        setRitualOverride({
            counts: { ...base.counts, [kind]: (base.counts[kind] || 0) + 1 },
            stars: kind === 'estrella' ? [{ id: -Date.now(), name: name || null }, ...base.stars] : base.stars,
        });
        if (kind === 'vela') {
            const nextDid = { ...ritualDid, vela: true };
            setRitualDid(nextDid);
            try { localStorage.setItem(ritualDidKey, JSON.stringify(nextDid)); } catch { /* sin almacenamiento */ }
        }
        if (searchParams.has('preview_layout')) return;
        try {
            const res = await publicApiRequest(`/api/internal/memorials/${uuid}/rituals`, {
                method: 'POST',
                body: JSON.stringify({ kind, name: name || null }),
            });
            if (res?.counts) setRitualOverride({ counts: res.counts, stars: res.stars || [] });
        } catch {
            // Sin conexión o límite alcanzado: se conserva el gesto local
        }
    };

    const handleSendKiss = (e: React.MouseEvent) => {
        sendRitual('beso');
        const particle = document.createElement('div');
        particle.innerHTML = "✨";
        particle.style.position = "fixed";
        particle.style.left = "50%";
        particle.style.top = "50%";
        particle.style.fontSize = "2rem";
        particle.style.zIndex = "100";
        particle.style.transition = "all 1.5s ease-out";
        particle.style.pointerEvents = "none";
        document.body.appendChild(particle);

        requestAnimationFrame(() => {
            particle.style.transform = "translate(100px, -500px) scale(0)";
            particle.style.opacity = "0";
        });

        setTimeout(() => {
            particle.remove();
        }, 2000);
    };

    const renderLayout = () => {
        const rawTipo = computedMemorial?.diseno?.tipo_diseno || 'normal';

        const commonProps = {
            memorial: memorialView,
            mascota,
            randomMainImage,
            galleryImages,
            dedicatorias,
            mixedItems,
            newDedication,
            setNewDedication,
            handleSubmitDedication,
            isSubmitting,
            canAddMore,
            formRef,
            scrollToForm,
            selectedDedication,
            setSelectedDedication,
            setIsDedicationModalOpen,
            particles,
            tenant_info,
            tenant_status,
            ensureAbsoluteUrl,
            formatInstagramUrl,
            uuid,
            router,
            setShowShareModal,
            t,
            locale,
            onShare: handleShare,
            onSendKiss: handleSendKiss,
            themeConfig,
            isUltra,
            rituals: { counts: ritualView.counts || {}, stars: ritualView.stars || [], send: sendRitual, did: ritualDid, playMusic: () => musicRef.current?.play() },
        };

        switch (rawTipo) {
            case 'editorial':
                return <EditorialLayout {...commonProps} />;
            case 'carta':
                return <CartaLayout {...commonProps} />;
            case 'cinematico':
                return <CinematicoLayout {...commonProps} />;
            case 'constelacion':
                return <ConstelacionLayout {...commonProps} />;
            case 'galeria':
                return <GaleriaLayout {...commonProps} />;
            case 'altar':
            case 'minimalista':
                return <AltarLayout {...commonProps} />;
            case 'cielo':
            case 'arcoiris':
            case 'jardin':
                return <CieloLayout {...commonProps} />;
            default:
                return <NormalLayout {...commonProps} />;
        }
    };

    const approvedOrPendingCount = memorial?.dedications_count !== undefined
        ? memorial.dedications_count
        : ((memorial?.dedicatorias || memorial?.dedications)?.filter((d: any) => d.estado === 'aprobado' || d.estado === 'pendiente').length || dedicatorias.length);

    return (
        <MotionConfig reducedMotion="user">
        <div
            suppressHydrationWarning
            className={`min-h-screen relative flex flex-col font-sans transition-colors duration-1000 overflow-hidden ${computedMemorial?.diseno?.color_fondo ? '' : themeConfig.bg} ${themeConfig.text}`}
            style={computedMemorial?.diseno?.color_fondo ? { backgroundColor: computedMemorial.diseno.color_fondo } : {}}>
            {themeConfig.isCustom && (
                <style dangerouslySetInnerHTML={{ __html: `
                    h1, h2, .memorial-title {
                        color: ${themeConfig.titleColor} !important;
                    }
                    .memorial-subtitle, .memorial-date, .text-muted-foreground, .text-slate-400, [class*="tracking-widest"] {
                        color: ${themeConfig.subtitleColor} !important;
                    }
                    .msg-despedida, p {
                        color: ${themeConfig.textColor} !important;
                    }
                    button.bg-primary, button.bg-\\[\\#c3b091\\], button.bg-slate-900, .memorial-button {
                        background-color: ${themeConfig.accentColor} !important;
                        color: ${isColorDark(themeConfig.accentColor) ? '#ffffff' : '#0f172a'} !important;
                    }
                    button.bg-white\\/20, button.bg-black\\/5 {
                        border-color: ${themeConfig.accentColor}80 !important;
                        color: ${themeConfig.textColor} !important;
                    }
                ` }} />
            )}
            <CelestialBackground isDark={temaActual === 'oscuro' || temaActual === 'nocturno' || temaActual === 'esmeralda' || temaActual === 'dorado'} />
            <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,700;1,400&family=Lato:wght@300;400;700&family=Cormorant+Garamond:ital,wght@0,300;0,400;0,600;1,400&family=Pinyon+Script&family=Marcellus&family=Cinzel:wght@500;700&family=Quicksand:wght@300;500&display=swap" rel="stylesheet" />
            {/* Background Texture & Gradient Layers */}
            <div className="fixed inset-0 pointer-events-none z-0">
                <div
                    className="absolute inset-0 opacity-40"
                    style={{
                        background: `radial-gradient(circle at center, ${themeConfig.particle}05 0%, transparent 70%)`
                    }}
                />
                <div
                    className="absolute inset-0 opacity-[0.03] mix-blend-overlay"
                    style={{
                        backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.65' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)'/%3E%3C/svg%3E")`
                    }}
                />
                {particles}
            </div>

            {/* Share Modal (Backdrop) */}
            <AnimatePresence>
                {showShareModal && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
                        onClick={() => setShowShareModal(false)}
                    >
                        <motion.div
                            initial={{ y: 100, opacity: 0 }}
                            animate={{ y: 0, opacity: 1 }}
                            exit={{ y: 100, opacity: 0 }}
                            className="bg-slate-900/95 backdrop-blur-xl border border-white/10 rounded-3xl p-6 w-full max-w-sm space-y-4 shadow-2xl"
                            onClick={e => e.stopPropagation()}
                        >
                            <h3 className="text-sm font-bold uppercase tracking-widest text-white/80 text-center">Compartir Memorial</h3>
                            <p className="text-[10px] text-white/40 text-center tracking-wide">Comparte el legado de {mascota?.name}</p>

                            <div className="space-y-2">
                                {/* WhatsApp */}
                                <a
                                    href={`https://wa.me/?text=${encodeURIComponent(`Homenaje a ${mascota?.name} — Un recuerdo eterno 🕊️ ${typeof window !== 'undefined' ? window.location.href : ''}`)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex items-center gap-3 w-full px-4 py-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/20 text-emerald-300 transition-all group"
                                >
                                    <div className="w-8 h-8 rounded-full bg-emerald-500/20 flex items-center justify-center">
                                        <Send size={14} />
                                    </div>
                                    <span className="text-xs font-bold uppercase tracking-widest">WhatsApp</span>
                                </a>

                                {/* Facebook */}
                                <a
                                    href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(typeof window !== 'undefined' ? window.location.href : '')}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex items-center gap-3 w-full px-4 py-3 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/20 text-blue-300 transition-all group"
                                >
                                    <div className="w-8 h-8 rounded-full bg-blue-500/20 flex items-center justify-center">
                                        <ExternalLink size={14} />
                                    </div>
                                    <span className="text-xs font-bold uppercase tracking-widest">Facebook</span>
                                </a>

                                {/* Copy Link */}
                                <button
                                    onClick={async () => {
                                        if (typeof window === 'undefined') return;
                                        const url = window.location.href;
                                        try {
                                            if (navigator.clipboard && window.isSecureContext) {
                                                await navigator.clipboard.writeText(url);
                                            } else {
                                                const ta = document.createElement('textarea');
                                                ta.value = url;
                                                ta.style.position = 'fixed';
                                                ta.style.left = '-9999px';
                                                document.body.appendChild(ta);
                                                ta.focus();
                                                ta.select();
                                                document.execCommand('copy');
                                                document.body.removeChild(ta);
                                            }
                                            setCopiedLink(true);
                                            setTimeout(() => setCopiedLink(false), 2000);
                                        } catch {
                                            const ta = document.createElement('textarea');
                                            ta.value = url;
                                            ta.style.position = 'fixed';
                                            ta.style.left = '-9999px';
                                            document.body.appendChild(ta);
                                            ta.focus();
                                            ta.select();
                                            document.execCommand('copy');
                                            document.body.removeChild(ta);
                                            setCopiedLink(true);
                                            setTimeout(() => setCopiedLink(false), 2000);
                                        }
                                    }}
                                    className="flex items-center gap-3 w-full px-4 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 transition-all group"
                                >
                                    <div className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center">
                                        {copiedLink ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                                    </div>
                                    <span className="text-xs font-bold uppercase tracking-widest">
                                        {copiedLink ? '¡Copiado!' : 'Copiar Enlace'}
                                    </span>
                                </button>
                            </div>

                            <button
                                onClick={() => setShowShareModal(false)}
                                className="w-full py-3 text-[10px] uppercase tracking-widest font-bold text-white/30 hover:text-white/60 transition-colors"
                            >
                                Cerrar
                            </button>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            <MemorialEntranceEffect
                scenario={computedMemorial?.diseno?.tipo_diseno || 'normal'}
                petName={mascota?.name}
            >
                {renderLayout()}
            </MemorialEntranceEffect>

            {/* Melodía elegida por el crematorio (solo llega si está activa) */}
            {memorial?.melody?.url && (
                <MemorialMusicButton
                    ref={musicRef}
                    url={memorial.melody.url}
                    name={memorial.melody.name}
                    locale={locale === 'en' ? 'en' : 'es'}
                />
            )}

            {/* Transición suave altar → dedicatorias */}
            <div
                aria-hidden
                className="relative z-10 -mt-20 -mb-px h-20 pointer-events-none"
                style={{
                    background: `linear-gradient(to bottom, transparent, ${isDarkMode
                        ? pageBackgroundHex(themeConfig, computedMemorial?.diseno?.color_fondo, '#0a192f')
                        : '#FDFBF7'})`
                }}
            />

            {/* --- UNIVERSAL DEDICATIONS & CONDOLENCE WALL SECTION (MAX 20 COMMENTS) --- */}
            <div className={`relative w-full py-20 sm:py-24 z-10 overflow-hidden ${isDarkMode
                ? 'bg-gradient-to-b from-transparent via-black/15 to-black/30'
                : 'bg-gradient-to-b from-[#FDFBF7] via-[#F2F5F8] to-[#E1E7EE] text-slate-900'}`}>
                {/* Partículas de destellos de luz con opacidad reducida */}
                <div className="absolute inset-0 pointer-events-none opacity-[0.15] z-0">
                    {particles}
                </div>

                <div className="relative w-full max-w-6xl mx-auto px-4 sm:px-6 md:px-8 flex flex-col items-center z-10">
                    {/* 1. Prueba social: gestos de cariño de los visitantes (velas, estrellas, besos, flores) */}
                    <RitualSummary
                        rituals={ritualView}
                        petName={mascota?.name || ''}
                        locale={locale}
                        isDarkMode={isDarkMode}
                    />

                    {/* Voz y video (Infinito) */}
                    <MemorialVoiceVideo
                        videos={memorial?.videos || []}
                        voices={memorial?.voices || []}
                        petName={mascota?.name || ''}
                        locale={locale}
                        isDarkMode={isDarkMode}
                    />

                    {/* Pestañas: Mensajes | Su historia (solo si hay línea de tiempo) */}
                    {(memorial?.timeline?.length ?? 0) > 0 && (
                        <div role="tablist" aria-label={locale === 'en' ? 'Sections' : 'Secciones'}
                            className={`mb-12 inline-flex rounded-full border p-1 backdrop-blur-md ${isDarkMode ? 'border-white/10 bg-black/30' : 'border-slate-200 bg-white/80 shadow-sm'}`}>
                            {([
                                ['mensajes', locale === 'en' ? 'Messages' : 'Mensajes', dedicatorias.length],
                                ['historia', locale === 'en' ? 'Their story' : 'Su historia', memorial.timeline.length],
                            ] as const).map(([key, label, n]) => {
                                const active = section === key;
                                return (
                                    <button key={key} type="button" role="tab" aria-selected={active}
                                        onClick={() => setSection(key)}
                                        className={`flex items-center gap-2 rounded-full px-5 sm:px-7 py-2.5 text-xs sm:text-sm font-bold uppercase tracking-widest transition-colors ${active
                                            ? (isDarkMode ? 'bg-amber-400 text-slate-950' : 'bg-slate-900 text-white')
                                            : (isDarkMode ? 'text-white/70 hover:text-white' : 'text-slate-600 hover:text-slate-900')}`}>
                                        {label}
                                        <span className={`rounded-full px-2 py-0.5 text-[10px] ${active ? 'bg-black/15' : (isDarkMode ? 'bg-white/10' : 'bg-slate-100')}`}>{n}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {/* Línea de tiempo (Eterno / Infinito): la historia que armó la familia */}
                    {section === 'historia' && (memorial?.timeline?.length ?? 0) > 0 && (
                        <MemorialTimeline
                            moments={memorial?.timeline || []}
                            petName={mascota?.name || ''}
                            locale={locale}
                            isDarkMode={isDarkMode}
                        />
                    )}

                    {(section === 'mensajes' || !(memorial?.timeline?.length)) && (<>
                    {/* Encabezado Conmemorativo de Comentarios y Gestión Familiar */}
                    <div className="w-full flex flex-col sm:flex-row items-center justify-between gap-4 mb-10 pb-6 border-b border-current/10">
                        <div className="text-center sm:text-left">
                            <span className="text-[11px] uppercase tracking-[0.3em] font-bold opacity-60 block mb-1">
                                {locale === 'en' ? 'Tributes & Condolences' : 'Homenajes y Condolencias'}
                            </span>
                            <h2 className="text-2xl sm:text-3xl font-serif font-medium flex items-center justify-center sm:justify-start gap-3">
                                <span>{locale === 'en' ? `Messages for ${mascota?.name}` : `Mensajes para ${mascota?.name}`}</span>
                                <span className={`text-xs font-sans font-bold px-3 py-1 rounded-full border ${
                                    isDarkMode
                                        ? 'bg-white/10 border-white/15 text-amber-200'
                                        : 'bg-amber-500/10 border-amber-500/25 text-amber-800'
                                }`}>
                                    {memorial?.expired ? dedicatorias.length : `${dedicatorias.length} / ${dedicationLimit}`}
                                </span>
                            </h2>
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-2.5">
                            {approvedOrPendingCount < dedicationLimit && !memorial?.expired && (
                                <button
                                    type="button"
                                    onClick={scrollToForm}
                                    className={`px-4 py-2.5 rounded-full text-xs font-bold uppercase tracking-widest flex items-center gap-2 transition-all shadow-sm ${
                                        isDarkMode
                                            ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                                            : 'bg-slate-900 text-white hover:bg-slate-800'
                                    }`}
                                >
                                    <MessageSquareHeart size={14} />
                                    {locale === 'en' ? 'Leave a Message' : 'Dejar Mensaje'}
                                </button>
                            )}
                        </div>
                    </div>

                    {/* 2. Dedications Feed (Shared) */}
                    {mixedItems.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8 items-stretch w-full">
                            <AnimatePresence mode="popLayout">
                                {mixedItems.slice(0, feedVisible).map((item: any, idx: number) => (
                                    <motion.div
                                        key={`${item.type}-${item.data.id || item.data._id || idx}`}
                                        initial={{ opacity: 0, y: 30 }}
                                        whileInView={{ opacity: 1, y: 0 }}
                                        viewport={{ once: true }}
                                        transition={{ delay: (idx % 3) * 0.1 }}
                                        className="w-full h-full"
                                    >
                                        {item.type === 'dedication' ? (
                                            <div
                                                onClick={() => {
                                                    setSelectedDedication(item.data);
                                                    setIsDedicationModalOpen(true);
                                                }}
                                                className={`group cursor-pointer p-6 sm:p-8 rounded-3xl border shadow-sm hover:shadow-md transition-all duration-300 h-full flex flex-col justify-between min-h-[260px] ${
                                                    !isDarkMode
                                                        ? 'bg-white/90 border-slate-100 hover:border-slate-200 shadow-slate-100/50'
                                                        : 'bg-white/5 border-white/10 hover:border-white/20'
                                                } backdrop-blur-md`}
                                            >
                                                <div className="space-y-5">
                                                    <div className="flex items-center justify-between">
                                                        <div className={`w-10 h-10 ${!isDarkMode ? 'bg-slate-50 text-slate-400 border border-slate-100' : 'bg-white/5 border border-white/10'} rounded-full flex items-center justify-center`}>
                                                            <Quote size={16} fill="currentColor" className="opacity-40" />
                                                        </div>
                                                        <span className={`text-[10px] font-bold uppercase tracking-widest opacity-50 ${!isDarkMode ? 'bg-slate-50 text-slate-600 border border-slate-100' : 'bg-white/5 border border-white/10'} px-3 py-1 rounded-full`}>
                                                            {new Date(item.data.fecha).toLocaleDateString()}
                                                        </span>
                                                    </div>
                                                    <p className="text-base sm:text-lg leading-relaxed italic line-clamp-4 font-normal" style={{ fontFamily: 'Quicksand, sans-serif' }}>
                                                        "{item.data.mensaje}"
                                                    </p>
                                                </div>
                                                <div className="mt-8 pt-6 border-t border-current/5 flex items-center justify-between group/footer">
                                                    <div className="flex items-center gap-3">
                                                        <div
                                                            className="relative cursor-pointer transition-transform duration-500 group-hover:scale-105"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                const heart = e.currentTarget.querySelector('svg');
                                                                if (heart) {
                                                                    heart.style.transform = "scale(1.3)";
                                                                    setTimeout(() => heart.style.transform = "scale(1)", 200);
                                                                }
                                                            }}
                                                        >
                                                            <div className="absolute inset-0 bg-red-500/10 rounded-full blur-lg opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
                                                            <Heart
                                                                size={20}
                                                                className="text-red-500/40 group-hover:text-red-500 group-hover:fill-red-500 transition-all duration-500"
                                                            />
                                                        </div>
                                                        <span className="font-bold text-xs uppercase tracking-widest opacity-60 group-hover:opacity-90 transition-opacity duration-500">{item.data.mensajero}</span>
                                                    </div>

                                                    {/* Realistic Candle Icon */}
                                                    <div className="text-amber-500/40 group-hover:text-amber-500 transition-colors">
                                                        <Flame size={20} strokeWidth={2} />
                                                    </div>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="group relative rounded-3xl overflow-hidden aspect-[4/5] border border-white/10 shadow-sm hover:shadow-md transition-all duration-500 h-full">
                                                <img
                                                    src={item.data}
                                                    alt={`Memory ${idx}`}
                                                    loading="lazy"
                                                    decoding="async"
                                                    className="w-full h-full object-cover transition-transform duration-1000 group-hover:scale-105"
                                                />
                                                <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
                                                <div className="absolute bottom-6 left-6 text-white/80 transform translate-y-4 group-hover:translate-y-0 transition-transform duration-500">
                                                    <Heart size={20} fill="currentColor" />
                                                </div>
                                            </div>
                                        )}
                                    </motion.div>
                                ))}
                            </AnimatePresence>
                            {mixedItems.length > feedVisible && (
                                <div className="col-span-full mt-4 flex justify-center">
                                    <button type="button" onClick={() => setFeedVisible((v) => v + FEED_PAGE)}
                                        className={`rounded-full border px-6 py-3 text-xs font-bold uppercase tracking-widest transition-colors ${isDarkMode ? 'border-white/15 bg-white/5 text-white/80 hover:bg-white/10' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
                                        {locale === 'en'
                                            ? `Show more messages (${mixedItems.length - feedVisible})`
                                            : `Ver más mensajes (${mixedItems.length - feedVisible})`}
                                    </button>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className={`w-full max-w-xl mx-auto p-8 rounded-3xl border text-center ${
                            isDarkMode ? 'bg-white/5 border-white/10' : 'bg-white/80 border-slate-200'
                        }`}>
                            <Flame size={28} className="mx-auto mb-3 text-amber-500 opacity-80" />
                            <p className="font-serif italic text-lg opacity-80">
                                {locale === 'en'
                                    ? `Be the first to light a candle and leave a message for ${mascota?.name}.`
                                    : `Sé el primero en encender una vela y dejar un mensaje de cariño para ${mascota?.name}.`}
                            </p>
                        </div>
                    )}

                    {/* 3. Dedication Form (tope según el plan) */}
                    {(() => {
                        const maxDedications = dedicationLimit;

                        const approvedCount = memorial.dedications_count !== undefined
                            ? memorial.dedications_count
                            : ((memorial.dedicatorias || memorial.dedications)?.filter((d: any) => d.estado === 'aprobado' || d.estado === 'pendiente').length || 0);
                        const canSubmitMore = approvedCount < maxDedications;

                        // Vencido: no recibe mensajes nuevos hasta renovarse (el backend responde 400)
                        if (memorial.expired) {
                            return (
                                <div className="mt-20 text-center max-w-xl mx-auto px-6">
                                    <div className={`p-8 rounded-2xl backdrop-blur-sm border ${isDarkMode ? 'bg-black/30 border-white/10' : 'bg-white/80 border-slate-200'}`}>
                                        <h3 className="text-xl font-serif italic opacity-90 mb-2">
                                            {locale === 'en' ? 'This memorial is waiting to be renewed' : 'Este memorial está esperando su renovación'}
                                        </h3>
                                        <p className="text-sm opacity-70">
                                            {locale === 'en'
                                                ? 'For now it shows only some photos and messages and does not receive new ones. You can still light a candle.'
                                                : 'Por ahora muestra solo algunas fotos y mensajes, y no recibe mensajes nuevos. Puedes seguir encendiendo una vela.'}
                                        </p>
                                    </div>
                                </div>
                            );
                        }

                        if (!canSubmitMore) {
                            return (
                                <motion.div
                                    initial={{ opacity: 0, y: 20 }}
                                    whileInView={{ opacity: 1, y: 0 }}
                                    viewport={{ once: true }}
                                    className="mt-20 text-center max-w-xl mx-auto px-6"
                                >
                                    <div className={`p-8 rounded-2xl backdrop-blur-sm border ${isDarkMode ? 'bg-black/30 border-white/10' : 'bg-white/80 border-slate-200'}`}>
                                        <h3 className="text-xl font-serif italic opacity-90 mb-2">
                                            {t.mem_limit_full || `Se ha alcanzado el máximo de ${dedicationLimit} comentarios conmemorativos`}
                                        </h3>
                                        <p className="text-sm opacity-60 uppercase tracking-widest">{t.mem_limit_reached}</p>
                                    </div>
                                </motion.div>
                            );
                        }

                        return (
                            <motion.div
                                initial={{ opacity: 0, y: 20 }}
                                whileInView={{ opacity: 1, y: 0 }}
                                viewport={{ once: true }}
                                transition={{ duration: 0.8 }}
                                ref={formRef}
                                className="mt-16 sm:mt-24 max-w-2xl w-full px-2 sm:px-0"
                            >
                                <div className={`p-5 sm:p-8 md:p-12 rounded-3xl sm:rounded-[2rem] backdrop-blur-md border shadow-2xl relative overflow-hidden ${isDarkMode ? themeConfig.card : 'bg-white border-slate-300 shadow-md'}`}>
                                    <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-amber-400/40 to-transparent opacity-70" />

                                    <div className="relative z-10 space-y-6 sm:space-y-8">
                                        <div className="text-center space-y-3">
                                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest bg-amber-500/10 text-amber-600 dark:text-amber-300 border border-amber-500/20">
                                                <MessageSquareHeart size={12} /> {approvedCount} de {maxDedications} mensajes disponibles
                                            </span>
                                            <h2 className={`text-2xl sm:text-3xl md:text-5xl font-bold tracking-wider ${isDarkMode ? 'drop-shadow-sm' : ''}`} style={{ fontFamily: "'Cinzel', serif" }}>
                                                {t.mem_leave_message}
                                            </h2>
                                            <p className="font-serif text-base sm:text-lg opacity-80 italic tracking-wide">
                                                {t.mem_dedication_info}
                                            </p>
                                            <div className="w-16 h-px bg-current opacity-30 mx-auto mt-4" />
                                        </div>

                                        <form onSubmit={handleSubmitDedication} className="space-y-5 sm:space-y-6 pt-2">
                                            <div className="space-y-1">
                                                <label className="text-xs uppercase tracking-[0.2em] opacity-60 ml-4 font-bold">Tu Nombre</label>
                                                <input
                                                    type="text"
                                                    value={newDedication.nombre}
                                                    onChange={e => setNewDedication({ ...newDedication, nombre: e.target.value })}
                                                    placeholder={t.form_name_placeholder}
                                                    className={`w-full px-5 sm:px-6 py-4 min-h-[52px] rounded-xl border-b-2 border-transparent bg-black/10 focus:bg-black/20 focus:border-current/30 transition-all outline-none font-serif text-base sm:text-lg ${isDarkMode ? (themeConfig.input || '') : 'border-slate-300 text-slate-900 placeholder:text-slate-400'}`}
                                                    required
                                                />
                                            </div>

                                            <div className="space-y-1">
                                                <div className="flex justify-between items-center mr-4">
                                                    <label className="text-xs uppercase tracking-[0.2em] opacity-60 ml-4 font-bold">Tu Mensaje</label>
                                                </div>
                                                <textarea
                                                    value={newDedication.mensaje}
                                                    onChange={e => setNewDedication({ ...newDedication, mensaje: e.target.value })}
                                                    placeholder={t.form_msg_placeholder}
                                                    rows={5}
                                                    maxLength={memorial?.plan_features?.max_dedication_chars || 500}
                                                    className={`w-full px-5 sm:px-6 py-4 rounded-xl border-b-2 border-transparent bg-black/10 focus:bg-black/20 focus:border-current/30 transition-all outline-none font-serif text-base sm:text-lg resize-none ${isDarkMode ? (themeConfig.input || '') : 'border-slate-300 text-slate-900 placeholder:text-slate-400'}`}
                                                    required
                                                />
                                                <p className={`mt-1 text-right text-xs ${isDarkMode ? 'text-white/50' : 'text-slate-400'}`}>
                                                    {newDedication.mensaje.length} / {memorial?.plan_features?.max_dedication_chars || 500}
                                                </p>
                                            </div>

                                            <div className="space-y-2">
                                                <label className="text-xs uppercase tracking-[0.2em] opacity-60 ml-4 font-bold">
                                                    {locale === 'en' ? 'Add a gesture (optional)' : 'Acompaña tu mensaje (opcional)'}
                                                </label>
                                                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                                                    {([
                                                        ['flor', '🌹', locale === 'en' ? 'A flower' : 'Una flor'],
                                                        ['estrella', '⭐', locale === 'en' ? 'A star' : 'Una estrella'],
                                                        ['beso', '💙', locale === 'en' ? 'A kiss' : 'Un beso al cielo'],
                                                    ] as const).map(([kind, icon, label]) => {
                                                        const on = dedGesture === kind;
                                                        return (
                                                            <button key={kind} type="button" aria-pressed={on}
                                                                onClick={() => setDedGesture(on ? null : kind)}
                                                                className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-xl border px-2 py-3 text-xs font-semibold transition-all ${on
                                                                    ? (isDarkMode ? 'border-white/60 bg-white/15 text-white' : 'border-slate-900 bg-slate-900 text-white')
                                                                    : (isDarkMode ? 'border-white/10 bg-black/10 text-white/70 hover:bg-white/10' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50')}`}>
                                                                <span className="text-xl leading-none" aria-hidden>{icon}</span>
                                                                <span>{label}</span>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            </div>

                                            <div className="pt-4">
                                                <button
                                                    type="submit"
                                                    disabled={isSubmitting}
                                                    className={`w-full min-h-[52px] py-5 rounded-xl font-bold uppercase tracking-[0.25em] text-xs shadow-xl hover:scale-[1.01] hover:shadow-2xl transition-all disabled:opacity-50 relative overflow-hidden group ${isDarkMode ? (themeConfig.button || 'bg-slate-900 text-white') : 'bg-slate-900 text-white hover:bg-slate-800'}`}
                                                >
                                                    <span className="relative z-10 flex items-center justify-center gap-3">
                                                        {isSubmitting ? (
                                                            <Loader2 className="animate-spin w-5 h-5" />
                                                        ) : (
                                                            <>{t.form_submit}</>
                                                        )}
                                                    </span>
                                                </button>
                                                <p className="text-center text-[10px] uppercase tracking-widest opacity-50 mt-4">
                                                    {t.mem_moderated_by_family} · Máximo {dedicationLimit} comentarios
                                                </p>
                                            </div>
                                        </form>
                                    </div>
                                </div>
                            </motion.div>
                        );
                    })()}
                    </>)}

                    {/* Tenant Attribution Section (Only for active tenants) */}
                    {tenant_status === 'active' && (
                        <div className="flex flex-col items-center py-16 text-center relative z-10">
                            <div className={`h-px ${!isDarkMode ? 'bg-slate-200' : 'bg-white/10'} w-24 mb-10`} />

                            <span className={`text-[11px] md:text-[13px] uppercase tracking-[0.5em] ${!isDarkMode ? 'text-slate-500' : 'text-white/50'} font-light italic mb-6`}
                                style={!isDarkMode ? {} : { textShadow: '0 2px 10px rgba(0,0,0,0.5)' }}>
                                {t.footer_courtesy_of}
                            </span>

                            <div className="flex flex-col items-center group">
                                {tenant_info?.logo && (
                                    <div className="w-24 h-24 md:w-32 md:h-32 mb-8 transition-transform duration-700 group-hover:scale-105 flex items-center justify-center relative">
                                        <div className={`absolute inset-0 ${!isDarkMode ? 'bg-black/5' : 'bg-white/5'} rounded-full blur-2xl opacity-50 group-hover:opacity-80 transition-opacity`} />
                                        <img
                                            src={tenant_info.logo}
                                            alt={tenant_info.name}
                                            className={`w-full h-full object-contain ${!isDarkMode ? 'opacity-90' : 'grayscale opacity-60'} group-hover:grayscale-0 group-hover:opacity-100 transition-all rounded-full border ${!isDarkMode ? 'border-slate-200' : 'border-white/20'} shadow-2xl p-4 relative z-10`}
                                        />
                                    </div>
                                )}

                                <h3 className={`text-3xl md:text-5xl font-serif tracking-widest font-medium transition-colors duration-700 ${isDarkMode ? themeConfig.text : 'text-slate-900'}`}
                                    style={!isDarkMode ? {} : { textShadow: '0 4px 20px rgba(0,0,0,0.4)' }}>
                                    {tenant_info?.name}
                                </h3>

                                <div className="flex items-center gap-8 mt-8">
                                    {tenant_info?.social_instagram && (
                                        <a
                                            href={formatInstagramUrl(tenant_info.social_instagram)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className={`flex items-center gap-2 text-[10px] md:text-xs uppercase tracking-[0.3em] ${!isDarkMode ? 'text-slate-500 hover:text-slate-900' : 'text-white/40 hover:text-white/100'} transition-all group/link`}
                                        >
                                            <Instagram size={14} className="transition-transform group-hover/link:-translate-y-0.5" /> Instagram
                                        </a>
                                    )}
                                    {tenant_info?.website && (
                                        <a
                                            href={ensureAbsoluteUrl(tenant_info.website)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className={`flex items-center gap-2 text-[10px] md:text-xs uppercase tracking-[0.3em] ${!isDarkMode ? 'text-slate-500 hover:text-slate-900' : 'text-white/40 hover:text-white/100'} transition-all group/link`}
                                        >
                                            <Globe size={14} className="transition-transform group-hover/link:-translate-y-0.5" /> {locale === 'es' ? 'Sitio Web' : 'Website'}
                                        </a>
                                    )}
                                </div>
                            </div>

                            <button
                                onClick={() => router.push(`/memorials/m/${uuid}/login`)}
                                className={`mt-12 text-[10px] uppercase font-bold tracking-[0.5em] ${!isDarkMode ? 'text-slate-500 hover:text-slate-900 border-slate-300 hover:border-slate-500 bg-slate-100/50' : 'text-white/40 hover:text-white/90 border-white/10 hover:border-white/20 bg-white/[0.03]'} transition-all flex items-center gap-3 py-3 px-8 rounded-full border backdrop-blur-md shadow-xl hover:-translate-y-1`}
                            >
                                <ShieldCheck size={14} /> {t.footer_management}
                            </button>

                            <div className="h-px bg-white/5 w-16 mt-16 opacity-20" />
                        </div>
                    )}
                </div>
            </div>
            <HuellasFooter locale={locale} t={t} isDarkMode={isDarkMode} transparent={true} />

            {/* Expiration Modal */}
            <ExpirationModal
                isOpen={showExpirationModal}
                petName={mascota?.name || 'Mascota'}
                memorialId={uuid}
                locale={locale}
                status={expirationStatus}
                planName={memorial?.plan}
                planPrice={memorial?.plan_price}
                planCurrency={memorial?.plan_currency}
                planBilling={memorial?.plan_billing}
                renewalPrice={memorial?.renewal_price}
                validUntil={memorial?.valid_until}
                onClose={() => setShowExpirationModal(false)}
            />

            {/* Success Modal */}
            <AnimatePresence>
                {showSuccessModal && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
                        onClick={() => setShowSuccessModal(false)}
                    >
                        <motion.div
                            initial={{ scale: 0.9, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.9, opacity: 0 }}
                            className="bg-slate-900/95 backdrop-blur-xl border border-white/10 rounded-2xl p-8 max-w-md w-full text-center shadow-2xl relative overflow-hidden"
                            onClick={e => e.stopPropagation()}
                        >
                            <div className="absolute inset-0 bg-gradient-to-b from-emerald-500/10 to-transparent pointer-events-none" />
                            <div className="relative z-10">
                                <div className="w-16 h-16 bg-emerald-500/20 rounded-full flex items-center justify-center mx-auto mb-6 shadow-[0_0_20px_rgba(16,185,129,0.3)]">
                                    <Sparkles className="text-emerald-400" size={32} />
                                </div>
                                <h3 className="text-2xl font-serif text-white mb-4">
                                    {t.mem_dedication_sent_title}
                                </h3>
                                <p className="text-white/70 mb-8 leading-relaxed font-light text-lg">
                                    {t.mem_dedication_sent_msg}
                                </p>
                                <button
                                    onClick={() => setShowSuccessModal(false)}
                                    className="bg-white text-slate-900 px-8 py-3 rounded-full font-bold uppercase tracking-widest hover:scale-105 transition-transform shadow-lg"
                                >
                                    {t.form_success_btn}
                                </button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Modal de Límite Alcanzado */}
            <LimitReachedModal
                isOpen={showLimitModal}
                onClose={() => setShowLimitModal(false)}
                limit={dedicationLimit}
                planName={(memorial?.plan || memorial?.tenant?.subscription_plan?.name || 'PRO').toUpperCase()}
            />

            <DedicationModal
                isOpen={isDedicationModalOpen}
                onClose={() => setIsDedicationModalOpen(false)}
                dedication={selectedDedication}
                locale={locale}
                themeConfig={!isDarkMode ? {
                    card: 'bg-white border-slate-200 shadow-2xl',
                    text: 'text-slate-800',
                    divider: 'border-slate-100',
                    overlay: 'bg-sky-900/20 backdrop-blur-sm'
                } : {
                    card: 'bg-[#0f172a] border-white/10 shadow-2xl shadow-black/50',
                    text: 'text-slate-100',
                    divider: 'border-white/5',
                    overlay: 'bg-black/80 backdrop-blur-md'
                }}
            />
        </div>
        </MotionConfig>
    );
}
