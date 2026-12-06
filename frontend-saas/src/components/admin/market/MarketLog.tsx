"use client";

import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Activity, Loader2, MessageSquare, Phone, Star, StickyNote, Trash2, Flag } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import {
    KIND_LABELS, MARKET_API, fmtDate, todayIso,
    type CrematoryFull, type MarketMeta, type Observation, type ObservationKind,
} from '@/lib/admin/marketStudy';
import { inputCls } from './CrematoryForm';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

type NewKind = Exclude<ObservationKind, 'status'>;

const KIND_ICON: Record<ObservationKind, React.ElementType> = {
    note: StickyNote, activity: Activity, reviews: Star, contact: Phone, status: Flag,
};
const KIND_TONE: Record<ObservationKind, string> = {
    note: 'bg-white/10 text-white/70',
    activity: 'bg-sky-500/15 text-sky-300',
    reviews: 'bg-amber-500/15 text-amber-300',
    contact: 'bg-violet-500/15 text-violet-300',
    status: 'bg-emerald-500/15 text-emerald-300',
};

const labelCls = 'block text-[11px] font-bold uppercase tracking-wider text-white/45 mb-1.5';

export default function MarketLog({ crematory, meta }: { crematory: CrematoryFull; meta?: MarketMeta }) {
    const qc = useQueryClient();
    const { showToast } = useToast();
    const key = ['admin', 'market', 'detail', crematory.id];

    const [kind, setKind] = useState<NewKind>('activity');
    const [observedOn, setObservedOn] = useState(todayIso());
    const [channel, setChannel] = useState('instagram');
    const [lastActivity, setLastActivity] = useState('');
    const [rating, setRating] = useState('');
    const [reviews, setReviews] = useState('');
    const [text, setText] = useState('');
    const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

    const reset = () => { setLastActivity(''); setRating(''); setReviews(''); setText(''); };

    const onSaved = (data: CrematoryFull, msg: string) => {
        qc.setQueryData(key, data);
        qc.invalidateQueries({ queryKey: ['admin', 'market', 'list'] });
        showToast(msg, 'success');
    };

    const add = useMutation({
        mutationFn: () => apiRequest(`${MARKET_API}/${crematory.id}/observations`, {
            method: 'POST',
            body: {
                kind,
                observed_on: observedOn,
                channel: kind === 'activity' || kind === 'contact' ? channel : null,
                last_activity_on: kind === 'activity' ? lastActivity || null : null,
                rating: kind === 'reviews' && rating ? Number(rating.replace(',', '.')) : null,
                reviews: kind === 'reviews' && reviews ? Number(reviews) : null,
                text: text.trim() || null,
            },
        }),
        onSuccess: (data: CrematoryFull) => { onSaved(data, 'Agregado a la bitácora'); reset(); },
        onError: (e: Error) => showToast(e.message, 'error'),
    });

    const remove = useMutation({
        mutationFn: (oid: number) => apiRequest(`${MARKET_API}/${crematory.id}/observations/${oid}`, { method: 'DELETE' }),
        onSuccess: (data: CrematoryFull) => { onSaved(data, 'Registro eliminado'); setConfirmDelete(null); },
        onError: (e: Error) => showToast(e.message, 'error'),
    });

    const pickKind = (k: NewKind) => {
        setKind(k);
        if (k === 'activity') setChannel('instagram');
        if (k === 'contact') setChannel('whatsapp');
    };

    const canSave = kind === 'activity' ? Boolean(lastActivity)
        : kind === 'reviews' ? Boolean(rating || reviews)
        : Boolean(text.trim());

    return (
        <div className="space-y-5">
            {/* Nuevo registro */}
            <div className="bg-white/5 border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Tipo de registro">
                    {(['activity', 'reviews', 'contact', 'note'] as NewKind[]).map(k => {
                        const Icon = KIND_ICON[k];
                        return (
                            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => pickKind(k)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-colors ${kind === k ? 'bg-primary/20 border-primary/50 text-white' : 'border-white/10 text-white/55 hover:text-white'}`}>
                                <Icon size={13} /> {KIND_LABELS[k]}
                            </button>
                        );
                    })}
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                    <label className="block">
                        <span className={labelCls}>{kind === 'contact' ? 'Fecha del contacto' : 'Día de la revisión'}</span>
                        <input type="date" value={observedOn} max={todayIso()} onChange={e => setObservedOn(e.target.value)} className={inputCls} />
                    </label>

                    {kind === 'activity' && (
                        <>
                            <label className="block">
                                <span className={labelCls}>Canal</span>
                                <select value={channel} onChange={e => setChannel(e.target.value)} className={inputCls}>
                                    {meta?.activity_channels.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
                                </select>
                            </label>
                            <label className="block">
                                <span className={labelCls}>{channel === 'website' ? 'Última actualización vista' : 'Fecha de su último post'}</span>
                                <input type="date" value={lastActivity} max={observedOn} onChange={e => setLastActivity(e.target.value)} className={inputCls} />
                            </label>
                        </>
                    )}
                    {kind === 'reviews' && (
                        <>
                            <label className="block">
                                <span className={labelCls}>Puntuación (1 a 5)</span>
                                <input inputMode="decimal" value={rating} onChange={e => setRating(e.target.value)} placeholder="4,7" className={inputCls} />
                            </label>
                            <label className="block">
                                <span className={labelCls}>N.º de reseñas</span>
                                <input type="number" min={0} value={reviews} onChange={e => setReviews(e.target.value)} className={inputCls} />
                            </label>
                        </>
                    )}
                    {kind === 'contact' && (
                        <label className="block">
                            <span className={labelCls}>Medio</span>
                            <select value={channel} onChange={e => setChannel(e.target.value)} className={inputCls}>
                                {meta?.contact_channels.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
                            </select>
                        </label>
                    )}
                </div>

                <label className="block">
                    <span className={labelCls}>
                        {kind === 'note' ? 'Nota' : kind === 'contact' ? 'Qué pasó' : 'Comentario (opcional)'}
                    </span>
                    <textarea value={text} onChange={e => setText(e.target.value)} rows={2} maxLength={3000}
                        placeholder={kind === 'activity' ? 'Ej.: publica fotos de despedidas, no muestra precios' : kind === 'contact' ? 'Ej.: no contestó, volver a llamar el lunes' : ''}
                        className={`${inputCls} resize-y`} />
                </label>

                {kind === 'activity' && (
                    <p className="text-[11px] text-white/40">
                        Anota la fecha del último post que ves hoy. Al revisarlo de nuevo, la bitácora calcula si publicó otra vez
                        y cuántos días pasaron entre posts.
                    </p>
                )}

                <div className="flex justify-end">
                    <button type="button" disabled={!canSave || add.isPending} onClick={() => add.mutate()}
                        className="px-4 py-2 rounded-xl text-sm font-bold bg-primary text-white hover:brightness-110 disabled:opacity-40 flex items-center gap-2">
                        {add.isPending && <Loader2 size={14} className="animate-spin" />} Agregar a la bitácora
                    </button>
                </div>
            </div>

            {/* Historial */}
            {crematory.observations.length === 0 ? (
                <p className="text-sm text-white/40 text-center py-6">La bitácora está vacía.</p>
            ) : (
                <ol className="relative border-l border-white/10 ml-3 space-y-4">
                    {crematory.observations.map((o: Observation) => {
                        const Icon = KIND_ICON[o.kind] ?? MessageSquare;
                        const channelLabel = o.channel ? (meta?.activity_channels.find(c => c.key === o.channel)?.label
                            ?? meta?.contact_channels.find(c => c.key === o.channel)?.label ?? (o.channel === 'google' ? 'Google' : o.channel)) : null;
                        return (
                            <li key={o.id} className="ml-5">
                                <span className={`absolute -left-3 mt-1 w-6 h-6 rounded-full flex items-center justify-center ring-4 ring-[#0b1220] ${KIND_TONE[o.kind]}`}>
                                    <Icon size={12} />
                                </span>
                                <div className="bg-white/[0.03] border border-white/10 rounded-xl p-3.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <p className="text-xs font-bold text-white">
                                            {KIND_LABELS[o.kind]}{channelLabel && o.kind !== 'reviews' ? ` · ${channelLabel}` : ''}
                                            <span className="font-normal text-white/40"> · {fmtDate(o.observed_on)}{o.author_name ? ` · ${o.author_name}` : ''}</span>
                                        </p>
                                        {o.kind !== 'status' && (
                                            confirmDelete === o.id ? (
                                                <span className="flex items-center gap-2 text-xs">
                                                    <button type="button" onClick={() => remove.mutate(o.id)} disabled={remove.isPending} className="font-bold text-red-300 hover:underline">Eliminar</button>
                                                    <button type="button" onClick={() => setConfirmDelete(null)} className="text-white/50 hover:underline">Cancelar</button>
                                                </span>
                                            ) : (
                                                <button type="button" onClick={() => setConfirmDelete(o.id)} aria-label="Eliminar registro"
                                                    className="p-1 rounded text-white/30 hover:text-red-300 hover:bg-white/5"><Trash2 size={13} /></button>
                                            )
                                        )}
                                    </div>
                                    {o.summary && <p className="mt-1.5 text-sm text-white/85">{o.summary}</p>}
                                    {o.text && <p className={`mt-1.5 text-sm whitespace-pre-line ${o.summary ? 'text-white/55' : 'text-white/85'}`}>{o.text}</p>}
                                </div>
                            </li>
                        );
                    })}
                </ol>
            )}
        </div>
    );
}
