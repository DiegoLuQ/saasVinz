/**
 * Qué pide el formulario según el plan elegido (srv_plans.form_rules). Ej. «Colectivo»: la
 * familia lleva a su mascota al local y vuelve por las cenizas, así que no se piden
 * direcciones ni recuerdos. Espejo de backend/app/services/plan_form_rules.py (el servidor
 * vuelve a decidir con el plan guardado).
 */
import type { PublicFormConfig } from '@/lib/publicFormConfig';
import type { PublicTransport } from '@/lib/transport';

export interface PlanFormRules {
    /** La familia trae a su mascota: no se pide el lugar de retiro */
    pickup_at_local?: boolean;
    /** La familia retira las cenizas: no se pide la dirección de entrega (comuna opcional) */
    delivery_at_local?: boolean;
    /** Se salta la fase Recuerdos (fotos y dedicatoria) */
    hide_memories?: boolean;
}

interface RuleItem {
    id: string;
    category?: string;
    form_rules?: PlanFormRules | null;
}

const isPlan = (s: RuleItem) => (s.category || '').toLowerCase() === 'plan';

/** Reglas del plan elegido (con más de uno, solo lo que todos permiten omitir). */
export function selectedPlanRules(services: RuleItem[], selectedIds: string[]): PlanFormRules {
    const plans = services.filter(s => isPlan(s) && selectedIds.includes(s.id));
    const all = (key: keyof PlanFormRules) => plans.length > 0 && plans.every(p => p.form_rules?.[key] === true);
    return {
        pickup_at_local: all('pickup_at_local'),
        delivery_at_local: all('delivery_at_local'),
        hide_memories: all('hide_memories'),
    };
}

/** ¿Algún plan se recibe o entrega en el local? Entonces la dirección se pide después de elegir el plan. */
export const someLocalPlan = (services: RuleItem[]) =>
    services.some(s => isPlan(s) && !!(s.form_rules?.pickup_at_local || s.form_rules?.delivery_at_local));

/** Configuración del formulario sin lo que el plan elegido no usa. */
export function applyPlanRules(cfg: PublicFormConfig, rules: PlanFormRules): PublicFormConfig {
    if (!rules.pickup_at_local && !rules.delivery_at_local && !rules.hide_memories) return cfg;
    const off = { visible: false, required: false };
    return {
        ...cfg,
        phases: rules.hide_memories ? { ...cfg.phases, recuerdos: false } : cfg.phases,
        fields: {
            ...cfg.fields,
            ...(rules.pickup_at_local ? { pickup: { ...cfg.fields.pickup, ...off } } : {}),
            ...(rules.delivery_at_local ? { address: { ...cfg.fields.address, ...off } } : {}),
        },
    };
}

/** El tramo que hace la propia familia no se cobra. */
export function applyRulesToTransport(t: PublicTransport | null | undefined, rules: PlanFormRules): PublicTransport | null {
    if (!t) return null;
    if (!rules.pickup_at_local && !rules.delivery_at_local) return t;
    return {
        ...t,
        charge_pickup: t.charge_pickup && !rules.pickup_at_local,
        charge_delivery: t.charge_delivery && !rules.delivery_at_local,
    };
}

/** Lo que la familia debe saber; null si el plan incluye retiro y entrega. */
export function localNoticeText(rules: PlanFormRules, petName?: string): string | null {
    const pet = (petName || '').trim() || 'tu mascota';
    if (rules.pickup_at_local && rules.delivery_at_local) {
        return `Este plan no incluye retiro ni entrega a domicilio: debes traer a ${pet} a nuestro local y retirar ahí sus cenizas.`;
    }
    if (rules.pickup_at_local) return `Este plan no incluye retiro a domicilio: debes traer a ${pet} a nuestro local.`;
    if (rules.delivery_at_local) return `Este plan no incluye entrega a domicilio: debes retirar las cenizas de ${pet} en nuestro local.`;
    return null;
}
