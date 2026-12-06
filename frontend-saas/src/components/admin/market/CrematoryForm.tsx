"use client";

import React from 'react';
import type { CrematoryFields, MarketMeta } from '@/lib/admin/marketStudy';
import { STATUS_META } from '@/lib/admin/marketStudy';

export const inputCls = 'w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white placeholder:text-white/25 focus:outline-none focus:border-primary/60 [color-scheme:dark]';
const labelCls = 'block text-[11px] font-bold uppercase tracking-wider text-white/45 mb-1.5';

function Field({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
    return (
        <label className={`block ${className}`}>
            <span className={labelCls}>{label}</span>
            {children}
        </label>
    );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
    return (
        <fieldset className="space-y-3">
            <legend className="text-sm font-bold text-white">{title}</legend>
            {hint && <p className="text-xs text-white/45 -mt-1">{hint}</p>}
            {children}
        </fieldset>
    );
}

/** Sí / No / Sin dato. «Sin dato» no suma ni resta en el puntaje. */
function TriState({ label, value, onChange }: { label: string; value: boolean | null; onChange: (v: boolean | null) => void }) {
    const opts: { v: boolean | null; t: string }[] = [{ v: true, t: 'Sí' }, { v: false, t: 'No' }, { v: null, t: 'Sin dato' }];
    return (
        <div className="flex items-center justify-between gap-3 py-1.5">
            <span className="text-sm text-white/80">{label}</span>
            <div className="flex rounded-lg border border-white/10 overflow-hidden shrink-0" role="radiogroup" aria-label={label}>
                {opts.map(o => (
                    <button key={o.t} type="button" role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)}
                        className={`px-2.5 py-1 text-xs font-bold transition-colors ${value === o.v
                            ? o.v === true ? 'bg-emerald-500/20 text-emerald-200' : o.v === false ? 'bg-red-500/20 text-red-200' : 'bg-white/15 text-white'
                            : 'text-white/45 hover:bg-white/5'}`}>
                        {o.t}
                    </button>
                ))}
            </div>
        </div>
    );
}

export default function CrematoryForm({ value, onChange, meta }: {
    value: CrematoryFields;
    onChange: (v: CrematoryFields) => void;
    meta?: MarketMeta;
}) {
    const set = <K extends keyof CrematoryFields>(k: K, v: CrematoryFields[K]) => onChange({ ...value, [k]: v });
    const text = (k: keyof CrematoryFields) => ({
        value: (value[k] as string | null) ?? '',
        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k, (e.target.value || null) as never),
    });
    const num = (k: 'founded_year' | 'estimated_monthly') => ({
        value: value[k] ?? '',
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value === '' ? null : Number(e.target.value)),
    });

    return (
        <div className="space-y-7">
            <Section title="Identidad y contacto">
                <Field label="Nombre del crematorio *">
                    <input {...text('name')} maxLength={150} className={inputCls} placeholder="Ej.: Crematorio Huellas del Sur" />
                </Field>
                <div className="grid sm:grid-cols-2 gap-3">
                    <Field label="Región">
                        <select value={value.region ?? ''} onChange={e => set('region', e.target.value || null)} className={inputCls}>
                            <option value="">Sin región</option>
                            {meta?.regions.map(r => <option key={r} value={r}>{r}</option>)}
                        </select>
                    </Field>
                    <Field label="Comuna"><input {...text('commune')} maxLength={80} className={inputCls} /></Field>
                </div>
                <Field label="Dirección"><input {...text('address')} maxLength={200} className={inputCls} /></Field>
                <div className="grid sm:grid-cols-3 gap-3">
                    <Field label="Teléfono"><input {...text('phone')} maxLength={40} className={inputCls} /></Field>
                    <Field label="WhatsApp"><input {...text('whatsapp')} maxLength={40} className={inputCls} placeholder="+56 9 …" /></Field>
                    <Field label="Correo"><input {...text('email')} type="email" maxLength={150} className={inputCls} /></Field>
                </div>
                <p className="text-[11px] text-white/35">Guarda solo contactos del negocio, no datos personales de sus dueños o trabajadores.</p>
            </Section>

            <Section title="Presencia digital" hint="Pega el enlace o el @usuario. La actividad de cada canal se registra en la bitácora.">
                <div className="grid sm:grid-cols-2 gap-3">
                    <Field label="Sitio web"><input {...text('website')} maxLength={300} className={inputCls} placeholder="www.ejemplo.cl" /></Field>
                    <Field label="Instagram"><input {...text('instagram')} maxLength={300} className={inputCls} placeholder="@usuario" /></Field>
                    <Field label="Facebook"><input {...text('facebook')} maxLength={300} className={inputCls} /></Field>
                    <Field label="TikTok"><input {...text('tiktok')} maxLength={300} className={inputCls} placeholder="@usuario" /></Field>
                </div>
                <Field label="Google Maps (enlace de la ficha)"><input {...text('google_maps_url')} maxLength={500} className={inputCls} /></Field>
            </Section>

            <Section title="Madurez digital" hint="Lo que hoy NO tiene es lo que Vinzer le resuelve: suma al puntaje.">
                <div className="divide-y divide-white/5">
                    <TriState label="Formulario online para familias" value={value.has_online_form} onChange={v => set('has_online_form', v)} />
                    <TriState label="Seguimiento del servicio para la familia" value={value.has_tracking} onChange={v => set('has_tracking', v)} />
                    <TriState label="Certificado de cremación propio" value={value.has_certificate} onChange={v => set('has_certificate', v)} />
                    <TriState label="Catálogo o precios publicados" value={value.has_price_catalog} onChange={v => set('has_price_catalog', v)} />
                </div>
                <div className="grid sm:grid-cols-3 gap-3">
                    <Field label="Año de inicio"><input {...num('founded_year')} type="number" min={1900} max={2100} className={inputCls} /></Field>
                    <Field label="Cremaciones al mes (estim.)"><input {...num('estimated_monthly')} type="number" min={0} className={inputCls} /></Field>
                    <Field label="Software que ya usa"><input {...text('other_system')} maxLength={120} className={inputCls} placeholder="Vacío = ninguno conocido" /></Field>
                </div>
            </Section>

            <Section title="Seguimiento comercial">
                <div className="grid sm:grid-cols-2 gap-3">
                    <Field label="Estado">
                        <select value={value.status} onChange={e => set('status', e.target.value as CrematoryFields['status'])} className={inputCls}>
                            {(Object.keys(STATUS_META) as CrematoryFields['status'][]).map(s => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
                        </select>
                    </Field>
                    <Field label="Responsable">
                        <input {...text('responsible')} maxLength={80} list="market-responsibles" className={inputCls} placeholder="Quién lo atiende" />
                        <datalist id="market-responsibles">{meta?.responsibles.map(r => <option key={r} value={r} />)}</datalist>
                    </Field>
                </div>
                <div className="grid sm:grid-cols-[1fr_180px] gap-3">
                    <Field label="Próxima acción"><input {...text('next_action')} maxLength={200} className={inputCls} placeholder="Ej.: llamar para agendar demo" /></Field>
                    <Field label="Fecha"><input type="date" value={value.next_action_on ?? ''} onChange={e => set('next_action_on', e.target.value || null)} className={inputCls} /></Field>
                </div>
                <Field label="Notas generales">
                    <textarea {...text('notes')} rows={3} maxLength={5000} className={`${inputCls} resize-y`} />
                </Field>
            </Section>
        </div>
    );
}
