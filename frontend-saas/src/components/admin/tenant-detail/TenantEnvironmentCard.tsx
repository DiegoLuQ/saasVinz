"use client";

/**
 * Ficha del crematorio → General: tipo Producción / Demo (sys_tenants.environment).
 * Se guarda solo, tras confirmar; no cambia el plan ni los datos.
 */
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import ConfirmationModal from '@/components/admin/ConfirmationModal';

type Environment = 'production' | 'demo';
interface Data { environment: Environment; customers: number; orders: number }

export default function TenantEnvironmentCard({ slug, name }: { slug: string; name?: string }) {
    const url = `/api/internal/creator/tenants/${slug}/environment`;
    const key = ['creator-tenant-environment', slug];
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [target, setTarget] = useState<Environment | null>(null);
    const { data, isError } = useQuery<Data>({ queryKey: key, queryFn: () => apiRequest(url), enabled: !!slug });

    const save = useMutation({
        mutationFn: (environment: Environment) => apiRequest(url, { method: 'PUT', body: { environment } }) as Promise<Data>,
        onSuccess: (r) => {
            queryClient.setQueryData(key, r);
            showToast(r.environment === 'demo' ? 'Ahora es un crematorio demo' : 'Ahora es un crematorio en producción', 'success');
            setTarget(null);
        },
        onError: (e) => showToast((e as Error).message || 'No se pudo cambiar el tipo', 'error'),
    });

    const demo = data?.environment === 'demo';
    const who = name || slug;

    return (
        <div className={`rounded-2xl border px-5 py-4 flex flex-wrap items-center gap-4 ${demo ? 'border-amber-500/40 bg-amber-500/[0.08]' : 'border-white/10 bg-white/5'}`}>
            <FlaskConical size={20} className={`shrink-0 ${demo ? 'text-amber-400' : 'text-white/40'}`} />
            <div className="flex-1 min-w-[220px]">
                <label htmlFor="tenant-environment" className="text-sm font-bold text-white">Tipo de crematorio</label>
                <p className="text-xs text-white/60 mt-0.5">
                    {isError
                        ? 'No se pudo cargar. Recarga la página.'
                        : demo
                            ? 'Demo para mostrar Vinzer: su formulario tiene el botón de datos de prueba y no cuenta en tus métricas.'
                            : 'Producción: cliente real, cuenta en tus métricas.'}
                </p>
            </div>
            <select
                id="tenant-environment"
                value={data?.environment ?? 'production'}
                disabled={!data || save.isPending}
                onChange={(e) => setTarget(e.target.value as Environment)}
                className="bg-[#0f2642] border border-white/10 rounded-xl px-4 py-2.5 text-sm font-bold text-white outline-none focus:border-primary disabled:opacity-50"
            >
                <option value="production" className="bg-[#0a192f]">Producción</option>
                <option value="demo" className="bg-[#0a192f]">Demo</option>
            </select>

            <ConfirmationModal
                isOpen={target !== null}
                onClose={() => !save.isPending && setTarget(null)}
                onConfirm={() => target && save.mutate(target)}
                loading={save.isPending}
                type={target === 'demo' ? 'warning' : 'info'}
                title={target === 'demo' ? `¿Convertir ${who} en demo?` : `¿Pasar ${who} a producción?`}
                confirmText={target === 'demo' ? 'Convertir en demo' : 'Pasar a producción'}
                message={target === 'demo' ? (
                    <div className="space-y-2">
                        {!!data && (data.customers > 0 || data.orders > 0) && (
                            <p className="font-bold text-amber-300">
                                Tiene {data.customers} {data.customers === 1 ? 'cliente' : 'clientes'} y {data.orders} {data.orders === 1 ? 'orden' : 'órdenes'}. No lo hagas si es un cliente real.
                            </p>
                        )}
                        <p>Las familias verán el botón «Demo: llenar con datos de prueba» en su formulario y dejará de contar en tus métricas. Sus datos y su plan no cambian.</p>
                    </div>
                ) : (
                    <p>Se quita el botón de datos de prueba y vuelve a contar en tus métricas. Sus datos, incluidos los de ejemplo, y su plan no cambian.</p>
                )}
            />
        </div>
    );
}
