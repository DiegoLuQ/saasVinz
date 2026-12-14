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
    /** Ofrecer Moon (QR / botón) en el formulario y correos de este crematorio; false = apagado */
    offer_moon?: boolean;
    /** Guía «Moon (familias)»: última vez que se ofreció Moon y activaciones (solo en la ficha) */
    moon_activity?: { last_offered_at: string | null; last_activated_at: string | null; activations: number };
    assistant_name?: string;
    /** Último envío del Flujo Operativo a EvoAPI (PUT /v1/accounts/{code}/workflow) */
    workflow?: { synced_at: string | null; stages: number | null; error: string | null; attempted_at: string | null };
    /** Alerta al grupo del equipo al llegar un formulario (solo ULTRA) */
    group_alerts?: EvoGroupAlerts;
    configured?: boolean;
    /** Número que envía y al que escribe la familia (GET /v1/channels/active) */
    sender?: { phone: string | null; channel: string | null; channel_name?: string | null; status: string | null } | null;
    /** WhatsApp conectados en EvoAPI */
    active_numbers?: { phone: string; channel_name: string | null; active_shared: boolean }[];
}

/** Por qué no sale un evento (null = sale). Backend: whatsapp_group_alerts.blocked_reason */
export type GroupBlock = 'not_configured' | 'not_in_plan' | 'needs_account' | 'no_group' | 'event_soon'
    | 'event_off' | 'disabled' | 'event_disabled' | 'test_mode';

/** accepted = EvoAPI lo recibió; sent/delivered/read/failed llegan por webhook */
export type GroupDelivery = 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';

export interface GroupAlertLast {
    at: string; event: string; test: boolean; ref: number | null; ok: boolean;
    error: string | null; message_id: string | null; group_jid: string | null; attempts: number | null;
    group?: string | null; alert_key?: string | null; delivery?: GroupDelivery;
}

export const GROUP_DELIVERY_LABEL: Record<GroupDelivery, string> = {
    accepted: 'Aceptado por EvoAPI',
    sent: 'Publicado en el grupo',
    delivered: 'Entregado ✓✓',
    read: 'Leído ✓✓',
    failed: 'Falló',
};

/** Conexión de un evento con su grupo. Backend: whatsapp_group_alerts.route_health */
export interface GroupHealth {
    state: 'none' | 'ok' | 'warn' | 'bad' | 'unknown';
    reason: string | null;
    error?: string | null;
    group_name?: string | null;
    /** own = del crematorio · global = compartido (solo para el dueño del SaaS) */
    scope?: GroupScope | null;
}

export type GroupScope = 'own' | 'global';

export const GROUP_HEALTH_LABEL: Record<string, string> = {
    no_group: 'Sin grupo',
    not_configured: 'EvoAPI no está configurado',
    not_in_plan: 'El plan no lo incluye',
    needs_account: 'Necesita la cuenta de WhatsApp automático activa',
    chip_disconnected: 'Chip desconectado: no saldrá',
    evoapi_unreachable: 'Sin verificar: EvoAPI no respondió',
    group_missing: 'No aparece en EvoAPI: pulsa «Probar» para confirmar que existe',
    group_not_assigned: 'Ese grupo está asignado a otro crematorio en EvoAPI',
    not_admin_announce: 'Grupo «solo anuncios» y el chip no es admin: no podrá publicar',
    send_rejected: 'EvoAPI rechazó el último envío',
};

export interface GroupPreview {
    event: string; name: string; status: 'active' | 'soon';
    source: 'latest' | 'sample';
    ref: { id: number; code: string | null; at: string | null } | null;
    method: string; endpoint: string; idempotency_key: string; headers: string[];
    payload: Record<string, unknown>;
    blocked: GroupBlock | null; can_test: boolean;
}

/** Backend: app/services/whatsapp_group_alerts.py `status()` */
export interface EvoGroupAlerts {
    enabled: boolean;
    /** Grupo destino (group_code de EvoAPI) por evento; null = no se envía */
    routes: Record<string, string | null>;
    plan_allows: boolean;
    /** Bloqueo de la cuenta (plan, chip…), sin mirar eventos */
    blocked: GroupBlock | null;
    /** Último envío por evento */
    last: Record<string, GroupAlertLast>;
    /** Últimos envíos, el más reciente primero */
    history: GroupAlertLast[];
    /** Ruta rota por un rechazo de EvoAPI (chip fuera del grupo…) */
    broken: Record<string, { group: string; error: string; at: string }>;
    catalog: {
        key: string; name: string; status: 'active' | 'soon'; global_enabled: boolean;
        group_code: string | null; blocked: GroupBlock | null; can_test: boolean;
        /** pull = lo publica EvoAPI en sus horarios tras consultar a Vinzer (sin «Probar») */
        mode?: 'push' | 'pull';
        broken: { group: string; error: string; at: string } | null;
    }[];
}

/** Backend: GET /api/internal/creator/whatsapp/tenants/{slug}/groups (EvoAPI /v1/accounts/{code}/groups) */
export interface EvoGroup {
    group_code: string;
    name: string;
    jid: string | null;
    invite_url: string | null;
    announce_only: boolean;
    participants: number | null;
    /** El chip es administrador del grupo */
    is_admin: boolean | null;
    /** Grupo creado y administrado por EvoAPI: publica su bot admin (PRO y ULTRA) */
    is_managed_broadcast?: boolean;
    /** own = de este crematorio · global = compartido sin dueño (GET /v1/broadcast/groups) */
    scope?: GroupScope;
    assigned?: { account_code: string | null; external_ref: string | null; tenant_name: string | null } | null;
}

export const GROUP_BLOCK_LABEL: Record<GroupBlock, string> = {
    not_configured: 'EvoAPI no está configurado',
    not_in_plan: 'El plan no incluye la alerta al grupo',
    needs_account: 'Necesita la cuenta de WhatsApp automático activa',
    no_group: 'Sin grupo: no se envía',
    event_soon: 'Próximamente: Vinzer aún no lo envía',
    event_off: 'Apagado en toda la plataforma',
    disabled: 'Alertas desactivadas en este crematorio',
    event_disabled: 'No marcado para este crematorio',
    test_mode: 'Modo de envío «Prueba»: solo funciona «Probar» (se puede cambiar en Configuración → Alertas PUSH)',
};

/** Backend: GET /api/internal/creator/whatsapp/push-events */
export interface PushEventsCatalog {
    endpoint: string;
    method: string;
    send_mode: string;
    headers: string[];
    /** En «Modo de envío: Prueba» las alertas a grupos igual salen */
    send_in_test_mode: boolean;
    delivery_mode: 'live' | 'test';
    events: {
        key: string; name: string; description: string; trigger: string; idempotency: string;
        status: 'active' | 'soon'; enabled: boolean; example: Record<string, unknown>;
        /** pull = EvoAPI consulta `endpoint` (GET firmado) y publica; example = la respuesta */
        mode?: 'push' | 'pull'; endpoint?: string;
    }[];
}

export interface EvoOverview {
    configured: boolean;
    /** Interruptor «Conexión con EvoAPI» (false = desactivada a propósito) */
    enabled?: boolean;
    admin_configured: boolean;
    webhook_secret_configured: boolean;
    environment: 'production' | 'test';
    test_allowed_to: string[];
    delivery?: { mode: 'live' | 'test'; numbers: string[]; source: 'admin' | 'env' };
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
