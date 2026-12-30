import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/tenant/api';
import type { OrderPayment } from '@/lib/tenant/orderPayment';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

export interface Cremation {
    id: number;
    /** Número de orden que ve la familia (OC 1018) */
    oc_number?: number | null;
    details?: { cancel_reason?: string | null } | null;
    /** La orden está en la última fase del flujo (o no hay flujo): se puede finalizar. */
    at_last_step?: boolean | null;
    /** Solo en la lista: nombre de la fase actual (null = sin iniciar). */
    current_step?: string | null;
    /** Solo en la lista: desde cuándo está en esa fase. */
    step_since?: string | null;
    /** Marca de cobro (lib/tenant/orderPayment.ts) */
    financial?: OrderPayment | null;
    /** Solo en la lista: último certificado emitido (null = sin certificado). */
    certificate?: { id: number; number: string } | null;
    /** Planes de la orden (con su nombre) */
    planes?: { plan_id: number; es_principal?: boolean; plan?: { name?: string | null; group_name?: string | null; is_priority?: boolean } | null }[];
    pet_id: number;
    service_id?: number;
    plan_id?: number;
    cremation_type?: string;
    scheduled_at: string;
    completed_at?: string;
    created_at?: string;
    status: string;
    notes: string;
    region?: string;
    city?: string;
    address?: string;
    images?: string[];
    additional_services?: number[];
    total_price?: number;
    weight?: number;
    verification_code?: string;
    partner_id?: number;
    partner_link_id?: number;
    partner_name?: string;
    partner_link?: any;
    partner?: any;
    pet?: {
        id: number;
        name: string;
        species?: string;
        breed?: string;
        size?: string;
        image_url?: string;
        customer?: {
            name: string;
            phone?: string;
            email?: string;
        };
    };
}

export const useCremations = () => {
    return useQuery<Cremation[]>({
        queryKey: ['cremations-simple'],
        queryFn: () => apiRequest('/api/internal/cremations/'),
        staleTime: 0,
        refetchOnMount: 'always',
    });
};

export interface OrderCounts { all: number; pendiente: number; en_proceso: number; completado: number; cancelado: number; today: number; unpaid: number; month: number }
const NO_COUNTS: OrderCounts = { all: 0, pendiente: 0, en_proceso: 0, completado: 0, cancelado: 0, today: 0, unpaid: 0, month: 0 };
const NONE: Cremation[] = [];
/** Entregadas (y canceladas) que se traen por tanda; las activas llegan todas. */
const CLOSED_PAGE = 60;

/**
 * Órdenes de Recepción y Pedidos por partes: activas + últimas entregadas, «Cargar más» para las
 * antiguas y búsqueda en el servidor entre todas. Se mantiene al día sola: cada 20 s (y al volver a
 * la pestaña) consulta una huella liviana con los contadores y recarga solo si algo cambió.
 */
