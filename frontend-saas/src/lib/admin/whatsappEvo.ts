/** WhatsApp automático (EvoAPI) — tipos del panel SuperAdmin (/api/internal/creator/whatsapp). */

export type EvoMode = 'shared_pro' | 'dedicated_ultra';

export interface EvoTenant {
    id: number;
    name: string;
    slug: string;
    plan: string | null;
    plan_name: string | null;
    plan_allows: boolean;
    suggested_mode: EvoMode;
    external_ref: string;
    active_mode: EvoMode | null;
    account_code: string | null;
    mode: EvoMode | null;
    status: 'active' | 'suspended' | 'cancelled' | string;
    fallback_to_shared: boolean;
    channel_name: string | null;
    tenant_phone: string | null;
    /** false = el teléfono del perfil cambió y aún no llega a EvoAPI */
    tenant_phone_synced?: boolean;
    channel: { status: string | null; phone: string | null; checked_at: string | null };
    synced_at: string | null;
    assistant_name?: string;
    /** Último envío del Flujo Operativo a EvoAPI (PUT /v1/accounts/{code}/workflow) */
    workflow?: { synced_at: string | null; stages: number | null; error: string | null; attempted_at: string | null };
    configured?: boolean;
    /** Número que envía y al que escribe la familia (GET /v1/channels/active) */
    sender?: { phone: string | null; channel: string | null; channel_name?: string | null; status: string | null } | null;
    /** WhatsApp conectados en EvoAPI */
    active_numbers?: { phone: string; channel_name: string | null; active_shared: boolean }[];
}

export interface EvoOverview {
    configured: boolean;
    admin_configured: boolean;
    webhook_secret_configured: boolean;
    environment: 'production' | 'test';
    test_allowed_to: string[];
    base_url: string | null;
    webhook_url: string;
    health: { status?: string; active_shared_channel?: string; channels?: { name: string; state?: string; phone?: string }[] } | null;
    health_error: string | null;
    shared_channel: { status?: string; channel?: string; reason?: string; checked_at?: string } | null;
    recovered_at: string | null;
    shared_instances: string[];
    tenants: EvoTenant[];
}

export const MODE_LABEL: Record<EvoMode, string> = {
    shared_pro: 'Número compartido de Vinzer (PRO)',
    dedicated_ultra: 'Chip propio (ULTRA)',
};

export const CHANNEL_STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
    connected: { label: 'Conectado', tone: 'ok' },
    open: { label: 'Conectado', tone: 'ok' },
    connecting: { label: 'Esperando QR', tone: 'warn' },
    qr: { label: 'Esperando QR', tone: 'warn' },
    switched: { label: 'En respaldo', tone: 'warn' },
    disconnected: { label: 'Desconectado', tone: 'bad' },
    close: { label: 'Desconectado', tone: 'bad' },
    banned: { label: 'Bloqueado por WhatsApp', tone: 'bad' },
};

export const TONE_CLASS = {
    ok: 'text-emerald-400 bg-emerald-500/10',
    warn: 'text-amber-300 bg-amber-500/10',
    bad: 'text-rose-400 bg-rose-500/10',
};

export function channelBadge(status: string | null | undefined) {
    if (!status) return { label: 'Sin datos', cls: 'text-white/40 bg-white/5' };
    const s = CHANNEL_STATUS[status] || { label: status, tone: 'warn' as const };
    return { label: s.label, cls: TONE_CLASS[s.tone] };
}

/** 569XXXXXXXX → +56 9 XXXX XXXX */
export function formatPhone(phone: string | null | undefined): string {
    const d = (phone || '').replace(/\D/g, '');
    return d.length === 11 && d.startsWith('569') ? `+56 9 ${d.slice(3, 7)} ${d.slice(7)}` : (phone || '');
}
