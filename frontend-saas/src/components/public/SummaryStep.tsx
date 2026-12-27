"use client";

import React, { useState, useMemo } from 'react';
import Image from 'next/image';
import { User, PawPrint, Package, Heart, Pencil, ImageIcon, Check, Sparkles, Gem, ChevronDown, Camera, Eye, X, AlertTriangle } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import FarewellPreview from '@/app/(tenant)/tenant/dashboard/documentos/disenos/components/FarewellPreview';
import { formatAge } from '@/lib/petAge';
import { formatPartialDate } from '@/lib/petDates';
import { ownerCommunes, quoteTransport, transportPlaces, type PublicTransport } from '@/lib/transport';
import LocalServiceNotice from '@/components/public/LocalServiceNotice';
import type { PlanFormRules } from '@/lib/planFormRules';
import { DEFAULT_FORM_CONFIG, PHASE_KEYS, cleanPhaseOrder, fieldLabel, formatCLP, tierDisplay, tierForWeight, type PhaseKey, type PhaseLabels, type PublicFormConfig, type WeightTier } from '@/lib/publicFormConfig';

interface OwnerData {
    fullName: string;
    email: string;
    phone: string;
    address: string;
    commune: string;
    region?: string;
    pickupRegion?: string;
    pickupCommune?: string;
    pickupSameAsOwner?: boolean;
    rut?: string;
    comments?: string;
    veterinary?: string;
    contactPreference?: string;
}

interface PetData {
    name: string;
    nickname?: string;
    type: string;
    breed: string;
    age: string;
    ageUnit?: string;
    birthDate?: string;
    deathDate?: string;
    weightRange?: string;
    weightTierId?: string;
    weightKg?: string;
    dedication?: string;
    species?: string;
    healthStatus?: string;
}

interface SubItem {
    id: string;
    name: string;
    type?: 'servicio' | 'producto';
    image_url?: string | null;
}

interface ServiceItem {
    id: string;
    name: string;
    description?: string;
    price?: number;
    category?: string;
    sub_items?: SubItem[] | null;
    is_special?: boolean;
    price_on_request?: boolean;
    important_note?: string | null;
}

interface Props {
    ownerData: OwnerData;
    petData: PetData;
    selectedServices: string[];
    services: ServiceItem[];
    images: File[];
    onEditStep: (step: number | string) => void;
    farewellTemplate?: any;
    formConfig?: PublicFormConfig;
    weightTiers?: WeightTier[];
    /** Cobro de traslado por comuna (null = no se cobra) */
    transport?: PublicTransport | null;
    /** Orden y nombre de las fases del formulario (personalizado); sin dato = clásico */
    phaseOrder?: PhaseKey[] | null;
    phaseLabels?: PhaseLabels | null;
    /** Lo que el plan elegido no incluye (lib/planFormRules.ts) */
    planRules?: PlanFormRules;
    /** La dirección se pidió junto al plan: se revisa y edita ahí */
    addressInCamino?: boolean;
    askCity?: boolean;
    localAddress?: string | null;
}

const WEIGHT_LABELS: Record<string, string> = {
    small: 'Pequeño (0–10 kg)',
    medium: 'Mediano (10–25 kg)',
    large: 'Grande (25–45 kg)',
    giant: 'Gigante (45+ kg)',
};

const CONTACT_LABELS: Record<string, string> = {
    whatsapp: 'WhatsApp',
    phone: 'Llamada telefónica',
    any: 'WhatsApp o Llamada',
};

function formatDate(dateStr?: string): string {
    if (!dateStr) return '—';
    return formatPartialDate(dateStr) || '—';
}

