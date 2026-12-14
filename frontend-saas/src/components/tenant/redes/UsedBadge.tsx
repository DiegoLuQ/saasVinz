/**
 * Marca «ya usada» en las fotos del Collage del mes y del Video de homenaje: en cuántos
 * collages / videos salió ya la mascota (backend: services/pet_appearances.py, campo `used`
 * de /image-templates/collage/photos y /videos/photos). Sin usos = no se muestra.
 */
import type { CollageItem } from '@/lib/tenant/imageTemplates';

export function usedText(used: CollageItem['used']): string | null {
    if (!used || (!used.collages && !used.videos)) return null;
    const parts = [
        used.collages ? `${used.collages} collage${used.collages === 1 ? '' : 's'}` : '',
        used.videos ? `${used.videos} video${used.videos === 1 ? '' : 's'}` : '',
    ].filter(Boolean);
    const last = used.last_at ? new Date(used.last_at).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
    return `Ya salió en ${parts.join(' y ')}${last ? ` (último: ${last})` : ''}`;
}

export default function UsedBadge({ used, small }: { used: CollageItem['used']; small?: boolean }) {
    const text = usedText(used);
    if (!text) return null;
    const n = (used?.collages || 0) + (used?.videos || 0);
    return (
        <span title={text} aria-label={text}
            className={`absolute top-1 right-1 rounded-full bg-amber-400 text-slate-900 font-black leading-none shadow group-hover:opacity-0 transition ${small ? 'px-1 py-0.5 text-[8px]' : 'px-1.5 py-0.5 text-[9px]'}`}>
            Usada{n > 1 ? ` ×${n}` : ''}
        </span>
    );
}
