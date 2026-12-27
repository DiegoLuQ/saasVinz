import React, { useState, useEffect, useMemo } from 'react';
import { formatRut, sanitizeEmailInput, autoFixEmailDomain, emailHasInvalidChars, formatTitleCaseName } from '@/lib/formatters';
import { ChevronDown, MessageCircle, Phone, Sparkles, MapPin, Truck } from 'lucide-react';
import { ownerCommunes, quotePriceText, quoteTransport, transportPlaces, type PublicTransport } from '@/lib/transport';
import { Country, State, City } from 'country-state-city';
import LocalServiceNotice from '@/components/public/LocalServiceNotice';
import type { PlanFormRules } from '@/lib/planFormRules';
import { DEFAULT_FORM_CONFIG, fieldLabel, fieldSuffix, type PublicFormConfig } from '@/lib/publicFormConfig';

export interface OwnerData {
    fullName: string;
    email: string;
    phone: string;
    address: string;
    /** Comuna opcional (solo este nivel de localidad pide al cliente) */
    commune: string;
    /** País del crematorio, no se muestra al cliente — se inyecta en submit */
    country?: string;
    /** Región/ciudad del crematorio, no se muestra al cliente — se inyecta en submit */
    region?: string;
    rut?: string;
    comments?: string;
    veterinary?: string;
    pickupRegion?: string;
    pickupCommune?: string;
    /** El retiro es en la misma dirección del tutor (copia dirección, región y comuna) */
    pickupSameAsOwner?: boolean;
    service_code?: string;
    contactPreference?: 'whatsapp' | 'phone' | 'any' | '';
}

interface Props {
    data: OwnerData;
    updateData: (data: Partial<OwnerData>) => void;
    errors: Record<string, string>;
    tenantSlug: string;
    /** Si el formulario viene desde una veterinaria, ocultamos código de servicio */
    hideServiceCode?: boolean;
    /** País del crematorio (para filtrar comunas) */
    tenantCountry?: string;
    /** Región del crematorio (para filtrar comunas) */
    tenantRegion?: string;
    /** Campos visibles/obligatorios configurados por el crematorio */
    formConfig?: PublicFormConfig;
    /** Cobro de traslado por comuna (null = el crematorio no lo cobra) */
    transport?: PublicTransport | null;
    /** contact = datos sin direcciones; address = solo direcciones (tras elegir el plan) */
    section?: 'all' | 'contact' | 'address';
    /** Lo que el plan elegido no incluye (lib/planFormRules.ts) */
    planRules?: PlanFormRules;
    /** Plan que se retira en el local: región y comuna opcionales */
    askCity?: boolean;
    petName?: string;
    localAddress?: string | null;
}

const COUNTRY_CODES = [
    { code: '+56', country: 'Chile', flag: '🇨🇱' },
    { code: '+54', country: 'Argentina', flag: '🇦🇷' },
    { code: '+591', country: 'Bolivia', flag: '🇧🇴' },
    { code: '+57', country: 'Colombia', flag: '🇨🇴' },
    { code: '+506', country: 'Costa Rica', flag: '🇨🇷' },
    { code: '+53', country: 'Cuba', flag: '🇨🇺' },
    { code: '+593', country: 'Ecuador', flag: '🇪🇨' },
    { code: '+503', country: 'El Salvador', flag: '🇸🇻' },
    { code: '+34', country: 'España', flag: '🇪🇸' },
    { code: '+1', country: 'USA/Canadá', flag: '🇺🇸' },
    { code: '+502', country: 'Guatemala', flag: '🇬🇹' },
    { code: '+504', country: 'Honduras', flag: '🇭🇳' },
    { code: '+52', country: 'México', flag: '🇲🇽' },
    { code: '+505', country: 'Nicaragua', flag: '🇳🇮' },
    { code: '+507', country: 'Panamá', flag: '🇵🇦' },
    { code: '+595', country: 'Paraguay', flag: '🇵🇾' },
    { code: '+51', country: 'Perú', flag: '🇵🇪' },
    { code: '+1', country: 'Puerto Rico', flag: '🇵🇷' },
    { code: '+1', country: 'Rep. Dominicana', flag: '🇩🇴' },
    { code: '+598', country: 'Uruguay', flag: '🇺🇾' },
    { code: '+58', country: 'Venezuela', flag: '🇻🇪' },
    { code: '+55', country: 'Brasil', flag: '🇧🇷' },
];

