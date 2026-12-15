"use client";

/**
 * «Solo fotos sin usar» (Collage del mes y Video de homenaje): el backend deja fuera las
 * mascotas que ya salieron en un collage del mes o un video, así «Últimas N» trae N nuevas.
 */
export default function UnusedToggle({ checked, onChange, skipped, disabled }: {
    checked: boolean;
    onChange: (v: boolean) => void;
    /** Fotos ya usadas que se saltaron (solo con la casilla marcada). */
    skipped?: number;
    disabled?: boolean;
}) {
    return (
        <label className={`flex items-start gap-2 rounded-xl border px-3 py-2 cursor-pointer transition ${checked
            ? 'border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10'
            : 'border-slate-200 bg-slate-50 dark:border-white/10 dark:bg-white/5'} ${disabled ? 'opacity-60 pointer-events-none' : ''}`}>
            <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-amber-500" />
            <span className="text-xs">
                <span className="block font-bold text-slate-700 dark:text-white/90">Solo fotos que aún no se han usado</span>
                <span className="block text-[11px] text-slate-500 dark:text-white/50">
                    {checked && skipped
                        ? `Se dejaron fuera ${skipped} ${skipped === 1 ? 'foto ya usada' : 'fotos ya usadas'} en collages o videos.`
                        : 'Deja fuera las mascotas que ya salieron en un collage del mes o un video de homenaje.'}
                </span>
            </span>
        </label>
    );
}
