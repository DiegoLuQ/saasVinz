/** API de los videos de homenaje (backend: services/tribute_videos.py). */
import { apiRequest as tenantRequest } from '@/lib/tenant/api';
import { apiRequest as adminRequest } from '@/lib/admin/api';
import type { CollagePhotosResult } from '@/lib/tenant/imageTemplates';

export type VideoKind = 'photos' | 'layouts';

/** Precio por tramos: `base` cubre hasta `included` fotos (o collages) y cada bloque de
 *  `step` extra (o fracción) suma `step_cost`. Mismo cálculo que `price()` del backend,
 *  que es quien cobra. */
export interface PriceRule { base: number; included: number; step: number; step_cost: number }
export interface VideoCosts { photos: PriceRule; layouts: PriceRule }
export interface VideoPrice { units: number; included: number; extra: number; blocks: number; base: number; extra_cost: number; total: number }

export function videoPrice(rule: PriceRule, units: number): VideoPrice {
    const extra = Math.max(0, units - rule.included);
    const blocks = extra ? Math.ceil(extra / rule.step) : 0;
    return { units, included: Math.min(units, rule.included), extra, blocks, base: rule.base,
        extra_cost: blocks * rule.step_cost, total: rule.base + blocks * rule.step_cost };
}

export const UNIT_WORDS: Record<VideoKind, [string, string]> = { photos: ['foto', 'fotos'], layouts: ['collage', 'collages'] };
export const unitText = (kind: VideoKind, n: number) => `${n} ${UNIT_WORDS[kind][n === 1 ? 0 : 1]}`;

export interface VideoRequest {
    kind: VideoKind;
    template_id?: number | null;
    pet_ids: number[];
    label?: string;
}

export interface VideoCharge {
    id: number;
    kind: VideoKind;
    kind_label: string;
    photos_count: number;
    label: string | null;
    credits: number;
    charged: number;
    reused: boolean;
    by_creator: boolean;
    available: number | null;
    expires_at: string;
    created_at: string;
}

export interface VideoHistoryItem extends Omit<VideoCharge, 'charged' | 'reused' | 'available'> {
    downloads: number;
}

export interface VideoQuote { cost: number; list_cost: number; reused: boolean; available: number | null; enough: boolean }

export interface VideoConfig {
    costs: VideoCosts;
    max_photos: number;
    tenant: { name: string; logo_url: string | null };
    credits: { available: number; monthly_remaining: number; extra_remaining: number };
}

export interface Melody { id: number; name: string; url: string; duration: number | null }

export type PhotosParams = { month?: string; last?: number; offset?: number; unused?: boolean };

function qs(p: PhotosParams) {
    const s = new URLSearchParams();
    if (p.month) s.set('month', p.month);
    if (p.last) s.set('last', String(p.last));
    if (p.offset) s.set('offset', String(p.offset));
    if (p.unused) s.set('unused', 'true');
    return s.toString();
}

/** Lo que la pantalla de videos necesita, igual para el crematorio y para el SuperAdmin. */
export interface VideoApi {
    /** false = SuperAdmin: sin cobro. */
    paid: boolean;
    photos: (p: PhotosParams) => Promise<CollagePhotosResult>;
    quote?: (r: VideoRequest) => Promise<VideoQuote>;
    charge: (r: VideoRequest) => Promise<VideoCharge>;
    history: () => Promise<{ items: VideoHistoryItem[] }>;
    /** Melodías de la Biblioteca (las mismas de los memoriales). */
    melodies: () => Promise<Melody[]>;
}

const T = '/api/internal/videos';
export const getVideoConfig = (): Promise<VideoConfig> => tenantRequest(`${T}/config`);

export const tenantVideoApi: VideoApi = {
    paid: true,
    photos: (p) => tenantRequest(`${T}/photos?${qs(p)}`),
    quote: (r) => tenantRequest(`${T}/quote`, { method: 'POST', body: r }),
    charge: (r) => tenantRequest(`${T}/charge`, { method: 'POST', body: r }),
    history: () => tenantRequest(`${T}/history`),
    melodies: () => tenantRequest('/api/internal/memorials/melodies'),
};

const A = '/api/internal/creator/videos';

export interface AdminVideoTenant { id: number; name: string; slug: string; logo_url: string | null }
export interface AdminTenantConfig {
    tenant: { id: number; name: string; logo_url: string | null };
    bindings: Record<string, string>;
    max_photos: number;
}
export interface VideoReport {
    series: { month: string; photos: number; layouts: number; free: number; credits: number }[];
    tenants: { tenant_id: number; name: string; videos: number; credits: number }[];
    totals: { videos: number; credits: number };
}

export const getVideoCostSettings = (): Promise<VideoCosts> => adminRequest(`${A}/settings`);
export const saveVideoCostSettings = (v: VideoCosts): Promise<VideoCosts> =>
    adminRequest(`${A}/settings`, { method: 'PUT', body: v });
export const getVideoReport = (months = 6): Promise<VideoReport> => adminRequest(`${A}/report?months=${months}`);
export const listVideoTenants = (): Promise<{ items: AdminVideoTenant[] }> => adminRequest(`${A}/tenants`);
export const getAdminTenantConfig = (id: number): Promise<AdminTenantConfig> => adminRequest(`${A}/tenants/${id}/config`);

export const adminVideoApi = (tenantId: number): VideoApi => ({
    paid: false,
    photos: (p) => adminRequest(`${A}/tenants/${tenantId}/photos?${qs(p)}`),
    charge: (r) => adminRequest(`${A}/tenants/${tenantId}/charge`, { method: 'POST', body: r }),
    history: () => adminRequest(`${A}/tenants/${tenantId}/history`),
    melodies: () => adminRequest('/api/internal/memorials/melodies'),
});
