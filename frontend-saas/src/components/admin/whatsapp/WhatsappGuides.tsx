"use client";

/**
 * Guías «paso a paso» de WhatsApp automático sobre el modal genérico SetupGuide:
 *  - GeneralGuide: Configuración → WhatsApp automático → General (conexión con EvoAPI).
 *  - MoonGuide: ficha del crematorio → WhatsApp → Moon (familias).
 *  - ChipGuide: ficha del crematorio → WhatsApp → Chip dedicado (ULTRA).
 * Cada paso se comprueba con los datos reales; los que no se pueden comprobar se marcan a mano.
 */
import React from 'react';
import { channelBadge, formatPhone, type EvoOverview, type EvoTenant } from '@/lib/admin/whatsappEvo';
import SetupGuide, { CopyValue, type GuideStep } from './SetupGuide';

const CONNECTED = ['connected', 'open'];
const digits = (p?: string | null) => (p || '').replace(/\D/g, '');
const at = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('es-CL') : '');

export const generalGuideId = 'evo_guide_general';
export const moonGuideId = (slug: string) => `evo_guide_moon_${slug}`;
export const chipGuideId = (slug: string) => `evo_guide_chip_${slug}`;

type Common = { onClose: () => void; onConfirmed: () => void; onRefresh: () => void; refreshing: boolean };

export function GeneralGuide({ data, ...rest }: { data: EvoOverview } & Common) {
    const enabled = data.enabled !== false;
    const active = data.health?.active_shared_channel || data.shared_channel?.channel || null;
    const sharedCh = data.health?.channels?.find(c => c.name === active);
    const sharedOk = !!sharedCh && CONNECTED.includes(sharedCh.state || '');
    const needOn = <>Activa primero la conexión (paso 1) para comprobarlo.</>;
    const steps: GuideStep[] = [
        {
            id: 'enabled', title: 'Conexión con EvoAPI activada',
            state: enabled ? 'ok' : 'todo',
            body: enabled ? <>Vinzer está usando EvoAPI.</> : <>Está desactivada: pulsa «Activar conexión» en «Estado de EvoAPI».</>,
        },
        {
            id: 'keys', title: 'URL del gateway y API Key guardadas',
            state: !enabled ? 'todo' : data.configured ? 'ok' : 'bad',
            body: !enabled ? needOn : data.configured
                ? <>Gateway: <span className="font-mono">{data.base_url}</span></>
                : <>Abre «Conexión con EvoAPI», escribe la URL y la API Key que te dio EvoAPI, pulsa «Probar conexión» y guarda.</>,
        },
        {
            id: 'admin', title: 'Admin Key guardada (crear cuentas y QR)',
            state: !enabled ? 'todo' : data.admin_configured ? 'ok' : 'bad',
            body: !enabled ? needOn : data.admin_configured ? <>Lista.</> : <>En «Conexión con EvoAPI» agrega la Admin Key; sin ella no se crean cuentas de crematorios ni se generan QR.</>,
        },
        {
            id: 'webhook', title: 'Secreto de webhooks configurado',
            state: data.webhook_secret_configured ? 'ok' : 'bad',
            body: data.webhook_secret_configured
                ? <>EvoAPI puede avisar a Vinzer (entregas, lecturas, bajas, activaciones de Moon).</>
                : (
                    <div className="space-y-1.5">
                        <p>Guarda el secreto de webhooks en «Conexión con EvoAPI» (el mismo que tiene EvoAPI) y pídele a EvoAPI que envíe los eventos a esta ruta del backend de Vinzer:</p>
                        <CopyValue label="Ruta del webhook" value={data.webhook_url} />
                    </div>
                ),
        },
        {
            id: 'gateway', title: 'EvoAPI responde',
            state: !enabled ? 'todo' : data.health && !data.health_error ? 'ok' : 'bad',
            body: !enabled ? needOn : data.health && !data.health_error ? <>El gateway respondió a la última consulta.</>
                : <>No respondió{data.health_error ? `: ${data.health_error}` : ''}. Revisa que el servidor de EvoAPI esté arriba y pulsa «Comprobar de nuevo».</>,
        },
        {
            id: 'shared', title: 'Número compartido de Moon conectado (PRO)',
            state: !enabled ? 'todo' : sharedOk ? 'ok' : 'bad',
            body: !enabled ? needOn : sharedOk
                ? <>Canal activo <span className="font-mono">{active}</span>{sharedCh?.phone ? ` · +${sharedCh.phone}` : ''}.</>
                : <>El canal <span className="font-mono">{active || 'vinzer_pro_shared'}</span> no aparece conectado en EvoAPI. Vincula el celular de Vinzer a ese canal desde el panel de EvoAPI (escaneando su QR). Sin él, los crematorios PRO no envían avisos automáticos.</>,
        },
        {
            id: 'delivery', title: 'Modo de envío revisado', manual: true,
            body: data.delivery?.mode === 'live'
                ? <>Hoy está en <b>Producción</b>: los avisos llegan a todas las familias.</>
                : <>Hoy está en <b>Prueba</b>: solo llegan a {data.test_allowed_to.length ? data.test_allowed_to.map(formatPhone).join(', ') : 'nadie'}. Cuando todo funcione, cámbialo a Producción en «Modo de envío».</>,
        },
    ];
    return <SetupGuide storeId={generalGuideId} title="Conexión con EvoAPI: paso a paso" steps={steps} {...rest} />;
}

