"use client";

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
    User,
    Mail,
    Shield,
    Key,
    Save,
    Loader2,
    CheckCircle2,
    AlertCircle,
    ChevronRight,
    Settings,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/tenant/api';
import { useSessionBootstrap } from '@/hooks/useSessionBootstrap';

type SectionKey = 'cuenta' | 'seguridad';

interface SectionDef {
    key: SectionKey;
    label: string;
    hint: string;
    icon: React.ElementType;
}

const SECTIONS: SectionDef[] = [
    { key: 'cuenta', label: 'Mi cuenta', hint: 'Tus datos personales', icon: User },
    { key: 'seguridad', label: 'Seguridad', hint: 'Contraseña de acceso', icon: Shield },
];

const labelCls = 'text-[10px] font-bold uppercase tracking-wider text-muted-foreground';
const inputCls = 'w-full bg-black/20 border border-white/10 rounded-2xl py-3 px-4 text-sm outline-none focus:border-primary/50 transition-colors';
const hintCls = 'text-[11px] text-muted-foreground/70';

function Field({
    label,
    htmlFor,
    hint,
    children,
}: {
    label: React.ReactNode;
    htmlFor?: string;
    hint?: React.ReactNode;
    children: React.ReactNode;
}) {
    return (
        <div className="space-y-1.5">
            <label htmlFor={htmlFor} className={`${labelCls} flex items-center gap-1.5`}>
                {label}
            </label>
            {children}
            {hint && <p className={hintCls}>{hint}</p>}
        </div>
    );
}

function SectionCard({
    icon: Icon,
    title,
    description,
    footer,
    children,
}: {
    icon: React.ElementType;
    title: string;
    description: string;
    footer?: React.ReactNode;
    children: React.ReactNode;
}) {
    return (
        <div className="glass-card rounded-[2rem] border-white/5 overflow-hidden">
            <div className="flex items-center gap-3 px-6 sm:px-8 py-5 border-b border-white/5">
                <div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                    <Icon size={18} />
                </div>
                <div className="min-w-0">
                    <h2 className="text-lg font-bold tracking-tight">{title}</h2>
                    <p className="text-xs text-muted-foreground">{description}</p>
                </div>
            </div>
            <div className="px-6 sm:px-8 py-6 space-y-6">{children}</div>
            {footer && <div className="px-6 sm:px-8 py-5 border-t border-white/5 bg-black/10">{footer}</div>}
        </div>
    );
}

