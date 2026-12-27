'use client';

/**
 * Pantalla final del formulario → la ÚNICA acción principal cuando el crematorio tiene
 * WhatsApp automático: la familia abre WhatsApp con el mensaje ya escrito (incluye su
 * código VZ-XXXXXXX) y el angelito (asistente automático vía EvoAPI) le avisará cada etapa.
 * Orden de la pantalla (pensado para una familia en duelo): acogida → esta tarjeta →
 * código / próximos pasos / plazo → recuerdo de la mascota → video / tiendita. El enlace de
 * seguimiento va aquí dentro como respaldo («¿Prefieres no usar WhatsApp?»); lo elegido y el
 * total van plegados para no poner el precio en primer plano. Backend: services/whatsapp_activation.py.
 * Medición (services/whatsapp_families.py): el botón avisa el clic (`/api/public/moon/.../click`),
 * el QR pasa por el enlace contado (`qr_url`) y «No, gracias» queda registrado (`.../decline`);
 * Operaciones → «WhatsApp familias» y los KPIs del SuperAdmin lo muestran.
 */
import TrackingExplainer from '@/components/public/TrackingExplainer';
import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, ChevronDown, Copy, ExternalLink } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { AngelWhatsapp } from '@/hooks/useTenantForm';

interface Props {
    angel: AngelWhatsapp;
    /** Slug del crematorio (para registrar el clic y «No, gracias») */
    slug?: string;
    petName: string;
    /** Ya no se muestra (la acogida de arriba nombra al crematorio) */
    tenantName?: string;
    /** Líneas del resumen (plan, adicionales, tamaño) ya formateadas */
    items: string[];
    /** Total estimado (0 = no se muestra) */
    total: number;
    /** Enlace de seguimiento (respaldo sin WhatsApp); null = no se muestra */
    trackUrl?: string | null;
    /** Etapas del Flujo Operativo, para explicar qué muestra el enlace */
    trackingSteps?: string[];
    onOpen?: () => void;
}

const WA_ICON = 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51l-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.71.306 1.263.489 1.694.625.712.227 1.36.195 1.872.118.571-.085 1.758-.719 2.006-1.413.247-.694.247-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z';

