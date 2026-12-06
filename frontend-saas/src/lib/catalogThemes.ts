/**
 * Temas del catálogo de planes (PRO / ULTRA). Backend: app/services/catalog_themes.py.
 * El SuperAdmin crea los temas (portada + diseño de planes) y asigna uno por crematorio;
 * el crematorio solo edita el título, la frase y los 4 sellos de la portada.
 */
import { Clock, Eye, Heart, Leaf, MapPin, PawPrint, ShieldCheck, Star, type LucideIcon } from 'lucide-react';

export type CatalogLayout = 'rows' | 'cards' | 'featured';

export interface CatalogTheme {
    id: string;
    layout: CatalogLayout;
    portrait_url: string;
    landscape_url: string;
    /** % del velo claro sobre la portada (0–70) */
    veil: number;
}

export interface CatalogBadge { icon: string; title: string; text: string }

export interface CatalogHero {
    title: string;
    subtitle: string;
    badges: CatalogBadge[];
}

export const LAYOUT_META: Record<CatalogLayout, { label: string; hint: string }> = {
    rows: { label: 'Filas', hint: 'Foto, lo que incluye y precio en una fila. Ideal con 3 a 6 planes.' },
    cards: { label: 'Tarjetas', hint: 'Tarjetas verticales de 2 o 3 por fila. Se lee como una vitrina; muy cómodo en celular.' },
    featured: { label: 'Destacado', hint: 'El plan «Más solicitado» grande arriba y los demás en tarjetas (sin plan destacado = tarjetas).' },
};

export const BADGE_ICONS: Record<string, { icon: LucideIcon; label: string }> = {
    heart: { icon: Heart, label: 'Corazón' },
    shield: { icon: ShieldCheck, label: 'Escudo' },
    leaf: { icon: Leaf, label: 'Hoja' },
    map: { icon: MapPin, label: 'Ubicación' },
    clock: { icon: Clock, label: 'Reloj' },
    star: { icon: Star, label: 'Estrella' },
    paw: { icon: PawPrint, label: 'Huella' },
    eye: { icon: Eye, label: 'Seguimiento' },
};

export const badgeIcon = (key?: string | null): LucideIcon => BADGE_ICONS[key || '']?.icon || Heart;
