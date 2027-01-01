"use client";

/**
 * «Mostrar en el Jardín Vinzer» (jardin.vinzer.cl) en la gestión familiar. En los memoriales
 * creados en Vinzer viene activado (casilla de /crear); en los de crematorios, apagado. La familia lo
 * activa o lo retira cuando quiera. No se muestra si el jardín está apagado, o si el
 * crematorio no participa y la mascota aún no tiene lugar (el que ya existe es perpetuo). Backend: services/garden.py, GET/PUT /memorials/{uuid}/manage/garden.
 */
import { useEffect, useState } from 'react';
import { ExternalLink, Loader2, TreePine } from 'lucide-react';
import type { Locale } from '@/lib/translations';

// Tarjeta destacada: verde propio, igual en modo claro y oscuro, para que la familia la note.
const btn = 'inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-colors disabled:opacity-60';
const mainBtn = `${btn} bg-amber-300 text-emerald-950 shadow-lg shadow-black/20 hover:bg-amber-200`;
const softBtn = `${btn} border border-white/50 text-white hover:bg-white/15`;

type Status = { available: boolean; authorized: boolean; visible: boolean; hidden: boolean; is_private: boolean; pending?: boolean; digest: boolean; digest_available: boolean; url: string };
type Props = { uuid: string; accessKey: string; petName: string; locale: Locale; onChange?: () => void };

export default function GardenCard({ uuid, accessKey, petName, locale, onChange }: Props) {
    const es = locale === 'es';
    const url = `/api/internal/memorials/${uuid}/manage/garden`;
    const [st, setSt] = useState<Status | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;
        fetch(url, { headers: { 'access-key': accessKey } })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (alive && d) setSt(d); })
            .catch(() => undefined);
        return () => { alive = false; };
    }, [url, accessKey]);

    if (!st?.available) return null;

    const save = async (change: { authorized: boolean } | { digest: boolean }) => {
        setSaving(true);
        setError(null);
        try {
            const r = await fetch(url, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'access-key': accessKey },
                body: JSON.stringify(change),
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : '');
            setSt(j);
            if ('authorized' in change) onChange?.();
        } catch (e) {
            setError((e instanceof Error && e.message) || (es ? 'No se pudo guardar. Inténtalo de nuevo.' : 'Could not save. Please try again.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <section className="rounded-3xl border border-emerald-400/60 bg-gradient-to-br from-emerald-700 to-emerald-950 p-5 sm:p-6 text-white shadow-lg shadow-emerald-950/30" aria-label={es ? 'Jardín Vinzer' : 'Vinzer Garden'}>
            <h2 className="flex items-center gap-3 text-xl font-bold text-white">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-300 text-emerald-950">
                    <TreePine size={20} aria-hidden />
                </span>
                {es ? `Un lugar para ${petName} en el jardín` : `A place for ${petName} in the garden`}
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-emerald-50">
                {es
                    ? 'El Jardín Vinzer es un jardín en 3D donde puedes caminar y visitar su lugar, junto a otras mascotas. Si lo activas, cualquier persona podrá ver su nombre, fotos, fechas, mensaje y las dedicatorias que hayas publicado.'
                    : 'The Vinzer Garden is a 3D garden where you can walk and visit their place, among other pets. If you turn it on, anyone can see their name, photos, dates, message and the dedications you have published.'}
            </p>
            {st.authorized && !st.visible && (
                <p className="mt-3 text-sm font-semibold text-amber-200">
                    {st.hidden
                        ? (es ? 'Vinzer ocultó este lugar por ahora. Escríbenos si tienes dudas.' : 'Vinzer has hidden this place for now. Write to us if you have any questions.')
                        : st.is_private
                        ? (es ? 'Ahora no se ve porque el memorial es privado.' : 'It is hidden now because the memorial is private.')
                        : st.pending
                        ? (es ? 'Está activado: se verá en el jardín cuando el memorial se publique.' : 'It is on: it will appear in the garden once the memorial is published.')
                        : (es ? 'Por ahora no se ve en el jardín.' : 'It is not visible in the garden for now.')}
                </p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
                {st.authorized ? (
                    <>
                        {st.visible && (
                            <a href={st.url} target="_blank" rel="noopener noreferrer" className={mainBtn}>
                                <ExternalLink size={15} aria-hidden /> {es ? 'Visitar su lugar' : 'Visit their place'}
                            </a>
                        )}
                        <button type="button" disabled={saving} onClick={() => save({ authorized: false })} className={softBtn}>
                            {saving && <Loader2 size={15} className="animate-spin" aria-hidden />} {es ? 'Retirar del jardín' : 'Remove from the garden'}
                        </button>
                    </>
                ) : (
                    <button type="button" disabled={saving || st.is_private} onClick={() => save({ authorized: true })} className={mainBtn}>
                        {saving && <Loader2 size={15} className="animate-spin" aria-hidden />} {es ? 'Mostrar en el jardín' : 'Show in the garden'}
                    </button>
                )}
            </div>
            {st.authorized && (st.digest_available || st.digest) && (
                <label className="mt-4 flex min-h-[44px] cursor-pointer items-start gap-3 border-t border-white/20 pt-4 text-sm text-emerald-50">
                    <input type="checkbox" checked={st.digest} disabled={saving} onChange={(e) => save({ digest: e.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-amber-300" />
                    <span>
                        <span className="font-semibold text-white">{es ? 'Avisarme una vez al día si le dejan algo' : 'Email me once a day if someone leaves something'}</span>
                        <span className="block text-xs">{es ? 'Un solo correo, y solo los días con novedades.' : 'A single email, only on days with news.'}</span>
                    </span>
                </label>
            )}
            {!st.authorized && st.is_private && (
                <p className="mt-2 text-xs text-emerald-50">{es ? 'Primero haz público el memorial.' : 'Make the memorial public first.'}</p>
            )}
            {error && <p role="alert" className="mt-3 text-sm font-semibold text-red-200">{error}</p>}
        </section>
    );
}
