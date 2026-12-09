import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/admin/api';

/** Contadores de pendientes del menú del SuperAdmin (backend: services/admin_badges.py). */
export interface AdminMenuBadges {
    billing_pending: number;
    ai_credit_requests: number;
    memorial_leads: number;
    diagnostic_leads: number;
    unread_notifications: number;
    whatsapp_down: boolean;
    expenses_due: number;
}

export const MENU_BADGES_KEY = ['admin-menu-badges'] as const;

/**
 * Liviano y aparte del bootstrap: se vuelve a pedir cada minuto, al volver a la pestaña y cuando
 * llega una notificación por SSE (useAdminSSE invalida esta clave).
 */
export function useAdminMenuBadges() {
    return useQuery<AdminMenuBadges>({
        queryKey: MENU_BADGES_KEY,
        queryFn: () => apiRequest('/api/internal/creator/menu-badges'),
        staleTime: 30 * 1000,
        refetchInterval: 60 * 1000,
        refetchOnWindowFocus: true,
        retry: 1,
    }).data;
}
