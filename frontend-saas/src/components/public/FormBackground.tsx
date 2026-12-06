"use client";

import React, { useEffect } from 'react';
import SkyBackground from './SkyBackground';
import type { PublicFormBackground } from '@/hooks/useTenantForm';

/**
 * Fondo del formulario de las familias. Sin fondo elegido = el cielo animado de siempre.
 * Con fondo (los crea el SuperAdmin, los elige el crematorio ULTRA; backend
 * services/form_backgrounds.py): imagen vertical 9:16 en celulares / pantallas en vertical y
 * horizontal 16:9 en computador, con un velo de lectura (claro de día, oscuro de noche) y un
 * borde leve en los campos (`form-accent-*` en globals.css, aplicado al <html> mientras se ve).
 */
export default function FormBackground({ background }: { background?: PublicFormBackground | null }) {
    const accent = background?.accent && background.accent !== 'none' ? `form-accent-${background.accent}` : null;

    useEffect(() => {
        if (!accent) return;
        document.documentElement.classList.add(accent);
        return () => { document.documentElement.classList.remove(accent); };
    }, [accent]);

    if (!background) return <SkyBackground />;
    const veil = Math.max(0, Math.min(70, Number(background.veil) || 0)) / 100;

    return (
        <div aria-hidden className="fixed inset-0 -z-10 overflow-hidden pointer-events-none">
            <picture>
                <source media="(orientation: portrait)" srcSet={background.portrait_url} />
                <img
                    src={background.landscape_url}
                    alt=""
                    className="absolute inset-0 w-full h-full object-cover"
                    decoding="async"
                    fetchPriority="high"
                />
            </picture>
            {/* Velo de lectura: blanco suave de día; azul noche en modo oscuro apenas más fuerte
                (antes +35 % tapaba la imagen: con 25 % quedaba al 60 % y el fondo no se apreciaba) */}
            <div className="absolute inset-0 bg-white dark:hidden" style={{ opacity: veil }} />
            <div className="absolute inset-0 bg-slate-950 hidden dark:block" style={{ opacity: Math.min(0.6, veil + 0.1) }} />
        </div>
    );
}