const CONTACT_OPTIONS = [
    { value: 'whatsapp' as const, label: 'WhatsApp', Icon: MessageCircle },
    { value: 'phone' as const, label: 'Llamada', Icon: Phone },
    { value: 'any' as const, label: 'WhatsApp o Llamada', Icon: Sparkles },
];

// Feature flag: pausar campo "Código de Servicio" hasta que vuelva a ser necesario.
// Cambiar a `true` para reactivarlo en el formulario público.
const SHOW_SERVICE_CODE = false;

export default function OwnerInfoStep({ data, updateData, errors, tenantSlug, hideServiceCode, tenantCountry, tenantRegion, formConfig = DEFAULT_FORM_CONFIG, transport, section = 'all', planRules = {}, askCity = false, petName, localAddress }: Props) {
    const f = formConfig.fields;
    const showContact = section !== 'address';
    const showAddresses = section !== 'contact';
    const [countryCode, setCountryCode] = useState('+56');
    const [localPhone, setLocalPhone] = useState('');
    // Se escribió una ñ, tilde u otro carácter que el correo no admite (se reemplazó).
    const [emailFixed, setEmailFixed] = useState(false);
    const [partners, setPartners] = useState<{ id: number; name: string; slug: string }[]>([]);

    const countryIso = useMemo(() => {
        const country = Country.getAllCountries().find(c => c.name === (tenantCountry || 'Chile'));
        return country ? country.isoCode : 'CL';
    }, [tenantCountry]);

    const availableRegions = useMemo(() => {
        return State.getStatesOfCountry(countryIso);
    }, [countryIso]);

    // Comunas de Entrega filtradas por la región seleccionada
    const availableCommunes = useMemo(() => {
        const selectedRegion = data.region || tenantRegion;
        if (!selectedRegion) return [];
        const state = State.getStatesOfCountry(countryIso).find(
            s => s.name === selectedRegion || s.isoCode === selectedRegion
        );
        if (!state) return [];
        return City.getCitiesOfState(countryIso, state.isoCode);
    }, [countryIso, data.region, tenantRegion]);

    // Comunas de Retiro filtradas por la región de retiro seleccionada
    const availablePickupCommunes = useMemo(() => {
        const selectedPickupRegion = data.pickupRegion || data.region || tenantRegion;
        if (!selectedPickupRegion) return [];
        const state = State.getStatesOfCountry(countryIso).find(
            s => s.name === selectedPickupRegion || s.isoCode === selectedPickupRegion
        );
        if (!state) return [];
        return City.getCitiesOfState(countryIso, state.isoCode);
    }, [countryIso, data.pickupRegion, data.region, tenantRegion]);

    // Inicializar región por defecto si está vacía
    useEffect(() => {
        if (!data.region && tenantRegion) {
            updateData({ region: tenantRegion });
        }
        if (!data.pickupRegion && tenantRegion) {
            updateData({ pickupRegion: tenantRegion });
        }
    }, [tenantRegion, data.region, data.pickupRegion, updateData]);

    // "Mismo lugar que el tutor": el retiro copia la dirección de entrega
    useEffect(() => {
        if (!data.pickupSameAsOwner || !f.address.visible || !f.pickup.visible) return;
        const next = { veterinary: data.address || '', pickupRegion: data.region || '', pickupCommune: data.commune || '' };
        if (next.veterinary !== (data.veterinary || '') || next.pickupRegion !== (data.pickupRegion || '') || next.pickupCommune !== (data.pickupCommune || '')) {
            updateData(next);
        }
    }, [f.address.visible, f.pickup.visible, data.pickupSameAsOwner, data.address, data.region, data.commune, data.veterinary, data.pickupRegion, data.pickupCommune, updateData]);

    // Retiro y entrega en la misma dirección: se pide una sola vez (en el bloque de
    // retiro) y el bloque de "Dirección de Entrega" se oculta.
    const sameAddress = !!data.pickupSameAsOwner && f.address.visible && f.pickup.visible;
    const showDeliveryAddress = showAddresses && f.address.visible && !sameAddress;
    const showComments = showContact && f.comments.visible;

    const cityFields = (
        <>
            <div>
                <label className="form-label">Región{f.address.required ? ' *' : ''}</label>
                <div className="relative">
                    <select
                        value={data.region || ''}
                        onChange={(e) => {
                            updateData({ region: e.target.value, commune: '' });
                        }}
                        className="input-emotional appearance-none cursor-pointer text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-950 pr-9"
                    >
                        <option value="">Selecciona...</option>
                        {availableRegions.map((r: any) => (
                            <option key={r.isoCode} value={r.name}>{r.name}</option>
                        ))}
                    </select>
                    <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                </div>
            </div>
            <div>
                <label className="form-label">Comuna (Opcional)</label>
                {availableCommunes.length > 0 ? (
                    <div className="relative">
                        <select
                            value={data.commune || ''}
                            onChange={(e) => updateData({ commune: e.target.value })}
                            className="input-emotional appearance-none cursor-pointer text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-950 pr-9"
                        >
                            <option value="">Selecciona...</option>
                            {availableCommunes.map((c: any) => (
                                <option key={c.name} value={c.name}>{c.name}</option>
                            ))}
                        </select>
                        <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                    </div>
                ) : (
                    <input
                        type="text"
                        value={data.commune || ''}
                        onChange={(e) => updateData({ commune: e.target.value.slice(0, 50) })}
                        className="input-emotional"
                        placeholder="Ej: Providencia"
                        maxLength={50}
                    />
                )}
            </div>
        </>
    );

    const addressFields = (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="sm:col-span-2">
                <label className="form-label">Calle y Número{fieldSuffix(f.address)}</label>
                <input
                    type="text"
                    value={data.address}
                    onChange={(e) => updateData({ address: e.target.value.slice(0, 70) })}
                    className={`input-emotional ${errors.address ? 'border-red-500/50 focus:ring-red-500/10' : ''}`}
                    placeholder="Ej: Av. Providencia 1234"
                    maxLength={70}
                />
                {errors.address && <p className="text-[10px] text-red-500 mt-2 font-bold uppercase tracking-tight ml-2">! {errors.address}</p>}
            </div>
            {cityFields}
        </div>
    );

    useEffect(() => {
        const fetchPartners = async () => {
            try {
                const response = await fetch(`/api/public/partners/${tenantSlug}`);
                if (response.ok) {
                    const result = await response.json();
                    setPartners(result);
                }
            } catch (err) {
                console.error('Error fetching partners:', err);
            }
        };
        if (tenantSlug) fetchPartners();
    }, [tenantSlug]);

    // Parse el teléfono inicial al montar
    useEffect(() => {
        if (data.phone) {
            const matchingCode = COUNTRY_CODES.find(c => data.phone.startsWith(c.code));
            if (matchingCode) {
                setCountryCode(matchingCode.code);
                setLocalPhone(data.phone.replace(matchingCode.code, '').trim());
            } else if (!localPhone) {
                setLocalPhone(data.phone);
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleRutChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        updateData({ rut: formatRut(e.target.value) });
    };

    const handleLocalPhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        let digits = e.target.value.replace(/\D/g, '');
        // Si pegaron +56912345678 o 56912345678 en el campo local de Chile, quitar el 56 inicial
        if (countryCode === '+56' && digits.startsWith('56') && digits.length >= 11) {
            digits = digits.slice(2);
        }
        const maxDigits = countryCode === '+56' ? 9 : 13;
        const value = digits.slice(0, maxDigits);
        setLocalPhone(value);
        updateData({ phone: value ? `${countryCode} ${value}` : '' });
    };

    const handleCountryCodeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const newCode = e.target.value;
        setCountryCode(newCode);
        updateData({ phone: localPhone ? `${newCode} ${localPhone}` : '' });
    };

    return (
        <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-700">
            {showContact && (<>
            <div className="text-center mb-10">
                <h2 className="form-title text-slate-800 dark:text-slate-100 mb-1.5">
                    Información de la Familia
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-normal tracking-wide">
                    Estamos aquí para acompañarte y coordinar cada detalle
                </p>
            </div>

            <div className="form-card space-y-5">
                <div>
                    <label className="form-label">Nombre Completo *</label>
                    <input
                        type="text"
                        value={data.fullName}
                        onChange={(e) => updateData({ fullName: formatTitleCaseName(e.target.value).slice(0, 50) })}
                        onBlur={(e) => updateData({ fullName: formatTitleCaseName(e.target.value.trim()).slice(0, 50) })}
                        className={`input-emotional ${errors.fullName ? 'border-red-500/50 focus:ring-red-500/10' : ''}`}
                        placeholder="Ingresa tu nombre"
                        maxLength={50}
                    />
                    {errors.fullName && <p className="text-[10px] text-red-500 mt-2 font-bold uppercase tracking-tight ml-2">! {errors.fullName}</p>}
                </div>

                {(f.rut.visible || f.email.visible) && (
                    <div className={`grid grid-cols-1 gap-5 ${f.rut.visible && f.email.visible ? 'sm:grid-cols-2' : ''}`}>
                        {f.rut.visible && (
                            <div>
                                <label className="form-label">{fieldLabel(f.rut, 'RUT')}{fieldSuffix(f.rut)}</label>
                                <input
                                    type="text"
                                    value={data.rut || ''}
                                    onChange={handleRutChange}
                                    className={`input-emotional ${errors.rut ? 'border-red-500/50 focus:ring-red-500/10' : ''}`}
                                    placeholder="12.345.678-9"
                                    maxLength={12}
                                />
                                {errors.rut && <p className="text-[10px] text-red-500 mt-2 font-bold uppercase tracking-tight ml-2">! {errors.rut}</p>}
                            </div>
                        )}
                        {f.email.visible && (
                            <div>
                                <label className="form-label">{fieldLabel(f.email, 'Email')}{fieldSuffix(f.email)}</label>
                                <input
                                    // type="text" + inputMode="email": con type="email" el navegador
                                    // altera los caracteres no ASCII (ñ, tildes) antes de que los limpiemos.
                                    type="text"
                                    inputMode="email"
                                    autoComplete="email"
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    value={data.email || ''}
                                    onChange={(e) => {
                                        const raw = e.target.value;
                                        setEmailFixed(emailHasInvalidChars(raw));
                                        updateData({ email: sanitizeEmailInput(raw) });
                                    }}
                                    onBlur={() => {
                                        if (data.email) {
                                            const fixed = autoFixEmailDomain(data.email);
                                            if (fixed !== data.email) updateData({ email: fixed });
                                        }
                                    }}
                                    className={`input-emotional ${errors.email ? 'border-red-500/50 focus:ring-red-500/10' : ''}`}
                                    placeholder="tu@email.com"
                                    maxLength={100}
                                />
                                {errors.email && <p className="text-[10px] text-red-500 mt-2 font-bold uppercase tracking-tight ml-2">! {errors.email}</p>}
                                {!errors.email && emailFixed && (
                                    <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-2 ml-2">
                                        Los correos no admiten «ñ», tildes ni espacios: los cambiamos (ñ → n, á → a). Revisa que quede bien.
                                    </p>
                                )}
                            </div>
                        )}
                    </div>
                )}


                <div>
                    <label className="form-label">Teléfono *</label>
                    <div className="flex gap-2">
                        <div className="relative w-32 shrink-0">
                            <select
                                value={countryCode}
                                onChange={handleCountryCodeChange}
                                className="w-full input-emotional appearance-none pr-8 cursor-pointer text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-950"
                                style={{ paddingRight: '1.5rem' }}
                            >
                                {COUNTRY_CODES.map((c) => (
                                    <option key={c.country} value={c.code}>
                                        {c.flag} {c.code}
                                    </option>
                                ))}
                            </select>
                            <ChevronDown className="absolute right-3 top-1/2 transform -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                        </div>
                        <input
                            type="tel"
                            inputMode="numeric"
                            autoComplete="tel-national"
                            value={localPhone}
                            onChange={handleLocalPhoneChange}
                            className={`flex-1 input-emotional ${errors.phone ? 'border-red-500/50 focus:ring-red-500/10' : ''}`}
                            placeholder={countryCode === '+56' ? '9 1234 5678' : 'Número de teléfono'}
                            maxLength={countryCode === '+56' ? 9 : 13}
                        />
                    </div>
                    {errors.phone && <p className="text-[10px] text-red-500 mt-2 font-bold uppercase tracking-tight ml-2">! {errors.phone}</p>}
                </div>

                {/* Preferencia de contacto */}
                {f.contactPreference.visible && (
                <div className="pt-2">
                    <label className="form-label !mb-3">{fieldLabel(f.contactPreference, '¿Cómo prefieres que te contactemos?')}{f.contactPreference.required ? ' *' : ''}</label>
                    <div className="grid grid-cols-3 gap-3">
                        {CONTACT_OPTIONS.map(opt => {
                            const isSelected = data.contactPreference === opt.value;
                            const Icon = opt.Icon;
                            return (
                                <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => updateData({ contactPreference: opt.value })}
                                    className={`p-4 rounded-2xl border-2 transition-all flex flex-col items-center gap-2 ${isSelected
                                            ? 'border-sky-500/50 bg-sky-50/50 shadow-sm dark:bg-sky-950/20 dark:border-sky-500/30'
                                            : 'border-slate-100 bg-slate-50/30 hover:border-slate-200 dark:border-slate-800 dark:bg-slate-900/10 dark:hover:border-slate-700'
                                        }`}
                                >
                                    <Icon size={18} className={isSelected ? 'text-sky-600 dark:text-sky-400' : 'text-slate-400 dark:text-slate-500'} />
                                    <span className={`text-[10px] font-bold uppercase tracking-wider ${isSelected ? 'text-sky-700 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400'}`}>
                                        {opt.label}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                    {errors.contactPreference && <p className="text-[10px] text-red-500 mt-2 font-bold uppercase tracking-tight ml-2">! {errors.contactPreference}</p>}
                </div>
                )}
            </div>

            </>)}

            {showAddresses && <LocalServiceNotice rules={planRules} petName={petName} address={localAddress} />}

            {showAddresses && f.pickup.visible && (
            <div className="form-card space-y-6">
                <div>
                    <div className="flex items-center gap-2 mb-6">
                        <div className="p-2 bg-amber-50 dark:bg-amber-950/30 rounded-lg">
                            <Sparkles size={16} className="text-amber-600 dark:text-amber-400" />
                        </div>
                        <div>
                            <h3 className="form-heading text-slate-800 dark:text-slate-100">{sameAddress ? 'Dirección de Retiro y Entrega' : fieldLabel(f.pickup, 'Lugar de Retiro')}</h3>
                            <p className="text-[10px] text-slate-400 dark:text-slate-500">
                                {sameAddress ? 'Retiramos a tu mascota y entregamos las cenizas aquí' : '¿Dónde se encuentra ahora tu mascota?'}
                            </p>
                        </div>
                    </div>

                    {f.address.visible && (
                    <label className="flex items-center gap-3 mb-5 cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={!!data.pickupSameAsOwner}
                            onChange={(e) => updateData({ pickupSameAsOwner: e.target.checked })}
                            className="w-4 h-4 accent-amber-600 cursor-pointer"
                        />
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                            Retiro y entrega de cenizas en la misma dirección
                        </span>
                    </label>
                    )}

                    {sameAddress ? (
                        <>
                            {addressFields}
                            {errors.veterinary && !data.address && !errors.address && (
                                <p className="text-[10px] text-red-500 mt-2 font-bold uppercase tracking-tight ml-2">! Indica la dirección</p>
                            )}
                        </>
                    ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                        <div className="sm:col-span-2">
                            <label className="form-label">{fieldLabel(f.pickup, 'Dirección o Lugar de Retiro')}{fieldSuffix(f.pickup)}</label>
                            <input
                                type="text"
                                value={data.veterinary || ''}
                                onChange={(e) => updateData({ veterinary: e.target.value.slice(0, 100) })}
                                className={`input-emotional ${errors.veterinary ? 'border-red-500/50 focus:ring-red-500/10' : ''}`}
                                placeholder="Ej: Clínica Veterinaria Andes, Av. Grecia 123"
                                maxLength={100}
                            />
                            {errors.veterinary && <p className="text-[10px] text-red-500 mt-2 font-bold uppercase tracking-tight ml-2">! {errors.veterinary}</p>}
                        </div>
                        <div>
                            <label className="form-label">Región de Retiro</label>
                            <div className="relative">
                                <select
                                    value={data.pickupRegion || data.region || ''}
                                    onChange={(e) => {
                                        updateData({ pickupRegion: e.target.value, pickupCommune: '' });
                                    }}
                                    className="input-emotional appearance-none cursor-pointer text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-950 pr-9"
                                >
                                    <option value="">Selecciona...</option>
                                    {availableRegions.map((r: any) => (
                                        <option key={r.isoCode} value={r.name}>{r.name}</option>
                                    ))}
                                </select>
                                <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                            </div>
                        </div>
                        <div>
                            <label className="form-label">Comuna de Retiro (Opcional)</label>
                            {availablePickupCommunes.length > 0 ? (
                                <div className="relative">
                                    <select
                                        value={data.pickupCommune || ''}
                                        onChange={(e) => updateData({ pickupCommune: e.target.value })}
                                        className="input-emotional appearance-none cursor-pointer text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-950 pr-9"
                                    >
                                        <option value="">Selecciona...</option>
                                        {availablePickupCommunes.map((c: any) => (
                                            <option key={c.name} value={c.name}>{c.name}</option>
                                        ))}
                                    </select>
                                    <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                                </div>
                            ) : (
                                <input
                                    type="text"
                                    value={data.pickupCommune || ''}
                                    onChange={(e) => updateData({ pickupCommune: e.target.value.slice(0, 50) })}
                                    className="input-emotional"
                                    placeholder="Ej: Providencia"
                                    maxLength={50}
                                />
                            )}
                        </div>
                    </div>
                    )}
                </div>
            </div>
            )}

            {showAddresses && askCity && (
            <div className="form-card space-y-5">
                <h3 className="form-heading text-slate-800 dark:text-slate-100">¿De dónde nos visitas? (Opcional)</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">{cityFields}</div>
            </div>
            )}

            {(showDeliveryAddress || showComments || (SHOW_SERVICE_CODE && !hideServiceCode && showContact)) && (
            <div className="form-card space-y-6">
                {showDeliveryAddress && (
                <div>
                    <div className="flex items-center gap-2 mb-6">
                        <div className="p-2 bg-emerald-50 dark:bg-emerald-950/30 rounded-lg">
                            <MapPin size={16} className="text-emerald-600 dark:text-emerald-400" />
                        </div>
                        <div>
                            <h3 className="form-heading text-slate-800 dark:text-slate-100">{fieldLabel(f.address, 'Dirección de Entrega')}</h3>
                            <p className="text-[10px] text-slate-400 dark:text-slate-500">¿Dónde llevaremos las cenizas?</p>
                        </div>
                    </div>

                    {addressFields}
                </div>
                )}

                {SHOW_SERVICE_CODE && !hideServiceCode && showContact && (
                    <div className="pt-4 border-t border-slate-50 dark:border-slate-800/50">
                        <label className="form-label">Código de Servicio (Opcional)</label>
                        <input
                            type="text"
                            value={data.service_code || ''}
                            onChange={(e) => updateData({ service_code: e.target.value.toUpperCase() })}
                            className="input-emotional text-center tracking-widest font-mono uppercase border-dashed"
                            placeholder="PLAN-123"
                            maxLength={20}
                        />
                    </div>
                )}

                {showComments && (
                <div className={showDeliveryAddress ? 'pt-4 border-t border-slate-50 dark:border-slate-800/50' : ''}>
                    <label className="form-label">{fieldLabel(f.comments, 'Comentarios / Referencias')}{fieldSuffix(f.comments)}</label>
                    <textarea
                        value={data.comments || ''}
                        onChange={(e) => updateData({ comments: e.target.value.slice(0, 250) })}
                        className={`input-emotional min-h-[120px] py-4 ${errors.comments ? 'border-red-500/50 focus:ring-red-500/10' : ''}`}
                        placeholder="Ej: Referencias para llegar, torre, departamento o timbre."
                        maxLength={250}
                    />
                    {errors.comments && <p className="text-[10px] text-red-500 mt-2 font-bold uppercase tracking-tight ml-2">! {errors.comments}</p>}
                </div>
                )}
            </div>
            )}

            {showAddresses && <TransportNotice transport={transport} data={data} />}
        </div>
    );
}

/** Cuánto cuesta el traslado según las comunas elegidas (lib/transport.ts). Solo aviso: no bloquea. */
function TransportNotice({ transport, data }: { transport?: PublicTransport | null; data: OwnerData }) {
    const [pickup, delivery] = ownerCommunes(data);
    const q = quoteTransport(transport, pickup, delivery);
    if (!transport || !q || (!q.pickup && !q.delivery)) return null;
    const show = transport.show_prices;
    const price = quotePriceText(q, show);
    const places = transportPlaces(q);
    return (
        <div className="form-card space-y-3">
            <div className="flex items-center gap-2">
                <div className="p-2 bg-sky-50 dark:bg-sky-950/30 rounded-lg">
                    <Truck size={16} className="text-sky-600 dark:text-sky-400" />
                </div>
                <h3 className="form-heading text-slate-800 dark:text-slate-100">Traslado</h3>
            </div>
            <div className="flex justify-between gap-3 text-sm">
                <span className="min-w-0 text-slate-700 dark:text-slate-300">{places.charAt(0).toUpperCase() + places.slice(1)}</span>
                {price && <span className={`shrink-0 font-bold ${q.uncovered.length ? 'text-amber-700 dark:text-amber-300' : 'text-slate-800 dark:text-slate-100'}`}>{price}</span>}
            </div>
            {q.pickup && q.delivery && !q.uncovered.length && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Un solo valor cubre el retiro y la entrega de cenizas.</p>
            )}
            {!show && q.uncovered.length === 0 && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">El crematorio te confirmará el valor del traslado.</p>
            )}
            {q.uncovered.length > 0 && (
                <p className="rounded-xl bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">{transport.uncovered_message}</p>
            )}
        </div>
    );
}
