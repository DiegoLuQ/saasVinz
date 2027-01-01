"use client";

/**
 * Mascotas del mismo contrato en la gestión familiar (Eterno 2, Infinito 3): cambiar de una a otra con el
 * mismo PIN, agregar otra, enlazarlas (páginas públicas y jardín) y ponerles nombre de familia.
 * Backend: services/memorial_contracts.py,
 * POST/PUT /memorials/{uuid}/manage/pets. Sin espacio para otra mascota y con una sola, no se muestra.
 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, ExternalLink, ImagePlus, Loader2, PawPrint, Plus, Trash2, X } from 'lucide-react';
import type { Locale } from '@/lib/translations';
import PhotoCropModal from '@/components/memorial/create/PhotoCropModal';
import type { ContractInfo } from '@/components/memorial/MemorialPlanUpgrade';
import FamilyNameField from '@/components/memorial/FamilyNameField';
import PartialDateInput from '@/components/public/PartialDateInput';
import { formatPrice } from '@/lib/memorialPlans';
import { isFuturePartialDate, partialAfter } from '@/lib/petDates';
import { saveGroup } from './FamilyNameConsent';
import { cardClass, mutedClass, primaryBtn, secondaryBtn, titleClass } from './ui';

const SPECIES: [string, string][] = [['Perro', 'Dog'], ['Gato', 'Cat'], ['Conejo', 'Rabbit'], ['Ave', 'Bird'], ['Hámster', 'Hamster'], ['Tortuga', 'Turtle'], ['Hurón', 'Ferret'], ['Otro', 'Other']];
const MAX_PHOTOS = 3; // igual que el servidor (memorial_signup.MAX_PHOTOS)

type Props = {
    uuid: string;
    accessKey: string;
    contract: ContractInfo;
    isDark: boolean;
    locale: Locale;
    /** Guarda lo pendiente antes de salir a otra mascota */
    onLeave: () => void | Promise<void>;
    onChange: (patch: Partial<ContractInfo>) => void;
};

const goTo = (uuid: string, pin: string) => {
    localStorage.setItem(`memorial_pin_${uuid}`, pin); // un solo PIN para todas
    window.location.href = `/memorials/m/${uuid}/gestion`;
};

