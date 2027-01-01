"use client";

/**
 * Formulario para crear un memorial de Vinzer: el gratis (elegido al empezar, mismos límites y diseño
 * que los memoriales de crematorios) o un plan de pago.
 * Lo usan la familia en memorial.<dominio>/crear y el SuperAdmin en Admin → Memoriales.
 * Cada foto se recorta 1:1 y se convierte a WebP en el navegador (PhotoCropModal). Los límites de los
 * campos son los mismos de backend/app/services/memorial_signup.py, que siempre los vuelve a revisar.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Flower2, ImagePlus, Loader2, Snowflake, Star, Trash2, X } from "lucide-react";
import PhotoCropModal from "@/components/memorial/create/PhotoCropModal";
import FamilyNameField from "@/components/memorial/FamilyNameField";
import PartialDateInput from "@/components/public/PartialDateInput";
import { CHILE_REGIONS_COMUNAS, SOUTH_AMERICA_COUNTRIES } from "@/lib/geo-data";
import { HEARD_FROM } from "@/lib/memorialSignup";
import { isFuturePartialDate, isValidPartialDate, partialAfter } from "@/lib/petDates";
import { MEMORIAL_SCENARIOS, type MemorialScenarioId } from "@/lib/memorialDesign";
import MemorialMelodyPicker, { type MelodyOption } from "@/components/tenant/memorials/MemorialMelodyPicker";
import { formatPrice, planHighlights, renewalText, scenariosOf, type MemorialBilling, type MemorialPlanFeatures } from "@/lib/memorialPlans";

export interface MemorialSignupPlan {
    key: string;
    name: string;
    price: number;
    original_price?: number;
    renewal_price?: number | null;
    discount_percent?: number;
    discount_label?: string | null;
    currency: string;
    billing: MemorialBilling;
    max_images: number;
    days: number | null;
    /** Límites del plan; `features.scenarios` = diseños incluidos. */
    features: MemorialPlanFeatures;
}

export interface MemorialSignupOptions {
    plans: MemorialSignupPlan[];
    melodies: MelodyOption[];
    max_photos: number;
    /** El Jardín Vinzer está encendido: se ofrece la casilla (marcada). */
    garden?: boolean;
    invite?: { plan: string | null } | null;
}

export interface MemorialCreateResult {
    id_recuerdo: string;
    short_code?: string | null;
    pin: string;
    plan: string;
    status: "pending" | "active";
    /** Se puede pagar en línea (Mercado Pago) */
    online_payment?: boolean;
    url?: string;
}

interface Props {
    options: MemorialSignupOptions;
    initialPlan?: string | null;
    /** Recibe el FormData armado (data JSON + photos[]) y lo envía. Debe lanzar Error con el mensaje. */
    onSubmit: (fd: FormData) => Promise<void>;
    submitLabel?: string;
    /** Bloque extra antes de enviar (p. ej. «Activar ahora» en Admin). */
    extra?: React.ReactNode;
}

