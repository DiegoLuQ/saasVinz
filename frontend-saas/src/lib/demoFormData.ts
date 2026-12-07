/**
 * Datos ficticios para el botón «Llenar con datos de prueba» del formulario público.
 * Solo se carga cuando el backend lo permite (`demo_tools` en /api/public/tenant/{slug}).
 * Correos @example.com (el backend no les envía nada) y teléfonos +56 9 0000 xxxx: no son de nadie.
 */
import { City, State } from 'country-state-city';
import type { OwnerData, PetData, Tenant } from '@/hooks/useTenantForm';
import type { Service } from '@/components/public/ServiceSelectionStep';
import { ageFromPartialDates } from '@/lib/petAge';
import { planFitsWeight, tierForWeight, type PublicFormConfig, type WeightTier } from '@/lib/publicFormConfig';
import { normCommune } from '@/lib/transport';

interface DemoFamily {
    owner: string; email: string; rutBody: number; street: string;
    pet: string; nickname: string; type: string; breed: string; kg: number; years: number;
    photo: string; dedication: string; health: string;
}

export const DEMO_FAMILIES: DemoFamily[] = [
    {
        owner: 'Carolina Soto Vera', email: 'carolina.soto@example.com', rutBody: 11111111, street: 'Los Aromos 1234, depto 52',
        pet: 'Luna', nickname: 'Lunita', type: 'Felino', breed: 'Mestizo', kg: 4, years: 13, photo: 'pet_luna.webp',
        dedication: 'Luna, gracias por cada tarde de sol a nuestro lado. Siempre vivirás en nuestro corazón.', health: 'Insuficiencia renal.',
    },
    {
        owner: 'Martín Rojas Díaz', email: 'martin.rojas@example.com', rutBody: 12222222, street: 'Avenida Las Rosas 845',
        pet: 'Rocky', nickname: 'Roquito', type: 'Canino', breed: 'Pitbull', kg: 24, years: 11, photo: 'pet_rocky.webp',
        dedication: 'Rocky, fuiste el mejor compañero de aventuras. Corre libre, campeón.', health: 'Edad avanzada.',
    },
    {
        owner: 'Fernanda Muñoz Paz', email: 'fernanda.munoz@example.com', rutBody: 13333333, street: 'Pasaje El Roble 77',
        pet: 'Duki', nickname: 'Dukito', type: 'Canino', breed: 'Golden Retriever', kg: 9, years: 1, photo: 'pet_duki.webp',
        dedication: 'Duki, tu paso fue corto, pero llenaste la casa de alegría. Te amamos.', health: 'Enfermedad viral.',
    },
    {
        owner: 'Andrés Castillo Mora', email: 'andres.castillo@example.com', rutBody: 14444444, street: 'Calle Los Pinos 310',
        pet: 'Coquis', nickname: 'Coqui', type: 'Felino', breed: 'Mestizo', kg: 5, years: 15, photo: 'pet_coquis.webp',
        dedication: 'Coquis, gracias por quince años de ronroneos. Descansa tranquila.', health: 'Edad avanzada.',
    },
    {
        owner: 'Valentina Fuentes Lagos', email: 'valentina.fuentes@example.com', rutBody: 15555555, street: 'Camino Real 2051',
        pet: 'Pío', nickname: 'Piolín', type: 'Ave', breed: 'Canario', kg: 0.1, years: 6, photo: 'pet_pio.webp',
        dedication: 'Pío, tu canto alegró todas nuestras mañanas. Vuela alto.', health: 'Edad avanzada.',
    },
];

