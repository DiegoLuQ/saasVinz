// Configuración del formulario público (el que se envía a la familia).
// Espejo de backend/app/services/public_form_config.py: el backend entrega la
// configuración ya normalizada; estos valores por defecto solo cubren respuestas
// antiguas o un fallo de carga, y reproducen el formulario previo.

export type FormFieldKey =
    | 'rut' | 'email' | 'contactPreference' | 'pickup' | 'address' | 'comments'
    | 'nickname' | 'breed' | 'weight' | 'age' | 'birthDate' | 'deathDate' | 'healthStatus';

export type PhaseKey = 'familia' | 'angel' | 'camino' | 'recuerdos';

export interface PhaseConfig {
    familia: boolean;
    angel: boolean;
    camino: boolean;
    recuerdos: boolean;
}

export interface MemoriesConfig {
    allow_photos: boolean;
    require_photos: boolean;
    allow_dedication: boolean;
    require_dedication: boolean;
    allow_suggestions: boolean;
}

export interface FormFieldSetting {
    visible: boolean;
    required: boolean;
    /** Nombre propio del campo en un formulario personalizado (vacío = el de siempre). */
    label?: string | null;
}

/** Máximo del nombre propio de un campo (igual que MAX_FIELD_LABEL del backend). */
export const MAX_FIELD_LABEL = 40;

/** Nombre a mostrar de un campo: el propio del formulario o el de siempre. */
export function fieldLabel(setting: FormFieldSetting | undefined, fallback: string): string {
    return setting?.label?.trim() || fallback;
}

/** Video de bienvenida (planes PRO/ULTRA): archivo en R2 o reproductor de Vimeo / Cloudflare Stream. Máx. 30 s. */
export interface FormVideo {
    source: 'upload' | 'vimeo' | 'cloudflare';
    url: string;
    duration: number;
}

export interface WelcomeModalConfig {
    enabled?: boolean;
    title?: string | null;
    message?: string | null;
    button_text?: string | null;
    /** Botón "Ver video" dentro del mensaje. En un formulario personalizado, null = hereda del general. */
    show_video_button?: boolean | null;
    video_button_text?: string | null;
    /** En un formulario personalizado, null = usa el video general. */
    video?: FormVideo | null;
    /** Dónde aparece el botón del video: 'start' = mensaje de bienvenida, 'end' = pantalla final tras enviar. En un formulario personalizado, null = hereda. */
    video_position?: 'start' | 'end' | null;
}

/** Mezcla el mensaje de un formulario personalizado sobre el general: lo vacío hereda. */
export function mergeWelcomeModal(base: WelcomeModalConfig | undefined, override: WelcomeModalConfig | null | undefined): WelcomeModalConfig | undefined {
    if (!override) return base;
    const merged: WelcomeModalConfig = { ...(base || {}) };
    for (const [k, v] of Object.entries(override) as [keyof WelcomeModalConfig, unknown][]) {
        if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) continue;
        (merged as Record<string, unknown>)[k] = v;
    }
    return merged;
}

export const DEFAULT_WELCOME_MODAL_CONFIG: WelcomeModalConfig = {
    enabled: true,
    title: 'Lamentamos tu pérdida',
    message: 'En estos momentos difíciles, en {empresa} queremos acompañarte y brindarte todo nuestro apoyo. Estamos aquí para ayudarte a honrar la memoria de tu ser querido.',
    button_text: 'Continuar',
    show_video_button: false,
    video_button_text: 'Ver video',
    video: null,
    video_position: 'start',
};

export interface CustomFormPreset {
    id: string;
    name: string;
    description?: string;
    phases?: Partial<PhaseConfig>;
    include_health_status?: boolean;
    delivery_notice?: string | null;
    /** «Ten en cuenta» propio del formulario (vacío = el general). */
    family_notice?: string | null;
    fields?: Partial<Record<FormFieldKey, FormFieldSetting>>;
    welcome_modal?: WelcomeModalConfig | null;
    associated_service_id?: string | null;
    /** Tabla de precios (rangos de peso) de este formulario; null = la del formulario principal. */
    price_list_id?: number | null;
    /** Orden de las fases (ids fijos); null = clásico. «Resumen» siempre al final. */
    phase_order?: PhaseKey[] | null;
    /** Nombre y frase propios de cada fase; vacío = los de siempre. */
    phase_labels?: PhaseLabels | null;
    created_at?: string;
}