const THEMES: { id: string; label: string; cls: string }[] = [
    { id: "claro", label: "Claro", cls: "from-sky-100 via-slate-50 to-white" },
    { id: "oscuro", label: "Oscuro", cls: "from-slate-800 via-slate-900 to-slate-950" },
    { id: "cielo", label: "Cielo", cls: "from-sky-200 via-sky-300 to-blue-400" },
    { id: "nocturno", label: "Cosmos", cls: "from-indigo-900 via-slate-900 to-black" },
    { id: "dorado", label: "Dorado", cls: "from-amber-300 via-amber-500 to-amber-700" },
];
const EFFECTS = [
    { id: "ninguna", label: "Ninguno", icon: <X size={16} /> },
    { id: "nieve", label: "Nieve", icon: <Snowflake size={16} /> },
    { id: "estrellas", label: "Estrellas", icon: <Star size={16} /> },
    { id: "flores", label: "Pétalos", icon: <Flower2 size={16} /> },
];
const SCENARIO_ICONS: Record<string, string> = { normal: "🕯️", altar: "🏛️", cielo: "☁️", constelacion: "🌌" };
const MAX_NAME = 50;
const MAX_SPECIES = 40;
const MAX_MESSAGE = 500;
const OTHER = "Otro";
const SPECIES = ["Perro", "Gato", "Conejo", "Ave", "Hámster", "Ratón", "Tortuga", "Hurón", OTHER];
const NAME_RE = /^(?=.*\p{L})[\p{L}\p{N}][\p{L}\p{N} .,'’&()-]*$/u;
const EMAIL_RE = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/i;
/** Solo números, hasta 10. Si viene con +56 (pegado o autocompletado), se quita. */
const phoneDigits = (v: string) => {
    const d = v.replace(/\D/g, "");
    return (/^569\d{8}/.test(d) ? d.slice(2) : d).slice(0, 10);
};
/** 912345678 → «9 1234 5678»; otros largos, tal cual. */
const formatPhone = (d: string) => (/^9\d{0,8}$/.test(d) ? [d.slice(0, 1), d.slice(1, 5), d.slice(5)].filter(Boolean).join(" ") : d);
const isFree = (p?: { billing?: string | null } | null) => p?.billing === "included";
const CHILE = "Chile";
const COUNTRIES = [CHILE, ...SOUTH_AMERICA_COUNTRIES.filter((c) => c !== CHILE), "México", "España", "Estados Unidos", "Otro país"];
const STEPS = ["Tu angelito", "Diseño", "Plan y datos"];

const input = "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20";
const label = "block text-xs font-bold uppercase tracking-wide text-slate-500 mb-1.5";
const card = (active: boolean) =>
    `rounded-2xl border-2 p-3 text-left transition-colors ${active ? "border-amber-500 bg-amber-50" : "border-slate-200 bg-white hover:border-slate-300"}`;

type Photo = { file: File; url: string };

export default function MemorialCreateForm({ options, initialPlan, onSubmit, submitLabel = "Crear memorial", extra }: Props) {
    const lockedPlan = options.invite?.plan || null;
    const [step, setStep] = useState(0);
    const [pet, setPet] = useState({ name: "", species: "Perro", birth_date: "", death_date: "" });
    const [otherSpecies, setOtherSpecies] = useState("");
    const [message, setMessage] = useState("");
    const [photos, setPhotos] = useState<Photo[]>([]);
    /** Fotos elegidas que esperan su recorte (se muestran de a una). */
    const [queue, setQueue] = useState<File[]>([]);
    const [photoNote, setPhotoNote] = useState<string | null>(null);
    const [scenario, setScenario] = useState<MemorialScenarioId>("normal");
    const [theme, setTheme] = useState("claro");
    const [effect, setEffect] = useState("ninguna");
    const [melodyId, setMelodyId] = useState<number | null>(null);
    const [melodyOn, setMelodyOn] = useState(true);
    const startPlan = lockedPlan || (options.plans.find((p) => p.key === initialPlan) || options.plans.find(isFree))?.key || "";
    const [plan, setPlan] = useState<string>(startPlan);
    /** Plan cuyas características están desplegadas. */
    const [openPlan, setOpenPlan] = useState<string | null>(null);
    const [family, setFamily] = useState({ name: "", email: "", phone: "" });
    /** Opcionales y privados: solo los ve Vinzer. */
    const [place, setPlace] = useState({ country: CHILE, region: "", city: "" });
    const [heardFrom, setHeardFrom] = useState("");
    /** «Familia …», público y opcional. No es family.name, que es del cliente. */
    const [gardenFamily, setGardenFamily] = useState("");
    const [inGarden, setInGarden] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [sending, setSending] = useState(false);

    const urls = useRef<string[]>([]);
    useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

    const maxPhotos = options.max_photos || 3;
    const selectedPlan = useMemo(() => options.plans.find((p) => p.key === plan), [options.plans, plan]);

    // Diseños por plan (Admin → Memoriales → Planes). El estándar viene en todos; elegir otro pasa al
    // primer plan que lo incluye, avisando el precio (con el plan fijado por el enlace no se puede).
    const allowedScenarios = scenariosOf(selectedPlan?.features);
    const firstPlanWith = (id: string) => options.plans.find((p) => scenariosOf(p.features).includes(id));
    const [scenarioNote, setScenarioNote] = useState<string | null>(null);

    const planFromDesign = useRef(false);
    const species = pet.species === OTHER ? otherSpecies.trim() : pet.species;

    const choosePlan = (key: string) => {
        planFromDesign.current = false;
        setPlan(key);
        const p = options.plans.find((x) => x.key === key);
        const allowed = scenariosOf(p?.features);
        if (!allowed.includes(scenario)) {
            const name = MEMORIAL_SCENARIOS.find((s) => s.id === scenario)?.name || scenario;
            pickScenario(allowed[0] as MemorialScenarioId);
            setScenarioNote(`El plan ${p?.name || ""} no incluye «${name}»: cambiamos al diseño «${MEMORIAL_SCENARIOS.find((s) => s.id === allowed[0])?.name}».`);
        } else {
            setScenarioNote(null);
        }
    };

    const pickScenario = (id: MemorialScenarioId) => {
        setScenario(id);
        const sc = MEMORIAL_SCENARIOS.find((s) => s.id === id);
        if (sc) {
            if (THEMES.some((t) => t.id === sc.defaultTheme)) setTheme(sc.defaultTheme);
            setEffect(EFFECTS.some((e) => e.id === sc.defaultParticles) ? sc.defaultParticles : "ninguna");
        }
    };

    const chooseScenario = (id: MemorialScenarioId) => {
        pickScenario(id);
        setScenarioNote(null);
        const start = options.plans.find((p) => p.key === startPlan);
        // Al volver a un diseño del plan inicial se deshace el cambio de plan que provocó otro diseño
        if (planFromDesign.current && start && scenariosOf(start.features).includes(id)) {
            setPlan(start.key);
            planFromDesign.current = false;
        } else if (!allowedScenarios.includes(id)) {
            const to = firstPlanWith(id);
            if (!to) return;
            setPlan(to.key);
            planFromDesign.current = true;
            setScenarioNote(`Este diseño viene en el plan ${to.name} ($${formatPrice(to.price)} ${to.currency}). Si prefieres el memorial gratis, elige el diseño estándar.`);
        }
    };

    const addPhotos = (list: FileList | null) => {
        if (!list?.length) return;
        setError(null);
        const images = Array.from(list).filter((f) => f.type.startsWith("image/"));
        const files = images.slice(0, maxPhotos - photos.length);
        setPhotoNote(images.length < list.length ? "Solo se pueden subir imágenes."
            : images.length > files.length ? `Puedes subir hasta ${maxPhotos} fotos: tomamos solo las primeras.` : null);
        setQueue(files);
    };
    const photoCropped = (file: File) => {
        const url = URL.createObjectURL(file);
        urls.current.push(url);
        setPhotos((p) => [...p, { file, url }].slice(0, maxPhotos));
        setQueue((q) => q.slice(1));
    };
    const removePhoto = (i: number) => setPhotos((p) => p.filter((_, j) => j !== i));
    const makeMain = (i: number) => setPhotos((p) => [p[i], ...p.filter((_, j) => j !== i)]);

    const stepError = (s: number): string | null => {
        if (s === 0) {
            if (!pet.name.trim()) return "Escribe el nombre de tu angelito.";
            if (!NAME_RE.test(pet.name.trim().normalize("NFC"))) return "El nombre de tu angelito solo puede llevar letras, números y espacios.";
            if (!photos.length) return "Sube al menos una foto de tu angelito.";
            if (!species) return "Escribe qué especie era.";
            if (!NAME_RE.test(species.normalize("NFC"))) return "La especie solo puede llevar letras, números y espacios.";
            if ([pet.birth_date, pet.death_date].some((d) => d && (!isValidPartialDate(d) || isFuturePartialDate(d)))) return "Revisa las fechas: no pueden ser futuras ni anteriores a 1950.";
            if (pet.birth_date && pet.death_date && partialAfter(pet.birth_date, pet.death_date)) return "La fecha de nacimiento no puede ser posterior a la de partida.";
        }
        if (s === 2) {
            if (!plan) return "Elige un plan.";
            if (!family.name.trim()) return "Escribe tu nombre.";
            if (!NAME_RE.test(family.name.trim().normalize("NFC"))) return "Tu nombre solo puede llevar letras, números y espacios.";
            if (!EMAIL_RE.test(family.email.trim())) return "Revisa tu correo: ahí te llegará el PIN.";
            if (family.phone && family.phone.length < 8) return "Revisa tu WhatsApp: faltan números. Ejemplo: 9 1234 5678.";
        }
        return null;
    };
    const next = () => {
        const e = stepError(step);
        setError(e);
        if (!e) setStep((s) => Math.min(s + 1, STEPS.length - 1));
    };

    const submit = async () => {
        for (let s = 0; s < STEPS.length; s++) {
            const e = stepError(s);
            if (e) { setStep(s); setError(e); return; }
        }
        setError(null);
        setSending(true);
        try {
            const fd = new FormData();
            fd.append("data", JSON.stringify({
                family: { name: family.name.trim(), email: family.email.trim(), phone: family.phone, ...place, city: place.city.trim() },
                heard_from: heardFrom || null,
                pet: { ...pet, name: pet.name.trim(), species },
                message: message.trim(),
                plan,
                garden: Boolean(options.garden) && inGarden,
                garden_family: gardenFamily.trim(),
                garden_family_public: true, // el texto del campo avisa que se verá en el jardín
                design: { scenario, theme, effect, melody_id: melodyId, melody_on: melodyOn },
            }));
            photos.forEach((p, i) => fd.append("photos", p.file, p.file.name || `foto-${i + 1}.webp`));
            await onSubmit(fd);
        } catch (e) {
            setError(e instanceof Error ? e.message : "No se pudo crear el memorial. Intenta de nuevo.");
        } finally {
            setSending(false);
        }
    };

    return (
        <div className="text-slate-800">
            {/* Pasos */}
            <ol className="mb-6 grid grid-cols-3 gap-2">
                {STEPS.map((s, i) => (
                    <li key={s}>
                        <button
                            type="button"
                            onClick={() => (i < step ? (setError(null), setStep(i)) : undefined)}
                            className={`w-full text-left ${i < step ? "cursor-pointer" : "cursor-default"}`}
                        >
                            <span className={`block h-1.5 rounded-full ${i <= step ? "bg-amber-500" : "bg-slate-200"}`} />
                            <span className={`mt-1.5 block text-[11px] font-semibold ${i === step ? "text-slate-900" : "text-slate-400"}`}>{s}</span>
                        </button>
                    </li>
                ))}
            </ol>

            {step === 0 && (
                <div className="space-y-4">
                    <div>
                        <label className={label}>Nombre de tu angelito *</label>
                        <input className={input} maxLength={MAX_NAME} value={pet.name} onChange={(e) => setPet({ ...pet, name: e.target.value })} placeholder="Ej: Toby" />
                    </div>
                    <div>
                        <p className={label}>Fotos de tu angelito *</p>
                        <p className="mb-3 text-sm text-slate-600">
                            Sube hasta {maxPhotos} fotos. La primera será la principal. Podrás encuadrar cada una: todas quedan cuadradas.
                        </p>
                        <div className="grid grid-cols-3 gap-3">
                            {photos.map((p, i) => (
                                <div key={p.url} className={`relative aspect-square overflow-hidden rounded-2xl border-2 ${i === 0 ? "border-amber-500" : "border-slate-200"}`}>
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={p.url} alt={`Foto ${i + 1}`} className="h-full w-full object-cover" />
                                    {i === 0 ? (
                                        <span className="absolute left-1.5 top-1.5 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white">Principal</span>
                                    ) : (
                                        <button type="button" onClick={() => makeMain(i)} className="absolute left-1.5 top-1.5 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                                            Hacer principal
                                        </button>
                                    )}
                                    <button type="button" onClick={() => removePhoto(i)} aria-label="Quitar foto"
                                        className="absolute right-1.5 top-1.5 rounded-full bg-white/90 p-1.5 text-rose-600">
                                        <Trash2 size={13} />
                                    </button>
                                </div>
                            ))}
                            {photos.length < maxPhotos && (
                                <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 text-slate-500 hover:border-amber-500 hover:text-amber-600">
                                    <ImagePlus size={22} />
                                    <span className="text-xs font-semibold">Agregar foto</span>
                                    <input type="file" accept="image/*" multiple className="hidden"
                                        onChange={(e) => { addPhotos(e.target.files); e.target.value = ""; }} />
                                </label>
                            )}
                        </div>
                        {photoNote && <p className="mt-3 text-sm font-medium text-amber-800">{photoNote}</p>}
                        {queue[0] && (
                            <PhotoCropModal key={`${photos.length}-${queue.length}`} file={queue[0]}
                                onDone={photoCropped} onSkip={() => setQueue((q) => q.slice(1))} />
                        )}
                    </div>
                    <div>
                        <label className={label}>Especie</label>
                        <div className="flex flex-wrap gap-2">
                            {SPECIES.map((sp) => (
                                <button key={sp} type="button" onClick={() => setPet({ ...pet, species: sp })}
                                    className={`rounded-full border px-4 py-2 text-sm font-semibold ${pet.species === sp ? "border-amber-500 bg-amber-50 text-amber-800" : "border-slate-200 bg-white text-slate-600"}`}>
                                    {sp}
                                </button>
                            ))}
                        </div>
                        {pet.species === OTHER && (
                            <input className={`${input} mt-3`} maxLength={MAX_SPECIES} autoFocus aria-label="¿Qué especie era?"
                                value={otherSpecies} onChange={(e) => setOtherSpecies(e.target.value)} placeholder="¿Qué especie era? Ej: Erizo de tierra" />
                        )}
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                            <span className={label}>Fecha de nacimiento</span>
                            <PartialDateInput tone="light" ariaLabel="Fecha de nacimiento" className={input} value={pet.birth_date} onChange={(v) => setPet((p) => ({ ...p, birth_date: v }))} />
                        </div>
                        <div>
                            <span className={label}>Fecha de partida</span>
                            <PartialDateInput tone="light" ariaLabel="Fecha de partida" className={input} value={pet.death_date} onChange={(v) => setPet((p) => ({ ...p, death_date: v }))} />
                        </div>
                    </div>
                    <div>
                        <label className={label}>Dedicatoria (opcional)</label>
                        <textarea className={`${input} min-h-[96px]`} maxLength={MAX_MESSAGE} value={message} onChange={(e) => setMessage(e.target.value)}
                            placeholder="Unas palabras para recordarle. Podrás cambiarla después." />
                        <p className="mt-1 text-right text-xs tabular-nums text-slate-500">{message.length} / {MAX_MESSAGE}</p>
                    </div>
                </div>
            )}

            {step === 1 && (
                <div className="space-y-6">
                    <div>
                        <p className={label}>Escenario</p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {MEMORIAL_SCENARIOS.map((sc) => {
                                const included = allowedScenarios.includes(sc.id);
                                const locked = Boolean(lockedPlan) && !included;
                                const from = firstPlanWith(sc.id);
                                return (
                                    <button key={sc.id} type="button" disabled={locked} onClick={() => chooseScenario(sc.id)}
                                        className={`${card(scenario === sc.id)} ${locked ? "opacity-45 cursor-not-allowed" : ""}`}>
                                        <span className="flex items-center gap-2 text-sm font-bold text-slate-800">
                                            <span className="text-lg">{SCENARIO_ICONS[sc.id]}</span>{sc.name}
                                            {scenario === sc.id && <Check size={15} className="ml-auto text-amber-600" />}
                                        </span>
                                        <span className="mt-1 block text-xs text-slate-500">{sc.subtitle.trim()}</span>
                                        {locked ? (
                                            <span className="mt-1 block text-[11px] font-semibold text-amber-700">
                                                No incluido en el plan {selectedPlan?.name}{from ? ` · disponible en ${from.name}` : ""}
                                            </span>
                                        ) : isFree(from) ? (
                                            <span className="mt-1 block text-[11px] font-semibold text-emerald-700">Memorial estándar · Gratis</span>
                                        ) : from ? (
                                            <span className="mt-1 block text-[11px] font-semibold text-amber-800">
                                                Desde el plan {from.name} · ${formatPrice(from.price)} {from.currency}
                                            </span>
                                        ) : null}
                                    </button>
                                );
                            })}
                        </div>
                        {scenarioNote && (
                            <p role="status" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{scenarioNote}</p>
                        )}
                    </div>
                    <div>
                        <p className={label}>Color</p>
                        <div className="flex flex-wrap gap-3">
                            {THEMES.map((t) => (
                                <button key={t.id} type="button" onClick={() => setTheme(t.id)} className="flex flex-col items-center gap-1">
                                    <span className={`h-11 w-11 rounded-full bg-gradient-to-br ${t.cls} border-2 ${theme === t.id ? "border-amber-500 ring-2 ring-amber-500/30" : "border-slate-200"}`} />
                                    <span className={`text-[11px] font-semibold ${theme === t.id ? "text-slate-900" : "text-slate-500"}`}>{t.label}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                    <div>
                        <p className={label}>Efecto</p>
                        <div className="flex flex-wrap gap-2">
                            {EFFECTS.map((ef) => (
                                <button key={ef.id} type="button" onClick={() => setEffect(ef.id)}
                                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-semibold ${effect === ef.id ? "border-amber-500 bg-amber-50 text-amber-800" : "border-slate-200 bg-white text-slate-600"}`}>
                                    {ef.icon}{ef.label}
                                </button>
                            ))}
                        </div>
                    </div>
                    {options.melodies.length > 0 && (
                        <MemorialMelodyPicker
                            melodies={options.melodies}
                            loading={false}
                            selectedId={melodyId}
                            active={melodyOn}
                            petName={pet.name}
                            onSelect={setMelodyId}
                            onToggleActive={setMelodyOn}
                        />
                    )}
                    <p className="text-xs text-slate-500">Podrás cambiar el diseño{isFree(selectedPlan) ? "" : " y la música"} cuando quieras con tu PIN.</p>
                </div>
            )}

            {step === 2 && (
                <div className="space-y-5">
                    <div>
                        <p className={label}>Plan {lockedPlan && <span className="normal-case font-medium text-slate-400">(definido en tu enlace)</span>}</p>
                        <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-3">
                            {options.plans.map((p) => {
                                const disabled = Boolean(lockedPlan && lockedPlan !== p.key);
                                const free = isFree(p);
                                const open = free || openPlan === p.key;
                                return (
                                    <div key={p.key} className={`${card(plan === p.key)} ${free ? "sm:col-span-3" : ""} ${disabled ? "opacity-40" : ""}`}>
                                        <button type="button" disabled={disabled} aria-pressed={plan === p.key} onClick={() => choosePlan(p.key)}
                                            className="block w-full text-left disabled:cursor-not-allowed">
                                            <span className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                                                {p.name}
                                                {(p.discount_percent || 0) > 0 && (
                                                    <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-black text-emerald-700">
                                                        -{p.discount_percent}%
                                                    </span>
                                                )}
                                                {plan === p.key && <Check size={15} className="ml-auto text-amber-600" />}
                                            </span>
                                            <span className="mt-1 block text-xl font-black text-slate-900">
                                                {(p.discount_percent || 0) > 0 && p.original_price && p.original_price > p.price && (
                                                    <span className="mr-1.5 text-xs font-semibold text-slate-500 line-through">
                                                        ${formatPrice(p.original_price)}
                                                    </span>
                                                )}
                                                ${formatPrice(p.price)} <span className="text-xs font-bold text-slate-500">{p.currency}</span>
                                            </span>
                                            <span className="block text-xs text-slate-500">
                                                {free ? "Un memorial sencillo, publicado al instante"
                                                    : p.renewal_price && p.billing === "biennial" ? `2 años en línea. Renovación: ${renewalText(p.renewal_price, p.currency)}`
                                                    : p.days === null ? "Pago único, sin vencimiento" : p.days >= 365 ? "Por 1 año" : "Por 1 mes"}
                                            </span>
                                            {!scenariosOf(p.features).includes(scenario) && (
                                                <span className="mt-1 block text-[11px] font-semibold text-amber-800">
                                                    No incluye «{MEMORIAL_SCENARIOS.find((s) => s.id === scenario)?.name}»
                                                </span>
                                            )}
                                        </button>
                                        {!free && (
                                            <button type="button" aria-expanded={open} aria-controls={`plan-${p.key}`} onClick={() => setOpenPlan(open ? null : p.key)}
                                                className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
                                                {open ? "Ocultar" : "Ver características"}
                                                <ChevronDown size={14} className={`transition-transform ${open ? "rotate-180" : ""}`} />
                                            </button>
                                        )}
                                        {open && (
                                            <ul id={`plan-${p.key}`} className={`mt-3 gap-x-4 gap-y-1.5 border-t border-slate-200 pt-3 text-xs text-slate-700 ${free ? "grid sm:grid-cols-2" : "flex flex-col"}`}>
                                                {planHighlights(p).map((h) => (
                                                    <li key={h} className="flex items-start gap-1.5"><Check size={13} className="mt-0.5 shrink-0 text-emerald-600" />{h}</li>
                                                ))}
                                            </ul>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        {scenarioNote && (
                            <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{scenarioNote}</p>
                        )}
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                            <label className={label}>Tu nombre *</label>
                            <input className={input} maxLength={MAX_NAME} autoComplete="name" value={family.name} onChange={(e) => setFamily({ ...family, name: e.target.value })} />
                        </div>
                        <div>
                            <label className={label}>Correo *</label>
                            <input type="email" autoComplete="email" className={input} maxLength={160} value={family.email} onChange={(e) => setFamily({ ...family, email: e.target.value })} placeholder="Aquí te llega el PIN" />
                        </div>
                        <div>
                            <label className={label}>WhatsApp</label>
                            <input type="tel" inputMode="numeric" className={input} maxLength={20} autoComplete="tel" value={formatPhone(family.phone)} onChange={(e) => setFamily({ ...family, phone: phoneDigits(e.target.value) })} placeholder="9 1234 5678" />
                        </div>
                    </div>
                    <fieldset className="rounded-2xl border border-slate-200 p-4">
                        <legend className="px-1 text-sm font-bold text-slate-700">¿Desde dónde nos escribes? <span className="font-medium text-slate-500">(opcional)</span></legend>
                        <p className="mb-3 text-xs text-slate-500">Solo lo ve el equipo de Vinzer. No aparece en el memorial ni en el jardín.</p>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                            <div>
                                <label htmlFor="mem-country" className={label}>País</label>
                                <select id="mem-country" autoComplete="country-name" className={input} value={place.country} onChange={(e) => setPlace({ country: e.target.value, region: "", city: "" })}>
                                    {COUNTRIES.map((c) => <option key={c}>{c}</option>)}
                                </select>
                            </div>
                            {place.country === CHILE && (
                                <div>
                                    <label htmlFor="mem-region" className={label}>Región</label>
                                    <select id="mem-region" className={input} value={place.region} onChange={(e) => setPlace({ ...place, region: e.target.value, city: "" })}>
                                        <option value="">Elegir</option>
                                        {Object.keys(CHILE_REGIONS_COMUNAS).map((r) => <option key={r}>{r}</option>)}
                                    </select>
                                </div>
                            )}
                            <div>
                                <label htmlFor="mem-city" className={label}>{place.country === CHILE ? "Comuna" : "Ciudad"}</label>
                                {place.country === CHILE ? (
                                    <select id="mem-city" className={`${input} disabled:bg-slate-50 disabled:text-slate-500`} disabled={!place.region} value={place.city} onChange={(e) => setPlace({ ...place, city: e.target.value })}>
                                        <option value="">{place.region ? "Elegir" : "Elige la región"}</option>
                                        {(CHILE_REGIONS_COMUNAS[place.region] || []).map((c) => <option key={c}>{c}</option>)}
                                    </select>
                                ) : (
                                    <input id="mem-city" className={input} maxLength={80} autoComplete="address-level2" value={place.city} onChange={(e) => setPlace({ ...place, city: e.target.value })} />
                                )}
                            </div>
                        </div>
                        <p id="mem-heard" className={`${label} mt-4`}>¿Cómo nos conociste?</p>
                        <div role="group" aria-labelledby="mem-heard" className="flex flex-wrap gap-2">
                            {HEARD_FROM.map(([key, text]) => (
                                <button key={key} type="button" aria-pressed={heardFrom === key} onClick={() => setHeardFrom(heardFrom === key ? "" : key)}
                                    className={`min-h-[44px] rounded-full border px-4 text-sm font-semibold transition-colors ${heardFrom === key ? "border-amber-500 bg-amber-50 text-amber-900" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}>
                                    {text}
                                </button>
                            ))}
                        </div>
                    </fieldset>
                    <FamilyNameField value={gardenFamily} onChange={setGardenFamily}
                        hint={`Ejemplos: Familia Gómez & Pérez, Familia Chávez. Si tu angelito está en el Jardín Vinzer, este nombre se verá junto a ella y cualquier persona podrá leerlo${selectedPlan?.features?.family_garden ? " y buscarlo" : ""}. Puedes cambiarlo o quitarlo después con tu PIN.`} />
                    {options.garden && (
                        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-950">
                            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-700" checked={inGarden} onChange={(e) => setInGarden(e.target.checked)} />
                            <span>
                                <b>Un lugar para {pet.name.trim() || "tu angelito"} en el Jardín Vinzer</b>
                                <span className="mt-1 block text-xs leading-relaxed text-emerald-900">
                                    Un jardín en 3D donde cualquier persona puede caminar y visitar su lugar: verá su nombre, fotos, fechas,
                                    dedicatoria y los mensajes que apruebes. Puedes retirarlo o volver a ponerlo cuando quieras con tu PIN.
                                </span>
                            </span>
                        </label>
                    )}
                    <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">
                        <p className="font-bold text-slate-800">Resumen</p>
                        <p className="mt-1">
                            {pet.name || "—"} · {photos.length} foto{photos.length === 1 ? "" : "s"} · {MEMORIAL_SCENARIOS.find((s) => s.id === scenario)?.name}
                            {isFree(selectedPlan) ? " · Memorial gratis" : selectedPlan ? ` · Plan ${selectedPlan.name} ($${formatPrice(selectedPlan.price)} ${selectedPlan.currency}${selectedPlan.days === null ? ", pago único" : ""})` : ""}
                        </p>
                    </div>
                    {extra}
                </div>
            )}

            {error && <p className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}

            <div className="mt-6 flex items-center gap-3">
                {step > 0 && (
                    <button type="button" onClick={() => { setError(null); setStep(step - 1); }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-600">
                        <ArrowLeft size={16} /> Atrás
                    </button>
                )}
                {step < STEPS.length - 1 ? (
                    <button type="button" onClick={next}
                        className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-6 py-3 text-sm font-bold text-white disabled:opacity-50">
                        Continuar <ArrowRight size={16} />
                    </button>
                ) : (
                    <button type="button" onClick={submit} disabled={sending}
                        className="ml-auto inline-flex items-center gap-2 rounded-xl bg-amber-500 px-6 py-3 text-sm font-black text-slate-950 shadow-lg shadow-amber-500/25 disabled:opacity-60">
                        {sending && <Loader2 size={16} className="animate-spin" />}{sending ? "Creando…" : submitLabel}
                    </button>
                )}
            </div>
        </div>
    );
}
