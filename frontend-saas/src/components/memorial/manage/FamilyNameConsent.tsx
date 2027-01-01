"use client";

/**
 * Pregunta a la familia que escribió su nombre con el texto anterior (que no decía que se vería en el jardín
 * con una sola mascota) si quiere mostrarlo. Mientras no responda, el jardín no lo recibe.
 * Backend: memorial_contracts.FAMILY_PUBLIC_KEY, PUT /memorials/{uuid}/manage/pets.
 */
import { useState } from 'react';
import { Loader2, TreePine } from 'lucide-react';
import type { Locale } from '@/lib/translations';
import type { ContractInfo } from '@/components/memorial/MemorialPlanUpgrade';
import { cardClass, mutedClass, primaryBtn, secondaryBtn, titleClass } from './ui';

type GroupChange = { show_group?: boolean; family_name?: string; family_name_public?: boolean };
export type GroupState = Pick<ContractInfo, 'show_group' | 'family_name' | 'family_name_public' | 'family_searchable' | 'family_garden_url'>;

/** Guarda el enlace o el nombre de la familia. Lanza Error con el mensaje del servidor (vacío si no hay). */
export async function saveGroup(uuid: string, accessKey: string, body: GroupChange): Promise<GroupState> {
    const r = await fetch(`/api/internal/memorials/${uuid}/manage/pets`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'access-key': accessKey },
        body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : '');
    return j;
}

export default function FamilyNameConsent({ uuid, accessKey, contract, isDark, locale, onChange }: {
    uuid: string; accessKey: string; contract: ContractInfo; isDark: boolean; locale: Locale; onChange: (patch: Partial<ContractInfo>) => void;
}) {
    const en = locale === 'en';
    const [saving, setSaving] = useState<boolean | null>(null);
    const [error, setError] = useState<string | null>(null);
    if (!contract.family_name || contract.family_name_public !== null) return null;

    const answer = async (show: boolean) => {
        setSaving(show);
        setError(null);
        try {
            onChange(await saveGroup(uuid, accessKey, { family_name_public: show }));
        } catch (e) {
            setError((e instanceof Error && e.message) || (en ? 'Could not save. Please try again.' : 'No se pudo guardar. Inténtalo de nuevo.'));
            setSaving(null);
        }
    };

    const name = <b className="break-words">{en ? `${contract.family_name} family` : `Familia ${contract.family_name}`}</b>;
    return (
        <section className={cardClass(isDark)} aria-labelledby="family-name-consent">
            <h2 id="family-name-consent" className={`${titleClass(isDark)} flex items-center gap-2`}>
                <TreePine size={18} className="text-emerald-600" aria-hidden /> {en ? 'Show your family name in the garden?' : '¿Mostramos el nombre de tu familia en el jardín?'}
            </h2>
            <p className={`mt-2 text-sm leading-relaxed ${mutedClass(isDark)}`}>
                {en
                    ? <>You wrote {name}. Now it can appear next to your pet in the Vinzer Garden, even if there is only one. Anyone could read it{contract.family_searchable ? ' and search for it' : ''}.</>
                    : <>Escribiste {name}. Ahora puede verse junto a tu mascota en el Jardín Vinzer, aunque sea una sola. Cualquier persona podría leerlo{contract.family_searchable ? ' y buscarlo' : ''}.</>}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" disabled={saving !== null} onClick={() => answer(true)} className={`${primaryBtn} min-h-[44px] disabled:opacity-60`}>
                    {saving === true && <Loader2 size={16} className="animate-spin" aria-hidden />} {en ? 'Yes, show it' : 'Sí, mostrarlo'}
                </button>
                <button type="button" disabled={saving !== null} onClick={() => answer(false)} className={`${secondaryBtn(isDark)} min-h-[44px] disabled:opacity-60`}>
                    {saving === false && <Loader2 size={16} className="animate-spin" aria-hidden />} {en ? 'No, keep it out of the garden' : 'No mostrarlo en el jardín'}
                </button>
            </div>
            {error && <p role="alert" className="mt-2 text-sm font-semibold text-rose-500">{error}</p>}
        </section>
    );
}
