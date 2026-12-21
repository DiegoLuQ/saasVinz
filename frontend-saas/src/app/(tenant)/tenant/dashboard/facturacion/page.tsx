"use client";

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';

export default function BillingRedirectPage() {
    const router = useRouter();
    useEffect(() => {
        router.replace('/dashboard/configuracion?seccion=plan');
    }, [router]);
    return (
        <div className="h-64 flex items-center justify-center text-muted-foreground gap-2 text-sm">
            <Loader2 size={18} className="animate-spin" /> Abriendo Plan y pagos…
        </div>
    );
}