export default function PetsCard({ uuid, accessKey, contract, isDark, locale, onLeave, onChange }: Props) {
    const en = locale === 'en';
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const { pets, max_pets: max, can_add_pet: canAdd, next_pet: next, show_group: shown } = contract;
    if (pets.length < 2 && !canAdd && !next && !contract.family_name) return null;
    const left = max - pets.length;

    const save = async (body: Parameters<typeof saveGroup>[2]) => {
        setSaving(true);
        setError(null);
        try {
            const j = await saveGroup(uuid, accessKey, body);
            onChange(j);
            return j;
        } catch (err) {
            setError((err instanceof Error && err.message) || (en ? 'Could not save. Please try again.' : 'No se pudo guardar. Inténtalo de nuevo.'));
            return null;
        } finally {
            setSaving(false);
        }
    };

    return (
        <section className={cardClass(isDark)} aria-label={en ? 'Your pets' : 'Tus mascotas'}>
            <h2 className={`${titleClass(isDark)} flex items-center gap-2`}>
                <PawPrint size={18} className="text-amber-500" aria-hidden /> {en ? 'Your pets' : 'Tus mascotas'}
            </h2>
            {pets.length > 1 && (
                <p className={`mt-1 text-sm ${mutedClass(isDark)}`}>
                    {en ? 'Choose which memorial you want to look after. The PIN is the same.' : 'Elige qué memorial quieres cuidar. El PIN es el mismo.'}
                </p>
            )}
            {pets.length > 1 && <div className="mt-4 flex flex-wrap gap-2">
                {pets.map((p) => (
                    <button key={p.uuid} type="button" aria-current={p.current || undefined} disabled={p.current}
                        onClick={async () => { await onLeave(); goTo(p.uuid, accessKey); }}
                        className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border py-1 pl-1 pr-4 text-sm font-semibold transition-colors ${p.current
                            ? (isDark ? 'border-amber-400 bg-amber-400/15 text-amber-100' : 'border-amber-500 bg-amber-50 text-amber-900')
                            : (isDark ? 'border-slate-600 text-slate-200 hover:bg-slate-700' : 'border-slate-300 text-slate-700 hover:bg-slate-50')}`}>
                        {p.image
                            ? <img src={p.image} alt="" className="h-9 w-9 rounded-full object-cover" />
                            : <span className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-500/20"><PawPrint size={16} aria-hidden /></span>}
                        {p.name} {p.current && <Check size={15} aria-hidden />}
                    </button>
                ))}
            </div>}
            {(canAdd || next) && (
                <AnotherPet canAdd={canAdd} left={left} next={next} paidBefore={!!next && (contract.offers[next.plan]?.credit ?? 0) > 0}
                    isDark={isDark} en={en} onAdd={() => setOpen(true)} />
            )}
            {pets.length > 1 && (
                <label className={`mt-4 flex cursor-pointer items-start gap-3 text-sm ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                    <input type="checkbox" className="mt-0.5 h-5 w-5 accent-amber-500" checked={shown} disabled={saving} onChange={(e) => save({ show_group: e.target.checked })} />
                    <span>
                        {en ? 'Link their memorials' : 'Enlazar sus memoriales'}
                        <span className={`block text-xs ${mutedClass(isDark)}`}>
                            {en ? 'Visitors of each one will be able to go to the others, also in the Vinzer Garden.' : 'Quien visite a uno podrá pasar a los demás, también en el Jardín Vinzer.'}
                        </span>
                    </span>
                </label>
            )}
            {shown && contract.family_garden_url && <FamilyGarden url={contract.family_garden_url} isDark={isDark} en={en} />}
            <FamilyName saved={contract.family_name} isPublic={contract.family_name_public} searchable={contract.family_searchable} alone={pets.length < 2} linked={shown} saving={saving} isDark={isDark} en={en}
                onSave={(family_name) => save({ family_name, family_name_public: contract.family_name_public !== false })}
                onPublic={(family_name_public) => save({ family_name_public })} />
            {error && <p role="alert" className="mt-2 text-sm font-semibold text-rose-500">{error}</p>}
            {open && createPortal(<AddPet uuid={uuid} accessKey={accessKey} until={contract.valid_until} linked={shown} isDark={isDark} en={en} onLeave={onLeave} onClose={() => setOpen(false)} />, document.body)}
        </section>
    );
}

/** Invitación a recordar a otra mascota: incluida en el plan, o con el plan que la incluye (el precio es del plan, no por mascota). */
function AnotherPet({ canAdd, left, next, paidBefore, isDark, en, onAdd }: {
    canAdd: boolean; left: number; next: ContractInfo['next_pet']; paidBefore: boolean; isDark: boolean; en: boolean; onAdd: () => void;
}) {
    const soft = `text-sm ${isDark ? 'text-amber-100/80' : 'text-amber-900/80'}`;
    const strong = isDark ? 'text-amber-50' : 'text-amber-950';
    const button = 'mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 text-sm font-bold text-amber-950 transition-colors hover:bg-amber-300 sm:w-auto';
    return (
        <div className={`mt-4 rounded-2xl border p-4 sm:p-5 ${isDark ? 'border-amber-400/40 bg-amber-400/10' : 'border-amber-300 bg-amber-50'}`}>
            <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-amber-400 text-amber-950"><PawPrint size={20} aria-hidden /></span>
                <div className="min-w-0">
                    <h3 className={`font-bold ${strong}`}>{en ? 'Is there another pet you want to remember?' : '¿Quieres recordar a otra mascota?'}</h3>
                    <p className={`mt-1 ${soft}`}>
                        {canAdd
                            ? (en
                                ? `Your plan includes ${left} more ${left === 1 ? 'pet' : 'pets'}, each with a complete memorial, at no extra cost.`
                                : `Tu plan incluye ${left} ${left === 1 ? 'mascota' : 'mascotas'} más, cada una con su memorial completo y sin costo adicional.`)
                            : next && (en
                                ? `The ${next.name} plan includes up to ${next.max_pets} pets, each with a complete memorial.`
                                : `El plan ${next.name} incluye hasta ${next.max_pets} mascotas, cada una con su memorial completo.`)}
                    </p>
                </div>
            </div>
            {!canAdd && next && (
                <p className={`mt-4 ${strong}`}>
                    <span className="text-2xl font-bold tabular-nums">${formatPrice(next.amount, en)}</span> <span className="text-sm font-semibold">{next.currency}</span>
                    <span className={`block ${soft}`}>
                        {paidBefore
                            ? (en ? 'You pay only the difference from your current plan. It covers the whole plan, not each pet.' : 'Pagas solo la diferencia con tu plan actual. Es por todo el plan, no por cada mascota.')
                            : (en ? 'It is the price of the whole plan, not of each pet.' : 'Es el precio de todo el plan, no por cada mascota.')}
                    </span>
                </p>
            )}
            {canAdd
                ? <button type="button" onClick={onAdd} className={button}><Plus size={18} aria-hidden /> {en ? 'Add another pet' : 'Agregar otra mascota'}</button>
                : next && (
                    <button type="button" className={button}
                        onClick={() => document.getElementById(`mejorar-${next.plan}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
                        {en ? `See the ${next.name} plan` : `Ver el plan ${next.name}`}
                    </button>
                )}
        </div>
    );
}

/** «Su claro familiar»: el lugar del jardín donde sus mascotas están juntas (plan Infinito). */
function FamilyGarden({ url, isDark, en }: { url: string; isDark: boolean; en: boolean }) {
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
        } catch {
            window.prompt(en ? 'Copy the link:' : 'Copia el enlace:', url);
        }
    };
    return (
        <div className={`mt-4 rounded-2xl border p-4 ${isDark ? 'border-emerald-700/60 bg-emerald-900/20' : 'border-emerald-200 bg-emerald-50'}`}>
            <h3 className={`text-sm font-bold ${isDark ? 'text-emerald-100' : 'text-emerald-950'}`}>{en ? 'Your family clearing' : 'Su claro familiar'}</h3>
            <p className={`mt-0.5 text-xs ${isDark ? 'text-emerald-200/80' : 'text-emerald-900'}`}>
                {en ? 'A place in the Vinzer Garden where your pets are together.' : 'Un lugar del Jardín Vinzer donde tus mascotas están juntas.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
                <a href={url} target="_blank" rel="noopener noreferrer" className={`${secondaryBtn(isDark)} min-h-[44px]`}>
                    <ExternalLink size={16} aria-hidden /> {en ? 'Visit it' : 'Visitarlo'}
                </a>
                <button type="button" onClick={copy} className={`${secondaryBtn(isDark)} min-h-[44px]`}>
                    {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
                    <span aria-live="polite">{copied ? (en ? 'Copied' : 'Copiado') : (en ? 'Copy link' : 'Copiar enlace')}</span>
                </button>
            </div>
        </div>
    );
}

function FamilyName({ saved, isPublic, searchable, alone, linked, saving, isDark, en, onSave, onPublic }: {
    saved: string; isPublic: boolean | null; searchable: boolean; alone: boolean; linked: boolean; saving: boolean; isDark: boolean; en: boolean; onSave: (name: string) => Promise<{ family_name: string } | null>;
    onPublic: (show: boolean) => void;
}) {
    const [name, setName] = useState(saved);
    const dirty = name.trim() !== saved;
    // El aviso de que será público va siempre, en todos los planes: con él, guardar cuenta como aceptación
    const where = linked && !alone
        ? (en ? 'It appears on their memorials and in the Vinzer Garden, even if only one of them is there.' : 'Se verá en sus memoriales y en el Jardín Vinzer, aunque allí haya una sola de tus mascotas.')
        : alone
        ? (en ? 'If your pet is in the Vinzer Garden, this name will appear next to them.' : 'Si tu mascota está en el Jardín Vinzer, este nombre se verá junto a ella.')
        : (en ? 'It will appear in the Vinzer Garden when only one of your pets is there; with more than one, only if you link their memorials.' : 'Se verá en el Jardín Vinzer cuando haya una sola de tus mascotas; si hay más, solo si enlazas sus memoriales.');
    const reach = searchable
        ? (en ? 'Anyone will be able to read it and search for it.' : 'Cualquier persona podrá leerlo y buscarlo.')
        : (en ? 'Anyone will be able to read it.' : 'Cualquier persona podrá leerlo.');
    return (
        <form className="mt-4" onSubmit={async (e) => { e.preventDefault(); const r = await onSave(name); if (r) setName(r.family_name); }}>
            <FamilyNameField value={name} onChange={setName} isDark={isDark} en={en} hint={`${where} ${reach}`}>
                {dirty && (
                    <button type="submit" disabled={saving} className={`${primaryBtn} min-h-[44px] disabled:opacity-60`}>
                        {saving && <Loader2 size={16} className="animate-spin" />} {en ? 'Save' : 'Guardar'}
                    </button>
                )}
            </FamilyNameField>
            {saved && isPublic !== null && (
                <label className={`mt-2 flex min-h-[44px] cursor-pointer items-center gap-3 text-sm ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                    <input type="checkbox" className="h-5 w-5 accent-amber-500" checked={isPublic} disabled={saving} onChange={(e) => onPublic(e.target.checked)} />
                    {en ? 'Show this name in the Vinzer Garden' : 'Mostrar este nombre en el Jardín Vinzer'}
                </label>
            )}
        </form>
    );
}

function AddPet({ uuid, accessKey, until, linked, isDark, en, onLeave, onClose }: {
    uuid: string; accessKey: string; until: string | null; linked: boolean; isDark: boolean; en: boolean; onLeave: Props['onLeave']; onClose: () => void;
}) {
    const [pet, setPet] = useState({ name: '', species: 'Perro', other: '', birth: '', death: '' });
    const [message, setMessage] = useState('');
    const [garden, setGarden] = useState(true);
    const [sameFamily, setSameFamily] = useState(linked);
    const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]);
    const [queue, setQueue] = useState<File[]>([]);
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const field = `mt-1 w-full rounded-xl border px-3 py-2.5 text-base outline-none focus:border-amber-500 ${isDark ? 'border-slate-600 bg-slate-900 text-slate-100' : 'border-slate-300 bg-white text-slate-800'}`;
    const lab = `block text-sm font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`;

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if ([pet.birth, pet.death].some((d) => d && isFuturePartialDate(d)) || partialAfter(pet.birth, pet.death)) {
            setError(en ? 'Check the dates.' : 'Revisa las fechas.');
            return;
        }
        if (!photos.length) { setError(en ? 'Add at least one photo.' : 'Agrega al menos una foto.'); return; }
        setSending(true);
        setError(null);
        try {
            await onLeave();
            const fd = new FormData();
            fd.append('data', JSON.stringify({
                pet: { name: pet.name.trim(), species: pet.species === 'Otro' ? pet.other.trim() || 'Mascota' : pet.species, birth_date: pet.birth || null, death_date: pet.death || null },
                message, garden, show_group: sameFamily,
            }));
            photos.forEach((p) => fd.append('photos', p.file));
            const r = await fetch(`/api/internal/memorials/${uuid}/manage/pets`, { method: 'POST', headers: { 'access-key': accessKey }, body: fd });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : '');
            goTo(j.uuid, accessKey);
        } catch (err) {
            setError((err instanceof Error && err.message) || (en ? 'Could not create it. Please try again.' : 'No se pudo crear. Inténtalo de nuevo.'));
            setSending(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[90] flex items-end justify-center overflow-y-auto bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
            <form onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="add-pet-title"
                className={`max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl p-5 shadow-2xl sm:rounded-3xl sm:p-7 ${isDark ? 'bg-slate-800 text-slate-100 [color-scheme:dark]' : 'bg-white text-slate-800'}`}>
                <div className="flex items-start justify-between gap-3">
                    <h2 id="add-pet-title" className="text-xl font-bold">{en ? 'Add another pet' : 'Agregar otra mascota'}</h2>
                    <button type="button" onClick={onClose} disabled={sending} aria-label={en ? 'Close' : 'Cerrar'} className="rounded-full p-2 hover:bg-slate-500/20"><X size={18} /></button>
                </div>
                <p className={`mt-1 text-sm ${mutedClass(isDark)}`}>
                    {en ? 'Their own memorial, with the same PIN' : 'Tendrá su propio memorial, con el mismo PIN'}
                    {until ? (en ? ' and the same renewal date.' : ' y la misma fecha de renovación.') : '.'}
                    {' '}{en ? 'Check the name: once created it cannot be swapped for another pet.' : 'Revisa el nombre: una vez creado no se cambia por otra mascota.'}
                </p>
                <div className="mt-5 space-y-4">
                    <label className={lab}>{en ? 'Name' : 'Nombre'}
                        <input required maxLength={50} value={pet.name} onChange={(e) => setPet({ ...pet, name: e.target.value })} className={field} />
                    </label>
                    <label className={lab}>{en ? 'Species' : 'Especie'}
                        <select value={pet.species} onChange={(e) => setPet({ ...pet, species: e.target.value })} className={field}>
                            {SPECIES.map(([es, eng]) => <option key={es} value={es}>{en ? eng : es}</option>)}
                        </select>
                    </label>
                    {pet.species === 'Otro' && (
                        <label className={lab}>{en ? 'Which species?' : '¿Qué especie?'}
                            <input maxLength={40} value={pet.other} onChange={(e) => setPet({ ...pet, other: e.target.value })} className={field} />
                        </label>
                    )}
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        {([['birth', en ? 'Birth (optional)' : 'Nacimiento (opcional)'], ['death', en ? 'Passing (optional)' : 'Partida (opcional)']] as const).map(([key, text]) => (
                            <div key={key}>
                                <span className={`${lab} mb-1.5`}>{text}</span>
                                <PartialDateInput tone={isDark ? 'dark' : 'light'} en={en} ariaLabel={text} className={field} value={pet[key]}
                                    onChange={(v) => setPet((p) => ({ ...p, [key]: v }))} />
                            </div>
                        ))}
                    </div>
                    <div>
                        <span className={lab}>{en ? `Photos (up to ${MAX_PHOTOS}; you can add more later)` : `Fotos (hasta ${MAX_PHOTOS}; después puedes agregar más)`}</span>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                            {photos.map((p, i) => (
                                <div key={p.url} className="relative aspect-square overflow-hidden rounded-xl">
                                    <img src={p.url} alt="" className="h-full w-full object-cover" />
                                    <button type="button" aria-label={en ? 'Remove photo' : 'Quitar foto'} onClick={() => setPhotos(photos.filter((_, x) => x !== i))}
                                        className="absolute right-1 top-1 rounded-full bg-white/90 p-1.5 text-rose-600"><Trash2 size={13} /></button>
                                </div>
                            ))}
                            {photos.length < MAX_PHOTOS && (
                                <label className={`flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed text-xs font-semibold ${isDark ? 'border-slate-600 text-slate-300' : 'border-slate-300 text-slate-500'}`}>
                                    <ImagePlus size={22} aria-hidden /> {en ? 'Add photo' : 'Agregar foto'}
                                    <input type="file" accept="image/*" multiple className="hidden"
                                        onChange={(e) => { setQueue(Array.from(e.target.files || []).slice(0, MAX_PHOTOS - photos.length)); e.target.value = ''; }} />
                                </label>
                            )}
                        </div>
                    </div>
                    <label className={lab}>{en ? 'Some words (optional)' : 'Unas palabras (opcional)'}
                        <textarea maxLength={500} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} className={field} />
                    </label>
                    <label className="flex cursor-pointer items-start gap-3 text-sm">
                        <input type="checkbox" className="mt-0.5 h-5 w-5 accent-emerald-600" checked={garden} onChange={(e) => setGarden(e.target.checked)} />
                        {en ? 'A place in the Vinzer Garden. You can remove it at any time.' : 'Un lugar en el Jardín Vinzer. Puedes retirarlo cuando quieras.'}
                    </label>
                    <label className="flex cursor-pointer items-start gap-3 text-sm">
                        <input type="checkbox" className="mt-0.5 h-5 w-5 accent-amber-500" checked={sameFamily} onChange={(e) => setSameFamily(e.target.checked)} />
                        {en ? 'Show that they belong to the same family' : 'Mostrar que son de la misma familia'}
                    </label>
                </div>
                {error && <p role="alert" className="mt-4 text-sm font-semibold text-rose-500">{error}</p>}
                <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <button type="button" onClick={onClose} disabled={sending} className={secondaryBtn(isDark)}>{en ? 'Cancel' : 'Cancelar'}</button>
                    <button type="submit" disabled={sending} className={`${primaryBtn} disabled:opacity-60`}>
                        {sending && <Loader2 size={16} className="animate-spin" />} {en ? 'Create their memorial' : 'Crear su memorial'}
                    </button>
                </div>
            </form>
            {queue[0] && (
                <PhotoCropModal key={`${photos.length}-${queue.length}`} file={queue[0]}
                    onDone={(file) => { setPhotos((p) => [...p, { file, url: URL.createObjectURL(file) }]); setQueue((q) => q.slice(1)); }}
                    onSkip={() => setQueue((q) => q.slice(1))} />
            )}
        </div>
    );
}
