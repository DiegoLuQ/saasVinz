'use client';

/** Dejar de recibir un correo del memorial. Abrir el enlace no cambia nada: los antivirus los abren solos. */
import { useEffect, useState } from 'react';
import { BellOff, BellRing, Loader2 } from 'lucide-react';
import PaymentShell, { primaryBtn, secondaryBtn } from '@/components/memorial/payment/PaymentShell';

interface Subscription { kind: 'aniversario' | 'resumen'; pet_name: string; subscribed: boolean }

export default function NoticeSubscriptionClient({ token }: { token: string }) {
    const url = `/api/public/memorial-notices/${encodeURIComponent(token)}`;
    const [data, setData] = useState<Subscription | null>(null);
    const [changed, setChanged] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const request = async (init?: RequestInit) => {
        const r = await fetch(url, { cache: 'no-store', ...init });
        const j = await r.json().catch(() => null);
        if (!r.ok) throw new Error(typeof j?.detail === 'string' ? j.detail : 'No pudimos conectar en este momento. Intenta de nuevo.');
        return j as Subscription;
    };
    useEffect(() => {
        request().then(setData).catch((e) => setError(e.message));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [url]);

    const save = async (subscribed: boolean) => {
        setBusy(true);
        setError(null);
        try {
            setData(await request({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscribed }) }));
            setChanged(true);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'No se pudo guardar.');
        } finally {
            setBusy(false);
        }
    };

    if (!data) {
        return error
            ? <PaymentShell icon={<BellOff size={28} />} title="No pudimos abrir este enlace"><p className="mt-3 text-sm text-slate-600">{error}</p></PaymentShell>
            : <PaymentShell icon={<Loader2 size={28} className="animate-spin" />} title="Un momento…"><span /></PaymentShell>;
    }
    const what = data.kind === 'aniversario' ? `el recordatorio del aniversario de ${data.pet_name}` : 'el resumen diario del jardín';
    return (
        <PaymentShell icon={data.subscribed ? <BellRing size={28} /> : <BellOff size={28} />}
            title={data.subscribed ? (changed ? 'Listo, lo seguirás recibiendo' : '¿Dejar de recibir este correo?') : 'Ya no recibirás este correo'}>
            <p className="mb-6 mt-3 text-sm leading-relaxed text-slate-600" role="status">
                {data.subscribed ? `Hoy recibes ${what}.` : `No te enviaremos más ${what}. Su memorial sigue igual.`}
            </p>
            <button type="button" disabled={busy} onClick={() => save(!data.subscribed)} className={data.subscribed ? primaryBtn : secondaryBtn}>
                {busy && <Loader2 size={16} className="animate-spin" />} {data.subscribed ? 'No recibirlo más' : 'Volver a recibirlo'}
            </button>
            {error && <p role="alert" className="mt-3 text-sm font-medium text-rose-600">{error}</p>}
        </PaymentShell>
    );
}