export function MoonGuide({ tenant: t, ...rest }: { tenant: EvoTenant } & Common) {
    const sender = t.sender;
    const senderOk = !!sender?.phone && (!sender.status || CONNECTED.includes(sender.status) || sender.status === 'active');
    const sameAsOfficial = !!sender?.phone && !!t.tenant_phone && digits(sender.phone) === digits(t.tenant_phone);
    const act = t.moon_activity;
    const steps: GuideStep[] = [
        {
            id: 'plan', title: 'El plan incluye WhatsApp automático',
            state: t.plan_allows ? 'ok' : 'bad',
            body: t.plan_allows ? <>Plan {t.plan_name || t.plan}: incluido.</>
                : <>El plan {t.plan_name || t.plan} no lo incluye: Admin → Planes → Configurar características → Operaciones → «WhatsApp automático».</>,
        },
        {
            id: 'account', title: 'Cuenta creada y enviando',
            state: t.active_mode ? 'ok' : 'todo',
            body: t.active_mode ? <>Cuenta <span className="font-mono">{t.account_code}</span> activa.</>
                : !t.account_code ? <>Elige el modo en «Crear cuenta» (PRO = número compartido, ULTRA = chip propio) y pulsa «Crear cuenta en EvoAPI».</>
                    : t.status === 'suspended' ? <>La cuenta está suspendida: pulsa «Reactivar».</>
                        : <>La cuenta existe pero no envía: revisa que la conexión con EvoAPI esté activada (Configuración → WhatsApp automático → General).</>,
        },
        {
            id: 'number', title: 'Número de Moon conectado',
            state: senderOk ? 'ok' : t.account_code ? 'bad' : 'todo',
            body: senderOk
                ? <>Las familias escriben a <b>{formatPhone(sender!.phone)}</b>{sender?.channel_name ? ` (${sender.channel_name})` : ''}.</>
                : t.mode === 'dedicated_ultra'
                    ? <>El chip propio todavía no está conectado: ve a la pestaña «Chip dedicado» y escanea el QR.</>
                    : <>EvoAPI no informa un número conectado para esta cuenta: revisa que el número compartido esté conectado (Configuración → WhatsApp automático → General → guía).</>,
        },
        {
            id: 'distinct', title: 'El número de Moon no es el teléfono oficial del crematorio',
            state: !sender?.phone ? 'todo' : sameAsOfficial ? 'bad' : 'ok',
            body: sameAsOfficial
                ? <>Moon y el teléfono oficial ({formatPhone(t.tenant_phone)}) son el mismo número. Usa otro número para Moon o cambia el teléfono oficial en Configuración → General del crematorio.</>
                : <>Teléfono oficial (para hablar con una persona): {t.tenant_phone ? formatPhone(t.tenant_phone) : 'sin teléfono en el perfil'}.</>,
        },
        {
            id: 'offer', title: '«Ofrecer Moon a las familias» encendido',
            state: t.offer_moon !== false ? 'ok' : 'todo',
            body: t.offer_moon !== false ? <>El formulario muestra el QR / botón para activar los avisos.</>
                : <>Está apagado: enciéndelo en esta pestaña cuando Moon esté listo.</>,
        },
        {
            id: 'test', title: 'Una familia activó Moon (prueba real)',
            state: act && act.activations > 0 ? 'ok' : 'todo',
            body: act && act.activations > 0
                ? <>{act.activations} activación(es); la última el {at(act.last_activated_at)}.</>
                : (
                    <ol className="list-decimal pl-5 space-y-0.5">
                        <li>Abre el formulario del crematorio y envía un registro de prueba (con tu celular, que debe estar en «Modo de envío» si está en Prueba).</li>
                        <li>En la pantalla final escanea el QR (o toca «Activar los avisos») y envía el mensaje con el código.</li>
                        <li>Moon debe responder con la bienvenida. Pulsa «Comprobar de nuevo».</li>
                        {act?.last_offered_at && <li className="list-none -ml-5 text-white/40">Último ofrecimiento: {at(act.last_offered_at)}.</li>}
                    </ol>
                ),
        },
    ];
    return <SetupGuide storeId={moonGuideId(t.slug)} title="Moon (familias): paso a paso" subtitle={t.name} steps={steps} {...rest} />;
}

