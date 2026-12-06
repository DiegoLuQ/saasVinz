"use client";

/**
 * Confirmación ANTES de avanzar de etapa (Panel de Trabajo y orden lateral de
 * recepción-pedidos): la orden no avanza hasta confirmar aquí. Muestra la mascota,
 * el dueño y la etapa siguiente; permite avisar a la familia por correo y/o WhatsApp
 * con un mensaje editable. Nada se envía solo. Sin correo → solo WhatsApp.
 * Backend: GET/POST .../family-notices (services/family_notices.py).
 *
 * WhatsApp automático (EvoAPI, services/whatsapp_api_notices.py): si el crematorio
 * tiene cuenta, el WhatsApp sale solo (sin abrir wa.me). PRO = texto oficial de solo
 * lectura (vista previa de EvoAPI); ULTRA = texto editable. Entre 21:30 y 08:30 queda
 * programado para las 08:30 salvo «Enviar ahora». Con baja activa no se puede enviar.
 */
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, Dog, Info, Loader2, Lock, Mail, MessageCircle, Moon, Sparkles, Star, X } from 'lucide-react';
import { apiRequest, getImageUrl } from '@/lib/tenant/api';

export interface WhatsappApiInfo {
    available: boolean;
    mode: 'shared_pro' | 'dedicated_ultra' | null;
    editable?: boolean;
    phone?: string | null;
    can_send?: boolean;
    reason?: 'no_phone' | 'opted_out' | 'not_activated' | 'test_not_allowed' | 'gateway_down' | null;
    opted_out_scope?: 'order' | 'ambiguous' | null;
    quiet_hours?: boolean;
    quiet_window?: string;
    /** La familia escribió al angelito con su código al terminar el formulario */
    activated?: boolean;
    /** Nombre del angelito que lo envía (PRO = «Moon») */
    assistant_name?: string;
}

interface WaPreview { available: boolean; editable?: boolean; text?: string; exact?: boolean }

export const WA_API_REASON: Record<string, string> = {
    no_phone: 'El cliente no tiene un celular válido registrado.',
    opted_out: 'La familia pidió no recibir avisos por WhatsApp (respondió BAJA).',
    test_not_allowed: 'Ambiente de pruebas: este número no está autorizado para recibir WhatsApp.',
    not_activated: 'La familia aún no escribe al angelito: el WhatsApp automático se habilita cuando lo active desde el formulario o el correo.',
    gateway_down: 'El servicio de WhatsApp automático no responde en este momento. Puedes avisar por WhatsApp manual o por correo.',
};

interface NoticeInfo {
    enabled: boolean;
    email?: string | null;
    phone?: string | null;
    owner_name?: string | null;
    tenant_name?: string | null;
    pet_name?: string | null;
    pet_photo?: string | null;
    step_name?: string | null;
    next_step_id?: number | null;
    next_step_name?: string | null;
    next_message?: string | null;
    /** Texto propuesto del aviso de cierre (modal en modo «finish») */
    finish_message?: string | null;
    whatsapp_api?: WhatsappApiInfo;
    /** Invitación a la reseña de Google (services/google_review.py) + config del crematorio */
    review?: {
        available: boolean; enabled?: boolean; delay_days?: number; auto?: boolean;
        sent_at?: string | null; reason?: string | null; can_send?: boolean;
    };
}

const MAX_MESSAGE = 1000;

