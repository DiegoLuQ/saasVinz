import type { PlanFormRules } from '@/lib/planFormRules';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/tenant/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

export interface Product {
    id: number;
    name: string;
    code: string;
    sale_price: number;
    cost_price: number;
    stock: number;
    is_active: boolean;
}

export interface Service {
    id: number;
    name: string;
    description: string;
    price: number;
    cost: number;
    is_active: boolean;
    /** Servicio especial (eutanasia, exhumación…): adicional en el formulario público */
    is_special?: boolean;
    /** Si la familia lo ve en el formulario (Configuración → Formulario y Pesos) */
    show_in_form?: boolean;
    /** Grupo (solo para ordenar el panel); null = «Sin grupo» */
    group_name?: string | null;
    /** «Precio a cotizar»: se elige sin precio; el valor se pone en la orden */
    price_on_request?: boolean;
    /** Nota importante que ve la familia (formulario, resumen y correo) */
    important_note?: string | null;
    /** Imagen (WebP 1:1) del servicio especial, mostrada en el formulario */
    image_url?: string | null;
}

export interface Plan {
    id: number;
    name: string;
    description: string;
    price: number;
    cost: number;
    image_url?: string | null;
    is_active: boolean;
    // Presentación en el catálogo público
    is_featured?: boolean;
    price_label?: string | null;
    important_note?: string | null;  // aviso destacado en la tarjeta del catálogo
    sort_order?: number;
    /** Grupo del plan; cada enlace del catálogo elige qué grupos muestra. null = «Sin grupo» */
    group_name?: string | null;
    /** Peso máximo de la mascota en kg (null = sin límite) */
    max_weight?: number | null;
    /** Peso mínimo de la mascota en kg (null = sin mínimo) */
    min_weight?: number | null;
    /** Plan prioritario: sus órdenes se marcan y van primero en el Panel de Trabajo / Dashboard */
    is_priority?: boolean;
    /** Lo que el formulario deja de pedir con este plan (null = formulario completo) */
    form_rules?: PlanFormRules | null;
    services?: Service[];
    service_ids?: number[];          // el orden de la lista es el orden en el catálogo
    optional_service_ids?: number[]; // subconjunto de service_ids marcados como opcionales
    products?: Product[];
    product_ids?: number[];
}

export const useCatalogServices = () => {
    return useQuery<Service[]>({
        queryKey: ['catalog-services'],
        queryFn: () => apiRequest('/api/internal/services/'),
    });
};

export const useCatalogPlans = () => {
    return useQuery<Plan[]>({
        queryKey: ['catalog-plans'],
        queryFn: () => apiRequest('/api/internal/plans/'),
    });
};

export const useCatalogProducts = () => {
    return useQuery<Product[]>({
        queryKey: ['catalog-products'],
        queryFn: () => apiRequest('/api/internal/products/'),
    });
};

export const useSaveService = () => {
    const queryClient = useQueryClient();
    const { showToast } = useToast();

    return useMutation({
        mutationFn: async ({ service, isEdit }: { service: Partial<Service>; isEdit: boolean }) => {
            const endpoint = isEdit ? `/api/internal/services/${service.id}` : '/api/internal/services/';
            const method = isEdit ? 'PATCH' : 'POST';
            return apiRequest(endpoint, {
                method,
                body: JSON.stringify(service),
            });
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: ['catalog-services'] });
            queryClient.invalidateQueries({ queryKey: ['catalog-plans'] }); // Plans might contain services
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            showToast(`Servicio ${variables.isEdit ? 'actualizado' : 'creado'} con éxito`, 'success');
        },
        onError: (err: any) => {
            showToast(err.message || 'Error al guardar servicio', 'error');
        },
    });
};

export const useDeleteService = () => {
    const queryClient = useQueryClient();
    const { showToast } = useToast();

    return useMutation({
        mutationFn: (id: number) => apiRequest(`/api/internal/services/${id}`, { method: 'DELETE' }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['catalog-services'] });
            queryClient.invalidateQueries({ queryKey: ['catalog-plans'] });
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            showToast('Servicio eliminado', 'success');
        },
        onError: (err: any) => {
            showToast(err.message || 'Error al eliminar servicio', 'error');
        },
    });
};

export const useSavePlan = () => {
    const queryClient = useQueryClient();
    const { showToast } = useToast();

    return useMutation({
        mutationFn: async ({ plan, isEdit }: { plan: Partial<Plan>; isEdit: boolean }) => {
            const endpoint = isEdit ? `/api/internal/plans/${plan.id}` : '/api/internal/plans/';
            const method = isEdit ? 'PATCH' : 'POST';
            return apiRequest(endpoint, {
                method,
                body: JSON.stringify(plan),
            });
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: ['catalog-plans'] });
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            showToast(`Plan ${variables.isEdit ? 'actualizado' : 'creado'} con éxito`, 'success');
        },
        onError: (err: any) => {
            showToast(err.message || 'Error al guardar plan', 'error');
        },
    });
};

export const useDeletePlan = () => {
    const queryClient = useQueryClient();
    const { showToast } = useToast();

    return useMutation({
        mutationFn: (id: number) => apiRequest(`/api/internal/plans/${id}`, { method: 'DELETE' }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['catalog-plans'] });
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            showToast('Plan eliminado', 'success');
        },
        onError: (err: any) => {
            showToast(err.message || 'Error al eliminar plan', 'error');
        },
    });
};
/** Copia un plan como «<nombre> (copia)», inactivo (POST /plans/{id}/copy). */
export const useCopyPlan = () => {
    const queryClient = useQueryClient();
    const { showToast } = useToast();

    return useMutation({
        mutationFn: (id: number) => apiRequest(`/api/internal/plans/${id}/copy`, { method: 'POST' }) as Promise<{ id: number; name: string }>,
        onSuccess: (plan) => {
            queryClient.invalidateQueries({ queryKey: ['catalog-plans'] });
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            showToast(`Copia creada: «${plan.name}» (inactiva)`, 'success');
        },
        onError: (err: any) => {
            showToast(err.message || 'Error al copiar el plan', 'error');
        },
    });
};

export const useSaveProduct = () => {
    const queryClient = useQueryClient();
    const { showToast } = useToast();

    return useMutation({
        mutationFn: async ({ product, isEdit }: { product: Partial<Product>; isEdit: boolean }) => {
            const endpoint = isEdit ? `/api/internal/products/${product.id}` : '/api/internal/products/';
            const method = isEdit ? 'PATCH' : 'POST';
            return apiRequest(endpoint, {
                method,
                body: JSON.stringify(product),
            });
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: ['catalog-products'] });
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            showToast(`Producto ${variables.isEdit ? 'actualizado' : 'creado'} con éxito`, 'success');
        },
        onError: (err: any) => {
            showToast(err.message || 'Error al guardar producto', 'error');
        },
    });
};