export default function ProfilePage() {
    const [user, setUser] = useState<{ name: string; email: string; role: string } | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [success, setSuccess] = useState('');
    const [error, setError] = useState('');
    const [active, setActive] = useState<SectionKey>('cuenta');

    const [oldPassword, setOldPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [changingPass, setChangingPass] = useState(false);

    const queryClient = useQueryClient();
    const { data: bootstrapData } = useSessionBootstrap();
    const isAdmin = user?.role === 'admin' || user?.role === 'creator';

    useEffect(() => {
        if (bootstrapData) {
            if (!user) setUser(bootstrapData.user);
            setLoading(false);
        }
    }, [bootstrapData, user]);

    // Compatibilidad: los hashes de empresa/contacto/redes/catalogo ahora viven en Configuración.
    useEffect(() => {
        try {
            const hash = window.location.hash.replace('#', '');
            if (hash === 'catalogo') {
                window.location.replace('/dashboard/configuracion?seccion=catalogo');
                return;
            }
            if (hash === 'empresa') {
                window.location.replace('/dashboard/configuracion?seccion=crematorio&tarjeta=empresa');
                return;
            }
            if (hash === 'contacto') {
                window.location.replace('/dashboard/configuracion?seccion=crematorio&tarjeta=contacto');
                return;
            }
            if (hash === 'redes') {
                window.location.replace('/dashboard/configuracion?seccion=crematorio&tarjeta=redes');
                return;
            }
            if (SECTIONS.some(s => s.key === hash)) {
                setActive(hash as SectionKey);
            }
        } catch {
            /* sin hash */
        }
    }, []);

    const goTo = (key: SectionKey) => {
        setActive(key);
        setSuccess('');
        setError('');
        try {
            window.history.replaceState(null, '', `#${key}`);
        } catch {
            /* noop */
        }
    };

    const handleUpdateProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setSuccess('');
        setError('');
        try {
            const data = await apiRequest('/api/internal/auth/me', {
                method: 'PATCH',
                body: JSON.stringify({ name: user?.name, email: user?.email }),
            });
            setUser(data);
            localStorage.setItem('saasc_user', JSON.stringify(data));
            queryClient.invalidateQueries({ queryKey: ['session-bootstrap'] });
            setSuccess('Perfil actualizado correctamente');
        } catch (e) {
            const err = e as { message?: string; detail?: string };
            setError(err.message as string);
        } finally {
            setSaving(false);
        }
    };

    const handleChangePassword = async (e: React.FormEvent) => {
        e.preventDefault();
        if (newPassword !== confirmPassword) {
            setError('Las contraseñas no coinciden');
            return;
        }
        setChangingPass(true);
        setSuccess('');
        setError('');
        try {
            await apiRequest('/api/internal/auth/change-password', {
                method: 'POST',
                body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
            });
            setSuccess('Contraseña actualizada correctamente');
            setOldPassword('');
            setNewPassword('');
            setConfirmPassword('');
        } catch (e) {
            const err = e as { message?: string; detail?: string };
            setError(err.message as string);
        } finally {
            setChangingPass(false);
        }
    };

    if (loading) {
        return (
            <div className="h-96 flex items-center justify-center">
                <Loader2 className="animate-spin text-primary" size={40} />
            </div>
        );
    }

    return (
        <div className="max-w-5xl mx-auto space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">Mi Perfil</h1>
                    <p className="text-muted-foreground mt-1">
                        Gestiona tu información personal y la seguridad de tu cuenta.
                    </p>
                </div>
                {isAdmin && (
                    <Link
                        href="/dashboard/configuracion?seccion=crematorio"
                        className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-xs font-bold transition-colors w-fit"
                    >
                        <Settings size={15} className="text-primary" />
                        Datos de mi crematorio
                    </Link>
                )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)] gap-6 lg:gap-8 items-start">
                <nav aria-label="Secciones del perfil" className="lg:sticky lg:top-6">
                    <ul className="flex lg:flex-col gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 pb-1 lg:pb-0">
                        {SECTIONS.map(section => {
                            const Icon = section.icon;
                            const isActive = section.key === active;
                            return (
                                <li key={section.key} className="shrink-0 lg:shrink">
                                    <button
                                        type="button"
                                        onClick={() => goTo(section.key)}
                                        aria-current={isActive ? 'page' : undefined}
                                        className={`w-full flex items-center gap-3 rounded-2xl px-4 py-3 text-left border transition-all ${
                                            isActive
                                                ? 'bg-primary/10 border-primary/30 text-foreground'
                                                : 'border-transparent text-muted-foreground hover:bg-white/5 hover:text-foreground'
                                        }`}
                                    >
                                        <Icon size={18} className={isActive ? 'text-primary' : ''} />
                                        <span className="min-w-0 flex-1">
                                            <span className="block text-sm font-semibold whitespace-nowrap">{section.label}</span>
                                            <span className="hidden lg:block text-[11px] text-muted-foreground/70 truncate">{section.hint}</span>
                                        </span>
                                        <ChevronRight size={16} className={`hidden lg:block transition-opacity ${isActive ? 'opacity-60' : 'opacity-0'}`} />
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </nav>

                <div className="min-w-0 space-y-4">
                    <AnimatePresence>
                        {success && (
                            <motion.div
                                initial={{ opacity: 0, y: -10 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0 }}
                                className="p-4 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 rounded-2xl flex items-center"
                            >
                                <CheckCircle2 size={18} className="mr-3 shrink-0" />
                                <span className="text-sm font-medium">{success}</span>
                            </motion.div>
                        )}
                        {error && (
                            <motion.div
                                initial={{ opacity: 0, y: -10 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0 }}
                                className="p-4 bg-red-500/10 border border-red-500/20 text-red-400 rounded-2xl flex items-center"
                            >
                                <AlertCircle size={18} className="mr-3 shrink-0" />
                                <span className="text-sm font-medium">{error}</span>
                            </motion.div>
                        )}
                    </AnimatePresence>

                    {active === 'cuenta' && (
                        <form onSubmit={handleUpdateProfile}>
                            <SectionCard
                                icon={User}
                                title="Mi cuenta"
                                description="Información básica de tu usuario"
                                footer={
                                    <div className="flex justify-end">
                                        <button
                                            disabled={saving}
                                            className="bg-primary text-primary-foreground font-bold py-3 px-6 rounded-2xl shadow-lg shadow-primary/20 hover:opacity-90 active:scale-[0.98] disabled:opacity-60 transition-all flex items-center justify-center"
                                        >
                                            {saving ? <Loader2 className="animate-spin mr-2" size={18} /> : <Save className="mr-2" size={18} />}
                                            Guardar cambios
                                        </button>
                                    </div>
                                }
                            >
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                    <Field label="Nombre completo" htmlFor="user-name">
                                        <div className="relative">
                                            <User className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} />
                                            <input
                                                id="user-name"
                                                type="text"
                                                value={user?.name || ''}
                                                onChange={(e) => setUser(u => (u ? { ...u, name: e.target.value } : null))}
                                                className={`${inputCls} pl-11 font-medium`}
                                            />
                                        </div>
                                    </Field>
                                    <Field label="Correo electrónico" htmlFor="user-email" hint="El correo de acceso no se puede cambiar.">
                                        <div className="relative">
                                            <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} />
                                            <input
                                                id="user-email"
                                                type="email"
                                                value={user?.email || ''}
                                                disabled
                                                className={`${inputCls} pl-11 opacity-50 cursor-not-allowed text-muted-foreground`}
                                            />
                                        </div>
                                    </Field>
                                </div>
                            </SectionCard>
                        </form>
                    )}

                    {active === 'seguridad' && (
                        <form onSubmit={handleChangePassword}>
                            <SectionCard
                                icon={Shield}
                                title="Seguridad"
                                description="Actualiza tu contraseña de acceso"
                                footer={
                                    <div className="flex justify-end">
                                        <button
                                            disabled={changingPass}
                                            className="bg-white/5 hover:bg-white/10 border border-white/10 font-bold py-3 px-6 rounded-2xl disabled:opacity-60 transition-all flex items-center justify-center"
                                        >
                                            {changingPass ? <Loader2 className="animate-spin mr-2" size={18} /> : <Shield className="mr-2" size={18} />}
                                            Actualizar contraseña
                                        </button>
                                    </div>
                                }
                            >
                                <div className="max-w-md space-y-5">
                                    {[
                                        { id: 'pw-old', label: 'Contraseña actual', value: oldPassword, set: setOldPassword, auto: 'current-password' },
                                        { id: 'pw-new', label: 'Nueva contraseña', value: newPassword, set: setNewPassword, auto: 'new-password' },
                                        { id: 'pw-confirm', label: 'Confirmar nueva contraseña', value: confirmPassword, set: setConfirmPassword, auto: 'new-password' },
                                    ].map(f => (
                                        <Field key={f.id} label={f.label} htmlFor={f.id}>
                                            <div className="relative">
                                                <Key className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} />
                                                <input
                                                    id={f.id}
                                                    type="password"
                                                    autoComplete={f.auto}
                                                    value={f.value}
                                                    onChange={(e) => f.set(e.target.value)}
                                                    className={`${inputCls} pl-11 font-medium`}
                                                />
                                            </div>
                                        </Field>
                                    ))}
                                </div>
                            </SectionCard>
                        </form>
                    )}
                </div>
            </div>
        </div>
    );
}
