"use client";

/**
 * Botón «?» de cada sección de Configuración → WhatsApp automático: explica para qué sirve.
 * Textos en `EVO_HELP` (por id de sección). Cuando cambie el comportamiento de una sección,
 * actualiza su texto aquí.
 */
import React from 'react';
import { HelpCircle, X } from 'lucide-react';

export type EvoHelpId = 'status' | 'connection' | 'delivery' | 'integration' | 'shared' | 'push' | 'tenants';

const B = ({ children }: { children: React.ReactNode }) => <strong className="text-white/85">{children}</strong>;

export const EVO_HELP: Record<EvoHelpId, { title: string; body: React.ReactNode }> = {
    status: {
        title: 'Estado de EvoAPI',
        body: (
            <>
                <p>Indica si el gateway de WhatsApp (EvoAPI) está encendido y cuánto tarda en responder.</p>
                <ul>
                    <li><B>ON</B>: responde bien, los avisos pueden salir.</li>
                    <li><B>OFF</B>: no responde (caído o sin red). No sale ningún WhatsApp automático.</li>
                    <li><B>Error</B>: responde pero rechaza, normalmente una clave mal guardada.</li>
                </ul>
                <p>Solo se consulta al abrir la página o con «Verificar ahora». Aparte, Vinzer lo vigila cada 5 minutos y te avisa por campana y correo si se cae y cuando vuelve.</p>
            </>
        ),
    },
    connection: {
        title: 'Conexión con EvoAPI',
        body: (
            <>
                <p>Los datos con los que Vinzer habla con EvoAPI: la URL del gateway, la <B>API Key</B> (envía mensajes y consulta canales), la <B>Admin Key</B> (crea cuentas de crematorios y genera QR) y el <B>secreto de webhooks</B> (comprueba que los avisos de entrega vienen de EvoAPI).</p>
                <p>Se guardan cifrados y nunca se muestran. Si dejas un campo vacío al guardar, se mantiene el valor anterior. «Probar» verifica las claves sin guardarlas.</p>
            </>
        ),
    },
    delivery: {
        title: 'Modo de envío',
        body: (
            <>
                <p>A quién le llegan los WhatsApp a las familias:</p>
                <ul>
                    <li><B>Producción</B>: a todas las familias de todos los crematorios con WhatsApp automático.</li>
                    <li><B>Prueba</B>: solo a los números que anotes aquí (vacío = a nadie). Sirve para probar sin escribirle a familias reales.</li>
                </ul>
                <p>En modo Prueba tampoco salen solas las alertas a los grupos del equipo, salvo que lo actives en «Alertas PUSH a grupos». «Probar» funciona siempre.</p>
            </>
        ),
    },
    integration: {
        title: 'Estado de la integración',
        body: (
            <>
                <p>Lista de chequeo para que todo funcione: URL y API Key, Admin Key, secreto de webhooks y gateway respondiendo. Las 4 en verde = listo.</p>
                <p><B>Recuperación de eventos</B>: cada 10 minutos Vinzer le pide a EvoAPI los eventos que no llegaron por webhook (entregas, lecturas, bajas, estado de los chips), para no perder nada si hubo un corte.</p>
            </>
        ),
    },
    shared: {
        title: 'Número compartido (PRO)',
        body: (
            <>
                <p>El WhatsApp de Vinzer (Moon) desde el que salen los avisos de fases de <B>todos los crematorios PRO</B>, y de los ULTRA cuando su chip se cae (respaldo). Solo envía avisos a familias: las alertas a grupos las publica el bot administrador de cada grupo en EvoAPI.</p>
                <ul>
                    <li><B>Canal activo</B>: el número que está enviando ahora (<span className="font-mono">vinzer_pro_shared</span> el principal, <span className="font-mono">vinzer_pro_backup</span> el de respaldo) y su estado.</li>
                    <li>Abajo se ven todos los WhatsApp conectados en EvoAPI con su número, incluidos los chips ULTRA.</li>
                    <li><B>Cambiar a respaldo</B>: si WhatsApp bloquea o desconecta el número principal, cámbialo aquí y todos los PRO pasan a enviar por el respaldo. Es manual, con confirmación.</li>
                </ul>
                <p>Si el canal compartido se desconecta, te llega una notificación.</p>
            </>
        ),
    },
    push: {
        title: 'Alertas PUSH a grupos (PRO y ULTRA)',
        body: (
            <>
                <p>Eventos que Vinzer le envía a EvoAPI para publicar una tarjeta en el <B>grupo de WhatsApp del equipo</B> de cada crematorio PRO o ULTRA. Los grupos los crea EvoAPI y los asigna a cada crematorio; publica el bot administrador del grupo, así que no importa qué números estén dentro. Por ejemplo: «llegó un formulario web».</p>
                <ul>
                    <li><B>Encendido</B>: apaga o enciende un evento en toda la plataforma. Los crematorios conservan su elección.</li>
                    <li><B>JSON</B>: el contrato exacto que recibe EvoAPI, para copiárselo.</li>
                    <li><B>Próximamente</B>: el evento está documentado pero Vinzer todavía no lo envía.</li>
                    <li><B>Enviar también en modo Prueba</B>: deja salir las alertas a grupos aunque el «Modo de envío» esté en Prueba, ya que el grupo es interno del equipo.</li>
                </ul>
                <p>El grupo de cada evento, la vista previa, «Probar» y el historial están en la ficha de cada crematorio → WhatsApp.</p>
            </>
        ),
    },
    tenants: {
        title: 'Crematorios',
        body: (
            <>
                <p>Todos los crematorios con su cuenta de WhatsApp automático: modo (compartido PRO o chip propio ULTRA), estado de la cuenta y del chip.</p>
                <ul>
                    <li><B>Filtros</B>: Activos, Sin cuenta, Chip desconectado, Suspendidos.</li>
                    <li><B>Crear cuenta PRO</B>: un crematorio PRO sin cuenta se activa aquí mismo (no necesita QR).</li>
                    <li>En la ficha → WhatsApp: QR del chip (ULTRA) y, para PRO y ULTRA, los grupos y alertas.</li>
                    <li><B>Volver a sincronizar cuentas</B>: vuelve a crear en EvoAPI las cuentas de todos, por ejemplo si EvoAPI se reinició. No duplica nada.</li>
                </ul>
            </>
        ),
    },
};

export function EvoHelpButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
    return (
        <button type="button" onClick={onToggle} aria-expanded={open} title="¿Para qué sirve esta sección?"
            className={`shrink-0 p-1.5 rounded-lg transition-colors ${open ? 'text-sky-300 bg-sky-500/10' : 'text-white/40 hover:text-white hover:bg-white/5'}`}>
            <HelpCircle size={17} />
        </button>
    );
}

export function EvoHelpPanel({ id, onClose }: { id: EvoHelpId; onClose: () => void }) {
    const h = EVO_HELP[id];
    return (
        <div className="relative rounded-xl border border-sky-500/20 bg-sky-500/[0.06] px-4 py-3 pr-10 text-xs text-white/60 leading-relaxed space-y-2 [&_ul]:list-disc [&_ul]:pl-4 [&_ul]:space-y-1">
            <button type="button" onClick={onClose} aria-label="Cerrar ayuda"
                className="absolute top-2 right-2 p-1 rounded-md text-white/40 hover:text-white hover:bg-white/5"><X size={14} /></button>
            <p className="text-sky-200 font-bold text-[13px]">¿Para qué sirve «{h.title}»?</p>
            {h.body}
        </div>
    );
}