/** RUT con dígito verificador correcto (12.345.678-5). */
export function demoRut(body: number): string {
    let sum = 0;
    let factor = 2;
    for (const digit of String(body).split('').reverse()) {
        sum += Number(digit) * factor;
        factor = factor === 7 ? 2 : factor + 1;
    }
    const rest = 11 - (sum % 11);
    const dv = rest === 11 ? '0' : rest === 10 ? 'K' : String(rest);
    return `${String(body).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${dv}`;
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Comuna + región: una con tarifa de traslado si el crematorio las definió; si no, una de Santiago. */
function pickPlace(tenant: Tenant): { commune: string; region: string } {
    const cities = City.getCitiesOfCountry('CL') || [];
    const wanted = [...(tenant.transport?.zones || []).flatMap((z) => z.communes), 'Providencia', 'Santiago'];
    for (const name of wanted) {
        const city = cities.find((c) => normCommune(c.name) === normCommune(name));
        const state = city && State.getStateByCodeAndCountry(city.stateCode, 'CL');
        if (city && state) return { commune: city.name, region: state.name };
    }
    return { commune: 'Santiago', region: '' };
}

interface BuildArgs {
    family: DemoFamily;
    tenant: Tenant;
    formConfig: PublicFormConfig;
    services: Service[];
    weightTiers: WeightTier[];
    /** Elegidos en el enlace del catálogo o fijados por el formulario: se respetan */
    keepTierId?: string;
    keepServiceIds?: string[];
}

/** Datos para todos los campos visibles de ESTE formulario, con sus tamaños y planes reales. */
export function buildDemoForm({ family, tenant, formConfig, services, weightTiers, keepTierId, keepServiceIds = [] }: BuildArgs): {
    owner: Partial<OwnerData>; pet: Partial<PetData>; selected: string[];
} {
    const f = formConfig.fields;
    const place = pickPlace(tenant);
    const shown = (key: keyof typeof f, value: string) => (f[key]?.visible ? value : '');

    const owner: Partial<OwnerData> = {
        fullName: family.owner,
        phone: `+5690000${String(1000 + Math.floor(Math.random() * 9000))}`,
        email: shown('email', family.email),
        rut: shown('rut', demoRut(family.rutBody)),
        contactPreference: f.contactPreference.visible ? 'whatsapp' : '',
        address: shown('address', family.street),
        region: place.region,
        commune: shown('address', place.commune),
        veterinary: shown('pickup', family.street),
        pickupRegion: shown('pickup', place.region),
        pickupCommune: shown('pickup', place.commune),
        pickupSameAsOwner: f.address.visible && f.pickup.visible,
        comments: shown('comments', 'Registro de prueba: datos ficticios.'),
    };

    const death = new Date();
    death.setDate(death.getDate() - 1);
    const birth = new Date(death);
    birth.setFullYear(birth.getFullYear() - family.years);
    birth.setDate(birth.getDate() - 40);
    const birthDate = isoDate(birth);
    const deathDate = isoDate(death);
    const age = ageFromPartialDates(birthDate, deathDate);

    const tier = weightTiers.find((t) => String(t.id) === keepTierId) || tierForWeight(weightTiers, family.kg) || weightTiers[0];
    const pet: Partial<PetData> = {
        name: family.pet,
        type: family.type,
        nickname: shown('nickname', family.nickname),
        breed: shown('breed', family.breed),
        birthDate: shown('birthDate', birthDate),
        deathDate: shown('deathDate', deathDate),
        age: f.age.visible && age ? String(age.value) : '',
        ageUnit: f.age.visible ? age?.unit : undefined,
        ageAuto: f.birthDate.visible && f.deathDate.visible,
        weightKg: '',
        weightTierId: f.weight.visible && tier ? String(tier.id) : '',
        weightRange: f.weight.visible && !tier ? (family.kg <= 10 ? 'small' : 'medium') : '',
        healthStatus: shown('healthStatus', family.health),
        dedication: family.dedication,
    };

    const isPlan = (s: Service) => (s.category || '').toLowerCase() === 'plan';
    const fits = (s: Service) => !s.max_weight || planFitsWeight(s.max_weight, tier?.min_weight, null);
    const selected = keepServiceIds.filter((id) => services.some((s) => s.id === id && fits(s)));
    if (selected.length === 0 && formConfig.phases.camino !== false) {
        const plans = services.filter((s) => isPlan(s) && fits(s));
        const pick = plans.length
            ? plans[Math.floor(Math.random() * plans.length)]
            : services.find((s) => !isPlan(s) && !s.is_special);
        if (pick) selected.push(pick.id);
    }
    return { owner, pet, selected };
}

/** Foto de ejemplo como archivo, igual que si la familia la hubiera subido. */
export async function loadDemoPhoto(family: DemoFamily): Promise<File | null> {
    try {
        const res = await fetch(`/images/demo/${family.photo}`);
        if (!res.ok) return null;
        return new File([await res.blob()], family.photo, { type: 'image/webp' });
    } catch {
        return null;
    }
}
