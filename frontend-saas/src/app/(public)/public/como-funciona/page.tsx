import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';

// memorial.<dominio>/como-funciona: la explicación que enlaza el correo con los datos del memorial.
export const metadata: Metadata = {
    title: 'Cómo funciona · Vinzer Memorial',
    description: 'Qué es el memorial digital de tu mascota, cómo se administra con tu PIN y cómo es el Jardín Vinzer.',
};

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

/** El jardín solo se muestra cuando ya está publicado. */
async function gardenEnabled(): Promise<boolean> {
    try {
        const r = await fetch(`${API}/api/public/memorial-signup`, { next: { revalidate: 300 } });
        return r.ok && (await r.json())?.garden === true;
    } catch {
        return false;
    }
}

interface Step { title: string; text: string; image: string; alt: string }

const MEMORIAL: Step[] = [
    { title: 'Entra con tu PIN', text: 'Llega en el correo junto con el enlace. Con él eliges sus fotos, sus palabras, el diseño y la música.', image: 'memorial', alt: 'Memorial de ejemplo: la foto de un perro en un altar con velas' },
    { title: 'Compártelo', text: 'Quienes le quisieron pueden encenderle una vela y dejarle un mensaje. Los mensajes se publican cuando tú los apruebas.', image: 'velas', alt: 'Velas encendidas y botón «Encender una velita» en un memorial de ejemplo' },
];
const GARDEN: Step[] = [
    { title: 'Actívalo cuando quieras', text: 'Entra con tu PIN y busca «Un lugar en el jardín». Es gratis, y puedes retirarlo en cualquier momento.', image: 'entrada', alt: 'Entrada del jardín: un arco de piedra con flores' },
    { title: 'Elige su árbol', text: 'Dentro del jardín, toca su lugar y entra a «Cuidar su lugar» con tu PIN.', image: 'arbol', alt: 'Un lugar del jardín rodeado de árboles de distintos colores' },
    { title: 'Visítalo', text: 'Camina hasta su lugar desde el celular o el computador, sin instalar nada. También pueden encenderle velas y dejarle regalos.', image: 'jardin', alt: 'El lugar de una mascota con su foto, su árbol, flores y regalos' },
];

function Steps({ steps }: { steps: Step[] }) {
    return (
        <ol className={`mt-8 grid gap-6 ${steps.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
            {steps.map((s, i) => (
                <li key={s.image} className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
                    <Image src={`/images/memorial-guia/${s.image}.jpg`} alt={s.alt} width={1040} height={694} sizes="(max-width: 768px) 100vw, 480px" className="h-auto w-full" />
                    <div className="p-5">
                        <h3 className="flex items-center gap-2.5 text-lg font-bold text-slate-900">
                            <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm text-white">{i + 1}</span>
                            {s.title}
                        </h3>
                        <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{s.text}</p>
                    </div>
                </li>
            ))}
        </ol>
    );
}

export default async function ComoFuncionaPage() {
    const garden = await gardenEnabled();
    return (
        <main className="min-h-screen bg-[#FAF8F4] px-4 py-12 text-slate-900 sm:py-16">
            <div className="mx-auto max-w-5xl">
                <Link href="/" className="text-sm font-bold text-amber-800 hover:underline">Vinzer Memorial</Link>
                <h1 className="mt-3 font-serif text-3xl font-bold tracking-tight sm:text-4xl">
                    {garden ? 'Cómo funcionan el memorial y el jardín' : 'Cómo funciona el memorial'}
                </h1>

                <section aria-labelledby="memorial" className="mt-10">
                    <h2 id="memorial" className="font-serif text-2xl font-bold">El memorial</h2>
                    <p className="mt-2 max-w-2xl leading-relaxed text-slate-600">Una página en internet para recordar a tu mascota. Se abre desde cualquier celular o computador.</p>
                    <Steps steps={MEMORIAL} />
                </section>

                {garden && (
                    <section aria-labelledby="jardin" className="mt-14">
                        <h2 id="jardin" className="scroll-mt-8 font-serif text-2xl font-bold">El Jardín Vinzer</h2>
                        <p className="mt-2 max-w-2xl leading-relaxed text-slate-600">
                            Un jardín en 3D donde tu mascota puede tener su propio lugar, con su foto y un árbol. Si su memorial lo creó un crematorio,
                            está disponible cuando ese crematorio participa.
                        </p>
                        <Steps steps={GARDEN} />
                    </section>
                )}

                <p className="mt-6 text-sm text-slate-600">Imágenes de ejemplo. El diseño del memorial{garden ? ' y el de su lugar cambian' : ' cambia'} según el plan.</p>
                <p className="mt-10 text-sm text-slate-600">¿Aún no tiene memorial? <Link href="/crear" className="font-bold text-amber-800 underline">Créalo gratis</Link>.</p>
            </div>
        </main>
    );
}