export function ChipGuide({ tenant: t, ...rest }: { tenant: EvoTenant } & Common) {
    // Lo que EvoAPI informa ahora (sender) manda sobre el último estado guardado del chip
    const live = t.sender?.channel === 'dedicated_ultra' ? t.sender : null;
    const status = live?.status || t.channel?.status || null;
    const chipOk = CONNECTED.includes(status || '');
    const chipPhone = live?.phone || t.channel?.phone || null;
    const same = !!chipPhone && !!t.tenant_phone && digits(chipPhone) === digits(t.tenant_phone);
    const steps: GuideStep[] = [
        {
            id: 'mode', title: 'Cuenta en modo «Chip propio (ULTRA)»',
            state: t.mode === 'dedicated_ultra' ? 'ok' : 'todo',
            body: t.mode === 'dedicated_ultra' ? <>Cuenta <span className="font-mono">{t.account_code}</span> con chip propio.</>
                : <>En la pestaña «Moon (familias)» elige «Chip propio (ULTRA)» y guarda.{t.suggested_mode !== 'dedicated_ultra' ? ' Ojo: según su plan le corresponde el número compartido.' : ''}</>,
        },
        {
            id: 'qr', title: 'Chip vinculado con el QR y conectado',
            state: t.mode !== 'dedicated_ultra' ? 'todo' : chipOk ? 'ok' : 'bad',
            body: chipOk ? <>Conectado{chipPhone ? `: ${formatPhone(chipPhone)}` : ''}.</>
                : (
                    <ol className="list-decimal pl-5 space-y-0.5">
                        <li>Pulsa «Generar QR» en «Chip del crematorio» (dura ~60 s).</li>
                        <li>En el celular del crematorio: WhatsApp → Ajustes → Dispositivos vinculados → Vincular un dispositivo.</li>
                        <li>Escanea el QR y espera «Conectado». Estado actual: {channelBadge(status).label.toLowerCase()}.</li>
                    </ol>
                ),
        },
        {
            id: 'distinct', title: 'El chip no es el teléfono oficial del crematorio',
            state: !chipPhone ? 'todo' : same ? 'bad' : 'ok',
            body: same ? <>El chip y el teléfono oficial son el mismo número ({formatPhone(chipPhone)}): Vinzer no lo ofrecerá como Moon. Usa otro chip o cambia el teléfono oficial.</>
                : <>Teléfono oficial: {t.tenant_phone ? formatPhone(t.tenant_phone) : 'sin teléfono en el perfil'}{chipPhone ? ` · chip: ${formatPhone(chipPhone)}` : ''}.</>,
        },
        {
            id: 'assistant', title: 'Nombre del asistente definido', manual: true,
            body: <>Hoy se presenta como <b>{t.assistant_name || 'Moon'}</b>. Cámbialo arriba en «Asistente y respaldo» si el crematorio quiere otro nombre.</>,
        },
        {
            id: 'fallback', title: 'Respaldo por el número de Vinzer decidido', manual: true,
            body: <>Hoy está <b>{t.fallback_to_shared ? 'activado' : 'desactivado'}</b>: {t.fallback_to_shared
                ? 'si el chip se cae, el aviso sale con la plantilla oficial por el número compartido.'
                : 'si el chip se cae, el aviso no sale por WhatsApp (queda el correo / wa.me).'}</>,
        },
    ];
    return <SetupGuide storeId={chipGuideId(t.slug)} title="Chip dedicado: paso a paso" subtitle={t.name} steps={steps} {...rest} />;
}
