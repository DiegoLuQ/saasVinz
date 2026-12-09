import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
    LogOut,
    Shield,
    ChevronLeft,
    ChevronRight,
    ChevronDown,
    Search,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAdminMetadata, useAdminSaasConfig } from '@/hooks/useAdminBootstrap';
import { getImageUrl } from '@/lib/admin/api';
import { DEFAULT_CONFIG_TAB } from '@/lib/admin/configSections';
import { ADMIN_MENU } from '@/lib/admin/adminMenu';
import { openCommandPalette } from '@/components/admin/CommandPalette';
import { useAdminMenuBadges, type AdminMenuBadges } from '@/hooks/useAdminMenuBadges';

/** Contador de pendientes por enlace del menú (un submenú muestra la suma de sus hijos). */
const BADGES: Record<string, { key: keyof AdminMenuBadges; tone: string; title: string }> = {
    '/dashboard/transacciones': { key: 'billing_pending', tone: 'bg-amber-500 text-black', title: 'Pagos por confirmar' },
    '/dashboard/creditos-ia': { key: 'ai_credit_requests', tone: 'bg-sky-500 text-white', title: 'Compras de créditos por aprobar' },
    '/dashboard/centro-costos': { key: 'expenses_due', tone: 'bg-amber-500 text-black', title: 'Gastos vencidos o por vencer' },
    '/dashboard/memorials': { key: 'memorial_leads', tone: 'bg-violet-500 text-white', title: 'Memoriales esperando el pago' },
    '/dashboard/diagnosticos': { key: 'diagnostic_leads', tone: 'bg-emerald-500 text-black', title: 'Diagnósticos sin contactar' },
    '/dashboard/notificaciones': { key: 'unread_notifications', tone: 'bg-red-500 text-white', title: 'Notificaciones sin leer' },
    '/dashboard/configuracion?tab=whatsapp_evo': { key: 'whatsapp_down', tone: 'bg-red-500 text-white', title: 'WhatsApp automático no responde' },
};

function CountPill({ value, tone, title }: { value: number | boolean; tone: string; title: string }) {
    if (!value) return null;
    const text = value === true ? '!' : value > 9 ? '9+' : String(value);
    return (
        <span title={title} className={`${tone} text-[10px] font-black px-1.5 py-0.5 rounded-full min-w-[18px] text-center leading-none`}>
            {text}
        </span>
    );
}

interface SidebarProps {
    onLogout: () => void;
    isCollapsed: boolean;
    setIsCollapsed: (value: boolean) => void;
    /* En <lg el sidebar es un drawer off-canvas: estas props controlan su apertura */
    isMobileOpen: boolean;
    onMobileClose: () => void;
    /** ?tab= de la URL (Configuración Global): marca activo el acceso directo a esa pestaña. */
    currentTab?: string | null;
}

