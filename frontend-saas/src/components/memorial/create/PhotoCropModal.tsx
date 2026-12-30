"use client";

/**
 * Encuadre 1:1 de una foto antes de subirla: la recorta y la deja en WebP (≤ 1200 px) en el navegador.
 * Se dibuja directo al tamaño final, así una foto grande del celular no agota la memoria.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Cropper, { type Area } from "react-easy-crop";
import { Loader2, ZoomIn } from "lucide-react";
import { createImage } from "@/lib/tenant/imageUtils";

const SIZE = 1200;

async function squareWebp(src: string, area: Area, name: string): Promise<File> {
    const img = await createImage(src);
    const side = Math.max(1, Math.min(SIZE, Math.round(area.width)));
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    // Fondo blanco: al pasar a JPEG, lo transparente quedaría negro
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, side, side);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, area.x, area.y, area.width, area.height, 0, 0, side, side);
    const encode = (type: string) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.82));
    let blob = await encode("image/webp");
    // Safari antiguo no crea WebP y devuelve un PNG pesado: se manda JPEG y el servidor lo convierte
    if (blob?.type !== "image/webp") blob = await encode("image/jpeg");
    if (!blob) throw new Error("encode");
    const ext = blob.type === "image/webp" ? "webp" : "jpg";
    return new File([blob], `${name.replace(/\.[^.]+$/, "") || "foto"}.${ext}`, { type: blob.type });
}

interface Props {
    file: File;
    onDone: (file: File) => void;
    onSkip: () => void;
}

export default function PhotoCropModal({ file, onDone, onSkip }: Props) {
    const [src, setSrc] = useState<string | null>(null);
    const [crop, setCrop] = useState({ x: 0, y: 0 });
    const [zoom, setZoom] = useState(1);
    const [area, setArea] = useState<Area | null>(null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const url = URL.createObjectURL(file);
        setSrc(url); // eslint-disable-line react-hooks/set-state-in-effect -- la URL se crea y se libera con el efecto
        return () => URL.revokeObjectURL(url);
    }, [file]);

    const confirm = async () => {
        if (!src || !area || busy) return;
        setBusy(true);
        try {
            onDone(await squareWebp(src, area, file.name));
        } catch {
            setFailed(true);
            setBusy(false);
        }
    };

    return createPortal(
        <div role="dialog" aria-modal="true" aria-label="Encuadra la foto" onClick={(e) => e.stopPropagation()}
            className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 p-3">
            <div className="flex max-h-[94dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-white text-slate-800 shadow-2xl">
                <div className="px-5 pb-3 pt-4">
                    <h3 className="text-base font-bold text-slate-900">Encuadra la foto</h3>
                    <p className="text-xs text-slate-600">Arrástrala y acércala hasta que se vea como quieres.</p>
                </div>
                {failed ? (
                    <p className="px-5 py-10 text-center text-sm font-medium text-rose-700">
                        No pudimos leer esta foto. Prueba con otra en JPG, PNG o WebP.
                    </p>
                ) : (
                    <>
                        <div className="relative aspect-square min-h-0 w-full bg-slate-900">
                            {src && (
                                <Cropper image={src} crop={crop} zoom={zoom} aspect={1} minZoom={1} maxZoom={4}
                                    onCropChange={setCrop} onZoomChange={setZoom} onCropComplete={(_, px) => setArea(px)}
                                    mediaProps={{ onError: () => setFailed(true) }} />
                            )}
                        </div>
                        <label className="flex items-center gap-3 px-5 pt-4">
                            <ZoomIn size={18} className="shrink-0 text-slate-500" />
                            <input type="range" min={1} max={4} step={0.05} value={zoom} aria-label="Acercar"
                                onChange={(e) => setZoom(Number(e.target.value))} className="w-full accent-amber-500" />
                        </label>
                    </>
                )}
                <div className="flex justify-end gap-2 p-5 pt-4">
                    <button type="button" onClick={onSkip} disabled={busy}
                        className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">
                        {failed ? "Cerrar" : "Descartar"}
                    </button>
                    {!failed && (
                        <button type="button" onClick={confirm} disabled={!area || busy}
                            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-black text-slate-950 disabled:opacity-60">
                            {busy && <Loader2 size={15} className="animate-spin" />} Usar foto
                        </button>
                    )}
                </div>
            </div>
        </div>,
        document.body,
    );
}