// ===== Orden y nombre de las fases =====
// Espejo de clean_phase_order / clean_phase_labels (backend/app/services/public_form_config.py).

export type PhaseLabels = Partial<Record<PhaseKey, { name?: string; phrase?: string }>>;

export const PHASE_KEYS: PhaseKey[] = ['familia', 'angel', 'camino', 'recuerdos'];
export const MAX_PHASE_NAME = 24;
export const MAX_PHASE_PHRASE = 120;

/** Nombre y frase de siempre de cada fase (el formulario clásico). */
export const PHASE_DEFAULTS: Record<PhaseKey | 'resumen', { name: string; phrase: string }> = {
    familia: { name: 'Familia', phrase: 'Necesitamos conocerte para poder acompañarte de la mejor forma.' },
    angel: { name: 'Ángel', phrase: 'Cuéntanos sobre tu compañero de vida.' },
    camino: { name: 'Camino', phrase: 'Elige cómo quieres honrar su memoria.' },
    recuerdos: { name: 'Recuerdos', phrase: 'Un último recuerdo para guardar para siempre.' },
    resumen: { name: 'Resumen', phrase: 'Confirma que todo esté correcto antes de enviar.' },
};

/** Orden válido: todas las fases una vez y «Camino» después de «Ángel» (el tamaño define los precios). */
export function cleanPhaseOrder(raw?: readonly string[] | null): PhaseKey[] {
    const order: PhaseKey[] = [];
    for (const k of raw || []) {
        if ((PHASE_KEYS as string[]).includes(k) && !order.includes(k as PhaseKey)) order.push(k as PhaseKey);
    }
    PHASE_KEYS.forEach(k => { if (!order.includes(k)) order.push(k); });
    if (order.indexOf('camino') < order.indexOf('angel')) {
        order.splice(order.indexOf('camino'), 1);
        order.splice(order.indexOf('angel') + 1, 0, 'camino');
    }
    return order;
}

/** Nombre / frase visibles de una fase en un formulario. */
export function phaseName(labels: PhaseLabels | null | undefined, key: PhaseKey | 'resumen'): string {
    return (key !== 'resumen' && labels?.[key]?.name?.trim()) || PHASE_DEFAULTS[key].name;
}
export function phrasePhase(labels: PhaseLabels | null | undefined, key: PhaseKey | 'resumen'): string {
    return (key !== 'resumen' && labels?.[key]?.phrase?.trim()) || PHASE_DEFAULTS[key].phrase;
}

/**
 * Plantilla «Formulario Huella»: primero la mascota, luego el homenaje, después el plan
 * y al final los datos de contacto (cuando ya hay vínculo, se completan sin dudar).
 * Los campos ocultos conservan su fase (la de siempre) por si se activan.
 */
/** Plantilla de formulario de Vinzer (backend/app/services/form_templates.py). */
export interface FormTemplate extends Omit<CustomFormPreset, 'created_at'> {
    active?: boolean;
}