export default function AdvanceNoticeModal({ orderId, onAdvance, onClose, mode = 'advance' }: {
    orderId: number;
    /** Avanza (o concluye) la orden. Devuelve true si se pudo. */
    onAdvance: () => Promise<boolean>;
    onClose: () => void;
    /** 'finish' = «Finalizar» la orden: aviso de cierre (plantilla finish / correo de fase final) */
    mode?: 'advance' | 'finish';
}) {
    const finish = mode === 'finish';
    const qc = useQueryClient();
    const key = ['family-notices', orderId];
    const { data, isLoading } = useQuery<NoticeInfo>({
        queryKey: key,
        queryFn: () => apiRequest(`/api/internal/operations/ops/orders/${orderId}/family-notices`),
        staleTime: 0,
    });
    // null = aún sin tocar (se usan los valores por defecto de la orden)
    const [wantEmail, setWantEmail] = useState<boolean | null>(null);
    const [wantWa, setWantWa] = useState<boolean | null>(null);
    const [message, setMessage] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [sendNow, setSendNow] = useState(false);

    const enabled = !!data?.enabled;
    const api = enabled && data?.whatsapp_api?.available ? data.whatsapp_api : null;
    const hasEmail = enabled && !!data?.email;
    const hasPhone = enabled && (api ? !!api.can_send : !!data?.phone);
    // Al concluir, el correo de fase final sale siempre (si hay correo); lo opcional es la reseña
    const email = hasEmail && (finish || (wantEmail ?? true));
    const rv = data?.review;
    // Reseña: solo si el crematorio la activó, tiene enlace de Google, hay correo y aún no salió
    const reviewOffer = finish && enabled && !!rv?.available && !!rv.enabled && !!rv.can_send && !rv.sent_at;
    const [wantReview, setWantReview] = useState<boolean | null>(null);
    const review = reviewOffer && (wantReview ?? (rv?.auto ?? true));
    // WhatsApp marcado por defecto, automático (EvoAPI) o manual (wa.me): la familia lee WhatsApp más que el correo.
    const wa = hasPhone && (wantWa ?? true);
    // La familia no activó a Moon, o EvoAPI no responde: el automático queda bloqueado y se
    // ofrece el WhatsApp manual (wa.me) como alternativa, apagado por defecto (solo el correo va marcado).
    const gatewayDown = api?.reason === 'gateway_down';
    const manualAlt = !!api && (api.reason === 'not_activated' || gatewayDown) && !!data?.phone;
    const [wantManual, setWantManual] = useState(false);
    const waManual = manualAlt && wantManual;
    const useManual = !api || waManual;

    // Texto que recibirá la familia por WhatsApp automático (PRO: plantilla oficial)
    const { data: preview, isLoading: previewLoading } = useQuery<WaPreview>({
        queryKey: ['wa-api-preview', orderId, finish ? 'finish' : data?.next_step_id],
        queryFn: () => apiRequest(`/api/internal/operations/ops/orders/${orderId}/family-notices/whatsapp-api/preview`, {
            method: 'POST', body: { step_id: finish ? null : (data?.next_step_id ?? null), finish },
        }),
        enabled: !!api && !!api.can_send,
        staleTime: 60_000,
    });
    const editable = useManual || !!api?.editable;
    const text = message ?? (useManual ? (finish ? data?.finish_message : data?.next_message) : preview?.text) ?? '';
    // Al concluir, el aviso es de la fase final (sin etapa siguiente)
    const noticeStep = finish ? null : data?.next_step_id;
    const notifying = email || wa || waManual;

    const confirm = async () => {
        if (!data) return;
        // wa.me: la pestaña se abre ya (en el clic); después del await el navegador la bloquea.
        const win = (wa && !api) || waManual ? window.open('', '_blank') : null;
        setBusy(true); setError(null);
        const ok = await onAdvance();
        if (!ok) { win?.close(); setBusy(false); return; }
        const problems: string[] = [];
        if (email) {
            try {
                // El correo usa su texto por defecto; el mensaje editable es solo para WhatsApp
                await apiRequest(`/api/internal/operations/ops/orders/${orderId}/family-notices/email`, { method: 'POST', body: finish ? {} : { step_id: noticeStep } });
            } catch (e: unknown) { problems.push((e as { message?: string } | null)?.message || 'No se pudo enviar el correo'); }
        }
        if (wa && api) {
            try {
                await apiRequest(`/api/internal/operations/ops/orders/${orderId}/family-notices/whatsapp-api`, {
                    method: 'POST',
                    body: { step_id: noticeStep, finish, message: editable ? (text.trim() || null) : null, send_now: !!api.quiet_hours && sendNow },
                });
            } catch (e: unknown) {
                problems.push((e as { message?: string } | null)?.message || 'No se pudo enviar el WhatsApp');
            }
        } else if (wa || waManual) {
            try {
                const r = await apiRequest(`/api/internal/operations/ops/orders/${orderId}/family-notices/whatsapp`, {
                    method: 'POST', body: { step_id: noticeStep, message: text.trim() || null },
                });
                if (win) win.location.href = r.url; else window.location.href = r.url;
            } catch (e: unknown) {
                win?.close();
                problems.push((e as { message?: string } | null)?.message || 'No se pudo armar el WhatsApp');
            }
        }
        // Reseña de Google: se programa sola; aquí solo se cancela (o reactiva) para esta orden
        if (reviewOffer && review !== (rv?.auto ?? true)) {
            try {
                await apiRequest(`/api/internal/operations/ops/orders/${orderId}/family-notices/review-auto`, { method: 'PUT', body: { enabled: review } });
                qc.invalidateQueries({ queryKey: ['review-emails'] });
            } catch (e: unknown) { problems.push((e as { message?: string } | null)?.message || 'No se pudo guardar la reseña'); }
        }
        qc.invalidateQueries({ queryKey: key });
        setBusy(false);
        if (problems.length) { setError(`${finish ? 'La orden se concluyó' : 'La etapa avanzó'}, pero: ${problems.join(' · ')}`); return; }
        onClose();
    };

    const photo = data?.pet_photo ? getImageUrl(data.pet_photo) : null;
    const done = !!error; // ya avanzó; solo queda cerrar
    const assistant = api?.assistant_name || 'Moon';
    const scheduled = wa && !!api?.quiet_hours && !sendNow;
    const verb = finish ? 'Concluir' : 'Confirmar';
    const cta = !notifying ? `${verb} sin avisar`
        : scheduled ? `${verb} y programar aviso`
            : (wa && !api) || waManual ? `${verb} y abrir WhatsApp`
                : `${verb} y notificar`;
    const sender = !useManual ? `${assistant}${data?.tenant_name ? ` · ${data.tenant_name}` : ''}` : (data?.tenant_name || 'Tu WhatsApp');

    return (
        <div className="fixed inset-0 z-[400] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={busy ? undefined : onClose}>
            <div
                role="dialog" aria-modal="true" aria-labelledby="advance-notice-title"
                onClick={e => e.stopPropagation()}
                className="bg-card text-foreground w-full max-w-md lg:max-w-4xl max-h-[92vh] flex flex-col overflow-hidden rounded-[28px] border border-foreground/10 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.35)] relative"
            >
                <button onClick={onClose} disabled={busy} className="absolute top-4 right-4 z-10 p-1.5 rounded-full bg-card/80 backdrop-blur text-muted-foreground hover:text-foreground hover:bg-foreground/5 disabled:opacity-40" aria-label="Cerrar">
                    <X size={18} />
                </button>

                {/* El scroll va por dentro: el marco redondeado lo recorta y la barra queda fina y discreta */}
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 lg:p-8 [scrollbar-width:thin] [scrollbar-color:rgb(0_0_0/0.18)_transparent] dark:[scrollbar-color:rgb(255_255_255/0.18)_transparent]">
                {isLoading || !data ? (
                    <div className="py-10 text-center text-muted-foreground"><Loader2 className="inline animate-spin" size={22} /></div>
                ) : (
                    <div className="lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-8">
                        {/* Izquierda: tarjeta memorial + transición de etapa */}
                        <div>
                            <div className="flex items-center gap-4 pr-8 lg:flex-col lg:items-stretch lg:pr-0">
                                <div className="w-20 h-20 lg:w-full lg:h-auto lg:aspect-square rounded-3xl overflow-hidden bg-foreground/[0.04] border border-foreground/10 flex items-center justify-center shrink-0 shadow-sm">
                                    {photo
                                        // eslint-disable-next-line @next/next/no-img-element
                                        ? <img src={photo} alt={data.pet_name || 'Mascota'} className="w-full h-full object-cover" />
                                        : <Dog size={34} className="text-muted-foreground/60" />}
                                </div>
                                <div className="min-w-0 lg:text-center">
                                    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">{finish ? 'Concluir la orden' : 'Avanzar de etapa'}</p>
                                    <p id="advance-notice-title" className="mt-0.5 font-serif text-2xl lg:text-3xl font-semibold tracking-tight truncate">{data.pet_name || 'Mascota'}</p>
                                    {data.owner_name && <p className="text-sm text-muted-foreground truncate">Familia de {data.owner_name}</p>}
                                </div>
                            </div>

                            <div className="mt-4 rounded-2xl border border-emerald-600/15 bg-emerald-600/[0.04] dark:bg-emerald-400/[0.06] px-4 py-3">
                                {data.step_name && (
                                    <>
                                        <p className="text-xs text-muted-foreground line-clamp-1">{data.step_name}</p>
                                        <ArrowDown size={14} className="my-1 text-emerald-600/50 dark:text-emerald-400/50" />
                                    </>
                                )}
                                <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-emerald-700/80 dark:text-emerald-300/80">{finish ? 'Fase final' : 'Nueva etapa'}</p>
                                <p className="font-bold text-base leading-snug">{finish ? 'Servicio concluido · se marca entregada' : (data.next_step_name || 'Siguiente etapa')}</p>
                            </div>
                        </div>

                        {/* Derecha: cómo avisar a la familia */}
                        <div>
                            {enabled && (
                                <div className="mt-5 lg:mt-0 space-y-3">
                                    <p className="text-sm font-semibold text-muted-foreground">Avisar a la familia</p>

                                    {/* WhatsApp */}
                                    <div className={`rounded-2xl border transition-colors ${wa ? 'border-emerald-600/30 bg-emerald-600/[0.03]' : 'border-foreground/10'} ${hasPhone ? '' : 'opacity-60'}`}>
                                        <ChannelToggle
                                            checked={wa} disabled={!hasPhone || busy || done} onChange={v => setWantWa(v)}
                                            icon={<MessageCircle size={17} />}
                                            title={api ? 'WhatsApp automático' : 'WhatsApp'}
                                            subtitle={api?.reason === 'not_activated'
                                                ? `Se habilita cuando la familia escriba a ${assistant}`
                                                : gatewayDown
                                                ? 'No disponible: el servicio no responde ahora'
                                                : !hasPhone
                                                ? 'Sin celular registrado'
                                                : api ? `${data.phone ? `${data.phone} · ` : ''}Lo envía ${assistant} por ti`
                                                    : `${data.phone ? `${data.phone} · ` : ''}Se abrirá tu WhatsApp para enviarlo`}
                                        />
                                        {api && (api.can_send || api.reason) && (
                                            <div className="px-4 pb-3 -mt-1 flex flex-wrap gap-1.5">
                                                {api.can_send && (api.activated
                                                    ? <Pill tone="ok" title="La familia escribió al angelito desde el formulario: reconoce este número.">✓ Ya escribió a {assistant}</Pill>
                                                    : <Pill tone="warn" title="La familia aún no escribió al angelito desde el formulario: el aviso le llegará de un número que no conoce.">Aún no escribe a {assistant}</Pill>)}
                                                {!api.can_send && api.reason === 'not_activated' && (
                                                    <Pill tone="warn" title={WA_API_REASON.not_activated}>Aún no escribe a {assistant}</Pill>
                                                )}
                                                {!api.can_send && api.reason && api.reason !== 'not_activated' && (
                                                    <Pill tone={api.reason === 'opted_out' || gatewayDown ? 'bad' : 'warn'}>
                                                        {WA_API_REASON[api.reason]}
                                                        {api.reason === 'opted_out' && api.opted_out_scope === 'ambiguous' && ' (respondió BAJA al número compartido)'}
                                                    </Pill>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {/* Alternativa: WhatsApp manual mientras la familia no active a Moon */}
                                    {manualAlt && (
                                        <div className={`rounded-2xl border transition-colors ${waManual ? 'border-emerald-600/30 bg-emerald-600/[0.03]' : 'border-foreground/10'}`}>
                                            <ChannelToggle
                                                checked={waManual} disabled={busy || done} onChange={v => setWantManual(v)}
                                                icon={<MessageCircle size={17} />}
                                                title="WhatsApp manual"
                                                subtitle={`${data.phone} · se abrirá tu WhatsApp para enviarlo tú`}
                                                info="Sale desde el WhatsApp de tu equipo, no desde Moon. Úsalo solo si sabes que la familia lo espera."
                                            />
                                        </div>
                                    )}

                                    {/* Correo */}
                                    <div className={`rounded-2xl border transition-colors ${email ? 'border-emerald-600/30 bg-emerald-600/[0.03]' : 'border-foreground/10'} ${hasEmail ? '' : 'opacity-60'}`}>
                                        <ChannelToggle
                                            checked={email} disabled={!hasEmail || busy || done || finish} onChange={v => setWantEmail(v)}
                                            icon={<Mail size={17} />}
                                            title={finish ? 'Correo de fase final' : 'Correo'}
                                            subtitle={hasEmail ? `${data.email} · ${finish ? 'se envía siempre al concluir' : 'con foto, etapa y seguimiento'}` : 'Sin correo registrado'}
                                            info={hasEmail ? (finish
                                                ? 'Le cuenta a la familia que el servicio llegó a su fase final y que coordinarán la entrega de las cenizas.'
                                                : 'Lleva la foto de la mascota, la etapa y la hora, tu logo, el enlace de seguimiento y tu catálogo de productos.') : undefined}
                                        />
                                    </div>

                                    {/* Reseña de Google (solo al concluir): sale aparte, días después */}
                                    {reviewOffer && (
                                        <div className={`rounded-2xl border transition-colors ${review ? 'border-emerald-600/30 bg-emerald-600/[0.03]' : 'border-foreground/10'}`}>
                                            <ChannelToggle
                                                checked={review} disabled={busy || done} onChange={v => setWantReview(v)}
                                                icon={<Star size={17} />}
                                                title="Invitación a reseña en Google"
                                                subtitle={`Correo aparte, ${rv?.delay_days === 2 ? 'en 2 días' : 'mañana'} a las 18:00`}
                                                info="Se envía con tiempo, no el mismo día de la entrega. Desactívalo si no es buen momento para esta familia."
                                            />
                                        </div>
                                    )}
                                    {!hasEmail && !hasPhone && (
                                        <p className="text-xs text-amber-700 dark:text-amber-300">La familia no tiene correo ni WhatsApp registrado: no hay forma de avisarle desde aquí.</p>
                                    )}

                                    {/* Vista previa del WhatsApp */}
                                    {(wa || waManual) && (
                                        <div>
                                            <div className="flex items-center gap-2 mb-1.5">
                                                <p className="text-xs font-semibold text-muted-foreground">Mensaje de WhatsApp</p>
                                                {api && !editable && (
                                                    <span title={`Texto oficial del número compartido: no se puede editar.${preview && preview.exact === false ? ' Vista previa aproximada.' : ''}`}
                                                        className="inline-flex items-center gap-1 rounded-full bg-foreground/[0.06] px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                                        <Lock size={10} /> Texto oficial
                                                    </span>
                                                )}
                                            </div>
                                            <div className="rounded-2xl p-3 bg-[#efeae2] dark:bg-[#0b141a]">
                                                <div className="max-w-[92%] rounded-xl rounded-tl-sm bg-white dark:bg-[#202c33] shadow-sm px-3 py-2">
                                                    <div className="flex items-center gap-1.5 mb-1">
                                                        <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                                                            {!useManual ? <Sparkles size={11} /> : <MessageCircle size={11} />}
                                                        </span>
                                                        <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">{sender}</span>
                                                    </div>
                                                    {!editable ? (
                                                        <div className="text-[12px] leading-relaxed text-[#111b21] dark:text-[#e9edef] whitespace-pre-wrap break-words min-h-[4rem]">
                                                            {previewLoading ? <Loader2 size={14} className="animate-spin text-muted-foreground" /> : waFormat(text)}
                                                        </div>
                                                    ) : (
                                                        <textarea
                                                            value={text}
                                                            onChange={e => setMessage(e.target.value.slice(0, MAX_MESSAGE))}
                                                            disabled={busy || done || (!!api && previewLoading)}
                                                            rows={5}
                                                            aria-label="Mensaje de WhatsApp"
                                                            className="w-full resize-none bg-transparent text-[12px] leading-relaxed text-[#111b21] dark:text-[#e9edef] outline-none disabled:opacity-50"
                                                        />
                                                    )}
                                                </div>
                                                {editable && <p className="mt-1.5 text-[11px] text-[#54656f] dark:text-[#8696a0]">Se agrega el enlace de seguimiento al final.</p>}
                                            </div>
                                        </div>
                                    )}

                                    {/* De noche: se respeta el descanso de la familia */}
                                    {wa && api?.quiet_hours && (
                                        <div className="rounded-2xl border border-indigo-200/70 dark:border-indigo-400/20 bg-indigo-50/70 dark:bg-indigo-500/[0.08] px-4 py-3 text-xs space-y-2">
                                            <p className="text-indigo-900 dark:text-indigo-100 flex items-start gap-2 leading-relaxed">
                                                <Moon size={14} className="shrink-0 mt-0.5 text-indigo-500" />
                                                <span>
                                                    {sendNow
                                                        ? 'Se enviará ahora, aunque sea de noche.'
                                                        : `Es de noche (${api.quiet_window}). Para respetar el descanso de la familia, el aviso le llegará mañana a las 08:30.`}
                                                </span>
                                            </p>
                                            <label className="flex items-center gap-2 cursor-pointer text-indigo-900/90 dark:text-indigo-100/90 pl-6">
                                                <input type="checkbox" className="w-4 h-4 accent-indigo-500" checked={sendNow} disabled={busy || done}
                                                    onChange={e => setSendNow(e.target.checked)} />
                                                Enviar ahora: es urgente, la familia está esperando
                                            </label>
                                        </div>
                                    )}
                                </div>
                            )}

                            {error && <p className="mt-3 text-xs font-semibold text-rose-600 dark:text-rose-400">{error}</p>}

                            <div className="mt-5 flex flex-col-reverse sm:flex-row gap-2">
                                <button type="button" onClick={onClose} disabled={busy}
                                    className="sm:flex-1 py-3 rounded-2xl text-sm font-semibold text-muted-foreground hover:bg-foreground/5 disabled:opacity-40">
                                    {done ? 'Cerrar' : 'Cancelar'}
                                </button>
                                {!done && (
                                    <button type="button" onClick={confirm} disabled={busy}
                                        className="sm:flex-[1.5] py-3 rounded-2xl text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-600/20 flex items-center justify-center gap-2 disabled:opacity-50 transition-colors">
                                        {busy && <Loader2 size={16} className="animate-spin" />}
                                        {cta}
                                    </button>
                                )}
                            </div>
                            {api && wa && (
                                <p className="mt-3 text-center lg:text-right text-[10px] text-muted-foreground/50">Envío automático vía EvoAPI</p>
                            )}
                        </div>
                    </div>
                )}
                </div>
            </div>
        </div>
    );
}

/** Fila de canal: toda la fila es un interruptor accesible (teclado, foco, aria-checked). */
function ChannelToggle({ checked, disabled, onChange, icon, title, subtitle, info }: {
    checked: boolean; disabled: boolean; onChange: (v: boolean) => void;
    icon: React.ReactNode; title: string; subtitle: string; info?: string;
}) {
    return (
        <button
            type="button" role="switch" aria-checked={checked} aria-label={title} disabled={disabled}
            onClick={() => onChange(!checked)}
            className="w-full flex items-center gap-3 px-4 py-3 text-left rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 disabled:cursor-not-allowed"
        >
            <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${checked ? 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-400' : 'bg-foreground/[0.05] text-muted-foreground'}`}>{icon}</span>
            <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                    {title}
                    {info && <span title={info} className="text-muted-foreground/70"><Info size={12} /></span>}
                </span>
                <span className="block text-[12px] text-muted-foreground truncate">{subtitle}</span>
            </span>
            <span aria-hidden="true" className={`relative w-10 h-6 rounded-full shrink-0 transition-colors ${checked ? 'bg-emerald-600' : 'bg-foreground/15'}`}>
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : ''}`} />
            </span>
        </button>
    );
}

function Pill({ tone, title, children }: { tone: 'ok' | 'warn' | 'bad'; title?: string; children: React.ReactNode }) {
    const cls = tone === 'ok' ? 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-300'
        : tone === 'bad' ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
            : 'bg-amber-500/10 text-amber-800 dark:text-amber-300';
    return <span title={title} className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}>{children}</span>;
}

/** Formato de WhatsApp (*negrita*, _cursiva_, ~tachado~) como estilos de React: nunca se
 *  inserta HTML del mensaje, así que el texto no puede inyectar nada. */
function waFormat(text: string): React.ReactNode {
    const re = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;
    return text.split(re).map((part, i) => {
        if (part.length > 2) {
            const inner = part.slice(1, -1);
            if (part.startsWith('*') && part.endsWith('*')) return <strong key={i}>{inner}</strong>;
            if (part.startsWith('_') && part.endsWith('_')) return <em key={i}>{inner}</em>;
            if (part.startsWith('~') && part.endsWith('~')) return <s key={i}>{inner}</s>;
        }
        return <React.Fragment key={i}>{part}</React.Fragment>;
    });
}
