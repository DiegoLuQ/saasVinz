/** Número de orden que ve la familia y buscador de órdenes de Recepción y Pedidos. */

/** «OC 1018»: el mismo número en tarjetas, ventanas, correos y WhatsApp (id interno solo si falta). */
export const orderCode = (o?: { id: number; oc_number?: number | string | null } | null): string =>
    o ? `OC ${o.oc_number || o.id}` : '';

/** Teléfono listo para wa.me: agrega el 56 a los números chilenos guardados sin código. '' si no sirve. */
export function waPhone(raw?: string | null): string {
    let d = (raw || '').replace(/\D/g, '').replace(/^0+/, '');
    if (d.length === 8) d = `569${d}`;
    else if (d.length === 9) d = `56${d}`;
    return d.length >= 10 ? d : '';
}

const plain = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

interface SearchableOrder {
    id: number;
    oc_number?: number | null;
    verification_code?: string | null;
    city?: string | null;
    region?: string | null;
    address?: string | null;
    partner_name?: string | null;
    pet?: { name?: string | null; customer?: { name?: string | null; phone?: string | null; email?: string | null } | null } | null;
    planes?: { plan?: { name?: string | null } | null }[] | null;
}

/**
 * Sin tildes ni mayúsculas y con todas las palabras. «OC 1018» / «#1018» = ese número exacto;
 * «ORD-22» / «SVC-22» = el número antiguo de las tarjetas; 6 o más dígitos también buscan en el teléfono.
 */
export function matchesOrder(o: SearchableOrder, term: string): boolean {
    const q = plain(term);
    if (!q) return true;
    const code = q.match(/^(oc|ord|svc|srv|#)[\s\-#]*(\d+)$/);
    if (code) {
        const n = Number(code[2]);
        return code[1] === 'oc' || code[1] === '#' ? (o.oc_number || o.id) === n : o.id === n;
    }
    if (/^[\d\s+()-]+$/.test(q)) {
        const digits = q.replace(/\D/g, '');
        if (digits.length >= 6 && (o.pet?.customer?.phone || '').replace(/\D/g, '').includes(digits)) return true;
    }
    const hay = plain([
        o.oc_number || o.id, o.verification_code, o.pet?.name, o.pet?.customer?.name, o.pet?.customer?.email,
        o.city, o.region, o.address, o.partner_name, ...(o.planes || []).map((p) => p.plan?.name),
    ].filter(Boolean).join(' '));
    return q.split(/\s+/).every((w) => hay.includes(w));
}
