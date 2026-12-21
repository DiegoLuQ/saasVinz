'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';

export default function WhatsappEvoRedirectPage() {
    const router = useRouter();
    useEffect(() => {
        router.replace('/dashboard/configuracion?seccion=seguimiento&tarjeta=whatsapp');
    }, [router]);
    return (
        <div className="h-64 flex items-center justify-center text-muted-foreground gap-2 text-sm">
            <Loader2 size={18} className="animate-spin" /> Abriendo Seguimiento y avisos…
        </div>
    );
}
