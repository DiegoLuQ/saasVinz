/**
 * Estudio de mercado (SuperAdmin): crematorios de Chile que podrían usar Vinzer.
 * API /api/internal/creator/market (backend app/services/market_study.py).
 */

export const MARKET_API = '/api/internal/creator/market';

export type MarketStatus = 'nuevo' | 'investigando' | 'contactado' | 'demo' | 'cliente' | 'descartado';
export type ActivityChannel = 'instagram' | 'facebook' | 'tiktok' | 'website';
export type ActivityState = 'active' | 'slow' | 'inactive' | 'unknown';
export type ObservationKind = 'note' | 'activity' | 'reviews' | 'contact' | 'status';

export interface ScoreItem { key: string; label: string; points: number; max: number }
export interface MarketScore {
    score: number;
    label: string;
    tone: 'good' | 'mid' | 'bad';
    breakdown: ScoreItem[];
    unknown: string[];
}

export interface ChannelActivity {
    channel: ActivityChannel;
    label: string;
    state: ActivityState;
    last_activity_on: string | null;
    days_since: number | null;
    checks?: number;
    previous_activity_on?: string | null;
    gap_days?: number | null;
    avg_gap_days?: number | null;
    last_checked_on?: string | null;
    unchanged_since?: string | null;
}

export interface CrematoryFields {
    name: string;
    region: string | null;
    commune: string | null;
    address: string | null;
    phone: string | null;
    whatsapp: string | null;
    email: string | null;
    website: string | null;
    instagram: string | null;
    facebook: string | null;
    tiktok: string | null;
    google_maps_url: string | null;
    founded_year: number | null;
    estimated_monthly: number | null;
    has_online_form: boolean | null;
    has_tracking: boolean | null;
    has_certificate: boolean | null;
    has_price_catalog: boolean | null;
    other_system: string | null;
    status: MarketStatus;
    responsible: string | null;
    next_action: string | null;
    next_action_on: string | null;
    notes: string | null;
}

export interface CrematoryRow extends CrematoryFields {
    id: number;
    google_rating: number | null;
    google_reviews: number | null;
    google_measured_on: string | null;
    linked_tenant_id: number | null;
    created_at: string;
    updated_at: string;
    score: MarketScore;
    activity: ChannelActivity[];
    observations_count: number;
    images_count: number;
    has_improvements: boolean;
    /** Peso en R2: imágenes + documento de mejoras (bytes). */
    images_bytes: number;
    improvements_bytes: number;
    storage_bytes: number;
    last_observed_on: string | null;
}

export interface Observation {
    id: number;
    kind: ObservationKind;
    channel: string | null;
    observed_on: string;
    last_activity_on: string | null;
    rating: number | null;
    reviews: number | null;
    text: string | null;
    summary: string | null;
    author_name: string | null;
    created_at: string;
}

export interface MarketImage {
    id: number;
    url: string;
    width: number | null;
    height: number | null;
    file_size: number | null;
    kind: string;
    source: string;
    source_url: string | null;
    caption: string | null;
    taken_on: string | null;
    created_at: string;
}

export interface ImprovementsMeta {
    url: string;
    filename: string | null;
    size: number | null;
    updated_at: string | null;
    updated_by: string | null;
}

export interface Improvements extends Partial<ImprovementsMeta> {
    text: string;
}

export interface CrematoryFull extends Omit<CrematoryRow, 'observations_count' | 'last_observed_on' | 'images_count' | 'has_improvements' | 'images_bytes' | 'improvements_bytes' | 'storage_bytes'> {
    observations: Observation[];
    images: MarketImage[];
    improvements: ImprovementsMeta | null;
}

export interface MarketMeta {
    regions: string[];
    statuses: { key: MarketStatus; label: string }[];
    activity_channels: { key: ActivityChannel; label: string }[];
    contact_channels: { key: string; label: string }[];
    responsibles: string[];
    by_status: Record<string, number>;
    by_region: Record<string, number>;
    thresholds: { active_days: number; slow_days: number };
    image_kinds: { key: string; label: string }[];
    image_sources: { key: string; label: string }[];
    images_max: number;
}

