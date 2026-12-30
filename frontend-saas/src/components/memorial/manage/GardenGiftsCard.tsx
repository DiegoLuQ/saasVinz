"use client";

/**
 * «Regalos en el jardín»: lo que las visitas dejaron en jardin.vinzer.cl. El regalo ya se ve; su
 * nombre y mensaje solo cuando la familia los aprueba. No se muestra si no hay regalos.
 * Backend: services/garden_gifts.py, /memorials/{uuid}/manage/gifts.
 */
import { useEffect, useState } from 'react';
import { Check, Gift, Loader2, Trash2 } from 'lucide-react';
import type { Locale } from '@/lib/translations';
import { cardClass, mutedClass, primaryBtn, secondaryBtn, titleClass } from './ui';

type GardenGift = { id: string; kind: string; from: string | null; text: string | null; at: string; pending: boolean };
type Data = { total: number; gifts: GardenGift[] };
type Props = { uuid: string; accessKey: string; isDark: boolean; locale: Locale };

/** Mismas claves que el jardín y garden_gifts.KINDS: [español, inglés, dibujo] */
const KINDS: Record<string, [string, string, string]> = {
    hueso: ['Hueso', 'Bone', '🦴'],
    pelota: ['Pelota', 'Ball', '🎾'],
    peluche: ['Peluche', 'Stuffed toy', '🧸'],
    raton: ['Ratoncito', 'Toy mouse', '🐭'],
    pescado: ['Pescadito', 'Little fish', '🐟'],
    ramo: ['Ramo de flores', 'Bouquet', '💐'],
    corazon: ['Corazón', 'Heart', '💛'],
    estrella: ['Estrella', 'Star', '⭐'],
};
const STEP = 6;

export default function GardenGiftsCard({ uuid, accessKey, isDark, locale }: Props) {
    const es = locale === 'es';
    const url = `/api/internal/memorials/${uuid}/manage/gifts`;
    const [data, setData] = useState<Data | null>(null);
    const [shown, setShown] = useState(STEP);
    const [busy, setBusy] = useState<string | null>(null);
    const [toRemove, setToRemove] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;
        fetch(url, { headers: { 'access-key': accessKey } })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (alive && d) setData(d); })
            .catch(() => undefined);
        return () => { alive = false; };
    }, [url, accessKey]);

    if (!data || data.total === 0) return null;

    const send = async (id: string, method: 'PATCH' | 'DELETE') => {
        setBusy(id);
        setError(null);
        try {
            const r = await fetch(`${url}/${id}`, {
                method,
                headers: { 'Content-Type': 'application/json', 'access-key': accessKey },
                body: method === 'PATCH' ? JSON.stringify({ approved: true }) : undefined,
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : '');
            setData(j);
            setToRemove(null);
        } catch (e) {
            setError((e instanceof Error && e.message) || (es ? 'No se pudo guardar. Inténtalo de nuevo.' : 'Could not save. Please try again.'));
        } finally {
            setBusy(null);
        }
    };

    const pending = data.gifts.filter((g) => g.pending).length;
    // Los pendientes (vienen primero) se ven siempre todos
    const visible = data.gifts.slice(0, Math.max(shown, pending));
    const day = (iso: string) => new Date(iso).toLocaleDateString(es ? 'es-CL' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric' });

    return (
        <section className={cardClass(isDark)} aria-label={es ? 'Regalos en el jardín' : 'Gifts in the garden'}>
            <h2 className={`${titleClass(isDark)} flex items-center gap-2`}>
                <Gift size={18} className="text-amber-500" aria-hidden />
                {es ? 'Regalos en el jardín' : 'Gifts in the garden'}
                <span className={`text-sm font-semibold ${mutedClass(isDark)}`}>({data.total})</span>
            </h2>
            <p className={`mt-1 text-sm ${mutedClass(isDark)}`}>
                {pending > 0
                    ? (es
                        ? `${pending} ${pending === 1 ? 'regalo trae' : 'regalos traen'} un nombre o mensaje por aprobar. El regalo ya se ve en el jardín; sus palabras, cuando las apruebes.`
                        : `${pending} ${pending === 1 ? 'gift has' : 'gifts have'} a name or message to approve. The gift is already in the garden; its words appear once you approve them.`)
                    : (es ? 'Lo que las visitas dejaron en su lugar.' : 'What visitors left at their place.')}
            </p>
            <ul className="mt-4 space-y-3">
                {visible.map((g) => {
                    const [nameEs, nameEn, icon] = KINDS[g.kind] ?? [g.kind, g.kind, '🎁'];
                    const label = es ? nameEs : nameEn;
                    const working = busy === g.id;
                    return (
                        <li key={g.id} className={`rounded-2xl border p-4 ${g.pending ? 'border-amber-500/40 bg-amber-500/[0.06]' : isDark ? 'border-white/10' : 'border-slate-200'}`}>
                            <div className="flex items-start gap-3">
                                <span className="text-2xl leading-none" aria-hidden>{icon}</span>
                                <div className="min-w-0 flex-1">
                                    <p className={`text-sm font-semibold break-words ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                                        {label}{g.from && <span className="font-normal"> · {es ? 'de' : 'from'} {g.from}</span>}
                                    </p>
                                    {g.text && <p className={`mt-1 text-sm break-words ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{g.text}</p>}
                                    <p className={`mt-1 text-xs ${mutedClass(isDark)}`}>{day(g.at)}</p>
                                </div>
                            </div>
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                {toRemove === g.id ? (
                                    <>
                                        <span className={`text-sm ${mutedClass(isDark)}`}>{es ? '¿Quitar este regalo? No se puede deshacer.' : 'Remove this gift? This cannot be undone.'}</span>
                                        <button type="button" disabled={working} onClick={() => send(g.id, 'DELETE')} className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60">
                                            {working && <Loader2 size={15} className="animate-spin" aria-hidden />} {es ? 'Sí, quitar' : 'Yes, remove'}
                                        </button>
                                        <button type="button" disabled={working} onClick={() => setToRemove(null)} className={secondaryBtn(isDark)}>{es ? 'Cancelar' : 'Cancel'}</button>
                                    </>
                                ) : (
                                    <>
                                        {g.pending && (
                                            <button type="button" disabled={working} onClick={() => send(g.id, 'PATCH')} className={`${primaryBtn} disabled:opacity-60`}>
                                                {working ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Check size={15} aria-hidden />} {es ? 'Aprobar' : 'Approve'}
                                            </button>
                                        )}
                                        <button type="button" disabled={working} onClick={() => setToRemove(g.id)} aria-label={`${es ? 'Quitar' : 'Remove'}: ${label}`} className={`${secondaryBtn(isDark)} disabled:opacity-60`}>
                                            <Trash2 size={15} aria-hidden /> {es ? 'Quitar' : 'Remove'}
                                        </button>
                                    </>
                                )}
                            </div>
                        </li>
                    );
                })}
            </ul>
            {visible.length < data.gifts.length && (
                <button type="button" onClick={() => setShown(visible.length + STEP)} className={`${secondaryBtn(isDark)} mt-3 w-full`}>
                    {es ? `Ver más (${data.gifts.length - visible.length})` : `See more (${data.gifts.length - visible.length})`}
                </button>
            )}
            {error && <p role="alert" className="mt-3 text-sm font-medium text-red-500">{error}</p>}
        </section>
    );
}