export const HUELLA_TEMPLATE: FormTemplate = {
    id: 'huella',
    active: true,
    name: 'Formulario Huella',
    description: 'Cuéntanos de tu compañero, honra su memoria y elige cómo despedirlo. Al final te pedimos tus datos para coordinar el retiro.',
    phases: { familia: true, angel: true, camino: true, recuerdos: true },
    phase_order: ['angel', 'recuerdos', 'camino', 'familia'],
    phase_labels: {
        angel: { name: 'Tu compañero', phrase: 'Empecemos por quien más importa: cuéntanos de tu compañero de vida.' },
        recuerdos: { name: 'Su recuerdo', phrase: 'Una foto y unas palabras para honrar su memoria.' },
        camino: { name: 'Su despedida', phrase: 'Elige cómo quieres despedirlo.' },
        familia: { name: 'Tus datos', phrase: 'Por último, tus datos para coordinar el retiro y acompañarte.' },
    },
    include_health_status: false,
    fields: {
        // Ángel
        nickname: { visible: false, required: false },
        breed: { visible: false, required: false },
        weight: { visible: true, required: true },
        age: { visible: true, required: false },
        birthDate: { visible: false, required: false },
        deathDate: { visible: true, required: false },
        healthStatus: { visible: false, required: false },
        // Familia
        email: { visible: true, required: true },
        rut: { visible: true, required: false },
        contactPreference: { visible: true, required: false },
        pickup: { visible: true, required: true },
        address: { visible: true, required: false },
        comments: { visible: true, required: false },
    },
    welcome_modal: null,
    associated_service_id: null,
    price_list_id: null,
};

export interface PublicFormConfig {
    phases: PhaseConfig;
    fields: Record<FormFieldKey, FormFieldSetting>;
    show_weight_prices: boolean;
    /** Muestra el precio de planes/servicios y el total estimado en el resumen */
    show_service_prices: boolean;
    /** Catálogo de planes: muestra el botón «Solicitar este plan» (lleva al formulario) */
    show_plan_request_button: boolean;
    /** Precio por peso: 'surcharge' = recargo del tramo que se suma; 'table' = cada plan
     *  tiene su precio por tramo (srv_plans.weight_prices) y no hay recargo */
    weight_pricing_mode: WeightPricingMode;
    memories: MemoriesConfig;
    delivery_notice?: string | null;
    /** «Ten en cuenta»: horarios, entrega de cenizas… (varias líneas; resumen, pantalla final y correo). */
    family_notice?: string | null;
    welcome_modal?: WelcomeModalConfig;
    custom_forms?: CustomFormPreset[];
}

export type WeightPricingMode = 'surcharge' | 'table';

/** Precio por tramo de un plan {"<id tramo>": precio} (modo 'table'). */
export type PlanWeightPrices = Record<string, number>;

/** Precio del plan para un tramo: el de su tabla si la celda tiene valor; si no, el base. */
export function planPriceForTier(basePrice: number, weightPrices: PlanWeightPrices | null | undefined, tierId: string | number | null | undefined): number {
    if (tierId == null || tierId === '' || !weightPrices) return basePrice;
    const value = weightPrices[String(tierId)];
    return value != null ? Number(value) : basePrice;
}

/**
 * ¿El plan acepta esta mascota? Peso mínimo / máximo del plan (ej. «Minigarritas» hasta 1 kg).
 * Con kg: kg <= máximo. Con un tramo: se muestra si el tramo empieza bajo el máximo
 * («0 – 1» sí, «1 – 4» no) y termina sobre el mínimo (mínimo 1: «0 – 1» no, «1 – 4» sí).
 * Tramo abierto o sin tramo = sin tope. Mismo criterio que plan_fits_weight del backend.
 */
export function planFitsWeight(
    plan: { min_weight?: number | null; max_weight?: number | null },
    tier?: { min_weight: number; max_weight: number | null } | null,
    kg?: number | null,
): boolean {
    const { min_weight: min, max_weight: max } = plan;
    if (kg != null && kg > 0) return (!max || kg <= max) && (!min || kg >= min);
    if (!tier) return true;
    if (max && tier.min_weight > 0 && tier.min_weight >= max) return false;
    return !(min && tier.max_weight != null && tier.max_weight <= min);
}

/** Tramo de peso "hasta X kg" del crematorio (max_weight null = abierto). */
export interface WeightTier {
    id: number;
    label: string | null;
    min_weight: number;
    max_weight: number | null;
    range_text: string;
    price?: number;
    /** Tarjeta del tamaño en el catálogo: ícono (imagen) y ejemplos («Gatos, Chihuahuas») */
    icon_url?: string | null;
    examples?: string | null;
}