function SectionCard({
    icon: Icon,
    title,
    step,
    onEdit,
    children,
}: {
    icon: React.ElementType;
    title: string;
    step: number | string;
    onEdit?: (step: number | string) => void;
    children: React.ReactNode;
}) {
    return (
        <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: typeof step === 'number' ? step * 0.08 : 0.15, duration: 0.4 }}
            className="rounded-3xl border border-slate-200/80 dark:border-slate-800/80 bg-white/60 dark:bg-slate-900/40 backdrop-blur-sm overflow-hidden"
        >
            <div className="flex items-center justify-between px-6 pt-5 pb-3">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                        <Icon size={16} />
                    </div>
                    <h3 className="form-heading !text-base text-slate-700 dark:text-slate-300">
                        {title}
                    </h3>
                </div>
                {onEdit && <button
                    type="button"
                    onClick={() => onEdit(step)}
                    className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 transition-colors px-3 py-1.5 rounded-xl hover:bg-sky-50 dark:hover:bg-sky-950/30 cursor-pointer"
                >
                    <Pencil size={11} />
                    Editar
                </button>}
            </div>
            <div className="px-6 pb-5">
                {children}
            </div>
        </motion.div>
    );
}

function DataRow({ label, value }: { label: string; value?: string }) {
    if (!value || value === '—') return null;
    return (
        <div className="flex items-start gap-2 py-2">
            <span className="font-serif italic text-sm text-slate-400 dark:text-slate-500 w-32 sm:w-36 shrink-0 pt-0.5">
                {label}
            </span>
            <span className="text-sm text-slate-700 dark:text-slate-200 font-normal leading-relaxed">
                {value}
            </span>
        </div>
    );
}

