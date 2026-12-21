import type { LucideIcon } from 'lucide-react';
import {
    Building2,
    Tag,
    ClipboardList,
    Store,
    Activity,
    Award,
    Users,
    CreditCard,
} from 'lucide-react';

export type ConfigSectionId =
    | 'crematorio'
    | 'precios'
    | 'formulario'
    | 'catalogo'
    | 'seguimiento'
    | 'documentos'
    | 'equipo'
    | 'plan';

export interface ConfigSectionMeta {
    id: ConfigSectionId;
    name: string;
    hint: string;
    icon: LucideIcon;
}

/**
 * Las 8 secciones del Centro de Configuración del crematorio (/dashboard/configuracion).
 * Ordenadas según el flujo real del negocio: ¿qué necesito para empezar a recibir familias?
 */
export const CONFIG_SECTIONS: ConfigSectionMeta[] = [
    { id: 'crematorio', name: 'Mi crematorio', hint: 'Datos, logo, contacto y redes', icon: Building2 },
    { id: 'precios', name: 'Precios', hint: 'Pesos, tablas y traslados', icon: Tag },
    { id: 'formulario', name: 'Formulario para familias', hint: 'Pasos, bienvenida y enlaces', icon: ClipboardList },
    { id: 'catalogo', name: 'Catálogo y enlaces', hint: 'Textos, diseño y links oficiales', icon: Store },
    { id: 'seguimiento', name: 'Seguimiento y avisos', hint: 'Etapas, diseño, Google y WhatsApp', icon: Activity },
    { id: 'documentos', name: 'Documentos', hint: 'Certificados y automáticos', icon: Award },
    { id: 'equipo', name: 'Equipo', hint: 'Usuarios y roles', icon: Users },
    { id: 'plan', name: 'Plan y pagos', hint: 'Suscripción, boletas y créditos', icon: CreditCard },
];

export const CONFIG_SECTION_IDS = new Set<string>(CONFIG_SECTIONS.map(s => s.id));

export interface LegacyTarget {
    seccion?: ConfigSectionId;
    tarjeta?: string;
    redirect?: string;
}

/**
 * Mapa de compatibilidad para los antiguos `?tab=...` de correos ya enviados,
 * notificaciones del backend y enlaces internos.
 */
export const LEGACY_TAB_MAP: Record<string, LegacyTarget> = {
    general: { seccion: 'crematorio' },
    facturacion: { seccion: 'plan' },
    creditos: { seccion: 'plan', tarjeta: 'creditos' },
    notificaciones: { redirect: '/dashboard/notificaciones' },
    flujo: { seccion: 'seguimiento', tarjeta: 'flujo' },
    'diseno-seguimiento': { seccion: 'seguimiento', tarjeta: 'diseno' },
    resenas: { seccion: 'seguimiento', tarjeta: 'resenas' },
    whatsapp: { seccion: 'seguimiento', tarjeta: 'whatsapp' },
    formulario: { seccion: 'formulario' },
    precios: { seccion: 'precios' },
    catalogo: { seccion: 'catalogo', tarjeta: 'online' },
    enlaces: { seccion: 'catalogo', tarjeta: 'enlaces' },
    certificados: { seccion: 'documentos', tarjeta: 'certificados' },
    'documentos-auto': { seccion: 'documentos', tarjeta: 'documentos-auto' },
    equipo: { seccion: 'equipo' },
};

export function resolveConfigTarget(
    seccionParam: string | null,
    tabParam: string | null,
    tarjetaParam: string | null,
): { seccion: ConfigSectionId; tarjeta: string | null; redirect?: string } {
    if (seccionParam && CONFIG_SECTION_IDS.has(seccionParam)) {
        return { seccion: seccionParam as ConfigSectionId, tarjeta: tarjetaParam || null };
    }
    if (tabParam && LEGACY_TAB_MAP[tabParam]) {
        const mapped = LEGACY_TAB_MAP[tabParam];
        if (mapped.redirect) {
            return { seccion: 'crematorio', tarjeta: null, redirect: mapped.redirect };
        }
        return {
            seccion: mapped.seccion || 'crematorio',
            tarjeta: tarjetaParam || mapped.tarjeta || null,
        };
    }
    return { seccion: 'crematorio', tarjeta: tarjetaParam || null };
}
