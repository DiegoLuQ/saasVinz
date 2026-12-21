import {
    Activity, Bot, Building2, ClipboardList, Database, ImageIcon, Landmark, Layout, MessageCircle,
    MonitorPlay, Palette, Phone, Share2, Sparkles, type LucideIcon,
} from 'lucide-react';

/**
 * Admin → Configuración, dividida en secciones con su propia entrada en el menú (decisión 2026-12-02).
 * Es una sola página (`/dashboard/configuracion?tab=…`): la sección sale de la pestaña abierta y la
 * página muestra solo las pestañas de esa sección. El menú (components/admin/Sidebar.tsx) usa esta lista.
 */
export interface ConfigTab { id: string; label: string; icon: LucideIcon }
export interface ConfigSection { id: 'web' | 'crematorios' | 'integraciones' | 'sistema'; title: string; description: string; tabs: ConfigTab[] }

export const CONFIG_SECTIONS: ConfigSection[] = [
    {
        id: 'web',
        title: 'Sitio web vinzer.cl',
        description: 'Imágenes, video, galería, WhatsApp y tour de vinzer.cl. Los textos están en el código; los planes, en Ingresos → Planes.',
        tabs: [
            { id: 'general', label: 'Imagen al compartir', icon: Share2 },
            { id: 'hero', label: 'Fondo de la portada', icon: Layout },
            { id: 'carousel', label: 'Galería Fotos (Carrusel)', icon: ImageIcon },
            { id: 'whatsapp', label: 'WhatsApp / Contacto', icon: Phone },
            { id: 'tour', label: 'Tour del software', icon: MonitorPlay },
        ],
    },
    {
        id: 'crematorios',
        title: 'Personalización para crematorios',
        description: 'Diseños y plantillas que los crematorios usan con sus familias y en su panel.',
        tabs: [
            { id: 'panel', label: 'Banner del panel', icon: ImageIcon },
            { id: 'formularios', label: 'Plantillas de formulario', icon: ClipboardList },
            { id: 'fondos_formulario', label: 'Fondos del formulario', icon: ImageIcon },
            { id: 'proceso_cremacion', label: 'Proceso de cremación', icon: Sparkles },
            { id: 'temas_catalogo', label: 'Temas de catálogo', icon: ImageIcon },
            { id: 'seguimiento', label: 'Diseño de seguimiento', icon: Palette },
        ],
    },
    {
        id: 'integraciones',
        title: 'Integraciones',
        description: 'Conexiones con servicios externos: WhatsApp automático y plataformas de IA.',
        tabs: [
            { id: 'whatsapp_evo', label: 'WhatsApp automático', icon: MessageCircle },
            { id: 'ai', label: 'Plataformas IA', icon: Bot },
        ],
    },
    {
        id: 'sistema',
        title: 'Configuración',
        description: 'Datos de Vinzer, datos de pago, respaldos y telemetría.',
        tabs: [
            { id: 'institucional', label: 'Datos del SaaS', icon: Building2 },
            { id: 'pagos', label: 'Datos de pago', icon: Landmark },
            { id: 'backups', label: 'Respaldos', icon: Database },
            { id: 'telemetria', label: 'Telemetría de módulos', icon: Activity },
        ],
    },
];

/** Pestaña que abre `/dashboard/configuracion` sin ?tab=. */
export const DEFAULT_CONFIG_TAB = 'institucional';

export function configSectionOf(tab: string | null | undefined): ConfigSection {
    const t = tab || DEFAULT_CONFIG_TAB;
    return CONFIG_SECTIONS.find(s => s.tabs.some(x => x.id === t)) || CONFIG_SECTIONS[CONFIG_SECTIONS.length - 1];
}

export function isConfigTab(tab: string): boolean {
    return CONFIG_SECTIONS.some(s => s.tabs.some(x => x.id === tab));
}

export function configSection(id: ConfigSection['id']): ConfigSection {
    return CONFIG_SECTIONS.find(s => s.id === id)!;
}