export default function Sidebar({ onLogout, isCollapsed: isCollapsedProp, setIsCollapsed, isMobileOpen, onMobileClose, currentTab = null }: SidebarProps) {
    const pathname = usePathname();

    // Con el drawer móvil abierto el sidebar se muestra siempre expandido
    // (labels visibles), aunque la preferencia guardada de desktop sea colapsado.
    const isCollapsed = isCollapsedProp && !isMobileOpen;

    // Cerrar el drawer móvil al navegar a otra página
    React.useEffect(() => {
        onMobileClose();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pathname]);

    const metadata = useAdminMetadata();
    const saasConfig = useAdminSaasConfig();
    const badges = useAdminMenuBadges();
    // Notificaciones: el bootstrap ya trae el conteo (y SSE lo sube al instante); los demás, del endpoint liviano.
    const badgeOf = (href: string): number | boolean => {
        const b = BADGES[href];
        if (!b) return 0;
        if (b.key === 'unread_notifications') return metadata?.unread_notifications ?? badges?.unread_notifications ?? 0;
        return badges?.[b.key] ?? 0;
    };
    const sumOf = (subs: { href: string }[]) => subs.reduce((n, s) => {
        const v = badgeOf(s.href);
        return n + (typeof v === 'number' ? v : v ? 1 : 0);
    }, 0);

    const sections = ADMIN_MENU;


    const allItems = React.useMemo(() => sections.flatMap(s => s.items), [sections]);

    // Configuración es una sola página dividida en secciones (lib/admin/configSections.ts): un acceso con
    // `tabs` se marca con cualquiera de esas pestañas; uno con ?tab= solo con la suya.
    const isHrefActive = (href: string, tabs?: string[]) => {
        const [path, query] = href.split('?');
        if (pathname !== path) return false;
        const open = currentTab || (path === '/dashboard/configuracion' ? DEFAULT_CONFIG_TAB : null);
        if (tabs) return !!open && tabs.includes(open);
        const t = new URLSearchParams(query || '').get('tab');
        return t ? open === t : true;
    };

    const [openMenus, setOpenMenus] = useState<string[]>([]);

    const toggleMenu = (label: string) => {
        setOpenMenus(prev =>
            prev.includes(label) ? prev.filter(m => m !== label) : [...prev, label]
        );
    };

    // Auto-open menus that contain the current path
    React.useEffect(() => {
        const activeMenus = allItems
            .filter(item => 'subItems' in item && item.subItems?.some(sub => isHrefActive(sub.href)))
            .map(item => item.label);

        if (activeMenus.length === 0) return;

        setOpenMenus(prev => {
            // Idempotent: if every active menu is already open, return the
            // same reference so React bails out of the re-render. Without
            // this, `Array.from(new Set(...))` produces a new array on every
            // render and feeds an infinite loop whenever `allItems` changes
            // reference upstream.
            if (activeMenus.every(label => prev.includes(label))) return prev;
            return Array.from(new Set([...prev, ...activeMenus]));
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pathname, allItems, currentTab]);

    return (
        <>
        {/* Backdrop del drawer móvil */}
        {isMobileOpen && (
            <div
                className="fixed inset-0 bg-black/60 backdrop-blur-sm z-20 lg:hidden"
                onClick={onMobileClose}
                aria-hidden="true"
            />
        )}
        <motion.aside
            initial={false}
            animate={{ width: isCollapsed ? '80px' : '288px' }}
            transition={{ duration: 0.5, ease: "easeInOut" }}
            /* max-lg: drawer off-canvas de ancho fijo (el ! pisa el width inline de
               framer-motion); en lg+ se mantiene el comportamiento colapsable */
            className={`bg-[#0a192f] border-r border-white/5 flex flex-col fixed h-full z-30
                max-lg:!w-72 max-lg:transition-transform max-lg:duration-300
                ${isMobileOpen ? 'max-lg:translate-x-0' : 'max-lg:-translate-x-full'}`}
        >
            {/* Header / Logo */}
            <div className={`p-6 border-b border-white/5 flex items-center ${isCollapsed ? 'justify-center' : 'justify-between'}`}>
                <div className="flex items-center gap-3">
                    <div className={`shrink-0 w-10 h-10 rounded-xl flex items-center justify-center overflow-hidden ${saasConfig?.logo ? 'bg-white/5 border border-white/10' : 'bg-primary shadow-lg shadow-primary/20'}`}>
                        {saasConfig?.logo ? (
                            <img
                                src={getImageUrl(saasConfig.logo)}
                                alt="SaaS Logo"
                                className="w-full h-full object-contain p-1"
                            />
                        ) : (
                            <Shield className="text-white" size={24} />
                        )}
                    </div>
                    {!isCollapsed && (
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ duration: 0.3, delay: 0.2 }}
                            className="whitespace-nowrap"
                        >
                            <h1 className="font-bold text-white tracking-tight text-sm uppercase truncate max-w-[160px]">
                                {saasConfig?.name || 'SAAS ADMIN'}
                            </h1>
                            <p className="text-[9px] text-white/40 uppercase font-bold tracking-widest">Creator Portal</p>
                        </motion.div>
                    )}
                </div>
            </div>

            {/* Toggle Button (solo desktop: en móvil el drawer se cierra con el backdrop) */}
            <button
                onClick={() => setIsCollapsed(!isCollapsed)}
                className="hidden lg:block absolute -right-3 top-20 bg-primary text-white p-1 rounded-full shadow-lg z-40 hover:scale-110 active:scale-95 transition-all"
            >
                {isCollapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
            </button>

            {/* Buscador Ctrl+K (components/admin/CommandPalette.tsx) */}
            <div className={isCollapsed ? 'px-4 pt-4 flex justify-center' : 'px-4 pt-4'}>
                <button
                    type="button"
                    onClick={() => { onMobileClose(); openCommandPalette(); }}
                    title="Buscar (Ctrl K)"
                    className={`flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 text-white/40 hover:text-white hover:bg-white/10 transition-colors ${isCollapsed ? 'p-2.5' : 'w-full px-3 py-2'}`}
                >
                    <Search size={16} />
                    {!isCollapsed && (
                        <>
                            <span className="flex-1 text-left text-xs font-medium">Buscar…</span>
                            <kbd className="text-[10px] font-bold border border-white/10 rounded px-1.5 py-0.5">Ctrl K</kbd>
                        </>
                    )}
                </button>
            </div>

            {/* Nav Items */}
            <nav className="flex-1 p-4 mt-4 overflow-y-auto custom-scrollbar">
                {sections.map((section, idx) => (
                    <div key={section.title} className={idx > 0 ? (isCollapsed ? 'mt-3 pt-3 border-t border-white/5' : 'mt-5') : ''}>
                        {!isCollapsed && (
                            <div className="px-3 pb-2 text-[10px] uppercase font-bold text-white/30 tracking-widest">
                                {section.title}
                            </div>
                        )}
                        <div className="space-y-2">
                {section.items.map((item: any) => {
                    const isActive = isHrefActive(item.href, item.tabs) || (item.subItems?.some((s: any) => isHrefActive(s.href)));
                    const isSubMenuOpen = openMenus.includes(item.label);
                    const Icon = item.icon;


                    if (item.subItems && !isCollapsed) {
                        return (
                            <div key={item.label} className="space-y-1">
                                <button
                                    onClick={() => toggleMenu(item.label)}
                                    className={`w-full flex items-center justify-between px-3 py-3 rounded-xl transition-all font-medium group relative ${isActive
                                        ? 'bg-primary/10 text-white border border-white/5'
                                        : 'text-white/50 hover:text-white hover:bg-white/5'
                                        }`}
                                >
                                    <div className="flex items-center gap-3">
                                        <Icon size={20} className={isActive ? 'text-primary' : 'group-hover:text-white transition-colors'} />
                                        <span className="text-sm">{item.label}</span>
                                    </div>
                                    {!isSubMenuOpen && (
                                        <span className="ml-auto mr-2"><CountPill value={sumOf(item.subItems)} tone="bg-amber-500 text-black" title="Pendientes en esta sección" /></span>
                                    )}
                                    <ChevronDown
                                        size={14}
                                        className={`transition-transform duration-300 ${isSubMenuOpen ? 'rotate-180' : ''} text-white/20`}
                                    />
                                </button>

                                <AnimatePresence>
                                    {isSubMenuOpen && (
                                        <motion.div
                                            initial={{ height: 0, opacity: 0 }}
                                            animate={{ height: 'auto', opacity: 1 }}
                                            exit={{ height: 0, opacity: 0 }}
                                            className="overflow-hidden bg-black/20 rounded-xl"
                                        >
                                                            {item.subItems.map((sub: any) => (
                                                <Link
                                                    key={sub.href}
                                                    href={sub.href}
                                                    className={`flex items-center gap-3 pl-11 pr-3 py-2 text-xs font-bold transition-all ${isHrefActive(sub.href) ? 'text-primary' : 'text-white/30 hover:text-white'
                                                        }`}
                                                >
                                                    <div className={`w-1 h-1 rounded-full ${isHrefActive(sub.href) ? 'bg-primary shadow-[0_0_8px_rgba(var(--primary-rgb),0.5)]' : 'bg-white/10'}`} />
                                                    <span className="flex-1">{sub.label}</span>
                                                    {BADGES[sub.href] && <CountPill value={badgeOf(sub.href)} tone={BADGES[sub.href].tone} title={BADGES[sub.href].title} />}
                                                </Link>
                                            ))}
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>
                        );
                    }

                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            title={isCollapsed ? item.label : ''}
                            className={`flex items-center gap-3 px-3 py-3 rounded-xl transition-all font-medium group relative ${isActive
                                ? 'bg-primary/10 text-white border border-primary/20 shadow-sm'
                                : 'text-white/50 hover:text-white hover:bg-white/5'
                                }`}
                        >
                            <Icon size={20} className={isActive ? 'text-primary' : 'group-hover:text-white transition-colors'} />
                            {/* Menú colapsado: un punto avisa que hay pendientes */}
                            {isCollapsed && (item.subItems ? sumOf(item.subItems) : badgeOf(item.href)) ? (
                                <span className="absolute top-2 left-7 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-[#0a192f]" />
                            ) : null}
                            {!isCollapsed && (
                                <motion.span
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    transition={{ duration: 0.3, delay: 0.2 }}
                                    className="whitespace-nowrap text-sm flex-1 flex justify-between items-center"
                                >
                                    {item.label}
                                    {BADGES[item.href] && <CountPill value={badgeOf(item.href)} tone={BADGES[item.href].tone} title={BADGES[item.href].title} />}
                                </motion.span>
                            )}

                            {/* Tooltip for collapsed mode */}
                            {isCollapsed && (
                                <div className="absolute left-full ml-4 px-3 py-2 bg-primary text-white text-xs rounded-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity whitespace-nowrap z-50 shadow-xl border border-white/10">
                                    {item.label}
                                    {item.subItems && (
                                        <div className="mt-2 pt-2 border-t border-white/10 space-y-1">
                                            {item.subItems.map((s: any) => (
                                                <div key={s.href} className="text-[10px] text-white/60">• {s.label}</div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                        </Link>
                    );
                })}
                        </div>
                    </div>
                ))}
            </nav>

            {/* Logout Button */}
            <div className="p-4 border-t border-white/5">
                <button
                    onClick={onLogout}
                    className={`flex items-center gap-3 px-3 py-3 text-red-400 hover:text-red-300 hover:bg-red-500/5 rounded-xl transition-all font-bold w-full group relative ${isCollapsed ? 'justify-center' : ''}`}
                >
                    <LogOut size={20} />
                    {!isCollapsed && (
                        <motion.span
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ duration: 0.3, delay: 0.2 }}
                            className="text-sm"
                        >
                            Cerrar Sesión
                        </motion.span>
                    )}

                    {isCollapsed && (
                        <div className="absolute left-full ml-4 px-3 py-2 bg-red-500 text-white text-xs rounded-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity whitespace-nowrap z-50 shadow-xl border border-red-500/10">
                            Cerrar Sesión
                        </div>
                    )}
                </button>
            </div>
        </motion.aside>
        </>
    );
}
