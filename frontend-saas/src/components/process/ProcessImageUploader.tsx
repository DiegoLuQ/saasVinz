"use client";

/**
 * Subir la imagen de la guía «Proceso de cremación» (vertical 2:3, cuadrada 1:1 u horizontal 16:9).
 * Si la imagen ya tiene una de esas proporciones se sube tal cual (mejor calidad para el texto
 * de una infografía); si no, se recorta en el navegador a la elegida. El servidor la guarda en
 * WebP + una copia JPG para el correo (services/process_guide.py). Lo usan el crematorio y el SuperAdmin.
 */
import React, { useRef, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import ImageCropper from '@/components/tenant/ImageCropper';

export const PROCESS_RATIOS = [
    { id: '2:3', label: 'Vertical 2:3', value: 2 / 3 },
    { id: '1:1', label: 'Cuadrada 1:1', value: 1 },
    { id: '16:9', label: 'Horizontal 16:9', value: 16 / 9 },
] as const;
type RatioChoice = 'auto' | (typeof PROCESS_RATIOS)[number]['id'];

const EXACT = 0.02; // ±2 %: se sube sin recortar
const MAX_MB = 10;

export const RATIO_CSS: Record<string, string> = { '2:3': '2 / 3', '1:1': '1 / 1', '16:9': '16 / 9' };

function nearest(r: number) {
    return PROCESS_RATIOS.reduce((a, b) => (Math.abs(b.value - r) / b.value < Math.abs(a.value - r) / a.value ? b : a));
}

export default function ProcessImageUploader({ onUpload, dark = false, label = 'Subir imagen' }: {
    /** Sube el archivo (FormData `file`); lanza Error con el mensaje para mostrar. */
    onUpload: (file: File) => Promise<void>;
    dark?: boolean;
    label?: string;
}) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [choice, setChoice] = useState<RatioChoice>('auto');
    const [crop, setCrop] = useState<{ src: string; aspect: number; name: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const send = async (file: File) => {
        setBusy(true);
        setError('');
        try {
            await onUpload(file);
        } catch (e) {
            setError((e as Error)?.message || 'No se pudo subir la imagen');
        } finally {
            setBusy(false);
        }
    };

    const pick = (file: File | undefined) => {
        if (!file) return;
        if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) { setError('Usa una imagen PNG, JPG o WebP.'); return; }
        if (file.size > MAX_MB * 1024 * 1024) { setError(`La imagen supera ${MAX_MB} MB.`); return; }
        const src = URL.createObjectURL(file);
        const img = new window.Image();
        img.onload = () => {
            const r = img.naturalWidth / img.naturalHeight;
            const target = choice === 'auto' ? nearest(r) : PROCESS_RATIOS.find(x => x.id === choice)!;
            if (Math.abs(r - target.value) / target.value <= EXACT) {
                URL.revokeObjectURL(src);
                void send(file);
            } else {
                setCrop({ src, aspect: target.value, name: file.name });
            }
        };
        img.onerror = () => { URL.revokeObjectURL(src); setError('No se pudo leer la imagen.'); };
        img.src = src;
    };

    const chip = (active: boolean) => `px-3 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${active
        ? 'bg-sky-600 border-sky-600 text-white'
        : dark ? 'border-white/15 text-slate-300 hover:border-white/30' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-400'}`;

    return (
        <div>
            <div className="flex flex-wrap items-center gap-1.5 mb-3">
                <span className={`text-[11px] font-semibold mr-1 ${dark ? 'text-slate-400' : 'text-slate-500 dark:text-slate-400'}`}>Formato:</span>
                <button type="button" className={chip(choice === 'auto')} onClick={() => setChoice('auto')}>Automático</button>
                {PROCESS_RATIOS.map(r => (
                    <button key={r.id} type="button" className={chip(choice === r.id)} onClick={() => setChoice(r.id)}>{r.label}</button>
                ))}
            </div>
            <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold disabled:opacity-60 cursor-pointer"
            >
                {busy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                {busy ? 'Subiendo…' : label}
            </button>
            <input
                ref={inputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }}
            />
            <p className={`mt-2 text-[11px] ${dark ? 'text-slate-500' : 'text-slate-400'}`}>
                PNG, JPG o WebP hasta {MAX_MB} MB. Si no tiene el formato elegido, la recortas antes de subirla.
            </p>
            {error && <p className="mt-2 text-xs font-semibold text-rose-500">{error}</p>}
            {crop && (
                <ImageCropper
                    image={crop.src}
                    aspect={crop.aspect}
                    showAspectSelector={false}
                    title="Recortar imagen del proceso"
                    onCancel={() => { URL.revokeObjectURL(crop.src); setCrop(null); }}
                    onCropComplete={(blob) => {
                        URL.revokeObjectURL(crop.src);
                        setCrop(null);
                        void send(new File([blob], (crop.name.replace(/\.[^.]+$/, '') || 'proceso') + '.webp', { type: 'image/webp' }));
                    }}
                />
            )}
        </div>
    );
}
