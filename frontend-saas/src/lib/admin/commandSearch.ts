import { type LucideIcon, Building2 } from 'lucide-react';
import { ADMIN_MENU } from '@/lib/admin/adminMenu';
import { CONFIG_SECTIONS } from '@/lib/admin/configSections';

/**
 * Buscador Ctrl+K del SuperAdmin (components/admin/CommandPalette.tsx). Las entradas salen del mismo
 * menú (ADMIN_MENU), de las pestañas de Configuración (CONFIG_SECTIONS) y de los crematorios del
 * bootstrap: al agregar algo al menú aparece solo en el buscador.
 */
export interface CommandEntry {
    href: string;
    label: string;
    /** Dónde está (sección del menú o «Crematorio»), se muestra a la derecha. */
    group: string;
    icon: LucideIcon;
    /** Texto extra que también se busca (slug, RUT, correo…). */
    keywords?: string;
}

export const TENANT_GROUP = 'Crematorio';

export const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function menuEntries(): CommandEntry[] {
    const out: CommandEntry[] = [];
    const seen = new Set<string>();
    const add = (e: CommandEntry) => {
        if (seen.has(e.href)) return;
        seen.add(e.href);
        out.push(e);
    };
    for (const sec of ADMIN_MENU) {
        for (const it of sec.items) {
            if (it.subItems?.length) {
                for (const sub of it.subItems) add({ href: sub.href, label: sub.label, group: `${sec.title} · ${it.label}`, icon: it.icon });
            } else {
                add({ href: it.href, label: it.label, group: sec.title, icon: it.icon });
            }
        }
    }
    // Pestañas de Configuración sin acceso propio en el menú (p. ej. «Hero Section», «Respaldos»)
    for (const sec of CONFIG_SECTIONS) {
        for (const t of sec.tabs) add({ href: `/dashboard/configuracion?tab=${t.id}`, label: t.label, group: sec.title, icon: t.icon });
    }
    return out;
}

export function tenantEntries(tenants: { name: string; slug: string; email?: string; rut?: string }[]): CommandEntry[] {
    return tenants.map(t => ({
        href: `/dashboard/tenants/${t.slug}`,
        label: t.name,
        group: TENANT_GROUP,
        icon: Building2,
        keywords: [t.slug, t.email, t.rut].filter(Boolean).join(' '),
    }));
}

/** 0 = no coincide; más alto = mejor. Todas las palabras tienen que aparecer (sin tildes ni mayúsculas). */
function score(e: CommandEntry, words: string[]): number {
    const label = normalize(e.label);
    const hay = `${label} ${normalize(e.group)} ${normalize(e.keywords || '')}`;
    if (!words.every(w => hay.includes(w))) return 0;
    const q = words.join(' ');
    if (label === q) return 100;
    if (label.startsWith(q)) return 80;
    if (words.every(w => label.includes(w))) return 60;
    return 30;
}

/** Sin texto: las secciones del menú (sin crematorios). Con texto: mejores coincidencias primero. */
export function searchCommands(entries: CommandEntry[], query: string, limit = 12): CommandEntry[] {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    if (!words.length) return entries.filter(e => e.group !== TENANT_GROUP).slice(0, limit);
    return entries
        .map((e, i) => ({ e, s: score(e, words), i }))
        .filter(x => x.s > 0)
        .sort((a, b) => b.s - a.s || a.i - b.i)
        .slice(0, limit)
        .map(x => x.e);
}