function moonPost(slug: string | undefined, code: string, action: 'click' | 'decline') {
    if (!slug) return;
    try {
        fetch(`/api/public/moon/${encodeURIComponent(slug)}/${encodeURIComponent(code)}/${action}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: action === 'click' ? JSON.stringify({ source: 'screen' }) : undefined,
            keepalive: true,
        }).catch(() => { /* medir nunca molesta a la familia */ });
    } catch { /* sin fetch */ }
}

export default function AngelWhatsappCard({ angel, slug, petName, items, total, trackUrl, trackingSteps, onOpen }: Props) {
    const pet = petName || 'tu compañero';
    const [copied, setCopied] = useState(false);
    const [declined, setDeclined] = useState(false);
    const strong = 'text-slate-800 dark:text-slate-100';
    const open = () => { moonPost(slug, angel.code, 'click'); onOpen?.(); };
    const decline = () => { moonPost(slug, angel.code, 'decline'); setDeclined(true); };

    return (
        <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="mb-6 lg:mb-0 lg:h-full lg:flex lg:flex-col lg:justify-center rounded-3xl p-6 text-left bg-gradient-to-br from-sky-50 via-white to-emerald-50 dark:from-slate-800/60 dark:via-slate-900/40 dark:to-emerald-950/30 border-2 border-emerald-400/50 dark:border-emerald-500/40 shadow-xl shadow-emerald-500/10"
        >
            <h3 className="text-xl font-black text-slate-800 dark:text-slate-100 text-center leading-snug">
                Deja que {angel.assistant_name} acompañe a {pet}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300 text-center">
                Te avisará por WhatsApp en cada etapa, hasta que {pet} vuelva a casa.
            </p>

            {declined ? (
                <div className="mt-5 rounded-2xl bg-white/70 dark:bg-slate-950/50 border border-slate-200/70 dark:border-slate-800 px-4 py-4 text-center">
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                        Entendido. No te escribiremos por WhatsApp.
                        {trackUrl ? <> Puedes seguir el camino de {pet} con el enlace de abajo.</> : null}
                    </p>
                    <button type="button" onClick={() => setDeclined(false)}
                        className="mt-2 text-xs text-slate-500 dark:text-slate-400 underline underline-offset-2 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                        Cambié de opinión: quiero los avisos
                    </button>
                </div>
            ) : (<>
            {/* Desktop: casi nadie tiene WhatsApp en el computador → QR para el celular
                (abre el MISMO mensaje con el código) y el botón queda como alternativa */}
            <div className="hidden lg:flex flex-col items-center mt-5">
                <div className="p-3 rounded-2xl bg-white border border-slate-200 shadow-sm">
                    <QRCodeSVG value={angel.qr_url || angel.url} size={168} level="M" marginSize={1} />
                </div>
                <p className="mt-3 text-sm font-bold text-slate-700 dark:text-slate-200 text-center">
                    Escanéalo con tu celular y toca <span className="text-[#128C7E] dark:text-emerald-400">Enviar</span>
                </p>
                <a href={angel.url} onClick={open} target="_blank" rel="noopener noreferrer"
                    className="mt-2 text-xs text-slate-500 dark:text-slate-400 underline underline-offset-2 hover:text-slate-700 dark:hover:text-slate-200">
                    ¿Tienes WhatsApp en este computador? Abrir aquí
                </a>
            </div>

            <div className="lg:hidden">
                <a
                    href={angel.url}
                    onClick={open}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-5 w-full inline-flex items-center justify-center gap-2.5 py-4 px-5 bg-[#128C7E] hover:bg-[#0E7468] text-white font-black text-sm rounded-2xl transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-[#128C7E]/30 cursor-pointer"
                >
                    <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5" aria-hidden="true"><path d={WA_ICON} /></svg>
                    Activar los avisos de {pet}
                </a>
                <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 text-center">
                    Se abrirá WhatsApp: solo toca <b className={strong}>Enviar</b>.
                </p>
            </div>

            <div className="mt-3 text-center">
                <button type="button" onClick={decline}
                    className="text-xs text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 underline underline-offset-2 cursor-pointer">
                    No, gracias. Prefiero no recibir avisos por WhatsApp
                </button>
            </div>
            </>)}

            {items.length > 0 && (
                <details className="group mt-4 rounded-2xl bg-white/70 dark:bg-slate-950/50 border border-slate-200/70 dark:border-slate-800">
                    <summary className="list-none cursor-pointer px-4 py-2.5 text-xs font-bold text-slate-500 dark:text-slate-400 flex items-center justify-between">
                        Lo que elegiste para {pet}
                        <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="px-4 pb-3">
                        <ul className="space-y-1 text-sm text-slate-700 dark:text-slate-200">
                            {items.map((it) => <li key={it} className="flex gap-2"><span className="text-emerald-500">•</span><span>{it}</span></li>)}
                        </ul>
                        {total > 0 && (
                            <p className={`mt-2.5 pt-2.5 border-t border-slate-200/70 dark:border-slate-800 text-sm font-bold ${strong} flex justify-between`}>
                                <span>Total estimado</span><span>${Math.round(total).toLocaleString('es-CL')}</span>
                            </p>
                        )}
                    </div>
                </details>
            )}

            {trackUrl && (
                <div className="mt-3 rounded-2xl border border-slate-200/70 dark:border-slate-800 px-4 py-3">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        ¿Prefieres no usar WhatsApp? Guarda este enlace para ver el camino de {pet} cuando quieras.
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                        <span className="text-[11px] font-mono truncate text-slate-500 dark:text-slate-400 select-all flex-1">{trackUrl}</span>
                        <button
                            type="button"
                            title="Copiar enlace"
                            onClick={() => { navigator.clipboard?.writeText(trackUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 shrink-0 cursor-pointer"
                        >
                            {copied ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                        <a href={trackUrl} target="_blank" rel="noopener noreferrer" title="Abrir enlace"
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 shrink-0">
                            <ExternalLink size={13} />
                        </a>
                    </div>
                    <TrackingExplainer petName={petName} steps={trackingSteps} className="mt-3" />
                </div>
            )}
        </motion.div>
    );
}
