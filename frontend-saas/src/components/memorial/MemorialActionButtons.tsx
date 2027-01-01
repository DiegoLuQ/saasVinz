"use client";

import React, { useState } from 'react';
import { Star, Share2, Download, Loader2, TreePine } from 'lucide-react';
import SocialShareCard from './SocialShareCard';
import { type Locale } from '@/lib/translations';

interface MemorialActionButtonsProps {
    onSendKiss: (e: React.MouseEvent) => void;
    onShare: () => void;
    memorial: any;
    mascota: any;
    tenant_info: any;
    locale: Locale;
    t: any;
    mainImage?: string;
}

export default function MemorialActionButtons({
    onSendKiss,
    onShare,
    memorial,
    mascota,
    tenant_info,
    locale,
    t,
    mainImage
}: MemorialActionButtonsProps) {
    const [downloadingImg, setDownloadingImg] = useState(false);

    const handleDownloadPortrait = async () => {
        const targetUrl = mainImage || memorial?.main_image_url || mascota?.image_url || memorial?.imagen_portada;
        if (!targetUrl || downloadingImg) return;

        setDownloadingImg(true);
        const safeName = (mascota?.name || 'Memorial').toString().replace(/[^a-zA-Z0-9_-]/g, '_');

        try {
            const proxyUrl = targetUrl.startsWith('http')
                ? `/api/image-proxy?url=${encodeURIComponent(targetUrl)}`
                : targetUrl;
            const res = await fetch(proxyUrl);
            if (!res.ok) throw new Error('Proxy failed');
            const blob = await res.blob();
            const blobUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = `Retrato_${safeName}.jpg`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(blobUrl);
        } catch {
            // Fallback opening in new tab if CORS blocks direct blob
            window.open(targetUrl, '_blank', 'noopener,noreferrer');
        } finally {
            setDownloadingImg(false);
        }
    };

    const btnClass =
        "w-full px-3 sm:px-4 py-3 min-h-12 bg-white text-slate-900 font-bold text-[13px] sm:text-sm leading-tight tracking-normal rounded-full border border-slate-300 shadow-md hover:shadow-lg hover:-translate-y-0.5 transition-all duration-300 flex items-center justify-center gap-2";

    return (
        <div className="flex flex-wrap justify-center gap-2.5 w-full" style={{ fontFamily: "'Quicksand', sans-serif" }}>
            {/* Dos por fila; si queda uno suelto, ocupa la fila completa */}
            <div className="grid grid-cols-2 gap-2.5 w-full max-w-md [&>button:last-of-type:nth-of-type(odd)]:col-span-2">
            {/* Send Kiss Button (Greeting to Heaven) */}
            <button
                onClick={onSendKiss}
                className={btnClass}
            >
                <Star size={17} className="shrink-0 text-amber-600" fill="currentColor" />
                {t.mem_send_kiss || "Saludo al cielo"}
            </button>

            {/* Share Button */}
            <button
                onClick={onShare}
                className={btnClass}
            >
                <Share2 size={17} className="shrink-0 text-amber-600" />
                {t.mem_share}
            </button>

            {/* Direct Cover Portrait Download */}
            {(mainImage || memorial?.main_image_url || mascota?.image_url) && (
                <button
                    onClick={handleDownloadPortrait}
                    disabled={downloadingImg}
                    title={locale === 'en' ? 'Download cover portrait' : 'Descargar imagen de portada'}
                    className={btnClass}
                >
                    {downloadingImg ? (
                        <Loader2 size={17} className="shrink-0 animate-spin text-amber-600" />
                    ) : (
                        <Download size={17} className="shrink-0 text-amber-600" />
                    )}
                    {locale === 'en' ? 'Download Photo' : 'Descargar Imagen'}
                </button>
            )}

            {/* Commemorative Card Download (SocialShareCard) */}
            <SocialShareCard
                memorial={memorial}
                mascota={mascota}
                tenant_info={tenant_info}
                locale={locale}
                externalBtnClass={btnClass}
                mainImage={mainImage}
            />
            </div>

            {/* Otras mascotas de la familia, si eligió enlazarlas */}
            {memorial?.companions?.length > 0 && (
                <div className="basis-full flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    {memorial.family_name && (
                        <p className="basis-full text-center">
                            <span className="inline-block max-w-full break-words rounded-full bg-white/90 px-5 py-1.5 text-base font-bold text-slate-900 shadow-sm">{memorial.family_name}</span>
                        </p>
                    )}
                    {memorial.companions.map((c: { name: string; image: string | null; url: string }) => (
                        <a key={c.url} href={c.url}
                            className="inline-flex min-h-12 items-center gap-2.5 rounded-full border border-slate-300 bg-white py-1.5 pl-1.5 pr-5 text-[13px] sm:text-sm font-bold !text-slate-900 shadow-md hover:shadow-lg hover:-translate-y-0.5 transition-all">
                            {c.image && <img src={c.image} alt="" loading="lazy" className="h-9 w-9 rounded-full object-cover" />}
                            {locale === 'en' ? `Visit ${c.name} too` : `Visitar también a ${c.name}`}
                        </a>
                    ))}
                </div>
            )}

            {/* Solo llega si hoy se ve en el jardín: la familia lo activó y el crematorio participa */}
            {memorial?.garden_url && (
                <div className="basis-full flex justify-center pt-1">
                    <a
                        href={memorial.garden_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-full bg-gradient-to-br from-emerald-700 to-emerald-900 border border-emerald-400/60 !text-white text-sm sm:text-base font-bold text-center shadow-lg shadow-emerald-950/30 hover:from-emerald-600 hover:to-emerald-800 hover:-translate-y-0.5 transition-all duration-300"
                    >
                        <TreePine size={18} className="text-amber-300 shrink-0" aria-hidden />
                        {locale === 'en'
                            ? `Visit ${mascota?.name || 'their place'} in the Vinzer Garden`
                            : `Visitar a ${mascota?.name || 'tu compañero'} en el Jardín Vinzer`}
                    </a>
                </div>
            )}
        </div>
    );
}
