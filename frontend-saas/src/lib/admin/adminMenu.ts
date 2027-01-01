import { type LucideIcon } from 'lucide-react';
import {
    LayoutDashboard,
    Settings,
    Shield,
    Wrench,
    Briefcase,
    CreditCard,
    Bell,
    Palette,
    Library,
    MessageSquareHeart,
    Building2,
    BookOpen,
    Code2,
    Coins,
    TrendingUp,
    Filter,
    ClipboardCheck,
    Layers,
    MessageCircle,
    Bot,
    Globe,
    Sparkles,
    Telescope,
    WalletCards,
} from 'lucide-react';
import { configSection } from '@/lib/admin/configSections';

/**
 * Menú del SuperAdmin: única fuente para el Sidebar (components/admin/Sidebar.tsx) y el buscador
 * Ctrl+K (components/admin/CommandPalette.tsx). Agrupado por para qué entra el SuperAdmin
 * (decisión 2026-12-02). Un href con ?tab= apunta a una pestaña de Configuración; `tabs` marca el
 * acceso activo con cualquiera de esas pestañas (ver isHrefActive en el Sidebar).
 */
export interface AdminMenuSubItem { href: string; label: string }
export interface AdminMenuItem { href: string; icon: LucideIcon; label: string; tabs?: string[]; subItems?: AdminMenuSubItem[] }
export interface AdminMenuSection { title: string; items: AdminMenuItem[] }

export const ADMIN_MENU: AdminMenuSection[] = [
    {
        title: 'Crematorios',
        items: [
            { href: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
            { href: '/dashboard/tenants', icon: Building2, label: 'Crematorios' },
        ]
    },
    {
        title: 'Ingresos',
        items: [
            {
                href: '/dashboard/suscripciones',
                icon: CreditCard,
                label: 'Cobros',
                subItems: [
                    { href: '/dashboard/suscripciones', label: 'Panel de cobros' },
                    { href: '/dashboard/compras', label: 'Todas las compras' },
                    { href: '/dashboard/suscripciones/listado', label: 'Suscripciones' },
                    { href: '/dashboard/transacciones', label: 'Transacciones' },
                    { href: '/dashboard/recibos', label: 'Recibos' },
                    { href: '/dashboard/suscripciones/cupones', label: 'Cupones de descuento' },
                ]
            },
            { href: '/dashboard/planes', icon: Layers, label: 'Planes' },
            { href: '/dashboard/creditos-ia', icon: Coins, label: 'Créditos' },
            { href: '/dashboard/centro-costos', icon: WalletCards, label: 'Centro de costos' },
        ]
    },
    {
        title: 'Crecimiento',
        items: [
            { href: '/dashboard/negocio', icon: TrendingUp, label: 'Métricas del negocio' },
            { href: '/dashboard/catalogos', icon: Filter, label: 'KPIs del catálogo' },
            { href: '/dashboard/estudio-mercado', icon: Telescope, label: 'Estudio de mercado' },
            { href: '/dashboard/diagnosticos', icon: ClipboardCheck, label: 'Diagnóstico 360°' },
        ]
    },
    {
        title: 'Familias y memoriales',
        items: [
            {
                href: '/dashboard/memorials',
                icon: BookOpen,
                label: 'Memoriales',
                subItems: [
                    { href: '/dashboard/memorials', label: 'Listado de memoriales' },
                    { href: '/dashboard/fondos-globales', label: 'Fondos y temas' },
                ]
            },
            // Una veterinaria puede asociarse a varios crematorios: se gestionan desde la tabla.
            { href: '/dashboard/veterinaries', icon: Briefcase, label: 'Veterinarias' },
            { href: '/dashboard/mensajes-despedida', icon: MessageSquareHeart, label: 'Mensajes de despedida' },
        ]
    },
    {
        title: 'Contenido',
        items: [
            {
                href: '/dashboard/disenos',
                icon: Palette,
                label: 'Plantillas y diseños',
                subItems: [
                    { href: '/dashboard/disenos', label: 'Certificados de cremación' },
                    { href: '/dashboard/despedidas', label: 'Tarjetas de homenaje' },
                    { href: '/dashboard/plantillas-imagen', label: 'Diseños gráficos (Canvas)' },
                    { href: '/dashboard/videos-homenaje', label: 'Videos de homenaje' },
                ]
            },
            { href: '/dashboard/biblioteca', icon: Library, label: 'Biblioteca de medios' },
            { href: '/dashboard/configuracion?tab=general', icon: Globe, label: 'Sitio web vinzer.cl', tabs: configSection('web').tabs.map(t => t.id) },
            {
                href: '/dashboard/configuracion?tab=panel',
                icon: Sparkles,
                label: 'Personalización',
                subItems: configSection('crematorios').tabs.map(t => ({ href: `/dashboard/configuracion?tab=${t.id}`, label: t.label })),
            },
        ]
    },
    {
        title: 'Integraciones',
        items: [
            { href: '/dashboard/widgets', icon: Code2, label: 'Widgets web' },
            { href: '/dashboard/configuracion?tab=whatsapp_evo', icon: MessageCircle, label: 'WhatsApp automático' },
            { href: '/dashboard/configuracion?tab=ai', icon: Bot, label: 'Plataformas IA' },
        ]
    },
    {
        title: 'Sistema',
        items: [
            {
                href: '/dashboard/roles',
                icon: Shield,
                label: 'Roles',
                subItems: [
                    { href: '/dashboard/roles', label: 'Roles del sistema' },
                    { href: '/dashboard/roles-blueprint', label: 'Módulos por rol (Blueprint)' },
                ]
            },
            { href: '/dashboard/notificaciones', icon: Bell, label: 'Notificaciones' },
            {
                href: '/dashboard/mantencion',
                icon: Wrench,
                label: 'Mantención',
                subItems: [
                    { href: '/dashboard/mantencion', label: 'Panel general' },
                    { href: '/dashboard/mantencion/logs', label: 'Logs del sistema' },
                ]
            },
            { href: '/dashboard/configuracion', icon: Settings, label: 'Configuración', tabs: configSection('sistema').tabs.map(t => t.id) },
        ]
    },
];
