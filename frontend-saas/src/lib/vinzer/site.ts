/**
 * URL pública del sitio de marketing de Vinzer (canonical, Open Graph, JSON-LD,
 * sitemap). NEXT_PUBLIC_VINZER_URL se hornea en el build (Dockerfile ARG);
 * el fallback es el dominio de producción.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_VINZER_URL || 'https://vinzer.cl').replace(/\/$/, '');

/** URL absoluta para una ruta del sitio: siteUrl('/tour') -> https://vinzer.cl/tour */
export const siteUrl = (path = ''): string => `${SITE_URL}${path}`;

/**
 * Textos SEO de la portada de vinzer.cl. Viven solo en el código (decisión 2026-12-02): la base de
 * datos guarda únicamente la imagen al compartir (Admin → Sitio web vinzer.cl → Imagen al compartir).
 */
export const HOME_TITLE = 'Vinzer | Software de gestión para crematorios de mascotas';
export const HOME_DESCRIPTION = 'Gestiona tu crematorio de mascotas con Vinzer: órdenes, trazabilidad por etapas, seguimiento para familias, certificados PDF, catálogo y control operativo en una sola plataforma.';
/** Imagen al compartir por defecto (1200×630) cuando el admin no eligió otra. */
export const DEFAULT_OG_IMAGE = '/images/og-image-vinzer.jpg';
