import React from 'react';

/** El seguimiento muestra etapas, no video: varias familias esperaban una transmisión en directo. */
export const TRACKING_NOTE = 'Nuestro equipo actualiza cada etapa al completarla. No es una transmisión de video.';

const MAX_STEPS = 8;

/** Aclaración + etapas reales del crematorio (Flujo Operativo), en la pantalla final del formulario. */
export default function TrackingExplainer({ petName, steps = [], className = '' }: {
    petName?: string;
    steps?: string[];
    className?: string;
}) {
    const shown = steps.slice(0, MAX_STEPS);
    const rest = steps.length - shown.length;
    return (
        <div className={`text-left ${className}`}>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Verás en qué etapa va {petName || 'tu compañero'}, paso a paso. {TRACKING_NOTE}
            </p>
            {shown.length > 0 && (
                <ol className="mt-3" aria-label="Etapas del servicio">
                    {shown.map((name, i) => (
                        <li key={i} className="relative flex items-start gap-3 pb-2.5 last:pb-0">
                            {i < shown.length - 1 && (
                                <span aria-hidden="true" className="absolute left-[5px] top-4 bottom-0 w-0.5 bg-slate-200 dark:bg-slate-700" />
                            )}
                            {/* La primera es la etapa actual al enviar la solicitud, igual que en el seguimiento */}
                            <span aria-hidden="true" className={`mt-1 w-3 h-3 rounded-full shrink-0 border-2 ${
                                i === 0 ? 'bg-sky-500 border-sky-500' : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600'
                            }`} />
                            <span className={`min-w-0 text-xs leading-5 ${
                                i === 0 ? 'font-bold text-slate-800 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'
                            }`}>{name}</span>
                        </li>
                    ))}
                    {rest > 0 && <li className="pl-6 pt-1 text-xs text-slate-500 dark:text-slate-400">+{rest} más</li>}
                </ol>
            )}
        </div>
    );
}
