// WhatsApp familias con Moon: tipos y textos compartidos entre el panel del crematorio
// (Operaciones → «WhatsApp familias») y los KPIs del SuperAdmin.
// Backend: app/services/whatsapp_families.py.

export type FamilyState = 'activated' | 'opted_out' | 'declined' | 'clicked' | 'pending' | 'expired';
export type ActivationSource = 'screen' | 'qr' | 'email' | 'none';

export interface MoonFunnel {
    offered: number;
    clicked: number;
    activated: number;
    received: number;
    read: number;
    opted_out: number;
    declined: number;
    clicked_not_sent: number;
    pending: number;
    expired: number;
    activation_pct: number | null;
    decline_pct: number | null;
    read_pct: number | null;
    opt_out_pct: number | null;
    median_minutes_to_activate: number | null;
    activation_sources: Record<ActivationSource, number>;
}

export interface MoonFamilyRow {
    submission_id: number;
    registro_code: string | null;
    pet_name: string | null;
    owner_name: string | null;
    phone: string | null;
    created_at: string;
    state: FamilyState;
    activated_at: string | null;
    declined_at: string | null;
    opted_out_at: string | null;
    first_click_at: string | null;
    source: ActivationSource | null;
    clicks: Partial<Record<'screen' | 'qr' | 'email', number>>;
    minutes_to_activate: number | null;
    expires_at: string | null;
    welcome_error: string | null;
    order: { id: number; number: number | null; status: string | null } | null;
    notices: { sent: number; delivered: number; read: number; failed: number };
}

export interface MoonSeriesPoint { date: string; offered: number; activated: number; declined: number; label_week: boolean }

export interface MoonTenantReport {
    period: { from: string; to: string };
    whatsapp_active: boolean;
    funnel: MoonFunnel;
    not_offered_orders: number;
    series: MoonSeriesPoint[];
    counts: Record<FamilyState, number>;
    rows?: MoonFamilyRow[];
    total_rows?: number;
    page?: number;
    page_size?: number;
}

export const STATE_LABEL: Record<FamilyState, string> = {
    activated: 'Activó',
    opted_out: 'Se dio de baja',
    declined: 'No, gracias',
    clicked: 'Abrió WhatsApp, no envió',
    pending: 'Aún no escribe',
    expired: 'Código vencido',
};

export const STATE_HELP: Record<FamilyState, string> = {
    activated: 'Escribió su código a Moon y recibe los avisos por WhatsApp.',
    opted_out: 'Activó y después escribió BAJA: ya no recibe avisos.',
    declined: 'Tocó «No, gracias» al terminar el formulario. No se le insiste por correo.',
    clicked: 'Tocó «Activar los avisos» pero no envió el mensaje. Puedes recordárselo.',
    pending: 'Aún no escribe y su código sigue vigente (7 días).',
    expired: 'No escribió y su código venció. Se renueva solo si le llega otro correo.',
};

export const SOURCE_LABEL: Record<ActivationSource, string> = {
    screen: 'Pantalla final',
    qr: 'Código QR',
    email: 'Correo',
    none: 'Sin clic registrado',
};

/** Clases de la insignia de estado (claro y oscuro). */
export const STATE_TONE: Record<FamilyState, string> = {
    activated: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
    opted_out: 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300',
    declined: 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-white/70',
    clicked: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
    pending: 'bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300',
    expired: 'bg-slate-100 text-slate-500 dark:bg-white/5 dark:text-white/40',
};

export function pct(v: number | null | undefined): string {
    return v === null || v === undefined ? '—' : `${String(v).replace('.', ',')} %`;
}

export function minutesText(m: number | null | undefined): string {
    if (m === null || m === undefined) return '—';
    if (m < 60) return `${m} min`;
    if (m < 60 * 24) return `${Math.round(m / 60)} h`;
    return `${Math.round(m / 60 / 24)} d`;
}

/** Rango de fechas AAAA-MM-DD de un atajo («Últimos N días» incluye hoy). */
export function rangeFor(days: number): { from: string; to: string } {
    const to = new Date();
    const from = new Date();
    from.setDate(to.getDate() - (days - 1));
    const f = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { from: f(from), to: f(to) };
}
