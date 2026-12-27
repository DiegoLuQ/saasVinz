import { type AgeUnit } from '@/lib/petAge';
import type { PublicProcessGuide } from '@/components/public/ProcessGuideModal';
import type { PublicTransport } from '@/lib/transport';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { apiRequest, API_BASE_URL } from '@/lib/api';
import { useGoogleReCaptcha } from 'react-google-recaptcha-v3';
import { compressImages } from '@/lib/clientImageCompressor';
import { Service } from '@/components/public/ServiceSelectionStep';
import { saveDraftImages, loadDraftImages, clearDraftImages } from '@/lib/formDraftImages';
import { changedFields, formSessionId, resetFormSession, sendFormEvent, type FormEventKind, isPanelPreview } from '@/lib/formEvents';
import { MAX_MEMORIAL_PHOTOS } from '@/components/public/ImageUploadStep';
import { isFuturePartialDate, isValidPartialDate } from '@/lib/petDates';
import { cleanPhaseOrder, mergeWelcomeModal, phaseName, phrasePhase, planFitsWeight, planPriceForTier, PHASE_DEFAULTS, resolveFormConfig, tierForWeight, type PhaseKey, type PublicFormConfig, type WeightTier } from '@/lib/publicFormConfig';
import { applyPlanRules, applyRulesToTransport, selectedPlanRules, someLocalPlan } from '@/lib/planFormRules';
import { validateEmailStrict, validatePhoneStrict, autoFixEmailDomain, formatTitleCaseName } from '@/lib/formatters';

export interface Tenant {
    id: number;
    name: string;
    slug: string;
    logo_url?: string;
    phone?: string;
    email?: string;
    social_media?: any;
    country?: string;
    region?: string;
    city?: string;
    /** Campos visibles/obligatorios del formulario (configurable por crematorio) */
    form_config?: PublicFormConfig | null;
    /** Tramos de peso del crematorio (precio solo si los muestra) */
    weight_tiers?: WeightTier[];
    /** «Con tecnología de Vinzer» en el pie (false = plan con marca blanca) */
    show_vinzer_brand?: boolean;
    /** Catálogo de recuerdos (productos oficial); null = enlaces oficiales incompletos */
    souvenir_store_url?: string | null;
    /** Es el formulario oficial: se envían sus métricas (lib/formEvents.ts) */
    track_form?: boolean;
    /** Cobro de traslado por comuna (lib/transport.ts); null = no se cobra */
    transport?: PublicTransport | null;
    /** Fondo elegido entre los de Vinzer (components/public/FormBackground.tsx); null = cielo animado */
    form_background?: PublicFormBackground | null;
    /** Muestra «Llenar con datos de prueba» (crematorio demo o entorno de desarrollo) */
    demo_tools?: boolean;
    /** Guía «Proceso de cremación» (components/public/ProcessGuideModal.tsx); null = apagada */
    process_guide?: PublicProcessGuide | null;
    /** Dirección del local (planes donde la familia trae / retira ahí); null = sin escribir */
    local_address?: string | null;
    /** Etapas del Flujo Operativo (para explicar el seguimiento) */
    tracking_steps?: string[];
}

export interface PublicFormBackground {
    id: string;
    portrait_url: string;
    landscape_url: string;
    /** Borde leve de los campos */
    accent: 'gold' | 'sky' | 'none';
    /** % del velo de lectura sobre la imagen (0–70) */
    veil: number;
}

export interface OwnerData {
    fullName: string;
    email: string;
    phone: string;
    address: string;
    commune: string;
    rut: string;
    veterinary: string;
    comments: string;
    service_code: string;
    contactPreference: 'whatsapp' | 'phone' | 'any' | '';
    region: string;
    pickupRegion?: string;
    pickupCommune?: string;
    pickupSameAsOwner?: boolean;
}

export interface PetData {
    name: string;
    nickname: string;
    type: string;
    breed: string;
    age: string;
    /** Unidad de la edad (vacío = años) */
    ageUnit?: AgeUnit;
    /** true = la edad se calculó con las fechas (se recalcula si cambian) */
    ageAuto?: boolean;
    /** La familia autoriza usar la foto en homenajes del crematorio (collage mensual). */
    photoConsent?: boolean;
    birthDate: string;
    deathDate: string;
    size: string;
    /** Rangos fijos previos: solo si el crematorio no definió tramos */
    weightRange: 'small' | 'medium' | 'large' | 'giant' | '';
    /** Tramo del crematorio elegido (id de srv_weight_pricing) */
    weightTierId: string;
    weightKg: string;
    dedication: string;
    healthStatus: string;
}

export const INITIAL_OWNER_DATA: OwnerData = {
    fullName: '',
    email: '',
    phone: '',
    address: '',
    commune: '',
    rut: '',
    veterinary: '',
    comments: '',
    service_code: '',
    contactPreference: '',
    region: '',
    pickupRegion: '',
    pickupCommune: '',
};

export const INITIAL_PET_DATA: PetData = {
    name: '',
    nickname: '',
    type: '',
    breed: '',
    age: '',
    birthDate: '',
    deathDate: '',
    size: '',
    weightRange: '',
    weightTierId: '',
    weightKg: '',
    dedication: '',
    healthStatus: '',
};

/** Botón «Conoce a tu angelito» de la pantalla final (respuesta de submit-form). */
/** qr_url = enlace contado para el QR del computador (en local = url directo). */
export interface AngelWhatsapp { code: string; assistant_name: string; phone: string; url: string; qr_url?: string }