export const STATUS_META: Record<MarketStatus, { label: string; cls: string }> = {
    nuevo: { label: 'Nuevo', cls: 'bg-sky-500/15 text-sky-300' },
    investigando: { label: 'Investigando', cls: 'bg-indigo-500/15 text-indigo-300' },
    contactado: { label: 'Contactado', cls: 'bg-violet-500/15 text-violet-300' },
    demo: { label: 'Demo', cls: 'bg-amber-500/15 text-amber-300' },
    cliente: { label: 'Cliente', cls: 'bg-emerald-500/15 text-emerald-300' },
    descartado: { label: 'Descartado', cls: 'bg-white/10 text-white/50' },
};

export const ACTIVITY_META: Record<ActivityState, { label: string; dot: string; text: string }> = {
    active: { label: 'Activo', dot: 'bg-emerald-400', text: 'text-emerald-300' },
    slow: { label: 'Poco activo', dot: 'bg-amber-400', text: 'text-amber-300' },
    inactive: { label: 'Inactivo', dot: 'bg-red-400', text: 'text-red-300' },
    unknown: { label: 'Sin revisar', dot: 'bg-white/20', text: 'text-white/40' },
};

export const SCORE_TONE: Record<MarketScore['tone'], string> = {
    good: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    mid: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    bad: 'bg-white/5 text-white/50 border-white/10',
};

export const KIND_LABELS: Record<ObservationKind, string> = {
    note: 'Nota',
    activity: 'Revisión de actividad',
    reviews: 'Reseñas de Google',
    contact: 'Contacto',
    status: 'Estado',
};

export const EMPTY_CREMATORY: CrematoryFields = {
    name: '', region: null, commune: null, address: null, phone: null, whatsapp: null, email: null,
    website: null, instagram: null, facebook: null, tiktok: null, google_maps_url: null,
    founded_year: null, estimated_monthly: null, has_online_form: null, has_tracking: null,
    has_certificate: null, has_price_catalog: null, other_system: null, status: 'nuevo',
    responsible: null, next_action: null, next_action_on: null, notes: null,
};

export const FIELD_KEYS = Object.keys(EMPTY_CREMATORY) as (keyof CrematoryFields)[];

export function pickFields(c: CrematoryFields): CrematoryFields {
    const out = { ...EMPTY_CREMATORY };
    for (const k of FIELD_KEYS) (out as Record<string, unknown>)[k] = (c as unknown as Record<string, unknown>)[k];
    return out;
}

/** 'YYYY-MM-DD' -> 'DD-MM-YYYY' sin pasar por Date (evita desfases de zona horaria). */
export function fmtDate(iso: string | null | undefined): string {
    if (!iso) return '—';
    const [y, m, d] = iso.slice(0, 10).split('-');
    return `${d}-${m}-${y}`;
}

export function todayIso(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** URL navegable a partir de lo que se escribió (instagram.com/x, @x, www.x.cl). */
export function linkFor(kind: 'web' | 'instagram' | 'facebook' | 'tiktok', value: string | null): string | null {
    const v = (value ?? '').trim();
    if (!v) return null;
    if (/^https?:\/\//i.test(v)) return v;
    if (v.startsWith('@')) {
        const u = v.slice(1);
        if (kind === 'instagram') return `https://instagram.com/${u}`;
        if (kind === 'tiktok') return `https://www.tiktok.com/@${u}`;
        if (kind === 'facebook') return `https://facebook.com/${u}`;
    }
    return `https://${v}`;
}

export function daysText(n: number | null | undefined): string {
    if (n === null || n === undefined) return '—';
    return n === 0 ? 'hoy' : n === 1 ? 'hace 1 día' : `hace ${n} días`;
}

export function fmtBytes(n: number | null | undefined): string {
    if (!n) return '—';
    if (n < 1024) return `${n} B`;
    return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}
