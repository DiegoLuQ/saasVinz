"use client";

/** «¿Y si vendo otra cantidad?» y «¿Cuánto puede bajar cada plan?»: hasta dónde conviene. */
import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { clp, dec, toQty, type SimResult } from '@/lib/tenant/priceSimulator';
import { planLimits, volumeRows } from '@/lib/tenant/simulatorLimits';
import { Delta, card, ghostBtn, inputCls, muted, strong, th } from './ui';

const MAX_TYPED = 8;
const td = 'py-2.5 px-3 text-right tabular-nums whitespace-nowrap';
const TAGS = { sim: 'lo que simulaste', even: 'igual que hoy', typed: null };

export default function Scenarios({ result, volumes, onVolumes }: { result: SimResult; volumes: number[]; onVolumes: (v: number[]) => void }) {
    const [text, setText] = useState('');
    const rows = volumeRows(result, volumes);
    const { gain, metric, rows: limits } = planLimits(result);
    const { base } = result.totals;
    if (!rows.length) return null;
    const word = metric === 'margin' ? 'ganancia' : 'ventas';
    const worse = gain <= -1;
    const add = () => {
        const n = Math.round(Math.min(100_000, toQty(text)) * 10) / 10;
        if (n > 0 && volumes.length < MAX_TYPED && !volumes.includes(n)) onVolumes([...volumes, n]);
        setText('');
    };
    return (
        <div className="grid items-start gap-4 xl:grid-cols-2">
            <div className={card}>
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
                    <div>
                        <p className={`font-black ${strong}`}>¿Y si vendo otra cantidad?</p>
                        <p className={`text-xs ${muted}`}>Con los precios simulados y la misma mezcla de planes, contra hoy.</p>
                    </div>
                    <form className="flex items-center gap-1.5" onSubmit={e => { e.preventDefault(); add(); }}>
                        <input inputMode="decimal" aria-label="Probar otra cantidad de planes al mes" placeholder="Ej: 55" value={text}
                            onChange={e => setText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 7))} className={`${inputCls} !w-20 text-right`} />
                        <button type="submit" disabled={!toQty(text) || volumes.length >= MAX_TYPED} className={ghostBtn}><Plus size={14} /> Probar</button>
                    </form>
                </div>
                <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[420px] text-sm">
                        <thead><tr className="border-b border-slate-200 dark:border-white/10">
                            <th className={`${th} text-left`}>Planes al mes</th><th className={`${th} text-right`}>Ventas</th>
                            {metric === 'margin' && <th className={`${th} text-right`}>Ganancia</th>}<th className={`${th} text-right`}>{metric === 'margin' ? 'Ganancia contra hoy' : 'Contra hoy'}</th>
                        </tr></thead>
                        <tbody>{rows.map(r => (
                            <tr key={`${r.tag}-${r.units}`} className={`border-b border-slate-100 last:border-0 dark:border-white/5 ${r.tag === 'sim' ? 'bg-sky-50 dark:bg-sky-400/10' : ''}`}>
                                <td className={`px-3 py-2.5 font-semibold ${strong}`}>{dec(r.units)}
                                    {r.tag && TAGS[r.tag] && <span className={`ml-1.5 text-xs font-normal ${muted}`}>{TAGS[r.tag]}</span>}
                                    {r.tag === 'typed' && <button onClick={() => onVolumes(volumes.filter(v => Math.abs(v - r.units) >= 0.05))} aria-label={`Quitar ${dec(r.units)}`} className={`ml-1.5 align-middle hover:text-rose-600 ${muted}`}><X size={13} /></button>}
                                </td>
                                <td className={td}>{clp(r.sales)}</td>
                                {metric === 'margin' && <td className={td}>{clp(r.margin ?? 0)}</td>}
                                <td className={td}>{r.tag === 'even' ? <span className={`text-xs font-bold ${muted}`}>Igual</span> : <Delta from={base[metric] ?? 0} to={r[metric] ?? 0} />}</td>
                            </tr>
                        ))}</tbody>
                    </table>
                </div>
            </div>

            <div className={card}>
                <div className="px-4 pt-4">
                    <p className={`font-black ${strong}`}>{worse ? '¿Cuánto le falta a cada plan?' : '¿Cuánto puede bajar cada plan?'}</p>
                    <p className={`text-xs ${muted}`}>{worse
                        ? `Esta simulación deja ${clp(-gain)} menos de ${word} que hoy. Ventas extra que lo compensan, un plan a la vez.`
                        : `Ventas que puedes perder de ese plan, con los demás igual, antes de tener menos ${word} que hoy.`}</p>
                </div>
                <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[420px] text-sm">
                        <thead><tr className="border-b border-slate-200 dark:border-white/10">
                            <th className={`${th} text-left`}>Plan</th><th className={`${th} text-right`}>Simulas al mes</th><th className={`${th} text-right`}>{worse ? 'Te faltan' : 'Puedes perder'}</th>
                        </tr></thead>
                        <tbody>{limits.map(p => (
                            <tr key={p.key} className="border-b border-slate-100 last:border-0 dark:border-white/5">
                                <td className={`px-3 py-2.5 font-semibold ${strong}`}>{p.name}</td>
                                <td className={td}>{dec(p.units)}</td>
                                <td className={`${td} font-bold ${strong}`}>{p.room === null ? <span className={`text-xs ${muted}`}>No deja {word}</span>
                                    : p.all ? 'Todas' : <>{dec(p.room)} <span className={`text-xs font-normal ${muted}`}>({dec(p.pct ?? 0)} %)</span></>}</td>
                            </tr>
                        ))}</tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