export const useOrderBoard = (searchTerm: string) => {
    const queryClient = useQueryClient();
    const [closed, setClosed] = useState(CLOSED_PAGE);
    const board = useQuery<Cremation[]>({
        queryKey: ['cremations-simple', 'board', closed],
        queryFn: () => apiRequest(`/api/internal/cremations/board?closed=${closed}`),
        placeholderData: keepPreviousData,
        staleTime: 0,
        refetchOnMount: 'always',
    });
    const { data: state } = useQuery<{ version: string; counts: OrderCounts }>({
        queryKey: ['cremations-simple', 'version'],
        queryFn: () => apiRequest('/api/internal/cremations/version'),
        refetchInterval: 20_000,
        refetchOnWindowFocus: true,
        staleTime: 0,
        gcTime: 0,
        retry: false,
    });
    const last = useRef<string | null>(null);
    const version = state?.version;
    useEffect(() => {
        if (!version) return;
        if (last.current && last.current !== version) {
            ['board', 'search'].forEach((k) => queryClient.invalidateQueries({ queryKey: ['cremations-simple', k] }));
        }
        last.current = version;
    }, [version, queryClient]);

    const counts = state?.counts || NO_COUNTS;
    const loaded = board.data || NONE;
    const partial = !!state && loaded.length < counts.all;

    // Búsqueda en el servidor (300 ms sin escribir) solo si hay órdenes sin cargar
    const [term, setTerm] = useState('');
    useEffect(() => {
        const t = setTimeout(() => setTerm(searchTerm.trim()), 300);
        return () => clearTimeout(t);
    }, [searchTerm]);
    const canSearch = partial && term.length >= 2;
    const search = useQuery<Cremation[]>({
        queryKey: ['cremations-simple', 'search', term],
        queryFn: () => apiRequest(`/api/internal/cremations/search?q=${encodeURIComponent(term)}`),
        enabled: canSearch,
        staleTime: 10_000,
    });
    const found = canSearch ? search.data : undefined;
    const orders = useMemo(() => {
        if (!found?.length) return loaded;
        const have = new Set(loaded.map((o) => o.id));
        const extra = found.filter((o) => !have.has(o.id));
        if (!extra.length) return loaded;
        return [...loaded, ...extra].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '') || b.id - a.id);
    }, [loaded, found]);

    return {
        orders,
        counts,
        isLoading: board.isLoading,
        searching: partial && searchTerm.trim().length >= 2 && (term !== searchTerm.trim() || search.isFetching),
        /** Quedan entregadas o canceladas antiguas sin traer. */
        hasMore: partial && !board.isPlaceholderData,
        loadingMore: board.isPlaceholderData,
        loadMore: () => setClosed((n) => n + CLOSED_PAGE),
    };
};

export const useUpdateCremationStatus = () => {
    const queryClient = useQueryClient();
    const { showToast } = useToast();

    return useMutation({
        mutationFn: ({ id, status, cancel_reason }: { id: number; status: string; cancel_reason?: string }) =>
            apiRequest(`/api/internal/cremations/${id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status, ...(cancel_reason ? { cancel_reason } : {}) })
            }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['cremations-simple'] });
            // La tabla de Órdenes de Cremación usa la clave ['cremations', ...filtros];
            // sin esto seguía mostrando la lista cacheada tras crear/editar/borrar.
            queryClient.invalidateQueries({ queryKey: ['cremations'] });
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            showToast('Estado actualizado correctamente', 'success');
        },
        onError: (err: any) => {
            showToast(err.message || 'Error al actualizar estado', 'error');
        },
    });
};

export const useDeleteCremation = () => {
    const queryClient = useQueryClient();
    const { showToast } = useToast();

    return useMutation({
        /** scope: 'order' (solo la orden) · 'pet' (+ mascota y todo lo suyo) · 'all' (+ cliente). */
        mutationFn: (arg: number | { id: number; scope: 'order' | 'pet' | 'all' }) => {
            const { id, scope } = typeof arg === 'number' ? { id: arg, scope: 'order' } : arg;
            return apiRequest(`/api/internal/cremations/${id}?scope=${scope}`, { method: 'DELETE' });
        },
        onSuccess: (res: { message?: string } | undefined, arg) => {
            if (typeof arg !== 'number' && arg.scope !== 'order') {
                // También se borraron mascota/cliente, registro web, memorial y diseños.
                ['pets', 'customers', 'submissions', 'tenant', 'ops-documents'].forEach(k => queryClient.invalidateQueries({ queryKey: [k] }));
            }
            queryClient.invalidateQueries({ queryKey: ['cremations-simple'] });
            // La tabla de Órdenes de Cremación usa la clave ['cremations', ...filtros];
            // sin esto seguía mostrando la lista cacheada tras crear/editar/borrar.
            queryClient.invalidateQueries({ queryKey: ['cremations'] });
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            showToast(res?.message || 'Orden eliminada correctamente', 'success');
        },
        onError: (err: any) => {
            showToast(err.message || 'Error al eliminar la orden', 'error');
        },
    });
};
