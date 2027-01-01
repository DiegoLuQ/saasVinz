import type { ReactNode } from 'react';
import { Heart } from 'lucide-react';

/** Marco de las páginas de pago de un memorial. */
export default function PaymentShell({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
    return (
        <main className="flex min-h-screen items-center justify-center bg-[#FAF8F4] px-4 py-12 text-slate-900">
            <div className="w-full max-w-md">
                <p className="mb-5 flex items-center justify-center gap-1.5 text-[10px] font-black uppercase tracking-[0.24em] text-amber-800">
                    <Heart size={11} className="fill-current" /> Vinzer Memorial
                </p>
                <div className="rounded-[2rem] border border-stone-200/90 bg-white p-6 text-center shadow-[0_24px_60px_-24px_rgba(15,23,42,0.12)] sm:p-8">
                    <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">{icon}</div>
                    <h1 className="mt-4 font-serif text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
                    {children}
                </div>
            </div>
        </main>
    );
}

export const primaryBtn = 'inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-slate-800';
export const secondaryBtn = 'inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-stone-200 px-5 py-3 text-sm font-bold text-slate-700 transition-colors hover:bg-stone-50';