const NO_IMAGES: File[] = [];

export function useTenantForm(
    slug: string,
    token: string | null,
    partnerSlug: string | null,
    widgetKey: string | null = null,
) {
    const { executeRecaptcha } = useGoogleReCaptcha();

    // Core State
    const [tenant, setTenant] = useState<Tenant | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isSuccess, setIsSuccess] = useState(false);
    const [submissionCode, setSubmissionCode] = useState<string>('');
    // WhatsApp «angelito»: la familia inicia la conversación con su código (services/whatsapp_activation.py)
    const [angelWhatsapp, setAngelWhatsapp] = useState<AngelWhatsapp | null>(null);
    const [partnerId, setPartnerId] = useState<number | null>(null);
    const [partnerName, setPartnerName] = useState<string | null>(null);
    const [isExpired, setIsExpired] = useState(false);
    const [isExtending, setIsExtending] = useState(false);
    const [showWelcomeModal, setShowWelcomeModal] = useState(false);
    const [theme, setTheme] = useState<'light' | 'dark'>('light');

    // Form Progress & Step
    const [currentStep, setCurrentStep] = useState(1);
    const [maxVisitedStep, setMaxVisitedStep] = useState(1);

    // Form Fields
    const [ownerData, setOwnerData] = useState<OwnerData>(INITIAL_OWNER_DATA);
    const [petData, setPetData] = useState<PetData>(INITIAL_PET_DATA);
    const [images, setImages] = useState<File[]>([]);
    const [services, setServices] = useState<Service[]>([]);
    const [selectedServices, setSelectedServices] = useState<string[]>([]);

    // Errors
    const [ownerErrors, setOwnerErrors] = useState<Record<string, string>>({});
    const [petErrors, setPetErrors] = useState<Record<string, string>>({});

    const storageKey = `form_data_${slug}`;
    const isFirstLoadRef = useRef(true);
    // Las fotos se guardan aparte (IndexedDB): no se escriben hasta haber
    // intentado restaurarlas, para no pisar el borrador con una lista vacía.
    const imagesRestoredRef = useRef(false);

    // Métricas del formulario oficial: hasta dónde llega la familia (solo si track_form).
    const metricsRef = useRef<{ on: boolean; sid: string; form: string | null }>({ on: false, sid: '', form: null });
    const openedRef = useRef(false);
    // Llenado con datos de prueba: desde ahí esta visita no envía métricas.
    const demoFilledRef = useRef(false);
    const demoIndexRef = useRef(-1);
    const [isFillingDemo, setIsFillingDemo] = useState(false);

    const ensureSession = useCallback(() => {
        if (!tenant?.track_form || demoFilledRef.current || typeof window === 'undefined') return null;
        if (!metricsRef.current.on) {
            const form = new URLSearchParams(window.location.search).get('form');
            metricsRef.current = { on: true, sid: formSessionId(slug, form), form };
        }
        if (!openedRef.current && metricsRef.current.on) {
            openedRef.current = true;
            sendFormEvent(slug, metricsRef.current.sid, 'open', null, metricsRef.current.form);
        }
        return metricsRef.current.on ? metricsRef.current : null;
    }, [tenant?.track_form, slug]);

    const trackFormEvent = useCallback((kind: FormEventKind, detail?: string | null) => {
        const m = ensureSession();
        if (m) sendFormEvent(slug, m.sid, kind, detail, m.form);
    }, [ensureSession, slug]);

    useEffect(() => {
        if (tenant?.track_form) {
            ensureSession();
        }
    }, [tenant?.track_form, ensureSession]);

    // 1. Carga de Tema
    useEffect(() => {
        const savedTheme = localStorage.getItem('theme') as 'light' | 'dark' | null;
        if (savedTheme) {
            setTheme(savedTheme);
        } else {
            const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
            setTheme(prefersDark ? 'dark' : 'light');
        }
    }, []);

    useEffect(() => {
        document.documentElement.setAttribute('data-mode', theme);
        localStorage.setItem('theme', theme);
    }, [theme]);

    // 2. Carga inicial desde localStorage
    useEffect(() => {
        if (!slug) return;
        const saved = localStorage.getItem(storageKey);
        if (saved) {
            try {
                const parsed = JSON.parse(saved);
                if (parsed.selectedServices && parsed.selectedServices.length > 0 && typeof parsed.selectedServices[0] === 'number') {
                    localStorage.removeItem(storageKey);
                    return;
                }
                if (parsed.ownerData) setOwnerData(prev => ({ ...prev, ...parsed.ownerData }));
                if (parsed.petData) setPetData(prev => ({ ...prev, ...parsed.petData }));
                if (parsed.selectedServices) setSelectedServices(parsed.selectedServices);
                if (parsed.currentStep) {
                    setCurrentStep(parsed.currentStep);
                    setMaxVisitedStep(parsed.maxVisitedStep || parsed.currentStep);
                }
            } catch (err) {
                console.error("Error loading from localStorage", err);
            }
        }
    }, [slug, storageKey]);

    // 2b. Fotos del borrador (IndexedDB): se restauran al entrar y se guardan en cada cambio.
    useEffect(() => {
        if (!slug) return;
        let cancelled = false;
        loadDraftImages(storageKey).then((files) => {
            if (cancelled) return;
            // Borradores antiguos podían tener más fotos que el máximo actual
            if (files.length > 0) setImages((prev) => (prev.length > 0 ? prev : files.slice(0, MAX_MEMORIAL_PHOTOS)));
            imagesRestoredRef.current = true;
        });
        return () => { cancelled = true; };
    }, [slug, storageKey]);

    useEffect(() => {
        if (!slug || isSuccess || !imagesRestoredRef.current) return;
        saveDraftImages(storageKey, images);
    }, [images, slug, storageKey, isSuccess]);

    const [farewellTemplate, setFarewellTemplate] = useState<any>(null);

    // 3. Guardado en LocalStorage con Debounce (400ms) para no bloquear escritura
    useEffect(() => {
        if (!slug || isSuccess) return;

        // Evitar sobreescribir con valores iniciales en el primer tick
        if (isFirstLoadRef.current) {
            isFirstLoadRef.current = false;
            return;
        }

        const handler = setTimeout(() => {
            const dataToSave = {
                ownerData,
                petData,
                selectedServices,
                currentStep,
                maxVisitedStep,
            };
            localStorage.setItem(storageKey, JSON.stringify(dataToSave));
        }, 400);

        return () => clearTimeout(handler);
    }, [ownerData, petData, selectedServices, currentStep, maxVisitedStep, slug, storageKey, isSuccess]);

    // 4. Carga Paralela de Datos Iniciales (Tenant, Servicios, Plantilla de Despedida y Token si aplica)
    useEffect(() => {
        if (!slug) return;

        let isMounted = true;

        // El envío exige una credencial: token (temporal o permanente),
        // partner o API key del widget. Sin ninguna, el enlace no es válido.
        if (!token && !partnerSlug && !widgetKey) {
            setError('Este enlace no es válido. Solicita a la empresa el enlace del formulario.');
            setLoading(false);
            return;
        }

        // Token del enlace (si es de un catálogo con tabla de precios, el backend aplica esos precios)
        // + formulario personalizado (?form=): usa la tabla de precios elegida para él en Configuración
        const formParam = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('form') : null;
        const qs = new URLSearchParams();
        if (token) qs.set('token', token);
        if (formParam) qs.set('form', formParam);
        const tokenQs = qs.toString() ? `?${qs.toString()}` : '';
        const fetchData = async () => {
            try {
                const requests: [
                    Promise<Tenant>,
                    Promise<Service[]>,
                    Promise<any>,
                    Promise<any>?
                ] = [
                    apiRequest<Tenant>(`/api/public/tenant/${slug}${tokenQs}`),
                    apiRequest<Service[]>(`/api/public/tenant/${slug}/services${tokenQs}`),
                    apiRequest<any>(`/api/public/tenant/${slug}/farewell-template`).catch(() => null),
                ];

                if (token) {
                    requests.push(
                        fetch(`${API_BASE_URL}/api/public/verify-token?token=${token}&tenant_slug=${slug}`)
                            .then(res => res.ok ? res.json() : { expired: false })
                            .catch(() => ({ expired: false }))
                    );
                }

                const [tenantData, servicesData, farewellData, tokenData] = await Promise.all(requests);

                if (!isMounted) return;

                setTenant(tenantData);
                setServices(servicesData);
                if (farewellData) {
                    setFarewellTemplate(farewellData);
                }

                // Preselección desde parámetros URL (ej. proveniente de catálogo online)
                const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
                const planParam = searchParams?.get('plan_id') || searchParams?.get('plan');
                const tierParam = searchParams?.get('weight_tier') || searchParams?.get('weight_tier_id') || searchParams?.get('tier');

                // Máximo 1 plan seleccionado (los servicios adicionales se conservan)
                // y fuera los ítems que ya no se publican.
                const publishedIds = new Set(servicesData.map(s => s.id));

                let preselectedPlanId: string | null = null;
                if (planParam) {
                    const matchedPlan = servicesData.find(s =>
                        (s.category || '').toLowerCase() === 'plan' && (
                            String(s.id) === String(planParam) ||
                            s.id === `plan_${planParam}` ||
                            s.id.replace('plan_', '') === String(planParam)
                        )
                    );
                    if (matchedPlan) {
                        preselectedPlanId = matchedPlan.id;
                    }
                }

                setSelectedServices(prev => {
                    const activePlan = preselectedPlanId || prev.find(id => id.startsWith('plan_'));
                    const filtered = prev.filter(id => publishedIds.has(id) && !id.startsWith('plan_'));
                    return activePlan ? [activePlan, ...filtered] : filtered;
                });

                if (tierParam) {
                    const tiers = tenantData.weight_tiers || [];
                    const matchedTier = tiers.find(t =>
                        String(t.id) === String(tierParam) ||
                        (t.label && t.label.toLowerCase() === tierParam.toLowerCase())
                    );
                    if (matchedTier) {
                        setPetData(prev => ({
                            ...prev,
                            weightTierId: String(matchedTier.id),
                            weightRange: '',
                        }));
                    } else if (['small', 'medium', 'large', 'giant'].includes(tierParam.toLowerCase())) {
                        setPetData(prev => ({
                            ...prev,
                            weightRange: tierParam.toLowerCase() as any,
                            weightTierId: '',
                        }));
                    }
                }

                if (tokenData?.expired) {
                    setIsExpired(true);
                }
                setShowWelcomeModal(true);
            } catch (err: any) {
                if (!isMounted) return;
                console.error(err);
                setError(err.message || 'Empresa no encontrada o enlace inválido.');
            } finally {
                if (isMounted) setLoading(false);
            }
        };

        fetchData();

        return () => {
            isMounted = false;
        };
    }, [slug, token, partnerSlug, widgetKey]);

    // 5. Resolución de Partner en caso de estar presente
    useEffect(() => {
        if (partnerSlug && tenant) {
            fetch(`${API_BASE_URL}/api/public/partners/${tenant.slug}/${encodeURIComponent(partnerSlug)}`)
                .then(res => (res.ok ? res.json() : null))
                .then(data => {
                    if (data?.id_partner) {
                        setPartnerId(data.id_partner);
                        setPartnerName(data.nombre_clinica || null);
                    } else {
                        // Sin partner válido el envío sería rechazado al final: avisar desde el inicio.
                        setError('El enlace de la veterinaria no es válido o el convenio no está activo.');
                    }
                })
                .catch(err => {
                    console.warn('Could not resolve partner:', err);
                });
        }
    }, [partnerSlug, tenant]);

    // Custom form preset (ej. /form/[slug]?form=eutanasia o ?form=custom_id)
    const customFormParam = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('form') : null;

    const { formConfig: baseFormConfig, customFormPreset } = useMemo(() => {
        const base = resolveFormConfig(tenant?.form_config);
        if (!customFormParam) {
            return { formConfig: base, customFormPreset: null };
        }
        const matched = base.custom_forms?.find(
            cf => cf.id === customFormParam || cf.name.toLowerCase() === customFormParam.toLowerCase()
        );
        if (!matched) {
            return { formConfig: base, customFormPreset: null };
        }
        const merged = {
            ...base,
            phases: {
                ...base.phases,
                ...(matched.phases || {}),
            },
            fields: {
                ...base.fields,
                ...(matched.fields || {}),
                healthStatus: matched.include_health_status ? { visible: true, required: true, label: matched.fields?.healthStatus?.label } : (matched.fields?.healthStatus || base.fields.healthStatus),
            },
            delivery_notice: matched.delivery_notice || base.delivery_notice,
            family_notice: matched.family_notice || base.family_notice,
            welcome_modal: mergeWelcomeModal(base.welcome_modal, matched.welcome_modal),
        };
        return { formConfig: merged, customFormPreset: matched };
    }, [tenant, customFormParam]);

    // Auto-seleccionar servicio o plan asociado al formulario personalizado
    useEffect(() => {
        if (customFormPreset?.associated_service_id) {
            const assocId = customFormPreset.associated_service_id;
            setSelectedServices(prev => {
                if (prev.includes(assocId)) return prev;
                if (assocId.startsWith('plan_')) {
                    const withoutPlans = prev.filter(id => !id.startsWith('plan_'));
                    return [...withoutPlans, assocId];
                }
                return [...prev, assocId];
            });
        }
    }, [customFormPreset]);

    const weightTiers = useMemo(() => tenant?.weight_tiers ?? [], [tenant]);

    // Precio por plan y peso: con el tramo elegido (o el que cubre los kg) cada plan
    // muestra su precio de ese tramo. Sin tabla, los precios no cambian.
    const activeTierId = useMemo(() => {
        if (petData.weightTierId) return petData.weightTierId;
        const kg = parseFloat((petData.weightKg || '').replace(',', '.'));
        const tier = kg > 0 ? tierForWeight(weightTiers, kg) : null;
        return tier ? String(tier.id) : '';
    }, [petData.weightTierId, petData.weightKg, weightTiers]);
    // Planes con peso mínimo / máximo (ej. «Minigarritas» hasta 1 kg): se ocultan si la mascota no entra.
    const hiddenPlanIds = useMemo(() => {
        const kg = parseFloat((petData.weightKg || '').replace(',', '.'));
        const tier = weightTiers.find(t => String(t.id) === activeTierId);
        return new Set(services
            .filter(s => !planFitsWeight(s, tier, kg > 0 ? kg : null))
            .map(s => String(s.id)));
    }, [services, petData.weightKg, weightTiers, activeTierId]);
    const visibleSelected = useMemo(
        () => selectedServices.filter(id => !hiddenPlanIds.has(String(id))),
        [selectedServices, hiddenPlanIds]
    );
    const pricedServices = useMemo(
        () => {
            const shown = services.filter(s => !hiddenPlanIds.has(String(s.id)));
            return activeTierId
                ? shown.map(s => s.weight_prices
                    ? { ...s, price: planPriceForTier(s.price ?? 0, s.weight_prices, activeTierId) }
                    : s)
                : shown;
        },
        [services, activeTierId, hiddenPlanIds]
    );

    // Plan elegido sin retiro / entrega / recuerdos (ej. «Colectivo»): lo que no usa deja de
    // existir para todo lo que sigue (pasos, validación, resumen, envío).
    const planRules = useMemo(() => selectedPlanRules(services, visibleSelected), [services, visibleSelected]);
    const formConfig = useMemo(() => applyPlanRules(baseFormConfig, planRules), [baseFormConfig, planRules]);
    const transport = useMemo(() => applyRulesToTransport(tenant?.transport, planRules), [tenant, planRules]);
    const shownImages = planRules.hide_memories ? NO_IMAGES : images;
    /** Se retira en el local: la comuna se ofrece como dato opcional */
    const askCity = !!planRules.delivery_at_local && baseFormConfig.fields.address.visible;
    // Si algún plan es «en el local», la dirección se pide junto al plan (no antes de elegirlo).
    const addressInCamino = useMemo(() => {
        const order = cleanPhaseOrder(customFormPreset?.phase_order);
        const { familia, camino } = baseFormConfig.phases;
        return someLocalPlan(services) && familia !== false && camino !== false
            && order.indexOf('camino') > order.indexOf('familia');
    }, [services, baseFormConfig, customFormPreset]);

    // 6. Validaciones
    const addressErrors = useCallback(() => {
        const errors: Record<string, string> = {};
        const f = formConfig.fields;
        if (f.address.required && !(ownerData.address || '').trim()) errors.address = 'Requerido';
        // Retiro y entrega son dos direcciones: el retiro puede ser obligatorio
        if (f.pickup.required && !(ownerData.veterinary || '').trim()) errors.veterinary = 'Requerido';
        if (f.address.visible && (ownerData.address || '').length > 70) errors.address = 'Máx 70 caracteres';
        return errors;
    }, [ownerData, formConfig]);

    /** Paso Camino: la dirección que se pide después de elegir el plan. */
    const validateAddress = useCallback(() => {
        const errors = addressErrors();
        setOwnerErrors(errors);
        Object.keys(errors).forEach((k) => trackFormEvent('field_error', k));
        return Object.keys(errors).length === 0;
    }, [addressErrors, trackFormEvent]);

    const validateOwner = useCallback(() => {
        const errors: Record<string, string> = {};
        const f = formConfig.fields;
        const blank = (v?: string) => !(v || '').trim();
        if (!ownerData.fullName) errors.fullName = 'Requerido';
        const phoneErr = validatePhoneStrict(ownerData.phone);
        if (phoneErr) errors.phone = phoneErr;
        if (f.rut.required && blank(ownerData.rut)) errors.rut = 'Requerido';
        if (f.email.required && blank(ownerData.email)) errors.email = 'Requerido';
        if (f.email.visible && ownerData.email) {
            const fixedEmail = autoFixEmailDomain(ownerData.email);
            if (fixedEmail !== ownerData.email) {
                setOwnerData(prev => ({ ...prev, email: fixedEmail }));
            }
            const emailErr = validateEmailStrict(fixedEmail);
            if (emailErr) errors.email = emailErr;
        }
        if (f.contactPreference.required && !ownerData.contactPreference) errors.contactPreference = 'Selecciona una opción';
        if (!addressInCamino) Object.assign(errors, addressErrors());
        if (f.comments.required && blank(ownerData.comments)) errors.comments = 'Requerido';

        if (ownerData.fullName.length > 50) errors.fullName = 'Máx 50 caracteres';
        if (ownerData.email && ownerData.email.length > 100) errors.email = 'Máx 100 caracteres';
        if ((ownerData.rut || '').length > 13) errors.rut = 'RUT inválido';

        setOwnerErrors(errors);
        Object.keys(errors).forEach((k) => trackFormEvent('field_error', k));
        return Object.keys(errors).length === 0;
    }, [ownerData, formConfig, trackFormEvent, addressInCamino, addressErrors]);

    const validatePet = useCallback(() => {
        const errors: Record<string, string> = {};
        const f = formConfig.fields;
        if (!petData.name) errors.name = 'Requerido';
        if (!petData.type) errors.type = 'Requerido';
        // Con nacimiento y fallecimiento la edad se calcula sola: deja de ser obligatoria
        // La edad nunca es obligatoria (NEVER_REQUIRED); con ambas fechas se calcula sola
        if (f.nickname.required && !(petData.nickname || '').trim()) errors.nickname = 'Requerido';
        if (f.breed.required && !(petData.breed || '').trim()) errors.breed = 'Requerido';
        if (f.birthDate.required && !petData.birthDate) errors.birthDate = 'Requerido';
        if (f.deathDate.required && !petData.deathDate) errors.deathDate = 'Requerido';
        if (f.healthStatus?.required && !(petData.healthStatus || '').trim()) errors.healthStatus = 'Requerido';

        // Con tramos del crematorio vale el tramo elegido; si no tiene, los rangos fijos previos
        const hasRange = weightTiers.length > 0
            ? weightTiers.some(t => String(t.id) === petData.weightTierId)
            : !!petData.weightRange;
        if (f.weight.required && !hasRange && !petData.weightKg) {
            errors.weightRange = 'Selecciona un rango de peso';
        }
        if (f.weight.visible && petData.weightKg) {
            const wkg = parseFloat(petData.weightKg);
            if (isNaN(wkg) || wkg <= 0 || wkg > 200) {
                errors.weightKg = 'Peso fuera de rango (0-200 kg)';
            }
        }

        // Fechas opcionales y parciales («2015», «2015-03», «2015-03-12»): vacías no se validan;
        // primero que estén bien escritas, después que no sean futuras (hora local).
        if (petData.birthDate && !isValidPartialDate(petData.birthDate)) {
            errors.birthDate = 'Fecha inválida: revisa el año (4 dígitos)';
        } else if (petData.birthDate && isFuturePartialDate(petData.birthDate)) {
            errors.birthDate = 'La fecha de nacimiento no puede ser futura';
        }
        if (petData.deathDate && !isValidPartialDate(petData.deathDate)) {
            errors.deathDate = 'Fecha inválida: revisa el año (4 dígitos)';
        } else if (petData.deathDate && isFuturePartialDate(petData.deathDate)) {
            errors.deathDate = 'La fecha de fallecimiento no puede ser futura';
        } else if (petData.birthDate && petData.deathDate && petData.deathDate.slice(0, 4) < petData.birthDate.slice(0, 4)) {
            errors.deathDate = 'El fallecimiento no puede ser anterior al nacimiento';
        }
        if (petData.birthDate && petData.deathDate && petData.birthDate > petData.deathDate) {
            errors.deathDate = 'No puede ser anterior a la fecha de nacimiento';
        }

        if ((petData.name || '').length > 50) errors.name = 'Máx 50 caracteres';
        if ((petData.breed || '').length > 20) errors.breed = 'Máx 20 caracteres';
        if ((petData.age || '').length > 3) errors.age = 'Máx 3 caracteres';
        if ((petData.nickname || '').length > 30) errors.nickname = 'Máx 30 caracteres';

        setPetErrors(errors);
        Object.keys(errors).forEach((k) => trackFormEvent('field_error', k));
        return Object.keys(errors).length === 0;
    }, [petData, formConfig, weightTiers, trackFormEvent]);

    // 6.1 Fases activas dinámicas
    // Un formulario personalizado puede reordenar las fases y darles otro nombre
    // (los ids no cambian: validación, métricas y resumen siguen igual).
    const phaseOrder = useMemo(() => cleanPhaseOrder(customFormPreset?.phase_order), [customFormPreset]);
    const phaseLabels = customFormPreset?.phase_labels || null;
    const activeSteps = useMemo(() => {
        const steps: { id: PhaseKey | 'resumen'; name: string; phrase: string }[] = phaseOrder
            .filter(id => formConfig.phases[id] !== false)
            .map(id => ({ id, name: phaseName(phaseLabels, id), phrase: phrasePhase(phaseLabels, id) }));
        steps.push({ id: 'resumen', ...PHASE_DEFAULTS.resumen });
        return steps;
    }, [formConfig.phases, phaseOrder, phaseLabels]);

    // Al elegir el plan puede aparecer o desaparecer «Recuerdos»: la familia sigue en el mismo
    // paso aunque cambie su número (ajuste durante el render, antes de pintar).
    const stepIds = tenant ? activeSteps.map(s => s.id).join() : '';
    const [prevStepIds, setPrevStepIds] = useState('');
    if (stepIds !== prevStepIds) {
        setPrevStepIds(stepIds);
        if (prevStepIds && stepIds) {
            const before = prevStepIds.split(',');
            const after = stepIds.split(',');
            const move = (n: number) => {
                const i = after.indexOf(before[n - 1]);
                return i >= 0 ? i + 1 : Math.min(n, after.length);
            };
            setCurrentStep(move(currentStep));
            setMaxVisitedStep(move(maxVisitedStep));
        }
    }

    const currentStepDef = activeSteps[currentStep - 1] || activeSteps[0];
    const currentStepKey = currentStepDef?.id || 'familia';
    const totalSteps = activeSteps.length;

    // 7. Navegación entre pasos dinámicos
    const handleNext = useCallback(() => {
        const currentDef = activeSteps[currentStep - 1];
        if (!currentDef) return;

        if (currentDef.id === 'familia') {
            if (!validateOwner()) return;
        } else if (currentDef.id === 'angel') {
            if (!validatePet()) return;
        } else if (currentDef.id === 'camino') {
            if (addressInCamino && !validateAddress()) return;
        } else if (currentDef.id === 'recuerdos') {
            const mem = formConfig.memories;
            if (mem?.require_photos && images.length === 0) {
                trackFormEvent('field_error', 'photos');
                alert('Por favor sube al menos una fotografía para continuar');
                return;
            }
            if (mem?.require_dedication && !petData.dedication?.trim()) {
                trackFormEvent('field_error', 'dedication');
                alert('Por favor escribe unas palabras de dedicatoria para continuar');
                return;
            }
        }

        if (currentStep < totalSteps) {
            setCurrentStep(prev => prev + 1);
            setMaxVisitedStep(prev => Math.max(prev, currentStep + 1));
        }
    }, [currentStep, totalSteps, activeSteps, validateOwner, validatePet, addressInCamino, validateAddress, formConfig.memories, images, petData.dedication, trackFormEvent]);

    const handleBack = useCallback(() => {
        trackFormEvent('back', activeSteps[currentStep - 1]?.id);
        setCurrentStep(prev => Math.max(1, prev - 1));
    }, [trackFormEvent, activeSteps, currentStep]);

    // Métricas: paso visto, tamaño elegido y fotos subidas (el backend guarda la primera vez)
    useEffect(() => {
        if (!loading && !isSuccess && currentStepKey) trackFormEvent('step_view', currentStepKey);
    }, [currentStepKey, loading, isSuccess, trackFormEvent]);
    const sizeChosen = !!(petData.weightTierId || petData.weightRange || petData.weightKg);
    useEffect(() => { if (sizeChosen) trackFormEvent('size_select'); }, [sizeChosen, trackFormEvent]);
    const hasPhotos = images.length > 0;
    useEffect(() => { if (hasPhotos) trackFormEvent('photo_add'); }, [hasPhotos, trackFormEvent]);

    // Métricas: último campo que tocó en cada fase («se quedó en Ángel → Edad»).
    // Se compara contra el estado ya cargado (el borrador restaurado no cuenta).
    const lastValuesRef = useRef<Record<string, unknown> | null>(null);
    useEffect(() => {
        if (loading || isSuccess || !metricsRef.current.on) return;
        const next: Record<string, unknown> = { ...ownerData, ...petData, photos: images.length };
        const prev = lastValuesRef.current;
        lastValuesRef.current = next;
        if (!prev) return;
        changedFields(prev, next).forEach((f) => trackFormEvent('field_touch', `${currentStepKey}.${f}`));
    }, [ownerData, petData, images.length, loading, isSuccess, currentStepKey, trackFormEvent, tenant]);

    const handleEditFromSummary = useCallback((targetStep: number | string) => {
        if (typeof targetStep === 'string') {
            const idx = activeSteps.findIndex(s => s.id === targetStep);
            if (idx >= 0) {
                setCurrentStep(idx + 1);
            }
        } else {
            setCurrentStep(Math.min(targetStep, totalSteps));
        }
        setMaxVisitedStep(prev => Math.max(prev, totalSteps));
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }, [activeSteps, totalSteps]);

    const goToStep = useCallback((targetStep: number) => {
        if (targetStep < 1 || targetStep > totalSteps) return;
        if (targetStep === currentStep) return;

        // Validaciones previas si se salta hacia adelante
        for (let s = 1; s < targetStep; s++) {
            const stepId = activeSteps[s - 1]?.id;
            if (stepId === 'familia' && !validateOwner()) return;
            if (stepId === 'angel' && !validatePet()) return;
            if (stepId === 'camino' && addressInCamino && !validateAddress()) {
                setCurrentStep(s);  // ahí se ve qué falta
                return;
            }
        }

        setCurrentStep(targetStep);
        setMaxVisitedStep(prev => Math.max(prev, targetStep));
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }, [currentStep, totalSteps, activeSteps, validateOwner, validatePet, addressInCamino, validateAddress]);

    const toggleService = useCallback((id: string, singleSelect: boolean = false) => {
        trackFormEvent('service_select');
        trackFormEvent('field_touch', `${currentStepKey}.services`);
        setSelectedServices(prev => {
            if (singleSelect) {
                // Un solo ítem de su tipo (plan_*, svc_*…): los adicionales de otro tipo se mantienen.
                const kind = id.split('_')[0];
                const others = prev.filter(sid => sid.split('_')[0] !== kind);
                return prev.includes(id) ? others : [...others, id];
            }
            return prev.includes(id) ? prev.filter(sid => sid !== id) : [...prev, id];
        });
    }, [trackFormEvent, currentStepKey]);

    // 7b. Datos de prueba (solo con `demo_tools`): llena todo y lleva al resumen; nunca envía.
    const fillDemo = async () => {
        if (!tenant?.demo_tools || isFillingDemo) return;
        setIsFillingDemo(true);
        demoFilledRef.current = true;
        try {
            const { DEMO_FAMILIES, buildDemoForm, loadDemoPhoto } = await import('@/lib/demoFormData');
            // Cada clic trae otra familia; la primera es al azar
            demoIndexRef.current = demoIndexRef.current < 0
                ? Math.floor(Math.random() * DEMO_FAMILIES.length)
                : (demoIndexRef.current + 1) % DEMO_FAMILIES.length;
            const family = DEMO_FAMILIES[demoIndexRef.current];
            const params = new URLSearchParams(window.location.search);
            const fromTier = !!(params.get('weight_tier') || params.get('weight_tier_id') || params.get('tier'));
            const fromPlan = !!(params.get('plan_id') || params.get('plan'));
            const fixedId = customFormPreset?.associated_service_id;
            const { owner, pet, selected } = buildDemoForm({
                family, tenant, formConfig: baseFormConfig, services, weightTiers,
                keepTierId: fromTier ? petData.weightTierId : undefined,
                keepServiceIds: fixedId ? [fixedId] : fromPlan ? selectedServices : [],
            });
            const photo = baseFormConfig.phases.recuerdos !== false ? await loadDemoPhoto(family) : null;
            setOwnerData({ ...INITIAL_OWNER_DATA, ...owner });
            setPetData({ ...INITIAL_PET_DATA, ...pet });
            setSelectedServices(selected);
            setImages(photo ? [photo] : []);
            setOwnerErrors({});
            setPetErrors({});
            setCurrentStep(totalSteps);
            setMaxVisitedStep(totalSteps);
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } finally {
            setIsFillingDemo(false);
        }
    };

    // 8. Extender Token
    const handleExtend = async () => {
        if (!token || !slug) return;
        setIsExtending(true);
        try {
            const res = await fetch(`${API_BASE_URL}/api/public/extend-token?token=${token}&tenant_slug=${slug}`, {
                method: 'POST'
            });
            if (!res.ok) throw new Error("No se pudo extender el enlace.");

            setIsExpired(false);
            window.location.reload();
        } catch (err: any) {
            alert(err.message || "Error al extender el enlace");
        } finally {
            setIsExtending(false);
        }
    };

    // 9. Envío con compresión de imágenes en el cliente
    const handleSubmit = async () => {
        if (!tenant) return;
        if (isPanelPreview()) {
            alert('Vista previa del panel: el formulario no se envía.');
            return;
        }
        setIsSubmitting(true);
        trackFormEvent('submit_click');

        try {
            // Optimizar imágenes antes del envío
            const compressed = await compressImages(shownImages.slice(0, MAX_MEMORIAL_PHOTOS));

            const formData = new FormData();
            formData.append('tenant_id', String(tenant.id));
            // Los campos que el crematorio oculta no se envían (un borrador
            // antiguo podría traerlos con datos).
            const f = formConfig.fields;
            const owner = {
                ...ownerData,
                fullName: formatTitleCaseName(ownerData.fullName).trim(),
            };
            if (!f.rut.visible) owner.rut = '';
            if (!f.email.visible) owner.email = '';
            else if (owner.email) owner.email = autoFixEmailDomain(owner.email);
            if (!f.contactPreference.visible) owner.contactPreference = '';
            if (!f.comments.visible) owner.comments = '';
            if (!f.pickup.visible) { owner.veterinary = ''; owner.pickupRegion = ''; owner.pickupCommune = ''; }
            if (!f.address.visible) { owner.address = ''; if (!askCity) owner.commune = ''; }
            // Un solo bloque visible: ya no hay «misma dirección» que copiar
            if (planRules.pickup_at_local || planRules.delivery_at_local) owner.pickupSameAsOwner = false;
            const pet = {
                ...petData,
                name: formatTitleCaseName(petData.name).trim(),
            };
            if (planRules.hide_memories) { pet.dedication = ''; pet.photoConsent = undefined; }
            if (!f.nickname.visible) pet.nickname = '';
            if (!f.breed.visible) pet.breed = '';
            if (!f.age.visible) { pet.age = ''; pet.ageUnit = undefined; pet.ageAuto = undefined; }
            if (!f.birthDate.visible) pet.birthDate = '';
            if (!f.deathDate.visible) pet.deathDate = '';
            if (!f.weight.visible) { pet.weightKg = ''; pet.weightRange = ''; pet.weightTierId = ''; }
            if (!f.healthStatus?.visible) pet.healthStatus = '';
            if (weightTiers.length > 0) pet.weightRange = '';
            else pet.weightTierId = '';
            formData.append('owner_data', JSON.stringify(owner));
            formData.append('pet_data', JSON.stringify(pet));
            formData.append('selected_services', JSON.stringify(visibleSelected));
            if (token) formData.append('token', token);
            if (widgetKey) formData.append('widget_key', widgetKey);
            if (customFormParam) formData.append('form_preset_id', customFormParam);

            if (executeRecaptcha) {
                try {
                    const recaptchaToken = await executeRecaptcha('submit_form');
                    formData.append('recaptcha_token', recaptchaToken);
                } catch (e) {
                    console.error('reCAPTCHA error:', e);
                }
            }

            if (partnerId) {
                formData.append('partner_id', partnerId.toString());
            }

            compressed.forEach((file) => {
                formData.append('files', file);
            });

            const response = await fetch(`${API_BASE_URL}/api/public/submit-form`, {
                method: 'POST',
                body: formData,
            });

            if (!response.ok) {
                let errorMsg = 'Error al enviar formulario';
                try {
                    const errData = await response.json();
                    if (Array.isArray(errData.detail)) {
                        errorMsg = errData.detail.map((e: any) => `${e.loc?.join('.') || 'campo'}: ${e.msg}`).join(', ');
                    } else if (typeof errData.detail === 'string') {
                        errorMsg = errData.detail;
                    } else if (errData.message) {
                        errorMsg = errData.message;
                    }
                } catch (e) {
                    const text = await response.text();
                    console.error('Non-JSON error response:', text);
                    errorMsg = `Error del servidor: ${response.status} ${response.statusText}`;
                }
                throw new Error(errorMsg);
            }

            try {
                const data = await response.json();
                setSubmissionCode(data?.code || '');
                setAngelWhatsapp(data?.whatsapp?.url ? data.whatsapp : null);
            } catch {
                // Éxito confirmado por response.ok
            }

            setIsSuccess(true);
            trackFormEvent('submitted');
            if (metricsRef.current.on) {
                resetFormSession(slug, metricsRef.current.form);
                metricsRef.current = { ...metricsRef.current, on: false };
            }
            // El borrador solo se borra al registrar con éxito.
            localStorage.removeItem(storageKey);
            clearDraftImages(storageKey);
            window.scrollTo(0, 0);

        } catch (err: any) {
            console.error(err);
            trackFormEvent('submit_error');
            alert(err.message || 'Hubo un error al enviar el formulario. Por favor intenta nuevamente.');
        } finally {
            setIsSubmitting(false);
        }
    };

    return {
        phaseOrder,
        phaseLabels,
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
        setCurrentStep,
        maxVisitedStep,
        ownerData,
        setOwnerData,
        petData,
        setPetData,
        images: shownImages,
        setImages,
        planRules,
        addressInCamino,
        askCity,
        transport,
        services: pricedServices,
        selectedServices: visibleSelected,
        ownerErrors,
        petErrors,
        handleNext,
        handleBack,
        handleEditFromSummary,
        goToStep,
        toggleService,
        activeSteps,
        currentStepDef,
        currentStepKey,
        totalSteps,
        handleExtend,
        handleSubmit,
        farewellTemplate,
        customFormPreset,
        trackFormEvent,
        fillDemo,
        isFillingDemo,
    };
}
