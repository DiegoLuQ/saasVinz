'use client';

import React, { useState } from 'react';
import { ImageIcon, Info, Library, X } from 'lucide-react';
import LibraryPickerModal from '@/components/admin/imageTemplates/LibraryPickerModal';
import { getImageUrl } from '@/lib/admin/api';
import { DEFAULT_OG_IMAGE, HOME_DESCRIPTION, HOME_TITLE, SITE_URL } from '@/lib/vinzer/site';

/**
 * Sitio web vinzer.cl → «Imagen al compartir» (Open Graph de la portada). Es lo único del SEO que se
 * edita aquí: título, descripción y textos de la web viven en el código (lib/vinzer/site.ts y
 * components/vinzer), decisión 2026-12-02. Se guarda con «Guardar Cambios» (landing-config seo.ogImage).
 */
export default function ShareImageSettings({ value, onChange }: { value: string; onChange: (url: string) => void }) {
    const [picker, setPicker] = useState(false);
    const shown = value || DEFAULT_OG_IMAGE;

    return (
        <div className="space-y-6">
            <div className="bg-white/5 border border-white/10 rounded-2xl p-6 space-y-5">
                <h3 className="text-xl font-bold flex items-center gap-2"><ImageIcon className="text-primary" size={20} /> Imagen al compartir</h3>
                <p className="text-sm text-white/50">
                    La imagen que aparece cuando alguien comparte vinzer.cl en WhatsApp, Facebook, LinkedIn o X.
                    Ideal 1200 × 630 px (horizontal). Vacía = la imagen por defecto de Vinzer.
                </p>

                <div className="grid md:grid-cols-[1fr_320px] gap-5 items-start">
                    <div className="space-y-3">
                        <label className="text-xs uppercase font-bold text-white/40 block">URL de la imagen</label>
                        <input
                            value={value}
                            onChange={(e) => onChange(e.target.value)}
                            placeholder={DEFAULT_OG_IMAGE}
                            className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary text-sm font-mono"
                        />
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setPicker(true)}
                                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-primary/15 text-primary text-xs font-bold hover:bg-primary/25">
                                <Library size={14} /> Elegir de la Biblioteca
                            </button>
                            {value && (
                                <button type="button" onClick={() => onChange('')}
                                    className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white/5 text-white/60 text-xs font-bold hover:text-white">
                                    <X size={14} /> Usar la imagen por defecto
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Vista previa como tarjeta de enlace compartido */}
                    <div className="rounded-xl overflow-hidden border border-white/10 bg-[#0a192f]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={value ? getImageUrl(value) : shown} alt="Vista previa de la imagen al compartir" className="w-full aspect-[1200/630] object-cover bg-black/30" />
                        <div className="p-3 space-y-0.5">
                            <p className="text-[10px] uppercase text-white/40">{SITE_URL.replace(/^https?:\/\//, '')}</p>
                            <p className="text-sm font-bold text-white line-clamp-1">{HOME_TITLE}</p>
                            <p className="text-xs text-white/50 line-clamp-2">{HOME_DESCRIPTION}</p>
                        </div>
                    </div>
                </div>
            </div>

            <div className="flex gap-3 p-4 rounded-xl border border-sky-400/20 bg-sky-400/5 text-sm text-white/70">
                <Info size={18} className="text-sky-300 shrink-0 mt-0.5" />
                <div className="space-y-1">
                    <p className="font-bold text-white">Los textos de la web están en el código</p>
                    <p>
                        Título, descripción para Google, H1, secciones, preguntas frecuentes y guías se editan en el código
                        (versionado y revisado), no aquí. Desde este panel se cambian solo las imágenes, el video, la galería,
                        el botón de WhatsApp y el tour; los planes y precios, en Ingresos → Planes.
                    </p>
                </div>
            </div>

            <LibraryPickerModal
                isOpen={picker}
                title="Imagen al compartir"
                onClose={() => setPicker(false)}
                onSelect={(it) => onChange(it.url)}
            />
        </div>
    );
}
