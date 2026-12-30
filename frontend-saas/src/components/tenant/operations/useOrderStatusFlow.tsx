"use client";

import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/tenant/api';
import { orderCode } from '@/lib/tenant/orderSearch';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import { useIsOwner } from '@/hooks/useSessionBootstrap';
import { useUpdateCremationStatus } from '@/hooks/useCremations';
import CancellationModal from '@/components/tenant/CancellationModal';
import AdvanceNoticeModal from './AdvanceNoticeModal';
import RevertOrderModal from './RevertOrderModal';

interface FlowOrder { id: number; oc_number?: number | null }

/**
 * Cambio de estado de una orden desde una lista (Recepción y Pedidos, Historial y Cobros), con el
 * mismo camino que el tablero: iniciar y entregar abren el aviso a la familia, cancelar pide el
 * motivo y retroceder es solo del dueño. Hay que dibujar `modals` en la página.
 */
export function useOrderStatusFlow(orders: FlowOrder[]) {
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const updateStatus = useUpdateCremationStatus();
    const isOwner = useIsOwner();
    const [updatingId, setUpdatingId] = useState<number | null>(null);
    const [startId, start] = useState<number | null>(null);
    const [finishId, finish] = useState<number | null>(null);
    const [revertId, setRevertId] = useState<number | null>(null);
    const [cancelId, setCancelId] = useState<number | null>(null);

    const refresh = () => ['cremations-simple', 'cremations', 'session-bootstrap']
        .forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));

    const run = async (id: number, action: 'advance' | 'finalize?notify=false', done: string, failed: string) => {
        setUpdatingId(id);
        try {
            await apiRequest(`/api/internal/operations/ops/orders/${id}/${action}`, { method: 'PATCH' });
            showToast(done, 'success');
            refresh();
            return true;
        } catch (err: unknown) {
            const msg = (err as { message?: string } | null)?.message || '';
            if (action === 'advance' && msg.includes('Workflow no configurado')) {
                // Sin flujo operativo: solo cambia el estado
                try { await updateStatus.mutateAsync({ id, status: 'en_proceso' }); return true; } catch { return false; }
            }
            showToast(msg || failed, 'error');
            return false;
        } finally {
            setUpdatingId(null);
        }
    };

    const confirmCancel = async (reason: string) => {
        if (!cancelId) return;
        setUpdatingId(cancelId);
        try {
            await updateStatus.mutateAsync({ id: cancelId, status: 'cancelado', cancel_reason: reason });
        } catch { /* el hook ya muestra el error */ } finally {
            setUpdatingId(null);
            setCancelId(null);
        }
    };

    const changeStatus = async (id: number, next: string) => {
        if (next === 'en_proceso') start(id);
        else if (next === 'entregado') finish(id);
        else if (next === 'cancelado') setCancelId(id);
    };

    const modals = (
        <>
            {startId !== null && (
                <AdvanceNoticeModal
                    orderId={startId}
                    onAdvance={() => run(startId, 'advance', 'Operación iniciada', 'No se pudo iniciar la operación')}
                    onClose={() => start(null)}
                />
            )}
            {finishId !== null && (
                <AdvanceNoticeModal
                    orderId={finishId}
                    mode="finish"
                    onAdvance={() => run(finishId, 'finalize?notify=false', 'Orden finalizada y entregada', 'No se pudo finalizar la orden')}
                    onClose={() => finish(null)}
                />
            )}
            {revertId !== null && <RevertOrderModal isOpen orderId={revertId} onClose={() => setRevertId(null)} />}
            <CancellationModal
                isOpen={cancelId !== null}
                onClose={() => setCancelId(null)}
                onConfirm={confirmCancel}
                orderCode={orderCode(orders.find((o) => o.id === cancelId))}
            />
        </>
    );

    return { changeStatus, start, finish, revert: isOwner ? setRevertId : undefined, updatingId, modals };
}
