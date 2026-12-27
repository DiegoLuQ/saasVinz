"use client";

import React, { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { vinzerPromoUrl, buildTrackingUrl } from '@/lib/publicUrls';
import { API_BASE_URL } from '@/lib/api';
import { catalogSessionId, trackCatalogEvent } from '@/lib/catalogEvents';
import { motion, AnimatePresence } from 'framer-motion';
import {
    MessageCircle,
    Loader2,
    AlertCircle,
    ChevronRight,
    ChevronLeft,
    Send,
    CheckCircle2,
    Sun,
    Moon,
    Copy,
    Check,
    ExternalLink,
    Clock,
    Phone as PhoneIcon,
    Sparkles,
    Heart,
    Download,
    Stethoscope,
    Play,
    Gift,
    Mail,
    FlaskConical,
} from 'lucide-react';
import Image from 'next/image';
import AngelWhatsappCard from '@/components/public/AngelWhatsappCard';
import TrackingExplainer from '@/components/public/TrackingExplainer';
import LocalServiceNotice from '@/components/public/LocalServiceNotice';
import ContractSummaryCard from '@/components/public/ContractSummaryCard';
import ProcessGuideModal, { ProcessGuideButton } from '@/components/public/ProcessGuideModal';
import Link from 'next/link';
import html2canvas from 'html2canvas';

// Hook
import { useTenantForm } from '@/hooks/useTenantForm';
import { fieldLabel, formatCLP } from '@/lib/publicFormConfig';
import { useEmbedAutoHeight, postToEmbedParent } from '@/hooks/useEmbedAutoHeight';

// Components
import StepIndicator from '@/components/public/StepIndicator';
import OwnerInfoStep from '@/components/public/OwnerInfoStep';
import PetInfoStep from '@/components/public/PetInfoStep';
import ServiceSelectionStep from '@/components/public/ServiceSelectionStep';
import MemoryStep from '@/components/public/MemoryStep';
import SummaryStep from '@/components/public/SummaryStep';
import CondolenceModal from '@/components/public/CondolenceModal';
import FormVideoPlayer from '@/components/public/FormVideoPlayer';
import SkyBackground from '@/components/public/SkyBackground';
import FormBackground from '@/components/public/FormBackground';
import FarewellPreview from '@/app/(tenant)/tenant/dashboard/documentos/disenos/components/FarewellPreview';
import { formatPartialDate } from '@/lib/petDates';
import { formatAge } from '@/lib/petAge';

// Frases empáticas por paso
const STEP_PHRASES: Record<number, string> = {
    1: 'Necesitamos conocerte para poder acompañarte de la mejor forma.',
    2: 'Cuéntanos sobre tu compañero de vida.',
    3: 'Elige cómo quieres honrar su memoria.',
    4: 'Un último recuerdo para guardar para siempre.',
    5: 'Confirma que todo esté correcto antes de enviar.',
};

const STEP_NAMES = ['Familia', 'Ángel', 'Camino', 'Recuerdos', 'Resumen'];

const getImageUrl = (path: string | null) => {
    if (!path) return null;
    if (path.startsWith('http') || path.startsWith('blob:') || path.startsWith('data:')) return path;
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    return `${API_BASE_URL}${cleanPath}`;
};

export default function TenantFormPage() {
    const params = useParams();
    const searchParams = useSearchParams();
    const slug = params.slug as string;
    const token = searchParams.get('token');
    const partnerSlug = searchParams.get('partner');
    // Modo incrustado (iframe en el sitio del tenant, vía /embed/form?key=...).
    // En el servidor llega `embed=1` (rewrite del middleware); en el cliente,
    // useSearchParams refleja la URL del navegador, que trae `key`.
    const isEmbed = searchParams.get('embed') === '1' || !!searchParams.get('key');
    const embedThemeParam = searchParams.get('theme');
    const widgetKey = searchParams.get('key');
    const embedRootRef = useEmbedAutoHeight(isEmbed);

    // Llegada desde el catálogo de planes (`cs` = sesión anónima del catálogo): embudo
    const catalogSid = searchParams.get('cs');
    const catalogPlanId = Number(searchParams.get('plan_id')) || null;
    React.useEffect(() => {
        if (!token || !catalogSid) return;
        trackCatalogEvent({
            slug, token, kind: 'form_open',
            sessionId: catalogSessionId(token, catalogSid),
            planId: catalogPlanId,
        });
    }, [slug, token, catalogSid, catalogPlanId]);
    const screenMinH = isEmbed ? 'min-h-[320px]' : 'min-h-screen';

    const [copiedTrackLink, setCopiedTrackLink] = React.useState(false);
    const [isDownloadingCard, setIsDownloadingCard] = React.useState(false);
    const [watchingEndVideo, setWatchingEndVideo] = React.useState(false);
    const [showProcessGuide, setShowProcessGuide] = React.useState(false);
    const cardExportRef = React.useRef<HTMLDivElement>(null);

    const handleDownloadCard = async () => {
        if (!cardExportRef.current) return;
        setIsDownloadingCard(true);
        try {
            // Fuentes de la plantilla cargadas: si no, el PNG sale con otra métrica de texto
            if (document.fonts?.ready) await document.fonts.ready;
            const canvas = await html2canvas(cardExportRef.current, {
                useCORS: true,
                scale: 2,
                backgroundColor: null,
                logging: false,
            });
            const dataUrl = canvas.toDataURL('image/png');
            const link = document.createElement('a');
            link.href = dataUrl;
            link.download = `homenaje-${(petData.name || 'angelito').replace(/\s+/g, '-').toLowerCase()}.png`;
            link.click();
            trackFormEvent('card_download');
        } catch (err) {
            console.error('Error al exportar homenaje:', err);
        } finally {
            setIsDownloadingCard(false);
        }
    };

    const {
        tenant,
        formConfig,
        weightTiers,
        loading,
        error,
        isSubmitting,
        isSuccess,
        submissionCode,
        angelWhatsapp,
        partnerId,
        partnerName,
        isExpired,
        isExtending,
        showWelcomeModal,
        setShowWelcomeModal,
        theme,
        setTheme,
        currentStep,
        maxVisitedStep,
        activeSteps,
        phaseOrder,
        phaseLabels,
        currentStepDef,
        currentStepKey,
        totalSteps,
        ownerData,
        setOwnerData,
        petData,
        setPetData,
        images,
        setImages,
        planRules,
        addressInCamino,
        askCity,
        transport,
        services,
        selectedServices,
        ownerErrors,
        petErrors,
        handleNext,
        handleBack,
        handleEditFromSummary,
        goToStep,
        toggleService,
        handleExtend,
        handleSubmit,
        farewellTemplate,
        customFormPreset,
        trackFormEvent,
        fillDemo,
        isFillingDemo,
    } = useTenantForm(slug, token, partnerSlug, widgetKey);

    // Foto principal para la tarjeta de la pantalla final: UNA url por foto (antes se creaba
    // una nueva en cada repintado y la imagen se recargaba / podía quedar en blanco).
    const primaryImageBlobUrl = React.useMemo(
        () => (images && images.length > 0 && typeof window !== 'undefined' ? URL.createObjectURL(images[0]) : null),
        [images],
    );
    React.useEffect(() => () => { if (primaryImageBlobUrl) URL.revokeObjectURL(primaryImageBlobUrl); }, [primaryImageBlobUrl]);
    // Servicio fijado por el formulario específico (ej: Eutanasia), visible desde el encabezado.
    const fixedService = customFormPreset?.associated_service_id
        ? services.find(s => s.id === customFormPreset.associated_service_id)
        : undefined;

    const hasPlanQuery = !!(searchParams.get('plan_id') || searchParams.get('plan'));
    const hasTierQuery = !!(searchParams.get('weight_tier') || searchParams.get('weight_tier_id') || searchParams.get('tier'));
    const activeSelectedPlan = React.useMemo(() => {
        return services.find(s => (s.category || '').toLowerCase() === 'plan' && selectedServices.includes(s.id));
    }, [services, selectedServices]);

    // Embed: tema claro por defecto (el sitio del tenant suele serlo), salvo ?theme=dark.
    React.useEffect(() => {
        if (!isEmbed) return;
        setTheme(embedThemeParam === 'dark' ? 'dark' : 'light');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isEmbed, embedThemeParam]);

    // Embed: al cambiar de paso o terminar, pedir al parent que lleve el
    // iframe a la vista (el usuario puede haber quedado abajo en la página).
    const isFirstStepRenderRef = React.useRef(true);
    React.useEffect(() => {
        if (!isEmbed) return;
        if (isFirstStepRenderRef.current) {
            isFirstStepRenderRef.current = false;
            return;
        }
        postToEmbedParent({ type: 'scroll-top' });
    }, [isEmbed, currentStep, isSuccess]);

    // --- Loading State ---
    if (loading) {
        return (
            <div ref={embedRootRef} className={`${screenMinH} flex flex-col items-center justify-center relative`}>
                {!isEmbed && <SkyBackground />}
                <Loader2 className="w-10 h-10 text-sky-500 animate-spin mb-4 relative z-10" />
                <p className="text-sky-900/40 text-xs font-black uppercase tracking-widest animate-pulse relative z-10">
                    Cargando formulario...
                </p>
            </div>
        );
    }

    // --- Error / Tenant Not Found State ---
    if (error || !tenant) {
        return (
            <div ref={embedRootRef} className={`${screenMinH} flex flex-col items-center justify-center p-6 text-center relative`}>
                {!isEmbed && <SkyBackground />}
                <div className="relative z-10 flex flex-col items-center">
                    <div className="w-16 h-16 bg-red-500/10 rounded-3xl flex items-center justify-center mb-6 border border-red-500/20 backdrop-blur-md">
                        <AlertCircle className="w-8 h-8 text-red-500" />
                    </div>
                    <h1 className="text-2xl font-black text-slate-900 uppercase italic tracking-tight mb-2">
                        Enlace no disponible
                    </h1>
                    <p className="text-slate-500 text-xs font-bold uppercase max-w-md">
                        {error || 'No pudimos encontrar la información de la empresa. Por favor verifica el enlace.'}
                    </p>
                </div>
            </div>
        );
    }

    // --- Success State ---
    if (isSuccess) {
        const trackUrl = submissionCode ? buildTrackingUrl(tenant.slug, petData.name, submissionCode) : '';
        const whatsappShareText = `Hola, acabo de registrar el servicio para ${petData.name || 'mi mascota'} en ${tenant.name}. Mi código de solicitud es: ${submissionCode}. Aquí pueden ver en qué etapa va el servicio: ${trackUrl}`;
        const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(whatsappShareText)}`;

        // Resumen de la solicitud enviado directo al WhatsApp del crematorio.
        // Teléfono solo dígitos; un celular chileno sin código (9XXXXXXXX) se prefija con 56.
        const tenantDigits = (tenant.phone || '').replace(/\D/g, '');
        const tenantWa = /^9\d{8}$/.test(tenantDigits) ? `56${tenantDigits}` : tenantDigits;
        
        // Tramo de peso y valores
        const matchedTier = tenant.weight_tiers?.find((t) => String(t.id) === petData.weightTierId);
        const showWeightPrices = formConfig.show_weight_prices !== false;
        const showServicePrices = formConfig.show_service_prices !== false;
        const weightSurcharge = (showWeightPrices && matchedTier?.price != null) ? matchedTier.price : 0;
        
        const tierName = matchedTier
            ? (matchedTier.label ? `${matchedTier.label} (${matchedTier.range_text})` : matchedTier.range_text)
            : (petData.weightKg ? `${petData.weightKg} kg` : petData.weightRange || '');

        const tierDisplayWithPrice = matchedTier
            ? `${tierName}${weightSurcharge > 0 ? ` — $${Math.round(weightSurcharge).toLocaleString('es-CL')}` : ''}`
            : (petData.weightKg ? `${petData.weightKg} kg` : '');

        const chosen = services.filter((s) => selectedServices.includes(s.id));
        const money = (n?: number) => (showServicePrices && n ? ` — $${Math.round(n).toLocaleString('es-CL')}` : '');
        const chosenPlans = chosen.filter((s) => s.category === 'plan').map((s) => `• ${s.name}${money(s.price)}`);
        const chosenExtras = chosen.filter((s) => s.category !== 'plan').map((s) => `• ${s.name}${money(s.price)}`);

        const plansTotal = chosen.filter((s) => s.category === 'plan').reduce((sum, s) => sum + (s.price || 0), 0);
        const extrasTotal = chosen.filter((s) => s.category !== 'plan').reduce((sum, s) => sum + (s.price || 0), 0);
        const servicesTotal = plansTotal + extrasTotal;
        const estimatedTotal = (showServicePrices ? servicesTotal : 0) + weightSurcharge;

        const contactLabel = ownerData.contactPreference === 'whatsapp' ? 'WhatsApp' : ownerData.contactPreference === 'phone' ? 'Llamada' : ownerData.contactPreference === 'any' ? 'WhatsApp o llamada' : '';
        const joinAddr = (...parts: (string | undefined)[]) => parts.map((p) => (p || '').trim()).filter(Boolean).join(', ');
        const pickupAddr = joinAddr(ownerData.veterinary, ownerData.pickupCommune, ownerData.pickupRegion);
        const deliveryAddr = joinAddr(ownerData.address, ownerData.commune, ownerData.region);
        const line = (label: string, value?: string | null) => (value && value.trim() ? `*${label}:* ${value.trim()}` : null);
        // null = línea omitida; '' = línea en blanco entre bloques. *texto* = negrita en WhatsApp.
        const tenantWaText = [
            `Hola *${tenant.name}*, acabo de enviar el formulario de servicio. 🐾`,
            line('Código de solicitud', submissionCode),
            '',
            '👤 *DATOS DEL TUTOR*',
            line('Nombre', ownerData.fullName),
            line(fieldLabel(formConfig.fields.rut, 'RUT'), ownerData.rut),
            line('Celular', ownerData.phone),
            line(fieldLabel(formConfig.fields.email, 'Email'), ownerData.email),
            line('Prefiere contacto por', contactLabel),
            '',
            '🐶 *DATOS DE LA MASCOTA*',
            line('Nombre', petData.name),
            line('Especie', petData.type ? `${petData.type}${petData.breed ? ` (${petData.breed})` : ''}` : ''),
            line(fieldLabel(formConfig.fields.age, 'Edad'), formatAge(petData.age, petData.ageUnit)),
            line(fieldLabel(formConfig.fields.weight, 'Peso'), tierDisplayWithPrice),
            line(fieldLabel(formConfig.fields.birthDate, 'Fecha de nacimiento'), formatPartialDate(petData.birthDate)),
            line(fieldLabel(formConfig.fields.deathDate, 'Fecha de fallecimiento'), formatPartialDate(petData.deathDate)),
            '',
            '📍 *DIRECCIONES*',
            formConfig.fields.pickup.visible ? line(fieldLabel(formConfig.fields.pickup, 'Retiro'), pickupAddr || 'Por coordinar') : null,
            formConfig.fields.address.visible ? line(fieldLabel(formConfig.fields.address, 'Entrega'), deliveryAddr || 'Por coordinar') : null,
            planRules.pickup_at_local ? line('Retiro', 'Llevaré a mi mascota al local') : null,
            planRules.delivery_at_local ? line('Entrega', 'Retiraré las cenizas en el local') : null,
            ...(chosenPlans.length ? ['', '📦 *PLAN ELEGIDO*', ...chosenPlans] : []),
            ...(chosenExtras.length ? ['', '➕ *SERVICIOS ADICIONALES*', ...chosenExtras] : []),
            ...(estimatedTotal > 0 ? [
                '',
                '💰 *VALORES ESTIMADOS*',
                ...(chosenPlans.length && showServicePrices ? [`• Plan: $${Math.round(plansTotal).toLocaleString('es-CL')}`] : []),
                ...(weightSurcharge > 0 ? [`• Recargo por peso (${tierName}): $${Math.round(weightSurcharge).toLocaleString('es-CL')}`] : []),
                ...(chosenExtras.length && showServicePrices && extrasTotal > 0 ? [`• Servicios adicionales: $${Math.round(extrasTotal).toLocaleString('es-CL')}`] : []),
                '━━━━━━━━━━━━━━━━━━━━',
                `*TOTAL ESTIMADO: $${Math.round(estimatedTotal).toLocaleString('es-CL')}*`
            ] : []),
            ...(ownerData.comments?.trim() ? ['', '📝 *COMENTARIOS*', ownerData.comments.trim()] : []),
            ...(trackUrl ? ['', '🔗 *Seguimiento:*', trackUrl] : []),
        ].filter((l): l is string => l !== null).join('\n');
        const wm = formConfig.welcome_modal;
        const endVideo = wm?.show_video_button && wm.video && wm.video_position === 'end' ? wm.video : null;
        const tenantWaUrl = tenantWa.length >= 8 ? `https://wa.me/${tenantWa}?text=${encodeURIComponent(tenantWaText)}` : '';

        const baseFarewellConfig = farewellTemplate?.config || {
            format: '1:1',
            theme: 'warm',
            styles: { font: 'serif', color: '#1e293b', background: '#FDFBF7' },
            frame: { enabled: true, color: '#d4af37', width: 6, margin: 10 },
            petNameFormatting: { bold: true, fontSize: 38, fontFamily: 'Playfair Display', textAlign: 'center', letterSpacing: 2 },
            subtitleFormatting: { bold: false, italic: true, fontSize: 14, textAlign: 'center', width: 420 },
            textFormatting: { bold: false, italic: true, fontSize: 15, textAlign: 'center', width: 440, lineHeight: 1.6 },
            imageSettings: {
                image2: { shape: 'circle', size: 180, borderColor: '#d4af37', borderWidth: 4, glow: { enabled: true, color: 'rgba(212, 175, 55, 0.5)', size: 24 } }
            },
            backgroundImage: { url: null, opacity: 0 }
        };

        const successFarewellConfig = {
            ...baseFarewellConfig,
            elements: {
                ...(baseFarewellConfig.elements || {}),
                petName: petData.name || 'Tu Angelito',
                subtitle: '',
                farewellText: petData.dedication || 'Gracias por cada instante de ternura y amor incondicional. Tu recuerdo vivirá por siempre en nuestra memoria.',
                image2Url: primaryImageBlobUrl,
                tenantLogoUrl: tenant?.logo_url ? getImageUrl(tenant.logo_url) : null,
                tenantName: (baseFarewellConfig.elements?.tenantName && String(baseFarewellConfig.elements.tenantName).trim()) || tenant?.name || '',
                tenantWebsite: (baseFarewellConfig.elements?.tenantWebsite && String(baseFarewellConfig.elements.tenantWebsite).trim()) || '{sitio_web}',
                tenantSocialMedia: tenant?.social_media || {},
            },
            tenantSocialMedia: tenant?.social_media || {},
        };

        return (
            <div ref={embedRootRef} className={`${isEmbed ? 'py-4' : 'min-h-screen'} flex items-center justify-center p-4 relative`}>
                {!isEmbed && <FormBackground background={tenant?.form_background} />}
                <motion.div
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="max-w-lg lg:max-w-5xl w-full bg-white/80 dark:bg-slate-900/80 backdrop-blur-2xl rounded-[3rem] shadow-2xl p-6 sm:p-10 lg:p-12 text-center border border-white/60 dark:border-slate-800/80 relative z-10"
                >
                    <div className="w-16 h-16 sm:w-20 sm:h-20 bg-emerald-500/10 rounded-[2rem] flex items-center justify-center mx-auto mb-4 sm:mb-6 border border-emerald-500/20 dark:border-emerald-500/40">
                        <CheckCircle2 className="w-8 h-8 sm:w-10 sm:h-10 text-emerald-500" />
                    </div>
                    <h2 className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-slate-100 tracking-tight mb-3">
                        Gracias por confiarnos a {petData.name || 'tu compañero'}
                    </h2>
                    <p className="text-slate-500 dark:text-slate-400 mb-6 leading-relaxed text-sm font-medium">
                        Desde ahora, el equipo de <span className="text-emerald-500 dark:text-emerald-400 font-black">{tenant.name}</span> lo cuida
                        con todo el respeto y el cariño que merece. Te contactaremos muy pronto para coordinar cada detalle
                        {angelWhatsapp ? <>, y {angelWhatsapp.assistant_name} te irá contando cada paso.</> : '.'}
                    </p>

                    {/* Desktop: Moon y el recuerdo de la mascota lado a lado, misma altura; lo práctico debajo */}
                    <div className={`lg:grid lg:gap-8 lg:items-stretch ${images && images.length > 0 ? 'lg:grid-cols-2' : 'lg:max-w-xl lg:mx-auto'}`}>
                    <div className="lg:h-full">
                    {/* 2. Única acción principal: la familia inicia la conversación con el angelito (WhatsApp automático); el enlace de seguimiento va dentro como respaldo */}
                    {angelWhatsapp && (
                        <AngelWhatsappCard
                            angel={angelWhatsapp}
                            slug={slug}
                            petName={petData.name}
                            tenantName={tenant.name}
                            items={[]}
                            total={0}
                            trackUrl={submissionCode ? trackUrl : null}
                            trackingSteps={tenant.tracking_steps}
                            onOpen={() => trackFormEvent('whatsapp_click')}
                        />
                    )}

                    {/* 2. Sin WhatsApp automático: el seguimiento es la acción principal de la pantalla
                        (con Moon va dentro de su tarjeta). Botón grande para abrirlo; el enlace legible,
                        copiar y compartir quedan como secundarios. */}
                    {submissionCode && !angelWhatsapp && (
                        <motion.div
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.15 }}
                            className="mb-6 lg:mb-0 lg:h-full rounded-3xl p-6 sm:p-7 text-center bg-gradient-to-br from-white to-sky-50 dark:from-slate-800/70 dark:to-slate-900/60 border-2 border-sky-300/70 dark:border-sky-400/30 shadow-xl shadow-sky-500/10 dark:shadow-sky-400/5"
                        >
                            <div className="mx-auto mb-3 w-12 h-12 rounded-full bg-sky-100 dark:bg-sky-400/15 text-sky-600 dark:text-sky-300 flex items-center justify-center">
                                <Heart className="w-6 h-6" fill="currentColor" />
                            </div>
                            <h3 className="text-lg sm:text-xl font-extrabold text-slate-800 dark:text-white leading-tight">
                                Acompaña a {petData.name || 'tu compañero'} en cada paso
                            </h3>
                            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                                {ownerData.email
                                    ? 'Te avisaremos por correo en cada etapa. También puedes verlo tú cuando quieras.'
                                    : 'Aquí verás cada etapa de su camino, cuando quieras.'}
                            </p>

                            <a
                                href={trackUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-5 w-full inline-flex items-center justify-center gap-2.5 py-4 px-5 rounded-2xl bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 font-extrabold text-sm sm:text-base shadow-lg shadow-sky-600/25 transition-all hover:scale-[1.01] active:scale-[0.99]"
                            >
                                Ver en qué etapa va {petData.name || 'tu compañero'}
                                <ExternalLink className="w-4 h-4" />
                            </a>
                            <TrackingExplainer petName={petData.name} steps={tenant.tracking_steps} className="mt-4" />

                            {/* Enlace legible (sin https:// ni la «í» codificada) + copiar */}
                            <div className="mt-4 flex items-center gap-2 rounded-xl bg-slate-100/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-1.5 pl-3">
                                <span className="flex-1 min-w-0 truncate text-left text-[11px] text-slate-500 dark:text-slate-400 select-all">
                                    {(() => { try { return decodeURIComponent(trackUrl); } catch { return trackUrl; } })().replace(/^https?:\/\//, '')}
                                </span>
                                <button
                                    onClick={() => {
                                        navigator.clipboard.writeText(trackUrl);
                                        setCopiedTrackLink(true);
                                        setTimeout(() => setCopiedTrackLink(false), 2000);
                                    }}
                                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                                    type="button"
                                >
                                    {copiedTrackLink ? <><Check size={13} /> Copiado</> : <><Copy size={13} /> Copiar</>}
                                </button>
                            </div>

                            <a
                                href={whatsappShareUrl}
                                onClick={() => trackFormEvent('whatsapp_click')}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-3 w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-[#25D366]/50 text-[#128C7E] dark:text-[#25D366] hover:bg-[#25D366]/10 text-xs font-bold transition-colors cursor-pointer"
                            >
                                <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4" aria-hidden="true">
                                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51l-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.71.306 1.263.489 1.694.625.712.227 1.36.195 1.872.118.571-.085 1.758-.719 2.006-1.413.247-.694.247-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
                                </svg>
                                Compartir con la familia por WhatsApp
                            </a>
                        </motion.div>
                    )}

                    </div>
                    <div className="lg:h-full">
                    {/* 4. Cierre emocional: un recuerdo de la mascota (solo si se subió al menos 1 foto) */}
                    {images && images.length > 0 && (
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            transition={{ delay: 0.1 }}
                            className="mb-8 lg:mb-0 lg:h-full lg:justify-center rounded-3xl p-3 sm:p-4 bg-gradient-to-br from-amber-500/10 via-slate-50 to-sky-50 dark:from-amber-500/15 dark:via-slate-800/40 dark:to-slate-800/20 border border-amber-300/40 dark:border-amber-500/30 shadow-xl flex flex-col items-center text-center"
                        >
                            {(() => {
                                const baseHeight = 550;
                                const fmt = successFarewellConfig.format || '1:1';
                                let dims = { width: baseHeight, height: baseHeight };
                                if (fmt === '9:16') dims = { width: baseHeight * (9 / 16), height: baseHeight };
                                else if (fmt === '3:4') dims = { width: baseHeight * (3 / 4), height: baseHeight };
                                else if (fmt === '4:3') dims = { width: baseHeight * (3 / 4), height: baseHeight };

                                return (
                                    <>
                                        {/* Off-screen Pristine HD target for HTML2Canvas capture */}
                                        <div 
                                            style={{ 
                                                position: 'fixed', 
                                                left: '-9999px', 
                                                top: '-9999px', 
                                                width: `${dims.width}px`, 
                                                height: `${dims.height}px`,
                                                pointerEvents: 'none',
                                                zIndex: -999,
                                            }}
                                        >
                                            <FarewellPreview ref={cardExportRef} config={successFarewellConfig} />
                                        </div>

                                        {/* Tarjeta en grande: se ajusta al ancho disponible (y a un alto máximo) */}
                                        <FitFarewellCard config={successFarewellConfig} width={dims.width} height={dims.height} />
                                    </>
                                );
                            })()}

                            {/* Botón para Descargar la Tarjeta en HD */}
                            <button
                                type="button"
                                onClick={handleDownloadCard}
                                disabled={isDownloadingCard}
                                className="mt-4 w-full inline-flex items-center justify-center gap-2 py-3 px-4 bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500 hover:from-amber-600 hover:to-amber-700 text-white font-bold text-xs uppercase tracking-wider rounded-2xl transition-all shadow-lg shadow-amber-500/20 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                            >
                                {isDownloadingCard ? (
                                    <>
                                        <Loader2 size={15} className="animate-spin" />
                                        <span>Generando imagen en HD...</span>
                                    </>
                                ) : (
                                    <>
                                        <Download size={15} />
                                        <span>Guardar su tarjeta</span>
                                    </>
                                )}
                            </button>
                        </motion.div>
                    )}

                    </div>
                    </div>

                    {/* Lo práctico (código, próximos pasos, plazo) y lo opcional, más abajo */}
                    <div className="lg:max-w-2xl lg:mx-auto lg:mt-8">
                    {/* Guía «Proceso de cremación» (si el crematorio la activó; services/process_guide.py).
                        En embed abre la imagen aparte: un modal fijo en un iframe alto puede quedar fuera de vista. */}
                    {tenant.process_guide && (
                        <>
                            <ProcessGuideButton
                                petName={petData.name}
                                onClick={() => {
                                    trackFormEvent('process_view');
                                    if (isEmbed) window.open(tenant.process_guide!.image_url, '_blank', 'noopener');
                                    else setShowProcessGuide(true);
                                }}
                            />
                            {!isEmbed && (
                                <ProcessGuideModal
                                    guide={tenant.process_guide}
                                    open={showProcessGuide}
                                    onClose={() => setShowProcessGuide(false)}
                                />
                            )}
                        </>
                    )}
                    {/* Plan sin retiro / entrega: lo más importante es a dónde ir */}
                    <LocalServiceNotice rules={planRules} petName={petData.name} address={tenant.local_address} className="mb-8" />

                    {/* Resumen de lo contratado: bajo la tarjeta conmemorativa, sobre la tiendita */}
                    <ContractSummaryCard
                        petName={petData.name}
                        services={services}
                        selectedServices={selectedServices}
                        weightTiers={tenant.weight_tiers || []}
                        weightTierId={petData.weightTierId}
                        weightKg={petData.weightKg}
                        weightRange={petData.weightRange}
                        ownerData={ownerData}
                        formConfig={formConfig}
                        transport={transport}
                    />

                    {/* 3. Tu código de solicitud */}
                    {submissionCode && (
                        <motion.div
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.2 }}
                            className="mb-8 rounded-3xl p-6 bg-gradient-to-br from-emerald-50 to-sky-50 dark:from-slate-800/60 dark:to-slate-800/30 border border-emerald-200/60 dark:border-emerald-500/20 shadow-inner"
                        >
                            <p className="text-[10px] uppercase font-black tracking-[0.25em] text-slate-500 dark:text-slate-400 mb-3">
                                Tu código de solicitud
                            </p>
                            <p className="font-mono text-2xl sm:text-3xl font-black tracking-[0.25em] text-slate-800 dark:text-emerald-300 select-all break-all">
                                {submissionCode}
                            </p>
                            <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                                Guárdalo. Te servirá para identificar tu solicitud al hablar con {tenant.name}.
                            </p>
                        </motion.div>
                    )}

                    {/* 3b. Qué va a pasar ahora (calma la incertidumbre) */}
                    <motion.div
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.24 }}
                        className="mb-8 rounded-3xl p-6 bg-gradient-to-br from-slate-50 to-sky-50/60 dark:from-slate-800/40 dark:to-slate-800/20 border border-slate-200/60 dark:border-slate-700/40 text-left"
                    >
                        <p className="text-[10px] uppercase font-black tracking-[0.2em] text-sky-600 dark:text-sky-400 mb-4">
                            Próximos Pasos
                        </p>
                        <div className="space-y-3">
                            {[
                                { icon: CheckCircle2, text: 'Formulario recibido', color: 'text-emerald-500', done: true },
                                { icon: Clock, text: `${tenant.name} revisará tu solicitud (≤24h)`, color: 'text-amber-500', done: false },
                                { icon: PhoneIcon, text: `Te contactaremos por ${ownerData.contactPreference === 'whatsapp' ? 'WhatsApp' : ownerData.contactPreference === 'phone' ? 'llamada telefónica' : 'WhatsApp o llamada'}`, color: 'text-sky-500', done: false },
                                ...(ownerData.email?.trim() ? [{ icon: Mail, text: `Te enviaremos por correo (${ownerData.email.trim()}) cada etapa del servicio de ${petData.name || 'tu compañero'}, con su enlace de seguimiento`, color: 'text-sky-500', done: false }] : []),
                                { icon: Sparkles, text: angelWhatsapp ? `${angelWhatsapp.assistant_name} te avisará por WhatsApp cada paso de ${petData.name || 'tu compañero'}` : `Podrás ver en qué etapa va ${petData.name || 'tu compañero'} con tu enlace de seguimiento`, color: 'text-indigo-500', done: false },
                            ].map((step, i) => (
                                <div key={i} className="flex items-start gap-3">
                                    <div className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                                        step.done
                                            ? 'bg-emerald-100 dark:bg-emerald-950/40'
                                            : 'bg-slate-100 dark:bg-slate-800/60'
                                    }`}>
                                        <step.icon size={13} className={step.color} />
                                    </div>
                                    <span className={`text-[12px] font-medium leading-snug ${
                                        step.done
                                            ? 'text-emerald-700 dark:text-emerald-400 font-bold'
                                            : 'text-slate-500 dark:text-slate-400'
                                    }`}>
                                        {step.text}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </motion.div>

                    {/* Plazo / Aviso de entrega si está configurado */}
                    {formConfig.delivery_notice && (
                        <motion.div
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.22 }}
                            className="mb-8 rounded-3xl p-5 bg-gradient-to-br from-amber-50 to-orange-50 dark:from-amber-950/20 dark:to-slate-800/40 border border-amber-200/80 dark:border-amber-900/40 text-center"
                        >
                            <p className="text-[10px] uppercase font-black tracking-[0.2em] text-amber-800 dark:text-amber-300 mb-1">
                                Plazo de Entrega de Cenizas
                            </p>
                            <p className="text-xs text-amber-900/90 dark:text-amber-200/90 font-medium leading-relaxed">
                                {formConfig.delivery_notice}
                            </p>
                        </motion.div>
                    )}

                    {/* «Ten en cuenta» del crematorio (ya lo leyó en el resumen): tarjeta breve, plegada */}
                    {formConfig.family_notice && (
                        <motion.details
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.24 }}
                            className="group mb-8 rounded-3xl px-5 py-4 bg-white/70 dark:bg-slate-800/40 border border-slate-200/80 dark:border-white/10 text-left"
                        >
                            <summary className="cursor-pointer list-none flex items-center justify-between gap-3 text-[10px] uppercase font-black tracking-[0.2em] text-slate-600 dark:text-slate-300">
                                Ten en cuenta
                                <span className="text-[11px] normal-case tracking-normal font-semibold text-primary group-open:hidden">Ver</span>
                                <span className="text-[11px] normal-case tracking-normal font-semibold text-primary hidden group-open:inline">Ocultar</span>
                            </summary>
                            <p className="mt-2 text-xs text-slate-700 dark:text-slate-200 font-medium leading-relaxed whitespace-pre-line">
                                {formConfig.family_notice}
                            </p>
                            {ownerData.email?.trim() && <p className="mt-2 text-[11px] text-slate-400">También te lo enviamos por correo.</p>}
                        </motion.details>
                    )}

                    {/* Video del crematorio configurado para el final (welcome_modal.video_position = 'end') */}
                    {endVideo && (
                        <motion.div
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.18 }}
                            className="mb-6"
                        >
                            {watchingEndVideo ? (
                                <FormVideoPlayer video={endVideo} />
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => { setWatchingEndVideo(true); trackFormEvent('end_video'); }}
                                    className="w-full inline-flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-slate-900 dark:bg-slate-950 dark:border dark:border-slate-800 text-white text-xs font-bold uppercase tracking-[0.15em] shadow-lg hover:scale-[1.02] active:scale-[0.98] transition-all cursor-pointer"
                                >
                                    <Play size={14} className="fill-current" /> {formConfig.welcome_modal?.video_button_text?.trim() || 'Ver video'}
                                </button>
                            )}
                        </motion.div>
                    )}

                    {/* Recuerdos: catálogo de productos oficial (solo con los enlaces oficiales completos) */}
                    {tenant.souvenir_store_url && (
                        <motion.div
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.25 }}
                            className="mb-6 rounded-3xl p-6 bg-gradient-to-br from-sky-50/90 to-cyan-50/80 dark:from-sky-950/30 dark:to-slate-900/40 border border-sky-200/60 dark:border-sky-500/20"
                        >
                            <div className="w-11 h-11 mx-auto mb-3 rounded-2xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center">
                                <Gift className="w-5 h-5 text-sky-600 dark:text-sky-300" />
                            </div>
                            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                                {planRules.pickup_at_local ? 'Mientras preparamos todo para recibir a' : 'Mientras nuestro equipo se dirige a retirar a'} <b className="text-slate-800 dark:text-slate-100">{petData.name || 'tu compañero'}</b>, puedes revisar con calma las opciones para llevar su recuerdo siempre contigo.
                            </p>
                            <a
                                onClick={() => trackFormEvent('souvenir_click')}
                                href={submissionCode ? `${tenant.souvenir_store_url}${tenant.souvenir_store_url.includes("?") ? "&" : "?"}ref=${encodeURIComponent(submissionCode)}` : tenant.souvenir_store_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-4 w-full inline-flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold uppercase tracking-[0.12em] shadow-lg shadow-sky-600/20 transition-all"
                            >
                                <Gift size={15} /> Ver catálogo de recuerdos y relicarios
                            </a>
                        </motion.div>
                    )}

                    </div>

                    <div className="lg:max-w-md lg:mx-auto">
                    {tenantWaUrl && (
                        <a
                            href={tenantWaUrl}
                            onClick={() => trackFormEvent('whatsapp_click')}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={angelWhatsapp
                                ? 'mb-3 w-full inline-flex items-center justify-center gap-2 py-3 px-5 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 font-bold text-xs rounded-2xl transition-all cursor-pointer'
                                : 'mb-3 w-full inline-flex items-center justify-center gap-2.5 py-4 px-5 bg-[#25D366] hover:bg-[#20bd5a] text-white font-black text-xs uppercase tracking-[0.15em] rounded-2xl transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-[#25D366]/20 cursor-pointer'}
                        >
                            <MessageCircle size={16} />
                            {angelWhatsapp ? `¿Prefieres hablar con una persona? Escribe a ${tenant.name}` : `Enviar mis datos a ${tenant.name}`}
                        </a>
                    )}

                    <button
                        onClick={() => window.location.reload()}
                        className="w-full py-3 text-xs font-bold text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                    >
                        Volver al inicio
                    </button>
                    </div>
                </motion.div>
            </div>
        );
    }

    // Con fondo personalizado, lo que queda directo sobre la imagen va en un panel translúcido
    // (`.form-glass` en globals.css): con fondo, también el pie va en el panel de vidrio.
    const hasBg = !isEmbed && !!tenant?.form_background;

    // --- Main Form Render ---
    return (
        <div ref={embedRootRef} className={`${isEmbed ? 'py-4 sm:py-6' : 'min-h-screen py-10 sm:py-16'} px-4 sm:px-6 lg:px-8 relative`}>
            {!isEmbed && <FormBackground background={tenant?.form_background} />}

            {/* Floating Theme Toggle (oculto en embed: lo fija el sitio con ?theme=) */}
            {!isEmbed && (
            <div className="fixed top-4 right-4 z-50">
                <button
                    onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
                    className="p-3.5 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md rounded-2xl shadow-xl border border-slate-200/60 dark:border-slate-800/80 text-slate-600 dark:text-slate-300 hover:scale-105 active:scale-95 transition-all flex items-center justify-center cursor-pointer"
                    title={theme === 'light' ? 'Modo Oscuro' : 'Modo Claro'}
                >
                    {theme === 'light' ? (
                        <motion.div initial={{ rotate: -30 }} animate={{ rotate: 0 }} transition={{ type: 'spring' }}>
                            <Moon size={18} />
                        </motion.div>
                    ) : (
                        <motion.div initial={{ scale: 0.8 }} animate={{ scale: 1 }} transition={{ type: 'spring' }}>
                            <Sun size={18} />
                        </motion.div>
                    )}
                </button>
            </div>
            )}

            <div className="max-w-2xl mx-auto relative z-10">
                {/* Condolence Modal (no en embed: un modal fijo dentro de un
                    iframe alto puede quedar fuera de la pantalla) */}
                {tenant && !isEmbed && (
                    <CondolenceModal
                        isOpen={showWelcomeModal}
                        onClose={() => setShowWelcomeModal(false)}
                        tenant={tenant}
                        config={formConfig.welcome_modal}
                        onWatchVideo={() => trackFormEvent('welcome_video')}
                        onShown={(hasVideo) => { trackFormEvent('welcome_shown'); if (hasVideo) trackFormEvent('welcome_video_offer'); }}
                        onDismiss={() => trackFormEvent('welcome_close')}
                    />
                )}

                {/* Header / Branding (en embed lo aporta el sitio del tenant): panel de vidrio con el
                    logo montado sobre su borde superior; versión clara y oscura (`.form-glass`). */}
                {!isEmbed && (
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="form-glass relative text-center mt-12 sm:mt-14 mb-6 sm:mb-8 px-5 sm:px-10 pt-[3.75rem] sm:pt-[4.5rem] pb-6 sm:pb-7"
                >
                    <div className="absolute left-1/2 -translate-x-1/2 -top-11 sm:-top-14 w-[88px] h-[88px] sm:w-28 sm:h-28 rounded-full overflow-hidden bg-white dark:bg-slate-900 border-4 border-white/90 dark:border-slate-700/80 shadow-xl shadow-slate-900/15 dark:shadow-black/40 hover:scale-105 transition-transform duration-500">
                        {tenant.logo_url ? (
                            <Image
                                src={tenant.logo_url && tenant.logo_url.startsWith('/')
                                    ? `${API_BASE_URL}${tenant.logo_url}`
                                    : tenant.logo_url || ''}
                                alt={tenant.name}
                                fill
                                className="object-cover"
                                unoptimized
                            />
                        ) : (
                            <div className="w-full h-full bg-sky-100 dark:bg-slate-800 text-sky-600 dark:text-sky-400 flex items-center justify-center text-4xl font-black italic">
                                {tenant.name.charAt(0)}
                            </div>
                        )}
                    </div>

                    <h1 className="text-2xl sm:text-3xl font-extrabold text-[#1b2a55] dark:text-white uppercase tracking-tight leading-tight break-words">
                        {tenant.name}
                    </h1>
                    {customFormPreset && (
                        <div className="mt-2.5 text-center max-w-md mx-auto">
                            <span className="inline-block px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold uppercase tracking-wider bg-sky-100/90 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300 border border-sky-200 dark:border-sky-800/50">
                                {customFormPreset.name}
                            </span>
                            {fixedService && (
                                <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
                                    Incluye: <span className="font-bold">{fixedService.name}</span>
                                    {formConfig.show_service_prices && fixedService.price != null && fixedService.price > 0 && (
                                        <span className="font-bold text-emerald-700 dark:text-emerald-400"> · {formatCLP(fixedService.price)}</span>
                                    )}
                                </p>
                            )}
                            {customFormPreset.description && (
                                <p className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-200 mt-2.5 font-medium leading-relaxed">
                                    {customFormPreset.description}
                                </p>
                            )}
                        </div>
                    )}

                    {/* Separador — ♥ — */}
                    <div aria-hidden className="flex items-center justify-center gap-2 mt-4">
                        <span className="h-px w-10 sm:w-14 bg-gradient-to-r from-transparent to-sky-400/80" />
                        <Heart size={12} className="text-sky-500 fill-sky-500 dark:text-sky-400 dark:fill-sky-400" />
                        <span className="h-px w-10 sm:w-14 bg-gradient-to-l from-transparent to-sky-400/80" />
                    </div>

                    {hasPlanQuery && activeSelectedPlan && (
                        <div className="mt-4 inline-flex max-w-full items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold bg-amber-50/95 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border border-amber-200/80 dark:border-amber-800/50 shadow-sm">
                            <Sparkles size={14} className="text-amber-500 shrink-0" />
                            <span className="truncate">Plan seleccionado: <strong className="font-bold">{activeSelectedPlan.name}</strong></span>
                        </div>
                    )}
                </motion.div>
                )}

                {/* Derivación de una veterinaria aliada */}
                {partnerName && (
                    <div className="flex justify-center mb-6">
                        <span className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25">
                            <Stethoscope size={14} />
                            Referido por {partnerName}
                        </span>
                    </div>
                )}

                {/* Solo crematorio demo o entorno de desarrollo (lo decide el backend: demo_tools) */}
                {tenant.demo_tools && (
                    <div className="flex flex-col items-center gap-1.5 mb-6">
                        <button
                            type="button"
                            onClick={fillDemo}
                            disabled={isFillingDemo}
                            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-bold bg-amber-100 text-amber-900 border-2 border-dashed border-amber-400 hover:bg-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-600 dark:hover:bg-amber-900 disabled:opacity-60 transition-colors cursor-pointer"
                        >
                            <FlaskConical size={16} />
                            {isFillingDemo ? 'Llenando…' : 'Demo: llenar con datos de prueba'}
                        </button>
                    </div>
                )}

                {/* Progress Steps (+ frase); con fondo, en un panel para el contraste */}
                <div className={isEmbed ? 'mb-8' : 'form-glass px-3 sm:px-6 pt-5 pb-4 mb-8 sm:mb-10'}>
                <div className="mb-1">
                    <StepIndicator 
                        currentStep={currentStep} 
                        steps={activeSteps.map((s: any) => s.name)} 
                        isDark={theme === 'dark'} 
                        maxVisitedStep={maxVisitedStep}
                        onStepClick={goToStep}
                    />
                </div>

                {/* Step progress text + empathetic phrase */}
                <motion.div
                    key={`phrase-${currentStep}`}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-center space-y-1.5 px-2"
                >
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                        Paso {currentStep} de {totalSteps} · {currentStepDef?.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-normal italic leading-relaxed">
                        {currentStepDef?.phrase}
                    </p>
                </motion.div>
                </div>

                {/* Form Container */}
                <motion.div
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: 0.1 }}
                    className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-3xl rounded-[3.5rem] shadow-2xl shadow-sky-900/5 border border-white/60 dark:border-slate-800/80 overflow-hidden relative"
                >
                    <div className="p-8 sm:p-14">
                        <AnimatePresence mode="wait">
                            <motion.div
                                key={currentStepKey}
                                initial={{ opacity: 0, x: 20 }}
                                animate={{ opacity: 1, x: 0 }}
                                exit={{ opacity: 0, x: -20 }}
                                transition={{ duration: 0.3 }}
                            >
                                {currentStepKey === 'familia' && (
                                    <OwnerInfoStep
                                        data={ownerData}
                                        updateData={(d) => setOwnerData(prev => ({ ...prev, ...d }))}
                                        errors={ownerErrors}
                                        tenantSlug={slug}
                                        hideServiceCode={!!partnerId}
                                        tenantCountry={tenant.country}
                                        tenantRegion={tenant.region}
                                        formConfig={formConfig}
                                        transport={transport}
                                        section={addressInCamino ? 'contact' : 'all'}
                                        planRules={planRules}
                                        askCity={askCity}
                                        petName={petData.name}
                                        localAddress={tenant.local_address}
                                    />
                                )}
                                {currentStepKey === 'angel' && (
                                    <PetInfoStep
                                        data={petData}
                                        updateData={(d) => setPetData(prev => ({ ...prev, ...d }))}
                                        errors={petErrors}
                                        formConfig={formConfig}
                                        weightTiers={weightTiers}
                                        isPreselectedWeight={hasTierQuery}
                                    />
                                )}
                                {currentStepKey === 'camino' && (
                                    <ServiceSelectionStep
                                        services={services}
                                        selectedServices={selectedServices}
                                        toggleService={toggleService}
                                        showPrices={formConfig.show_service_prices}
                                    />
                                )}
                                {/* Algún plan se recibe o entrega en el local: la dirección se pide según el plan elegido */}
                                {currentStepKey === 'camino' && addressInCamino && (
                                    <div className="mt-8">
                                        <OwnerInfoStep
                                            section="address"
                                            data={ownerData}
                                            updateData={(d) => setOwnerData(prev => ({ ...prev, ...d }))}
                                            errors={ownerErrors}
                                            tenantSlug={slug}
                                            tenantCountry={tenant.country}
                                            tenantRegion={tenant.region}
                                            formConfig={formConfig}
                                            transport={transport}
                                            planRules={planRules}
                                            askCity={askCity}
                                            petName={petData.name}
                                            localAddress={tenant.local_address}
                                        />
                                    </div>
                                )}
                                {currentStepKey === 'recuerdos' && (
                                    <MemoryStep
                                        images={images}
                                        setImages={setImages}
                                        petName={petData.name}
                                        petNickname={petData.nickname}
                                        dedication={petData.dedication}
                                        onDedicationChange={(text) => setPetData(prev => ({ ...prev, dedication: text }))}
                                    />
                                )}
                                {currentStepKey === 'resumen' && (
                                    <SummaryStep
                                        ownerData={ownerData}
                                        petData={petData}
                                        selectedServices={selectedServices}
                                        services={services}
                                        images={images}
                                        onEditStep={handleEditFromSummary}
                                        farewellTemplate={farewellTemplate}
                                        formConfig={formConfig}
                                        weightTiers={weightTiers}
                                        transport={transport}
                                        phaseOrder={phaseOrder}
                                        phaseLabels={phaseLabels}
                                        planRules={planRules}
                                        addressInCamino={addressInCamino}
                                        askCity={askCity}
                                        localAddress={tenant.local_address}
                                    />
                                )}
                                {currentStepKey === 'resumen' && images.length > 0 && (
                                    <label className="mt-5 flex items-start gap-3 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 px-5 py-4 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={petData.photoConsent === true}
                                            onChange={(e) => setPetData(prev => ({ ...prev, photoConsent: e.target.checked }))}
                                            className="mt-0.5 h-5 w-5 shrink-0 rounded accent-sky-600"
                                        />
                                        <span className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                                            Autorizo a <b>{tenant?.name || 'el crematorio'}</b> a incluir la foto de <b>{petData.name || 'mi mascota'}</b> en homenajes que publique, como el collage mensual de sus redes sociales.
                                            <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Opcional. Si no la marcas, su foto no se publicará.</span>
                                        </span>
                                    </label>
                                )}
                            </motion.div>
                        </AnimatePresence>
                    </div>

                    {/* Navigation Buttons */}
                    <div className="bg-white/50 dark:bg-slate-950/40 p-8 px-12 flex justify-between items-center border-t border-slate-100 dark:border-slate-800/80">
                        <button
                            onClick={handleBack}
                            disabled={currentStep === 1}
                            className={`flex items-center text-slate-400 dark:text-slate-500 font-semibold text-xs uppercase tracking-wider px-6 py-3 rounded-2xl transition-all ${
                                currentStep === 1 ? 'opacity-0 pointer-events-none' : 'hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300'
                            }`}
                        >
                            <ChevronLeft size={16} className="mr-2" />
                            Atrás
                        </button>

                        {currentStep < totalSteps ? (
                            <button
                                onClick={handleNext}
                                className="bg-slate-800 dark:bg-slate-950 text-white dark:text-slate-200 dark:border dark:border-slate-800/80 font-bold py-3.5 px-9 rounded-2xl text-xs uppercase tracking-wider shadow-lg hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center hover:bg-slate-900 dark:hover:bg-slate-900 cursor-pointer"
                            >
                                {currentStep === totalSteps - 1 ? 'Revisar Resumen' : 'Siguiente'}
                                <ChevronRight size={16} className="ml-2" />
                            </button>
                        ) : (
                            <button
                                onClick={handleSubmit}
                                disabled={isSubmitting}
                                className="bg-emerald-500 text-[#020617] dark:text-slate-950 font-bold py-3.5 px-8 rounded-2xl text-xs uppercase tracking-wider shadow-lg shadow-emerald-500/20 dark:shadow-none hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center disabled:opacity-50 cursor-pointer"
                            >
                                {isSubmitting ? (
                                    <>
                                        <Loader2 size={16} className="mr-2 animate-spin" />
                                        Enviando...
                                    </>
                                ) : (
                                    <>
                                        Confirmar y Enviar
                                        <Send size={16} className="ml-2" />
                                    </>
                                )}
                            </button>
                        )}
                    </div>
                </motion.div>

                {/* Secure Footer */}
                {isEmbed ? (
                    <p className="mt-4 text-center text-[10px] uppercase tracking-[0.15em] font-semibold text-slate-400 dark:text-slate-500 flex items-center gap-1.5 justify-center">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                        Conexión segura · Vinzer
                    </p>
                ) : (
                <div className={`mt-16 text-center space-y-4 max-w-md mx-auto ${hasBg ? 'form-glass px-6 py-6' : 'px-4 pb-8 border-t border-slate-200/20 dark:border-slate-800/40 pt-8'}`}>
                    {/* Marca Vinzer: solo en planes sin marca blanca (por defecto FREE). */}
                    {tenant?.show_vinzer_brand !== false && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
                            {process.env.NEXT_PUBLIC_VINZER_SLOGAN || "Innovación y sensibilidad en la gestión funeraria y memoriales."}
                        </p>
                    )}
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-4 text-[10px] uppercase tracking-[0.15em] font-semibold">
                        {tenant?.show_vinzer_brand !== false && (
                            <>
                                <Link
                                    href={vinzerPromoUrl('formulario')}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-sky-600 hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300 transition-colors underline decoration-sky-500/30 underline-offset-4"
                                >
                                    Formulario creado con Vinzer
                                </Link>
                                <span className="hidden sm:inline text-slate-300 dark:text-slate-700">|</span>
                            </>
                        )}
                        <p className="text-slate-400 dark:text-slate-500 flex items-center gap-1.5 justify-center">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                            Conexión Segura
                        </p>
                    </div>
                </div>
                )}

            </div>

            {/* Expiration Modal */}
            <AnimatePresence>
                {isExpired && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#020617]/90 backdrop-blur-md"
                    >
                        <motion.div
                            initial={{ scale: 0.9, y: 20 }}
                            animate={{ scale: 1, y: 0 }}
                            className="max-w-md w-full bg-white/[0.03] border border-white/10 rounded-[2.5rem] p-10 text-center shadow-2xl relative overflow-hidden"
                        >
                            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-red-500/20 via-orange-500/20 to-red-500/20" />

                            <div className="w-20 h-20 bg-orange-500/10 rounded-3xl flex items-center justify-center mx-auto mb-8 border border-orange-500/20">
                                <AlertCircle className="w-10 h-10 text-orange-500" />
                            </div>

                            <h2 className="text-2xl font-black text-white italic uppercase tracking-tight mb-4">
                                Enlace Expirado
                            </h2>
                            <p className="text-indigo-200/50 mb-8 text-sm font-medium leading-relaxed">
                                Este enlace temporal ha expirado por seguridad. Puedes extenderlo por <span className="text-orange-400 font-bold">1 hora adicional</span> ahora mismo o contactar a la empresa si necesitas un nuevo enlace.
                            </p>

                            <div className="space-y-4">
                                <button
                                    onClick={handleExtend}
                                    disabled={isExtending}
                                    className="w-full bg-orange-500 text-white font-black py-4 rounded-2xl text-[10px] uppercase tracking-[0.2em] shadow-xl shadow-orange-500/20 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-3"
                                >
                                    {isExtending ? (
                                        <>
                                            <Loader2 className="w-4 h-4 animate-spin" />
                                            Extendiendo...
                                        </>
                                    ) : (
                                        <>Alargar 1 Hora</>
                                    )}
                                </button>

                                {tenant && (
                                    <div className="pt-6 border-t border-white/5">
                                        <p className="text-[10px] text-indigo-200/30 uppercase font-black tracking-widest mb-4">
                                            Datos de contacto
                                        </p>
                                        <div className="flex flex-col gap-2 text-xs font-bold text-white/60">
                                            <p>{tenant.name}</p>
                                            {tenant.phone && <p>Tel: {tenant.phone}</p>}
                                            {tenant.email && <p>{tenant.email}</p>}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}


/** Tarjeta de homenaje de la pantalla final, lo más grande posible: ocupa el ancho de su
 *  contenedor (celular o columna de desktop) sin pasar de `maxHeight` px de alto. */
function FitFarewellCard({ config, width, height, maxHeight = 560 }: {
    config: React.ComponentProps<typeof FarewellPreview>['config']; width: number; height: number; maxHeight?: number;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const [avail, setAvail] = useState(0);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const ro = new ResizeObserver(([entry]) => setAvail(entry.contentRect.width));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const scale = avail ? Math.min(avail / width, maxHeight / height) : 0.55;
    return (
        <div ref={ref} className="w-full flex justify-center">
            <div style={{ width: width * scale, height: height * scale }}
                className="rounded-2xl overflow-hidden shadow-2xl border border-amber-500/30 relative flex-shrink-0 bg-black/40">
                <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width, height }} className="absolute inset-0">
                    <FarewellPreview config={config} />
                </div>
            </div>
        </div>
    );
}
