/** URL de imagen dibujable en <canvas>: las de otro host pasan por /api/image-proxy
 *  (mismo origen), así el lienzo no queda «contaminado» y se puede exportar. */
export function toLocalProxy(url: string | null | undefined): string {
    if (!url) return '';
    try {
        if (typeof window !== 'undefined' && url.startsWith('http')) {
            const parsed = new URL(url);
            if (parsed.hostname !== window.location.hostname) {
                return `/api/image-proxy?url=${encodeURIComponent(url)}`;
            }
        }
    } catch { }
    return url;
}
