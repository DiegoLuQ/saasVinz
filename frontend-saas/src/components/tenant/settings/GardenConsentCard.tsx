'use client';

/**
 * Configuración → Mi crematorio → «Jardín Vinzer»: el crematorio acepta (o retira) su presencia en
 * jardin.vinzer.cl. Característica del plan `configuracion:jardin` (por defecto ULTRA).
 * API GET/PUT /api/internal/maintenance/garden; lógica backend/app/services/garden.py.
 * Con el jardín apagado en el servidor (sin GARDEN_KEY) no se muestra nada.
 */
import React, { useEffect, useState } from 'react';
import { ExternalLink, Loader2, Lock, TreePine } from 'lucide-react';
import { apiRequest } from '@/lib/tenant/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

interface Status { enabled: boolean; in_plan: boolean; available: boolean; accepted: boolean; families: number; url: string }

const URL_API = '/api/internal/maintenance/garden';

export default function GardenConsentCard({ onViewPlans }: { onViewPlans: () => void }) {
    const { showToast } = useToast();
    const [st, setSt] = useState<Status | null>(null);
    const [saving, setSaving] = useState(false);
    const [confirming, setConfirming] = useState(false);

    useEffect(() => { apiRequest(URL_API).then(setSt).catch(() => setSt(null)); }, []);
    if (!st?.enabled) return null;

    const save = async (accepted: boolean) => {
        setSaving(true);
        try {
            setSt(await apiRequest(URL_API, { method: 'PUT', body: { accepted } }));
            setConfirming(false);
            showToast(accepted ? 'Tu crematorio ya aparece en el Jardín Vinzer' : 'Tu crematorio ya no participa en el Jardín Vinzer', 'success');
        } catch (e) {
            showToast((e as Error)?.message || 'No se pudo guardar', 'error');
        } finally {
            setSaving(false);
        }
    };

    const btn = 'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition disabled:opacity-60';
    const line = `${btn} border border-slate-200 dark:border-white/15 hover:bg-slate-50 dark:hover:bg-white/5`;
    return (
        <section id="card-jardin" className="scroll-mt-24 rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] p-6">
            <div className="flex items-start gap-4">
                <span className="w-11 h-11 shrink-0 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center"><TreePine size={20} aria-hidden /></span>
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-bold text-base">Jardín Vinzer</h3>
                        {st.accepted && st.available && <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">Participando</span>}
                    </div>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                        Un jardín en 3D donde las familias visitan el lugar de su mascota. Si aceptas, tu crematorio tendrá su propio jardín
                        a la vista de cualquier persona. Cada familia decide si su mascota aparece.
                    </p>
                    {st.available && (
                        <p className="mt-3 rounded-xl border border-emerald-600/25 bg-emerald-500/[0.07] px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200">
                            En tu jardín se mostrarán tu <b>logo, dirección, WhatsApp, Instagram y página web</b>, junto a tu nombre, ciudad y región.
                            Si no tienes WhatsApp en tus redes, se usa tu teléfono. Lo que dejes vacío no se muestra.
                            <span className="mt-2 block">
                                <b>El lugar de cada mascota es para siempre.</b> Si más adelante dejas de participar o cambias de plan, se quitan tu
                                logo y tus datos de contacto, tu jardín pasa a llevar el nombre de un lago de Chile y no entran familias
                                nuevas, pero las mascotas que ya están siguen ahí. Si vuelves, recuperas tu nombre.
                            </span>
                        </p>
                    )}
                    {!st.available ? (
                        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
                            <span className="inline-flex items-center gap-1.5 text-slate-500"><Lock size={14} aria-hidden /> {st.in_plan ? 'No disponible para esta cuenta.' : 'No está incluido en tu plan.'}</span>
                            {!st.in_plan && <button type="button" onClick={onViewPlans} className={line}>Ver planes</button>}
                        </div>
                    ) : !st.accepted ? (
                        <button type="button" disabled={saving} onClick={() => save(true)} className={`${btn} mt-4 bg-emerald-600 text-white hover:bg-emerald-700`}>
                            {saving && <Loader2 size={15} className="animate-spin" aria-hidden />} Aceptar y aparecer en el jardín
                        </button>
                    ) : confirming ? (
                        <div className="mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] p-4 text-sm">
                            <p>{st.families > 0
                                ? `Tu jardín pasará a llevar el nombre de un lago de Chile, sin tu nombre, logo ni contacto, y no podrán sumarse familias nuevas. ${st.families === 1 ? 'La mascota que ya está seguirá' : `Las ${st.families} mascotas que ya están seguirán`} en su mismo lugar. Si vuelves a aceptar, recuperas tu nombre.`
                                : 'Tu jardín dejará de verse. Puedes volver a aceptar cuando quieras.'}</p>
                            <div className="mt-3 flex flex-wrap gap-2">
                                <button type="button" disabled={saving} onClick={() => save(false)} className={`${btn} bg-amber-600 text-white hover:bg-amber-700`}>
                                    {saving && <Loader2 size={15} className="animate-spin" aria-hidden />} Dejar de participar
                                </button>
                                <button type="button" onClick={() => setConfirming(false)} className={line}>Cancelar</button>
                            </div>
                        </div>
                    ) : (
                        <div className="mt-4 flex flex-wrap items-center gap-2">
                            <a href={st.url} target="_blank" rel="noopener noreferrer" className={line}><ExternalLink size={15} aria-hidden /> Ver mi jardín</a>
                            <button type="button" onClick={() => setConfirming(true)} className={line}>Dejar de participar</button>
                            <span className="text-sm text-slate-500">{st.families === 1 ? '1 familia activó su lugar' : `${st.families} familias activaron su lugar`}</span>
                        </div>
                    )}
                </div>
            </div>
        </section>
    );
}
