"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardList, Heart, Lock, Monitor, MousePointerClick, Search, Smartphone, Sparkles } from 'lucide-react';

/** Datos de GET /creator/widgets/tenants/{slug}/preview (mismo formato que la API pública). */
export interface WidgetPreviewData {
    catalog: {
        tenant: { name?: string | null; show_vinzer_brand?: boolean };
        plans: unknown[];
        services: unknown[];
        products: unknown[];
    };
    recent_pets: { total: number; mascotas: unknown[]; show_vinzer_brand?: boolean };
    tracking: { codigo: string; mascota?: string } | null;
}

export type PreviewSection = 'catalog' | 'tracking' | 'pets' | 'form';

const SECTIONS: { id: PreviewSection; label: string; icon: React.ElementType; help: string }[] = [
    { id: 'catalog', label: 'Catálogo', icon: Sparkles, help: 'Planes del catálogo oficial, servicios visibles en el formulario y productos, con los precios y estados reales.' },
    { id: 'tracking', label: 'Seguimiento', icon: Search, help: 'La familia escribe su código y ve la etapa actual. El ejemplo usa la orden más reciente del crematorio.' },
    { id: 'pets', label: 'Últimas mascotas', icon: Heart, help: 'Solo aparecen las mascotas cuya familia autorizó usar sus fotos.' },
    { id: 'form', label: 'Formulario', icon: ClipboardList, help: 'El formulario de ingreso incrustado (iframe). En la vista previa no se envía ni cuenta en las métricas.' },
];

/** Evita usar una copia vieja del script en la vista previa (una por carga del panel). */
const SCRIPT_BUST = Date.now();

/** HTML del iframe: carga el mismo v1.js que usan los sitios y dibuja con los datos entregados. */
function previewDoc(section: Exclude<PreviewSection, 'form'>, data: WidgetPreviewData, limit: number, color: string, frameId: string) {
    const payload = JSON.stringify({ catalog: data.catalog, pets: data.recent_pets, tracking: data.tracking })
        .replace(/</g, '\\u003c');
    const origin = window.location.origin;
    const colorAttr = /^#[0-9a-f]{6}$/i.test(color) ? ` data-vinzer-color="${color}"` : '';
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0}body{padding:28px 20px;background:#f6f8fb;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}</style></head>
<body><div id="w" data-vinzer-section="${section}" data-vinzer-limit="${limit}"${colorAttr}></div>
<script src="${origin}/widget/v1.js?preview=${SCRIPT_BUST}"></script>
<script type="application/json" id="d">${payload}</script>
<script>
VinzerWidget.preview(document.getElementById('w'), JSON.parse(document.getElementById('d').textContent));
function h(){parent.postMessage({source:'vinzer-preview',id:'${frameId}',height:Math.ceil(document.body.getBoundingClientRect().height)},'*');}
new ResizeObserver(h).observe(document.body);setTimeout(h,300);setTimeout(h,1500);
</script></body></html>`;
}

/** Alto del contenido del iframe, con tope = alto de la «ventana» simulada (más contenido = se desplaza dentro). */
function useFrameHeight(ref: React.RefObject<HTMLIFrameElement | null>, source: string, id: string | null, min: number, max = 720) {
    const [height, setHeight] = useState(min);
    useEffect(() => {
        const onMsg = (e: MessageEvent) => {
            const d = e.data;
            if (!d || d.source !== source || e.source !== ref.current?.contentWindow) return;
            if (id && d.id !== id) return;
            const value = Number(d.height);
            if ((d.type === undefined || d.type === 'height') && value > 0) setHeight(Math.max(min, Math.min(value, max)));
        };
        window.addEventListener('message', onMsg);
        return () => window.removeEventListener('message', onMsg);
    }, [ref, source, id, min, max]);
    return height;
}

function BrowserChrome({ domain, mobile, children }: { domain: string; mobile: boolean; children: React.ReactNode }) {
    return (
        <div className={`mx-auto transition-all duration-300 ${mobile ? 'max-w-[400px]' : 'max-w-full'}`}>
            <div className={`overflow-hidden border border-white/10 bg-[#f6f8fb] shadow-2xl shadow-black/40 ${mobile ? 'rounded-[2rem] border-[6px] border-[#1c2333]' : 'rounded-2xl'}`}>
                <div className="flex items-center gap-2 px-3 py-2 bg-[#e8ecf2] border-b border-slate-300/60">
                    {!mobile && (
                        <span className="flex gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#ff5f57]" />
                            <span className="w-2.5 h-2.5 rounded-full bg-[#febc2e]" />
                            <span className="w-2.5 h-2.5 rounded-full bg-[#28c840]" />
                        </span>
                    )}
                    <span className="flex-1 flex items-center justify-center gap-1.5 text-[11px] text-slate-500 bg-white/80 rounded-md px-2 py-1 truncate">
                        <Lock size={10} /> {domain}
                    </span>
                </div>
                {children}
            </div>
        </div>
    );
}

function WidgetFrame({ section, data, limit, color }: { section: Exclude<PreviewSection, 'form'>; data: WidgetPreviewData; limit: number; color: string }) {
    const ref = useRef<HTMLIFrameElement>(null);
    const frameId = section;
    const height = useFrameHeight(ref, 'vinzer-preview', frameId, 260);
    // Se monta solo en el cliente (después de cargar los datos), así que window existe.
    const doc = useMemo(() => (typeof window === 'undefined' ? '' : previewDoc(section, data, limit, color, frameId)),
        [section, data, limit, color, frameId]);
    return (
        <iframe ref={ref} title={`Vista previa: ${section}`} srcDoc={doc} sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
            className="w-full block border-0 bg-[#f6f8fb]" style={{ height }} />
    );
}

