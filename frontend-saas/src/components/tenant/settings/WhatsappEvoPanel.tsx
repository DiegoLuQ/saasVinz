'use client';

/**
 * Estado de solo lectura de WhatsApp automático (EvoAPI) para mostrar
 * embebido dentro de Configuración → Seguimiento y avisos.
 */
import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
    AlertTriangle,
    CheckCheck,
    CheckCircle2,
    Clock,
    Loader2,
    MessageCircle,
    Moon,
    PauseCircle,
    ShieldCheck,
    Smartphone,
    UserX,
    XCircle,
} from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { usePlatformInfo, whatsappLink } from '@/lib/platformInfo';
import { formatPhone } from '@/lib/admin/whatsappEvo';

interface Overview {
    state: 'active' | 'not_in_plan' | 'pending_setup' | 'suspended' | 'inactive';
    plan_allows: boolean;
    mode: 'shared_pro' | 'dedicated_ultra' | null;
    editable_text: boolean;
    fallback_to_shared: boolean;
    tenant_phone: string | null;
    channel: { status: string | null; phone: string | null } | null;
    quiet_window: string;
    last_30_days: { total: number; delivered: number; read: number; scheduled: number; pending: number; failed: number };
    opted_out_customers: number;
    sender_phone: string | null;
    assistant_name: string;
}

const STATE: Record<Overview['state'], { title: string; text: string; tone: string; Icon: typeof CheckCircle2 }> = {
    active: { title: 'Activo', text: 'Los avisos de etapa salen solos por WhatsApp al avanzar una orden.', tone: 'border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-300', Icon: CheckCircle2 },
    not_in_plan: { title: 'No incluido en tu plan', text: 'Con tu plan los avisos por WhatsApp se envían a mano (se abre WhatsApp con el mensaje listo). El envío automático está en los planes PRO y ULTRA.', tone: 'border-slate-300 bg-slate-50 text-slate-700 dark:border-white/10 dark:bg-white/[0.03] dark:text-white/80', Icon: MessageCircle },
    pending_setup: { title: 'Pendiente de activación', text: 'Tu plan lo incluye. El equipo de Vinzer lo activará por ti; mientras tanto los avisos se envían a mano.', tone: 'border-amber-500/30 bg-amber-500/[0.06] text-amber-800 dark:text-amber-200', Icon: Clock },
    suspended: { title: 'Suspendido', text: 'El envío automático está pausado. Los avisos se envían a mano hasta que Vinzer lo reactive.', tone: 'border-rose-500/30 bg-rose-500/[0.06] text-rose-700 dark:text-rose-300', Icon: PauseCircle },
    inactive: { title: 'Inactivo', text: 'El envío automático no está disponible ahora. Escríbenos si necesitas ayuda.', tone: 'border-amber-500/30 bg-amber-500/[0.06] text-amber-800 dark:text-amber-200', Icon: AlertTriangle },
};

const CHANNEL: Record<string, string> = {
    connected: 'Conectado',
    open: 'Conectado',
    connecting: 'Esperando vinculación',
    qr: 'Esperando vinculación',
    disconnected: 'Desconectado',
    close: 'Desconectado',
    banned: 'Bloqueado por WhatsApp',
};

const box = 'rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm dark:border-white/10 dark:bg-white/[0.03] dark:shadow-none';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4 py-2.5 border-b border-slate-100 dark:border-white/5 last:border-0">
            <span className="sm:w-56 text-sm text-muted-foreground">{label}</span>
            <span className="text-sm font-semibold">{children}</span>
        </div>
    );
}

function Stat({ value, label, Icon, cls }: { value: number; label: string; Icon: typeof CheckCircle2; cls: string }) {
    return (
        <div className="rounded-2xl border border-slate-200 dark:border-white/10 p-4">
            <Icon size={16} className={cls} />
            <div className="text-2xl font-black mt-2">{value}</div>
            <div className="text-xs text-muted-foreground">{label}</div>
        </div>
    );
}