export const DEFAULT_PHASES: PhaseConfig = {
    familia: true,
    angel: true,
    camino: true,
    recuerdos: true,
};

export const DEFAULT_MEMORIES_CONFIG: MemoriesConfig = {
    allow_photos: true,
    require_photos: false,
    allow_dedication: true,
    require_dedication: false,
    allow_suggestions: true,
};

export const DEFAULT_FORM_CONFIG: PublicFormConfig = {
    phases: DEFAULT_PHASES,
    fields: {
        rut: { visible: false, required: false },
        email: { visible: false, required: false },
        contactPreference: { visible: true, required: false },
        pickup: { visible: true, required: true },
        address: { visible: true, required: true },
        comments: { visible: true, required: false },
        nickname: { visible: false, required: false },
        breed: { visible: false, required: false },
        weight: { visible: true, required: true },
        age: { visible: true, required: false },
        birthDate: { visible: false, required: false },
        deathDate: { visible: false, required: false },
        healthStatus: { visible: false, required: false },
    },
    show_weight_prices: false,
    show_service_prices: false,
    show_plan_request_button: true,
    weight_pricing_mode: 'surcharge',
    memories: DEFAULT_MEMORIES_CONFIG,
    delivery_notice: null,
    family_notice: null,
    welcome_modal: DEFAULT_WELCOME_MODAL_CONFIG,
    custom_forms: [],
};

export function resolveFormConfig(raw?: Partial<PublicFormConfig> | null): PublicFormConfig {
    return {
        phases: { ...DEFAULT_PHASES, ...(raw?.phases || {}) },
        fields: { ...DEFAULT_FORM_CONFIG.fields, ...(raw?.fields || {}) },
        show_weight_prices: !!raw?.show_weight_prices,
        show_service_prices: !!raw?.show_service_prices,
        show_plan_request_button: raw?.show_plan_request_button !== false,
        weight_pricing_mode: raw?.weight_pricing_mode === 'table' ? 'table' : 'surcharge',
        memories:{ ...DEFAULT_MEMORIES_CONFIG, ...(raw?.memories || {}) },
        delivery_notice: raw?.delivery_notice || null,
        family_notice: raw?.family_notice || null,
        welcome_modal: {
            ...DEFAULT_WELCOME_MODAL_CONFIG,
            ...(raw?.welcome_modal || {}),
        },
        custom_forms: raw?.custom_forms || [],
    };
}

/** Sufijo de etiqueta: " *" si es obligatorio, " (Opcional)" si no. */
/** Campos que nunca son obligatorios (la edad: con fechas se calcula sola). */
export const NEVER_REQUIRED: ReadonlySet<string> = new Set(['age']);

export function fieldSuffix(setting: FormFieldSetting): string {
    return setting.required ? ' *' : ' (Opcional)';
}

/** Nombre visible de un tramo: "Pequeño · Hasta 4 kg" o solo el rango. */
export function tierDisplay(tier: Pick<WeightTier, 'label' | 'range_text'>): string {
    return tier.label ? `${tier.label} · ${tier.range_text}` : tier.range_text;
}

/** Tramo que cubre un peso exacto: el primero (por máximo ascendente) cuyo
 *  máximo lo cubre; bajo el mínimo del primero no hay tramo. Misma regla que
 *  weight_surcharge del backend. */
export function tierForWeight(tiers: WeightTier[], weight: number): WeightTier | null {
    if (!weight || weight <= 0 || tiers.length === 0) return null;
    const sorted = [...tiers].sort((a, b) => (a.max_weight ?? Infinity) - (b.max_weight ?? Infinity));
    if (weight < (sorted[0].min_weight ?? 0)) return null;
    return sorted.find(t => t.max_weight == null || weight <= t.max_weight) ?? null;
}

export const formatCLP = (value: number) =>
    new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(value);

/** Largo máximo del «Ten en cuenta» (igual que MAX_FAMILY_NOTICE del backend). */
export const MAX_FAMILY_NOTICE = 800;