function PlanAccordionItem({ item, showPrice }: { item: ServiceItem; showPrice: boolean }) {
    const isPlan = (item.category || '').toLowerCase() === 'plan';
    const hasSubItems = item.sub_items && item.sub_items.length > 0;
    const [isOpen, setIsOpen] = useState(false);

    return (
        <div className="rounded-2xl bg-gradient-to-br from-emerald-50/70 via-white to-slate-50/50 dark:from-emerald-950/20 dark:via-slate-900 dark:to-slate-950/40 border border-emerald-200/60 dark:border-emerald-900/30 overflow-hidden transition-all">
            {/* Header / Clickable Toggle */}
            <div 
                className="p-4 flex items-center justify-between cursor-pointer hover:bg-emerald-50/40 dark:hover:bg-emerald-950/30 transition-colors"
                onClick={() => (hasSubItems || item.description) && setIsOpen(!isOpen)}
            >
                <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-emerald-100 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        {isPlan ? <Sparkles size={14} /> : <Check size={14} />}
                    </div>
                    <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                        {item.name}
                    </span>
                </div>

                {item.price_on_request && (
                    <span className="ml-auto mr-3 shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                        Precio a cotizar
                    </span>
                )}
                {!item.price_on_request && showPrice && item.price != null && item.price > 0 && (
                    <span className="ml-auto mr-3 shrink-0 text-sm font-bold text-emerald-700 dark:text-emerald-400">
                        {formatCLP(item.price)}
                    </span>
                )}

                {(hasSubItems || item.description) && (
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            setIsOpen(!isOpen);
                        }}
                        className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 bg-white/80 dark:bg-slate-950/80 px-2.5 py-1 rounded-xl border border-emerald-200/60 dark:border-emerald-900/40 hover:bg-emerald-50 dark:hover:bg-slate-900 transition-all cursor-pointer shadow-2xs"
                    >
                        <span>{isOpen ? 'Ocultar' : 'Ver detalle'}</span>
                        <motion.div
                            animate={{ rotate: isOpen ? 180 : 0 }}
                            transition={{ duration: 0.2 }}
                        >
                            <ChevronDown size={12} />
                        </motion.div>
                    </button>
                )}
            </div>

            {/* Desplegable animado */}
            <AnimatePresence initial={false}>
                {isOpen && (
                    <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.25, ease: 'easeInOut' }}
                        className="border-t border-slate-100 dark:border-slate-800/60 bg-white/50 dark:bg-slate-950/30 px-5 py-4 space-y-3"
                    >
                        {item.description && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 font-normal leading-relaxed">
                                {item.description}
                            </p>
                        )}

                        {hasSubItems && (
                            <div className="space-y-2 pt-1">
                                <div className="text-[11px] uppercase font-semibold tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1.5">
                                    <Gem size={10} className="text-amber-500" />
                                    Incluye ({item.sub_items!.length})
                                </div>
                                <div className="space-y-1.5">
                                    {item.sub_items!.map((sub, sIdx) => (
                                        <div key={sIdx} className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 font-normal">
                                            <Check size={12} className="text-emerald-500 shrink-0" strokeWidth={3} />
                                            <span>{sub.name}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

export default function SummaryStep({ ownerData, petData, selectedServices, services, images, onEditStep, farewellTemplate, formConfig = DEFAULT_FORM_CONFIG, weightTiers = [], transport, phaseOrder, phaseLabels, planRules = {}, addressInCamino = false, askCity = false, localAddress }: Props) {
    const f = formConfig.fields;
    const tier = weightTiers.find(t => String(t.id) === petData.weightTierId);
    const tierText = tier
        ? `${tierDisplay(tier)}${formConfig.show_weight_prices && tier.price != null ? ` · ${formatCLP(tier.price)}` : ''}`
        : null;
    const sameAddress = !!ownerData.pickupSameAsOwner && f.pickup.visible && f.address.visible;
    // Un adicional que ya viene en el plan elegido no se lista ni se cobra aparte.
    const includedInPlan = new Set(
        services
            .filter(s => (s.category || '').toLowerCase() === 'plan' && selectedServices.includes(s.id))
            .flatMap(p => (p.sub_items || []).map(i => i.id))
    );
    const selectedItems = services.filter(s => selectedServices.includes(s.id) && !includedInPlan.has(s.id));
    // Servicios elegidos con precio a cotizar y notas importantes (constancia del aviso)
    const quoteItems = selectedItems.filter(s => s.price_on_request);
    const noteItems = services.filter(s => s.important_note && (selectedServices.includes(s.id) || includedInPlan.has(s.id)));

    // Total estimado: plan/servicios (si el crematorio muestra sus precios) + recargo
    // por peso (si muestra los de los rangos). Con peso exacto se usa el rango que lo cubre.
    const showServicePrices = formConfig.show_service_prices;
    const showWeightPrices = formConfig.show_weight_prices;
    const servicesTotal = selectedItems.reduce((sum, s) => sum + (s.price || 0), 0);
    const weightTierForPrice = tier ?? (petData.weightKg ? tierForWeight(weightTiers, parseFloat(petData.weightKg.replace(',', '.'))) : null);
    const weightSurcharge = showWeightPrices && f.weight.visible ? (weightTierForPrice?.price ?? 0) : 0;
    // Traslado por comuna (lib/transport.ts): suma solo si el crematorio muestra sus precios
    const [pickupCommune, deliveryCommune] = ownerCommunes(ownerData);
    const transportQuote = quoteTransport(transport, pickupCommune, deliveryCommune);
    const transportHasLegs = !!transportQuote && !!(transportQuote.pickup || transportQuote.delivery);
    const transportUncovered = !!transportQuote && transportQuote.uncovered.length > 0;
    const transportTotal = transport?.show_prices && transportQuote ? transportQuote.total : 0;
    const showTotal = (showServicePrices && servicesTotal > 0) || weightSurcharge > 0 || transportTotal > 0;
    const estimatedTotal = (showServicePrices ? servicesTotal : 0) + weightSurcharge + transportTotal;
    const [showFarewellModal, setShowFarewellModal] = useState(false);

    const primaryImageBlobUrl = useMemo(() => {
        if (images.length > 0 && typeof window !== 'undefined') {
            return URL.createObjectURL(images[0]);
        }
        return null;
    }, [images]);

    const farewellConfig = useMemo(() => {
        const base = farewellTemplate?.config || {
            format: '1:1',
            theme: 'warm',
            styles: { font: 'serif', color: '#1e293b', background: '#FDFBF7' },
            frame: { enabled: true, color: '#d4af37', width: 6, margin: 10 },
            petNameFormatting: { bold: true, fontSize: 38, fontFamily: 'Playfair Display', textAlign: 'center', letterSpacing: 2 },
            subtitleFormatting: { bold: false, italic: true, fontSize: 14, textAlign: 'center', width: 420 },
            textFormatting: { bold: false, italic: true, fontSize: 15, textAlign: 'center', width: 440, lineHeight: 1.6 },
            imageSettings: {
                image2: { shape: 'circle', size: 180, borderColor: '#d4af37', borderWidth: 4, glow: { enabled: true, color: 'rgba(212, 175, 55, 0.5)', size: 24 } }
            },
            backgroundImage: { url: null, opacity: 0 }
        };

        return {
            ...base,
            elements: {
                ...(base.elements || {}),
                petName: petData.name || 'Tu Angelito',
                subtitle: '',
                farewellText: petData.dedication || 'Gracias por cada instante de ternura y amor incondicional. Tu recuerdo vivirá por siempre en nuestra memoria.',
                image2Url: primaryImageBlobUrl,
                tenantName: (base.elements?.tenantName && String(base.elements.tenantName).trim()) || '',
                tenantWebsite: (base.elements?.tenantWebsite && String(base.elements.tenantWebsite).trim()) || '',
            },
        };
    }, [farewellTemplate, petData, primaryImageBlobUrl]);

    const p = formConfig?.phases || { familia: true, angel: true, camino: true, recuerdos: true };

    // Orden del resumen. Clásico = el de siempre (total justo después de Camino).
    // Formulario con orden propio: orden fijo de revisión — datos de la familia, mascota,
    // recuerdos, plan elegido y al final el total con su desglose y los avisos (antes de
    // la autorización de la foto y el botón Enviar), sin importar en qué orden se llenó.
    const classic = cleanPhaseOrder(phaseOrder).join() === PHASE_KEYS.join();
    const order: PhaseKey[] = classic ? [...PHASE_KEYS] : ['familia', 'angel', 'recuerdos', 'camino'];
    const title = (key: PhaseKey, fallback: string) => phaseLabels?.[key]?.name?.trim() || fallback;
    const totalsBlock = (
        <>
            {showTotal && (
                <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.3, duration: 0.4 }}
                    className="rounded-3xl border border-emerald-200/80 dark:border-emerald-900/40 bg-emerald-50/60 dark:bg-emerald-950/20 px-6 py-5 shadow-xs"
                >
                    <div className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
                        {quoteItems.map(s => (
                            <div key={s.id} className="flex justify-between gap-3">
                                <span className="min-w-0 truncate font-medium">Servicio adicional: {s.name}</span>
                                <span className="shrink-0 font-bold text-amber-700 dark:text-amber-300">A cotizar</span>
                            </div>
                        ))}
                        {showServicePrices && selectedItems.filter(s => (s.price || 0) > 0).map(s => (
                            <div key={s.id} className="flex justify-between gap-3">
                                <span className="min-w-0 truncate font-medium">
                                    {(s.category || '').toLowerCase() === 'plan' ? `Plan: ${s.name}` : `Servicio adicional: ${s.name}`}
                                </span>
                                <span className="shrink-0 font-bold text-slate-800 dark:text-slate-200">{formatCLP(s.price || 0)}</span>
                            </div>
                        ))}
                        {weightSurcharge > 0 && (
                            <div className="flex justify-between gap-3">
                                <span className="min-w-0 truncate font-medium">
                                    Recargo por peso ({weightTierForPrice ? (weightTierForPrice.label || weightTierForPrice.range_text) : 'tramo'})
                                </span>
                                <span className="shrink-0 font-bold text-slate-800 dark:text-slate-200">{formatCLP(weightSurcharge)}</span>
                            </div>
                        )}
                        {/* Traslado: un solo cobro para retiro + entrega */}
                        {transportQuote && transportHasLegs && (transportUncovered || transportTotal > 0) && (
                            <div className="flex justify-between gap-3">
                                <span className="min-w-0 truncate font-medium">Traslado · {transportPlaces(transportQuote)}</span>
                                <span className={`shrink-0 font-bold ${transportUncovered ? 'text-amber-700 dark:text-amber-300' : 'text-slate-800 dark:text-slate-200'}`}>
                                    {transportUncovered ? 'A cotizar' : formatCLP(transportTotal)}
                                </span>
                            </div>
                        )}
                    </div>
                    <div className="mt-3.5 pt-3 border-t border-emerald-200/80 dark:border-emerald-900/40 flex items-baseline justify-between gap-3">
                        <div>
                            <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">Total estimado</span>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">Plan base + recargo peso{selectedItems.some(s => (s.category || '').toLowerCase() !== 'plan') ? ' + adicionales' : ''}{transportTotal > 0 ? ' + traslado' : ''}</p>
                        </div>
                        <span className="text-2xl sm:text-3xl font-extrabold text-emerald-700 dark:text-emerald-400">{formatCLP(estimatedTotal)}</span>
                    </div>
                    {!showWeightPrices && f.weight.visible && (
                        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">El crematorio confirmará el recargo por peso, si corresponde.</p>
                    )}
                    {quoteItems.length > 0 && (
                        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">No incluye {quoteItems.map(s => s.name).join(', ')}: el crematorio te informará su valor.</p>
                    )}
                    {transportHasLegs && !transportUncovered && !transport?.show_prices && (
                        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">El crematorio te confirmará el valor del traslado.</p>
                    )}
                    {transportQuote && transportQuote.uncovered.length > 0 && (
                        <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">{transport?.uncovered_message}</p>
                    )}
                </motion.div>
            )}

            {(noteItems.length > 0 || (!showTotal && quoteItems.length > 0)) && (
                <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.35, duration: 0.4 }}
                    className="rounded-3xl border border-amber-300/80 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-6 py-5 shadow-xs"
                >
                    <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
                        <AlertTriangle size={16} className="shrink-0" />
                        <span className="text-xs font-bold uppercase tracking-wider">Importante antes de enviar</span>
                    </div>
                    <ul className="mt-3 space-y-2 text-sm text-amber-950 dark:text-amber-100">
                        {!showTotal && quoteItems.map(s => (
                            <li key={`q-${s.id}`} className="leading-relaxed">
                                <b>{s.name}:</b> precio a cotizar. El crematorio te informará su valor.
                            </li>
                        ))}
                        {noteItems.map(s => (
                            <li key={s.id} className="leading-relaxed">
                                <b>{s.name}:</b> {s.important_note}
                            </li>
                        ))}
                    </ul>
                    <p className="mt-3 text-[11px] text-amber-800/80 dark:text-amber-200/70">También te lo enviaremos en el correo de confirmación.</p>
                </motion.div>
            )}

        </>
    );
    const localNotice = <LocalServiceNotice rules={planRules} petName={petData.name} address={localAddress} />;
    const addressRows = (
        <>
            {/* Retiro y entrega con la misma estructura: dirección, comuna, región */}
            {f.pickup.visible && ownerData.veterinary && !sameAddress && (
                <DataRow
                    label={fieldLabel(f.pickup, 'Lugar de Retiro')}
                    value={[ownerData.veterinary, ownerData.pickupCommune, ownerData.pickupRegion].filter(Boolean).join(', ')}
                />
            )}
            {f.address.visible && (
                <DataRow
                    label={sameAddress ? 'Retiro y Entrega' : fieldLabel(f.address, 'Dirección Entrega')}
                    value={[ownerData.address, ownerData.commune, ownerData.region].filter(Boolean).join(', ')}
                />
            )}
            {askCity && ownerData.commune && (
                <DataRow label="Comuna" value={[ownerData.commune, ownerData.region].filter(Boolean).join(', ')} />
            )}
        </>
    );
    const sections: Record<PhaseKey, React.ReactNode> = {
        familia: (
        <>
            {/* 1. Datos de la Familia */}
            {p.familia !== false && (
                <SectionCard icon={User} title={title('familia', 'Datos de la Familia')} step="familia" onEdit={onEditStep}>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                        <DataRow label="Nombre" value={ownerData.fullName} />
                        {f.email.visible && ownerData.email && <DataRow label={fieldLabel(f.email, 'Email')} value={ownerData.email} />}
                        <DataRow label="Teléfono" value={ownerData.phone} />
                        {f.rut.visible && ownerData.rut && <DataRow label={fieldLabel(f.rut, 'RUT')} value={ownerData.rut} />}
                        {!addressInCamino && addressRows}
                        {f.contactPreference.visible && ownerData.contactPreference && (
                            <DataRow label={fieldLabel(f.contactPreference, 'Contacto')} value={CONTACT_LABELS[ownerData.contactPreference] || ownerData.contactPreference} />
                        )}
                        {f.comments.visible && ownerData.comments && <DataRow label={fieldLabel(f.comments, 'Comentarios')} value={ownerData.comments} />}
                    </div>
                </SectionCard>
            )}

        </>
        ),
        angel: (
        <>
            {/* 2. Datos del Angelito */}
            {p.angel !== false && (
                <SectionCard icon={PawPrint} title={title('angel', 'Tu Angelito')} step="angel" onEdit={onEditStep}>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                        <DataRow label="Nombre" value={petData.name} />
                        {f.nickname.visible && petData.nickname && <DataRow label={fieldLabel(f.nickname, 'Apodo')} value={petData.nickname} />}
                        <DataRow label="Especie" value={petData.type} />
                        {f.breed.visible && petData.breed && <DataRow label={fieldLabel(f.breed, 'Raza')} value={petData.breed} />}
                        {f.age.visible && <DataRow label={fieldLabel(f.age, 'Edad')} value={formatAge(petData.age, petData.ageUnit) || undefined} />}
                        {f.weight.visible && tierText && <DataRow label={fieldLabel(f.weight, 'Peso')} value={tierText} />}
                        {f.weight.visible && !tier && weightTiers.length === 0 && petData.weightRange && <DataRow label="Peso" value={WEIGHT_LABELS[petData.weightRange]} />}
                        {f.weight.visible && petData.weightKg && <DataRow label="Peso exacto" value={`${petData.weightKg} kg`} />}
                        {f.healthStatus?.visible && petData.healthStatus && <DataRow label={fieldLabel(f.healthStatus, 'Estado de salud')} value={petData.healthStatus} />}
                        {f.birthDate.visible && petData.birthDate && <DataRow label={fieldLabel(f.birthDate, 'Nacimiento')} value={formatDate(petData.birthDate)} />}
                        {f.deathDate.visible && petData.deathDate && <DataRow label={fieldLabel(f.deathDate, 'Fallecimiento')} value={formatDate(petData.deathDate)} />}
                    </div>
                </SectionCard>
            )}

        </>
        ),
        camino: (
        <>
            {/* 3. El Camino Elegido */}
            {p.camino !== false && (
                <SectionCard icon={Package} title={title('camino', 'El Camino Elegido')} step="camino" onEdit={onEditStep}>
                    {selectedItems.length > 0 || weightTierForPrice ? (
                        <div className="space-y-3">
                            {selectedItems.map(item => (
                                <PlanAccordionItem key={item.id} item={item} showPrice={showServicePrices} />
                            ))}

                            {weightTierForPrice && (
                                <div className="rounded-2xl bg-gradient-to-br from-sky-50/70 via-white to-slate-50/50 dark:from-sky-950/20 dark:via-slate-900 dark:to-slate-950/40 border border-sky-200/60 dark:border-sky-900/30 p-4 flex items-center justify-between">
                                    <div className="flex items-center gap-2.5">
                                        <div className="w-7 h-7 rounded-lg bg-sky-100 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                                            <PawPrint size={14} />
                                        </div>
                                        <div>
                                            <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                                                Tramo de peso: {weightTierForPrice.label ? `${weightTierForPrice.label} (${weightTierForPrice.range_text})` : weightTierForPrice.range_text}
                                            </span>
                                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                                Recargo aplicado según el tamaño de tu mascota
                                            </p>
                                        </div>
                                    </div>
                                    {showWeightPrices && weightTierForPrice.price != null && weightTierForPrice.price > 0 && (
                                        <span className="shrink-0 text-sm font-bold text-sky-700 dark:text-sky-400">
                                            +{formatCLP(weightTierForPrice.price)}
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>
                    ) : (
                        <p className="text-[12px] text-slate-400 dark:text-slate-500 italic font-medium py-2">
                            No seleccionaste servicios — el crematorio te asesorará.
                        </p>
                    )}
                    {addressInCamino && <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800/60">{addressRows}</div>}
                </SectionCard>
            )}

            {/* Formulario específico sin fase Camino: el servicio viene fijado y no se edita */}
            {p.camino === false && selectedItems.length > 0 && (
                <SectionCard icon={Package} title={selectedItems.length === 1 ? 'Servicio incluido' : 'Servicios incluidos'} step="camino">
                    <div className="space-y-3">
                        {selectedItems.map(item => (
                            <PlanAccordionItem key={item.id} item={item} showPrice={showServicePrices} />
                        ))}
                    </div>
                </SectionCard>
            )}

        </>
        ),
        recuerdos: (
        <>
            {/* 4. Fotos y Dedicatoria */}
            {p.recuerdos !== false && (
                <SectionCard icon={Heart} title={title('recuerdos', 'Recuerdos')} step="recuerdos" onEdit={onEditStep}>
                <div className="space-y-4">
                    {images.length > 0 ? (
                        <div className="space-y-2.5">
                            <div className="flex items-center gap-2">
                                <div className="w-6 h-6 rounded-lg bg-amber-100 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                                    <Camera size={13} />
                                </div>
                                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                                    {images.length} {images.length === 1 ? 'foto enmarcada' : 'fotos enmarcadas'}
                                </span>
                            </div>

                            <div className="grid grid-cols-3 gap-2.5">
                                {images.map((file, idx) => {
                                    const previewUrl = URL.createObjectURL(file);
                                    return (
                                        <div
                                            key={idx}
                                            className="relative aspect-square rounded-xl overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm"
                                        >
                                            <Image
                                                src={previewUrl}
                                                alt={`Recuerdo ${idx + 1}`}
                                                fill
                                                className="object-cover"
                                                unoptimized
                                            />
                                            {idx === 0 && (
                                                <div className="absolute top-1 left-1 bg-amber-500 text-slate-950 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider shadow-sm">
                                                    Principal
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ) : (
                        <p className="text-[12px] text-slate-400 dark:text-slate-500 italic font-medium">
                            Sin fotos adjuntas
                        </p>
                    )}

                    {petData.dedication ? (
                        <div className="bg-rose-50/80 dark:bg-rose-950/20 border border-rose-100 dark:border-rose-900/40 rounded-2xl p-4">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-rose-400 dark:text-rose-500 mb-2">
                                Dedicatoria
                            </p>
                            <p className="text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed italic font-medium">
                                &ldquo;{petData.dedication}&rdquo;
                            </p>
                        </div>
                    ) : (
                        <p className="text-[12px] text-slate-400 dark:text-slate-500 italic font-medium">
                            Sin dedicatoria
                        </p>
                    )}
                </div>
            </SectionCard>
            )}

        </>
        ),
    };

    return (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {/* Header */}
            <div className="text-center mb-8">
                <h2 className="form-title text-slate-800 dark:text-slate-100 mb-1.5">
                    Revisa tu solicitud
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-normal tracking-wide">
                    Confirma que todo esté correcto antes de enviar
                </p>
            </div>

            {order.map(key => (
                <React.Fragment key={key}>
                    {sections[key]}
                    {classic && key === 'camino' && totalsBlock}
                </React.Fragment>
            ))}
            {!classic && totalsBlock}

            {localNotice}

            {/* Aviso de Entrega si está configurado */}
            {formConfig?.delivery_notice && (
                <div className="rounded-2xl border border-amber-200/80 dark:border-amber-900/40 bg-amber-50/60 dark:bg-amber-950/20 p-4 text-center">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                        ℹ️ Plazo estimado de entrega de cenizas
                    </p>
                    <p className="text-xs text-amber-800/90 dark:text-amber-300/90 mt-1 font-medium leading-relaxed">
                        {formConfig.delivery_notice}
                    </p>
                </div>
            )}

            {/* «Ten en cuenta» del crematorio: horarios, entrega… (se lee antes de enviar) */}
            {formConfig?.family_notice && (
                <div className="rounded-2xl border border-amber-200/80 dark:border-amber-900/40 bg-amber-50/60 dark:bg-amber-950/20 p-4">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                        Ten en cuenta antes de enviar
                    </p>
                    <p className="text-xs text-amber-900/90 dark:text-amber-200/90 mt-1.5 font-medium leading-relaxed whitespace-pre-line">
                        {formConfig.family_notice}
                    </p>
                </div>
            )}

            {/* Nota de privacidad */}
            <div className="text-center pt-2">
                <p className="text-[10px] text-slate-400 dark:text-slate-500 font-medium leading-relaxed max-w-sm mx-auto">
                    🔒 Tu información se transmitirá de forma segura y será tratada con absoluta confidencialidad y respeto.
                </p>
            </div>
        </div>
    );
}