export function WhatsappEvoPanel() {
    const { data, isLoading, error } = useQuery<Overview>({
        queryKey: ['whatsapp-evo-overview'],
        queryFn: () => apiRequest('/api/internal/operations/whatsapp-evo'),
        staleTime: 60_000,
    });
    const platform = usePlatformInfo();
    const help = whatsappLink(platform.whatsapp, 'Hola, tengo una consulta sobre el WhatsApp automático de mi crematorio.');

    return (
        <div className="space-y-5">
            <div>
                <h2 className="text-xl font-black flex items-center gap-2">
                    <MessageCircle className="text-emerald-500" size={20} /> WhatsApp automático (EvoAPI)
                </h2>
                <p className="text-sm text-muted-foreground mt-1">
                    Avisos automáticos a la familia en cada etapa del servicio. Vinzer se encarga de toda la configuración: aquí puedes ver cómo está funcionando.
                </p>
            </div>

            {isLoading && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 size={16} className="animate-spin" /> Cargando…
                </div>
            )}
            {error && <p className="text-sm text-rose-500">{(error as Error).message || 'No se pudo cargar el estado'}</p>}

            {data && (() => {
                const st = STATE[data.state];
                const s = data.last_30_days;
                return (
                    <>
                        <div className={`rounded-3xl border p-5 flex items-start gap-3 ${st.tone}`}>
                            <st.Icon size={22} className="shrink-0 mt-0.5" />
                            <div>
                                <p className="font-black">{st.title}</p>
                                <p className="text-sm mt-1 opacity-90">{st.text}</p>
                                {data.state === 'not_in_plan' && (
                                    <Link
                                        href="/dashboard/configuracion?seccion=plan"
                                        className="inline-block mt-3 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-bold hover:opacity-90"
                                    >
                                        Ver planes
                                    </Link>
                                )}
                            </div>
                        </div>

                        {data.mode && (
                            <div className={box}>
                                <h3 className="font-black mb-2">Configuración</h3>
                                <Row label="Número que envía">
                                    {data.mode === 'shared_pro'
                                        ? 'Número oficial de Vinzer, con el nombre de tu crematorio en el mensaje'
                                        : 'El WhatsApp propio de tu crematorio'}
                                </Row>
                                <Row label="Texto del aviso">
                                    {data.editable_text
                                        ? 'Lo escribe el operador al avanzar (se agrega el enlace de seguimiento)'
                                        : 'Texto oficial con el nombre de la mascota, la etapa y el enlace de seguimiento'}
                                </Row>
                                {data.channel && (
                                    <Row label="Estado de tu WhatsApp">
                                        <span className="inline-flex items-center gap-1.5">
                                            <Smartphone size={14} /> {CHANNEL[data.channel.status || ''] || 'Sin datos'}
                                            {data.channel.phone && <span className="font-mono text-muted-foreground">+{data.channel.phone}</span>}
                                        </span>
                                    </Row>
                                )}
                                {data.mode === 'dedicated_ultra' && (
                                    <Row label="Respaldo">
                                        {data.fallback_to_shared
                                            ? 'Si tu WhatsApp se desconecta, el aviso sale por el número oficial de Vinzer'
                                            : 'Sin respaldo'}
                                    </Row>
                                )}
                                {data.sender_phone && (
                                    <Row label="Número que envía los avisos">
                                        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">{formatPhone(data.sender_phone)}</span>
                                        <span className="block text-xs text-muted-foreground">
                                            {data.assistant_name}, el asistente automático, escribe desde este número; las familias le escriben aquí al terminar el formulario.
                                        </span>
                                    </Row>
                                )}
                                {data.tenant_phone && (
                                    <Row label="Teléfono de atención">
                                        <span className="font-mono">{formatPhone(data.tenant_phone)}</span>
                                    </Row>
                                )}
                                <Row label="Horario de envío">
                                    <span className="inline-flex items-center gap-1.5">
                                        <Moon size={14} /> Entre {data.quiet_window} los avisos quedan programados para las 08:30 (el operador puede enviarlos igual si es urgente)
                                    </span>
                                </Row>
                            </div>
                        )}

                        {data.mode && (
                            <div className={box}>
                                <h3 className="font-black mb-3">Últimos 30 días</h3>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                    <Stat value={s.total} label="Avisos enviados" Icon={MessageCircle} cls="text-emerald-500" />
                                    <Stat value={s.delivered} label="Entregados" Icon={CheckCheck} cls="text-slate-500" />
                                    <Stat value={s.read} label="Leídos" Icon={CheckCheck} cls="text-sky-500" />
                                    <Stat value={s.failed} label="No se pudieron enviar" Icon={XCircle} cls="text-rose-500" />
                                </div>
                                {(s.scheduled > 0 || s.pending > 0) && (
                                    <p className="text-xs text-muted-foreground mt-3">
                                        {s.scheduled > 0 && `${s.scheduled} programado(s) para las 08:30. `}
                                        {s.pending > 0 && `${s.pending} en camino.`}
                                    </p>
                                )}
                                <p className="text-sm mt-4 flex items-center gap-2">
                                    <UserX size={15} className="text-muted-foreground" />
                                    {data.opted_out_customers === 0
                                        ? 'Ninguna familia ha pedido dejar de recibir avisos.'
                                        : `${data.opted_out_customers} familia(s) respondieron BAJA: ya no reciben avisos por WhatsApp (sí por correo).`}
                                </p>
                            </div>
                        )}

                        <div className={box}>
                            <h3 className="font-black mb-2 flex items-center gap-2">
                                <ShieldCheck size={18} className="text-primary" /> Privacidad
                            </h3>
                            <ul className="text-sm text-muted-foreground space-y-1.5 list-disc pl-5">
                                <li>Solo se usa el celular que la familia registró, y solo para avisar del servicio de su mascota.</li>
                                <li>La familia puede responder BAJA en cualquier momento y deja de recibir avisos por WhatsApp.</li>
                                <li>Los mensajes se envían a través de EvoAPI, proveedor de Vinzer, que guarda el registro de envío por 90 días.</li>
                            </ul>
                        </div>

                        {help && (
                            <p className="text-sm text-muted-foreground">
                                ¿Necesitas cambiar algo?{' '}
                                <a href={help} target="_blank" rel="noopener noreferrer" className="text-primary font-semibold hover:underline">
                                    Escríbele a Vinzer
                                </a>
                                .
                            </p>
                        )}
                    </>
                );
            })()}
        </div>
    );
}
