'use client';

/** Admin → Memoriales → «Correos a familias» (backend services/memorial_emails.py). */
import { useEffect, useState, type ReactNode } from 'react';
import { CalendarHeart, Loader2, Mail, X } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';

interface Timed { enabled: boolean; hour: number }
interface Config { anniversary: Timed; digest: Timed }
interface Overview {
    config: Config;
    hours: [number, number];
    stats: { with_full_date: number; without_full_date: number; digests_on: number };
}
type Key = keyof Config;

const URL = '/api/internal/creator/memorials/emails';
const range = ([a, b]: [number, number]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const select = 'h-10 rounded-lg border border-white/15 bg-black/40 px-3 text-sm font-bold text-white [color-scheme:dark]';

function Row({ icon, title, text, stat, on, onToggle, children }: {
    icon: ReactNode; title: string; text: string; stat: string; on: boolean; onToggle: (v: boolean) => void; children: ReactNode;
}) {
    return (
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-start justify-between gap-4">
                <h3 className="flex items-center gap-2 text-sm font-bold">{icon} {title}</h3>
                <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm font-bold">
                    <input type="checkbox" className="h-5 w-5 accent-emerald-500" checked={on} onChange={(e) => onToggle(e.target.checked)} aria-label={title} />
                    {on ? 'Activo' : 'Apagado'}
                </label>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-white/70 sm:text-sm">{text}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">{children}</div>
            <p className="mt-3 text-xs text-white/60">{stat}</p>
        </section>
    );
}

export default function FamilyEmailsModal({ onClose }: { onClose: () => void }) {
    const [data, setData] = useState<Overview | null>(null);
    const [cfg, setCfg] = useState<Config | null>(null);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

    useEffect(() => {
        apiRequest(URL)
            .then((d: Overview) => { setData(d); setCfg(d.config); })
            .catch((e: Error) => setMsg({ ok: false, text: e.message }));
    }, []);

    const set = <K extends Key>(key: K, change: Partial<Config[K]>) => setCfg((c) => (c ? { ...c, [key]: { ...c[key], ...change } } : c));
    const save = async () => {
        setSaving(true);
        setMsg(null);
        try {
            const d: Overview = await apiRequest(URL, { method: 'PUT', body: cfg });
            setData(d);
            setCfg(d.config);
            setMsg({ ok: true, text: 'Cambios guardados.' });
        } catch (e) {
            setMsg({ ok: false, text: e instanceof Error ? e.message : 'No se pudo guardar.' });
        } finally {
            setSaving(false);
        }
    };
    const dirty = JSON.stringify(cfg) !== JSON.stringify(data?.config);
    const hour = (key: Key) => (
        <label className="flex items-center gap-2">Desde las
            <select className={select} value={cfg![key].hour} onChange={(e) => set(key, { hour: Number(e.target.value) })}>
                {range(data!.hours).map((h) => <option key={h} value={h}>{h}:00</option>)}
            </select>
        </label>
    );
    const s = data?.stats;

    return (
        <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm sm:items-center" onClick={onClose}>
            <div role="dialog" aria-modal="true" aria-label="Correos a familias" onClick={(e) => e.stopPropagation()}
                className="w-full max-w-2xl rounded-3xl border border-white/10 bg-[#070b14] p-5 text-white shadow-2xl sm:p-7">
                <div className="mb-5 flex items-start justify-between gap-4">
                    <div>
                        <h2 className="text-lg font-black sm:text-xl">Correos a familias</h2>
                        <p className="mt-1 text-xs text-white/60 sm:text-sm">Elige qué correos salen solos. Hora de Chile. El memorial y el jardín se explican en el correo con el enlace y el PIN.</p>
                    </div>
                    <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full p-2 text-white/60 hover:bg-white/10 hover:text-white"><X size={18} /></button>
                </div>
                {!data && !msg && <Loader2 className="mx-auto my-10 animate-spin text-white/40" />}
                {data && cfg && s && (
                    <div className="space-y-3">
                        <Row icon={<CalendarHeart size={16} className="text-rose-300" />} title="Aniversario de su partida" on={cfg.anniversary.enabled}
                            onToggle={(enabled) => set('anniversary', { enabled })}
                            text="Una vez al año, el día exacto. Solo si se conoce el día, el mes y el año; con «mes y año» o «solo año» no se envía."
                            stat={`Memoriales activos: ${s.with_full_date} con fecha completa · ${s.without_full_date} sin ella, no lo recibirán.`}>
                            {hour('anniversary')}
                        </Row>
                        <Row icon={<Mail size={16} className="text-sky-300" />} title="Resumen diario del jardín" on={cfg.digest.enabled}
                            onToggle={(enabled) => set('digest', { enabled })}
                            text="Cuántos regalos, mensajes y velas recibió su mascota. Solo lo reciben las familias que lo piden en la gestión de su memorial, y solo los días con novedades."
                            stat={`${s.digests_on} ${s.digests_on === 1 ? 'mascota lo tiene' : 'mascotas lo tienen'} activado.`}>
                            {hour('digest')}
                        </Row>
                    </div>
                )}
                {msg && <p role="status" className={`mt-4 rounded-xl px-4 py-3 text-sm ${msg.ok ? 'bg-emerald-500/10 text-emerald-300' : 'bg-rose-500/10 text-rose-300'}`}>{msg.text}</p>}
                {cfg && (
                    <div className="mt-5 flex justify-end">
                        <button type="button" onClick={save} disabled={!dirty || saving}
                            className="inline-flex h-11 items-center gap-2 rounded-xl bg-sky-600 px-5 text-sm font-bold hover:bg-sky-500 disabled:opacity-40">
                            {saving && <Loader2 size={14} className="animate-spin" />} Guardar cambios
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}
