"use client";

/**
 * «Guía paso a paso» de las alertas al grupo del equipo (ficha del crematorio → WhatsApp →
 * Alertas a grupos), sobre el modal genérico SetupGuide. Cada paso se comprueba con los datos
 * reales (cuenta, plan, grupos que EvoAPI asignó, grupo guardado, alertas activadas, última
 * prueba, modo de envío); «el personal está en el grupo» se marca a mano.
 */
import React from 'react';
import type { EvoGroup, EvoTenant } from '@/lib/admin/whatsappEvo';
import SetupGuide, { CopyValue, guideConfirmedAt as confirmedOf, type GuideStep } from './SetupGuide';

const FORM = 'form_submission';
const storeId = (slug: string) => `group_guide_${slug}`;

/** ¿La guía ya se marcó como lista en este navegador? (para la insignia de la tarjeta) */
export function guideConfirmedAt(slug: string): string | null {
    return confirmedOf(storeId(slug));
}

export default function GroupSetupGuide({ slug, tenant, groups, groupsError, groupsLoading, onRefresh, onClose, onConfirmed }: {
    slug: string;
    tenant: EvoTenant;
    groups: EvoGroup[];
    groupsError: boolean;
    groupsLoading: boolean;
    onRefresh: () => void;
    onClose: () => void;
    onConfirmed: () => void;
}) {
    const ga = tenant.group_alerts;
    if (!ga) return null;
    const route = ga.routes[FORM] || null;
    const formEv = ga.catalog.find(e => e.key === FORM);
    const last = ga.last[FORM];
    const routeListed = !!route && groups.some(g => g.group_code === route);
    const accountOk = !!tenant.account_code && tenant.status === 'active';

    const steps: GuideStep[] = [
        {
            id: 'account', title: 'Cuenta de WhatsApp automático activa',
            state: accountOk ? 'ok' : 'todo',
            body: accountOk
                ? <>Cuenta <span className="font-mono">{tenant.account_code}</span> activa.</>
                : <>Crea o reactiva la cuenta más arriba, en esta misma pestaña.</>,
        },
        {
            id: 'plan', title: 'El plan incluye la alerta al grupo',
            state: ga.plan_allows ? 'ok' : 'bad',
            body: ga.plan_allows
                ? <>Plan {tenant.plan_name || tenant.plan}: incluido.</>
                : <>Admin → Planes → Configurar características → Operaciones → «Alerta al grupo de WhatsApp del equipo» (PRO y ULTRA).</>,
        },
        {
            id: 'group', title: 'EvoAPI asignó un grupo a este crematorio',
            state: groupsError ? 'bad' : groups.length ? 'ok' : 'todo',
            body: groupsError ? <>EvoAPI no respondió. Pulsa «Comprobar de nuevo».</>
                : groups.length ? <>Grupos asignados: {groups.map(g => g.name).join(', ')}.</>
                    : (
                        <div className="space-y-2">
                            <p>EvoAPI todavía no tiene ningún grupo vinculado a este crematorio. En el panel de EvoAPI:</p>
                            <ol className="list-decimal pl-5 space-y-1">
                                <li>Grupos &amp; Broadcast → <b>Nuevo grupo</b> (con la sesión Admin conectada).</li>
                                <li>En <b>Editar</b>, vincúlalo a este crematorio con su código de cuenta (o su referencia):</li>
                            </ol>
                            <div className="rounded-lg bg-black/30 p-2.5 space-y-1">
                                <CopyValue label="Código de cuenta" value={tenant.account_code} />
                                <CopyValue label="Referencia" value={tenant.external_ref} />
                                <CopyValue label="Crematorio" value={tenant.name} />
                            </div>
                            <p>Luego pulsa «Comprobar de nuevo». Si aparece en EvoAPI pero no aquí, el grupo quedó vinculado a otro código.</p>
                        </div>
                    ),
        },
        {
            id: 'members', title: 'El personal del crematorio está dentro del grupo', manual: true,
            body: (
                <div className="space-y-1.5">
                    <p>Comparte la invitación del grupo con el equipo (o agrégalos desde «Miembros» en EvoAPI). Con «Ver miembros» en la tarjeta puedes revisar quién está.</p>
                    {groups.filter(g => g.invite_url).map(g => <CopyValue key={g.group_code} label={`Invitación ${g.name}`} value={g.invite_url} />)}
                    <p className="text-white/40">Esto no se puede comprobar solo: márcalo cuando estén dentro.</p>
                </div>
            ),
        },
        {
            id: 'route', title: 'Grupo elegido para «Formulario web recibido» y guardado',
            state: route && routeListed ? 'ok' : route && !groupsLoading && !groupsError ? 'bad' : 'todo',
            body: !route ? <>Elige el grupo en «Formulario web recibido» y pulsa Guardar.</>
                : routeListed ? <>Se envía a {groups.find(g => g.group_code === route)?.name || route}.</>
                    : <>Está guardado <span className="font-mono">{route}</span>, pero EvoAPI no lo lista para este crematorio: elige uno de los grupos asignados y guarda.</>,
        },
        {
            id: 'enabled', title: 'Alertas activadas en este crematorio',
            state: ga.enabled ? 'ok' : 'todo',
            body: ga.enabled ? <>Activadas.</> : <>Marca «Alertas activadas en este crematorio» y guarda.</>,
        },
        {
            id: 'test', title: 'La prueba llegó al grupo',
            state: last?.test && last.ok && (!last.group || last.group === route) ? 'ok' : last?.test && !last.ok ? 'bad' : 'todo',
            body: last?.test && !last.ok ? <>La última prueba falló: {last.error}. Corrige los pasos anteriores y vuelve a pulsar «Probar».</>
                : last?.test && last.ok ? <>EvoAPI aceptó la tarjeta de prueba. Revisa que se vea en el grupo.</>
                    : <>Pulsa «Probar» en «Formulario web recibido»: publica una tarjeta de ejemplo.</>,
        },
        {
            id: 'auto', title: 'Envío automático encendido',
            state: formEv && formEv.blocked === null ? 'ok' : 'todo',
            body: formEv?.blocked === 'test_mode'
                ? <>El «Modo de envío» está en Prueba: las alertas automáticas no salen. En Configuración → WhatsApp automático → «Alertas PUSH a grupos» marca «Enviar las alertas a grupos también en Modo de envío: Prueba», o pasa a Producción.</>
                : formEv?.blocked === 'event_off'
                    ? <>El evento está apagado en toda la plataforma (Configuración → WhatsApp automático → «Alertas PUSH a grupos»).</>
                    : formEv?.blocked === null ? <>Cada formulario web nuevo se publicará en el grupo.</>
                        : <>Completa los pasos anteriores.</>,
        },
    ];


    return (
        <SetupGuide storeId={storeId(slug)} title="Alertas al grupo: paso a paso" subtitle={tenant.name} steps={steps}
            refreshing={groupsLoading} onRefresh={onRefresh} onClose={onClose} onConfirmed={onConfirmed} />
    );
}