function FormFrame({ src }: { src: string }) {
    const ref = useRef<HTMLIFrameElement>(null);
    const height = useFrameHeight(ref, 'vinzer-form', null, 560);
    const [interactive, setInteractive] = useState(false);
    return (
        <div className="relative">
            <iframe ref={ref} title="Vista previa del formulario" src={src} className="w-full block border-0 bg-white" style={{ height }} />
            {!interactive && (
                <button type="button" onClick={() => setInteractive(true)}
                    className="absolute inset-0 flex items-end justify-center pb-6 bg-gradient-to-t from-black/35 via-transparent to-transparent">
                    <span className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0b1220] text-white text-xs font-bold shadow-lg">
                        <MousePointerClick size={14} /> Probar el formulario (no se envía)
                    </span>
                </button>
            )}
        </div>
    );
}

export default function WidgetPreview({
    data, domain, formSrc, formBlocked, initialSection = 'catalog',
}: {
    data: WidgetPreviewData;
    /** Dominio del sitio (primero autorizado) para la barra del navegador simulada. */
    domain: string;
    /** URL del formulario incrustado (null = no disponible). */
    formSrc: string | null;
    /** Por qué no se puede mostrar el formulario. */
    formBlocked?: string | null;
    initialSection?: PreviewSection;
}) {
    const [section, setSection] = useState<PreviewSection>(initialSection);
    const [mobile, setMobile] = useState(false);
    const [limit, setLimit] = useState(8);
    const [color, setColor] = useState('');

    const counts: Record<PreviewSection, string> = useMemo(() => ({
        catalog: String(data.catalog.plans.length + data.catalog.services.length + data.catalog.products.length),
        tracking: data.tracking ? '1' : '0',
        pets: String(data.recent_pets.mascotas.length),
        form: '',
    }), [data]);
    const current = SECTIONS.find(s => s.id === section)!;

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-black/30 rounded-xl border border-white/10 overflow-x-auto no-scrollbar max-w-full">
                    {SECTIONS.map(s => {
                        const Icon = s.icon;
                        const on = s.id === section;
                        return (
                            <button key={s.id} type="button" onClick={() => setSection(s.id)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-all ${on ? 'bg-white text-[#0b1220] shadow' : 'text-white/60 hover:text-white'}`}>
                                <Icon size={13} /> {s.label}
                                {counts[s.id] !== '' && <span className={`text-[10px] px-1.5 rounded-full ${on ? 'bg-slate-200 text-slate-600' : 'bg-white/10 text-white/50'}`}>{counts[s.id]}</span>}
                            </button>
                        );
                    })}
                </div>
                <div className="flex items-center gap-2">
                    {section === 'pets' && (
                        <select value={limit} onChange={e => setLimit(Number(e.target.value))} aria-label="Cantidad de mascotas"
                            className="bg-black/30 border border-white/10 rounded-lg text-xs text-white/80 px-2 py-1.5">
                            {[4, 8, 12].map(n => <option key={n} value={n}>{n} mascotas</option>)}
                        </select>
                    )}
                    {section !== 'form' && (
                        <label className="flex items-center gap-1.5 text-[11px] text-white/50" title="Color de acento (data-vinzer-color)">
                            Color
                            <input type="color" value={color || '#19b5fe'} onChange={e => setColor(e.target.value)}
                                className="w-7 h-7 rounded-md bg-transparent border border-white/10 cursor-pointer" />
                            {color && <button type="button" onClick={() => setColor('')} className="text-white/40 hover:text-white">Original</button>}
                        </label>
                    )}
                    <div className="flex items-center p-1 bg-black/30 rounded-lg border border-white/10">
                        {([[false, Monitor, 'Escritorio'], [true, Smartphone, 'Celular']] as const).map(([m, Icon, label]) => (
                            <button key={label} type="button" onClick={() => setMobile(m)} title={label} aria-label={label}
                                className={`p-1.5 rounded-md ${mobile === m ? 'bg-white/15 text-white' : 'text-white/40 hover:text-white'}`}>
                                <Icon size={14} />
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            <p className="text-xs text-white/45">{current.help}</p>

            <div className="rounded-3xl bg-[radial-gradient(ellipse_at_top,rgba(25,181,254,0.08),transparent_60%)] border border-white/5 p-3 sm:p-6">
                <BrowserChrome domain={domain} mobile={mobile}>
                    {section === 'form' ? (
                        formSrc ? <FormFrame key={formSrc} src={formSrc} /> : (
                            <div className="p-10 text-center text-sm text-slate-500">{formBlocked}</div>
                        )
                    ) : section === 'tracking' && !data.tracking ? (
                        <div className="p-10 text-center text-sm text-slate-500">Este crematorio aún no tiene órdenes para mostrar un seguimiento de ejemplo.</div>
                    ) : (
                        <WidgetFrame key={`${section}-${limit}-${color}`} section={section} data={data} limit={limit} color={color} />
                    )}
                </BrowserChrome>
            </div>
        </div>
    );
}
