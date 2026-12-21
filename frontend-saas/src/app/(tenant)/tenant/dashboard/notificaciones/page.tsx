"use client";

import React from 'react';
import { Bell } from 'lucide-react';
import { NotificationsTab } from '@/components/tenant/settings/NotificationsTab';

export default function NotificationsPage() {
    return (
        <div className="space-y-6 max-w-5xl w-full mx-auto pb-20 px-3 sm:px-4 md:px-8 animate-fade-in">
            <div className="flex items-center gap-3 pb-4 border-b border-slate-200 dark:border-white/10">
                <div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
                    <Bell size={20} />
                </div>
                <div>
                    <h1 className="text-2xl font-black tracking-tight">Notificaciones</h1>
                    <p className="text-xs text-muted-foreground">Historial de avisos y alertas de tu crematorio.</p>
                </div>
            </div>
            <NotificationsTab />
        </div>
    );
}
