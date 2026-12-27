import React from 'react';
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import { clp, dec, pctChange, signedClp, type Pair, type PriceTable, type SimConfig, type SimResult, type SimTables, type SoldTable } from '@/lib/tenant/priceSimulator';
import { moveNotes, planLimits, volumeRows } from '@/lib/tenant/simulatorLimits';
import { cellChange, cellText, compareSold, sameTiers } from '@/lib/tenant/simulatorTables';

const NAVY = '#0f2a4a', INK = '#1e293b', MUTED = '#64748b', LINE = '#e2e8f0', UP = '#047857', DOWN = '#be123c';

const s = StyleSheet.create({
    page: { paddingTop: 30, paddingBottom: 42, paddingHorizontal: 34, fontSize: 9, fontFamily: 'Helvetica', color: INK },
    head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 10, borderBottomWidth: 1.5, borderBottomColor: NAVY },
    h1: { fontSize: 18, lineHeight: 1.2, fontFamily: 'Helvetica-Bold', color: NAVY, marginTop: 14 },
    sub: { color: MUTED, marginTop: 3, lineHeight: 1.35 },
    h2: { fontSize: 12, fontFamily: 'Helvetica-Bold', color: NAVY, marginTop: 18, marginBottom: 2 },
    tiles: { flexDirection: 'row', gap: 8, marginTop: 12 },
    tile: { flex: 1, borderWidth: 1, borderColor: LINE, borderRadius: 6, padding: 9 },
    big: { fontSize: 15, lineHeight: 1.2, fontFamily: 'Helvetica-Bold', color: NAVY, marginTop: 3 },
    small: { fontSize: 7.5, color: MUTED },
    note: { marginTop: 10, padding: 9, borderRadius: 6, backgroundColor: '#f0f9ff' },
    tr: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: LINE, paddingVertical: 4.5 },
    th: { fontSize: 7.5, color: MUTED, fontFamily: 'Helvetica-Bold' },
    bold: { fontFamily: 'Helvetica-Bold' },
    footer: { position: 'absolute', bottom: 20, left: 34, right: 34, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7.5, color: MUTED },
});

/** Helvetica solo tiene los caracteres latinos: se quitan emojis y otros símbolos. */
const t = (v: string) => v.replace(/→/g, 'a').replace(/−/g, '-').replace(/[^\u0020-\u00ff–—‘’“”•…]/g, '').trim();
const date = (iso: string | Date) => new Date(iso).toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' });
const tone = (d: number) => (Math.abs(d) < 0.5 ? MUTED : d > 0 ? UP : DOWN);
const pct = (v: number | null) => (v === null ? '' : ` (${v > 0 ? '+' : ''}${dec(v)} %)`);
const diff = (from: number, to: number) => (Math.abs(to - from) < 0.5 ? 'Sin cambio' : `${signedClp(to - from)}${pct(pctChange(from, to))}`);

export interface SimulationPdfProps {
    tenantName: string; logo: string | null; title: string;
    result: SimResult; config: SimConfig; tables: SimTables | null;
}

function Tile({ label, from, to, money = true }: { label: string; from: number; to: number; money?: boolean }) {
    const f = money ? clp : dec;
    return (
        <View style={s.tile}>
            <Text style={s.small}>{label}</Text>
            <Text style={s.big}>{f(to)}</Text>
            <Text style={s.small}>Hoy: {f(from)}</Text>
            <Text style={{ fontSize: 8, marginTop: 2, fontFamily: 'Helvetica-Bold', color: money ? tone(to - from) : MUTED }}>
                {money ? diff(from, to) : Math.abs(to - from) < 0.05 ? 'Sin cambio' : `${to > from ? '+' : ''}${dec(to - from)}`}
            </Text>
        </View>
    );
}

/** Hasta estas filas la tabla no se corta entre dos hojas. */
const KEEP = 12;

interface Row { name: string; pair: Pair; total?: boolean }
const COLS = ['Planes hoy', 'Planes sim.', 'Precio hoy', 'Precio sim.', 'Ventas hoy', 'Ventas sim.', '% hoy', '% sim.', 'Diferencia'];

function ResultTable({ title, head, rows }: { title: string; head: string; rows: Row[] }) {
    const w = (i: number) => (i === 8 ? 1.7 : i < 2 || i === 6 || i === 7 ? 0.75 : 1);
    return (
        <View wrap={rows.length > KEEP}>
            <View wrap={false} minPresenceAhead={40}>
                <Text style={s.h2}>{title}</Text>
                <View style={s.tr}>
                    <Text style={[s.th, { flex: 2.4 }]}>{head}</Text>
                    {COLS.map((c, i) => <Text key={c} style={[s.th, { flex: w(i), textAlign: 'right' }]}>{c}</Text>)}
                </View>
            </View>
            {rows.map((r, n) => {
                const { base: b, sim } = r.pair;
                const cells = [dec(b.units), dec(sim.units), b.units ? clp(b.avg_price) : '–', sim.units ? clp(sim.avg_price) : '–',
                    clp(b.sales), clp(sim.sales), `${dec(b.pct_sales)} %`, `${dec(sim.pct_sales)} %`, diff(b.sales, sim.sales)];
                return (
                    <View key={n} style={[s.tr, r.total ? { backgroundColor: '#f8fafc' } : {}]} wrap={false}>
                        <Text style={[s.bold, { flex: 2.4, paddingRight: 6 }]}>{t(r.name)}</Text>
                        {cells.map((c, i) => (
                            <Text key={i} style={[{ flex: w(i), textAlign: 'right' }, r.total || i === 5 ? s.bold : {}, i === 8 ? { color: tone(sim.sales - b.sales) } : {}]}>{c}</Text>
                        ))}
                    </View>
                );
            })}
        </View>
    );
}

/** Otras cantidades y límite por plan, lado a lado. */
function Limits({ result, volumes }: { result: SimResult; volumes: number[] }) {
    const { gain, metric, rows } = planLimits(result);
    const word = metric === 'margin' ? 'ganancia' : 'ventas';
    const base = result.totals.base[metric] ?? 0;
    const worse = gain <= -1;
    const right = (flex: number) => ({ flex, textAlign: 'right' as const });
    return (
        <View style={{ flexDirection: 'row', gap: 26 }} wrap={rows.length > KEEP}>
            <View style={{ flex: 1.15 }}>
                <Text style={s.h2}>¿Y si vendo otra cantidad?</Text>
                <Text style={s.small}>Misma mezcla de planes y precios simulados, contra hoy{metric === 'margin' ? ' (en ganancia)' : ''}.</Text>
                <View style={s.tr}><Text style={[s.th, { flex: 1.7 }]}>Planes al mes</Text><Text style={[s.th, right(1)]}>{metric === 'margin' ? 'Ganancia' : 'Ventas'}</Text><Text style={[s.th, right(1.6)]}>Contra hoy</Text></View>
                {volumeRows(result, volumes).map((r, i) => (
                    <View key={i} style={[s.tr, r.tag === 'sim' ? { backgroundColor: '#f0f9ff' } : {}]} wrap={false}>
                        <Text style={[s.bold, { flex: 1.7 }]}>{dec(r.units)}{r.tag === 'sim' ? ' (simulado)' : r.tag === 'even' ? ' (igual que hoy)' : ''}</Text>
                        <Text style={right(1)}>{clp(r[metric] ?? 0)}</Text>
                        <Text style={[right(1.6), { color: r.tag === 'even' ? MUTED : tone((r[metric] ?? 0) - base) }]}>{r.tag === 'even' ? 'Igual' : diff(base, r[metric] ?? 0)}</Text>
                    </View>
                ))}
            </View>
            <View style={{ flex: 1 }}>
                <Text style={s.h2}>{worse ? '¿Cuánto le falta a cada plan?' : '¿Cuánto puede bajar cada plan?'}</Text>
                <Text style={s.small}>{worse ? `Ventas extra para igualar la ${metric === 'margin' ? 'ganancia' : 'venta'} de hoy, un plan a la vez.` : `Con los demás planes igual, antes de tener menos ${word} que hoy.`}</Text>
                <View style={s.tr}><Text style={[s.th, { flex: 2 }]}>Plan</Text><Text style={[s.th, right(0.8)]}>Simulado</Text><Text style={[s.th, right(1.2)]}>{worse ? 'Te faltan' : 'Puede perder'}</Text></View>
                {rows.map(p => (
                    <View key={p.key} style={s.tr} wrap={false}>
                        <Text style={[s.bold, { flex: 2 }]}>{t(p.name)}</Text><Text style={right(0.8)}>{dec(p.units)}</Text>
                        <Text style={[right(1.2), s.bold]}>{p.room === null ? `No deja ${word}` : p.all ? 'Todas' : `${dec(p.room)} (${dec(p.pct ?? 0)} %)`}</Text>
                    </View>
                ))}
            </View>
        </View>
    );
}

const PER_BLOCK = 8; // más rangos que estos no caben a lo ancho: siguen en otro bloque

function Prices({ title, table, tables }: { title: string; table: PriceTable; tables?: SimTables }) {
    const blocks = Array.from({ length: Math.max(1, Math.ceil(table.tiers.length / PER_BLOCK)) }, (_, b) => b * PER_BLOCK);
    return (
        <View>
            {blocks.map(from => (
                <View key={from} wrap={table.rows.length > KEEP}>
                    <View wrap={false} minPresenceAhead={40}>
                        <Text style={s.h2}>{title}{from > 0 ? ' (continuación)' : ''}</Text>
                        <Text style={s.small}>Tabla {t(table.name)} · precios al {date(table.at)}</Text>
                        <View style={s.tr}>
                            <Text style={[s.th, { flex: 2 }]}>Plan</Text>
                            {table.tiers.slice(from, from + PER_BLOCK).map(x => (
                                <View key={x.id} style={{ flex: 1 }}>
                                    {!!x.label && <Text style={[s.th, { textAlign: 'right' }]}>{t(x.label)}</Text>}
                                    <Text style={[s.th, { textAlign: 'right' }]}>{x.range}</Text>
                                </View>
                            ))}
                        </View>
                    </View>
                    {table.rows.map((r, n) => (
                        <View key={n} style={s.tr} wrap={false}>
                            <View style={{ flex: 2, paddingRight: 6 }}>
                                <Text style={s.bold}>{t(r.name)}</Text>
                                {!!r.group && <Text style={s.small}>{t(r.group)}</Text>}
                            </View>
                            {r.cells.slice(from, from + PER_BLOCK).map((c, i) => {
                                const change = tables ? cellChange(tables, r.plan_id, from + i) : null;
                                return (
                                    <View key={i} style={{ flex: 1 }}>
                                        <Text style={[{ textAlign: 'right' }, c.kind === 'none' ? s.small : {}]}>{cellText(c)}</Text>
                                        {c.kind === 'base' && <Text style={[s.small, { textAlign: 'right' }]}>base</Text>}
                                        {change !== null && Math.abs(change) >= 0.05 && (
                                            <Text style={{ textAlign: 'right', fontSize: 7.5, fontFamily: 'Helvetica-Bold', color: tone(change * 10) }}>{change > 0 ? '+' : ''}{dec(change)} %</Text>
                                        )}
                                    </View>
                                );
                            })}
                        </View>
                    ))}
                </View>
            ))}
        </View>
    );
}

function Sold({ table, period }: { table: SoldTable; period: string | null }) {
    const blocks = Array.from({ length: Math.max(1, Math.ceil(table.ranges.length / PER_BLOCK)) }, (_, b) => b * PER_BLOCK);
    return (
        <View>
            {blocks.map(from => (
                <View key={from} wrap={table.rows.length > KEEP}>
                    <View wrap={false} minPresenceAhead={40}>
                        <Text style={s.h2}>Lo que vendiste{from > 0 ? ' (continuación)' : ''}</Text>
                        <Text style={s.small}>{period ? `${t(period)} · ` : ''}planes al mes y precio promedio cobrado, con el recargo por peso</Text>
                        <View style={s.tr}>
                            <Text style={[s.th, { flex: 2 }]}>Plan</Text>
                            {table.ranges.slice(from, from + PER_BLOCK).map(r => <Text key={r} style={[s.th, { flex: 1, textAlign: 'right', paddingLeft: 4 }]}>{t(r)}</Text>)}
                        </View>
                    </View>
                    {table.rows.map((r, n) => (
                        <View key={n} style={s.tr} wrap={false}>
                            <View style={{ flex: 2, paddingRight: 6 }}>
                                <Text style={s.bold}>{t(r.name)}</Text>
                                {!r.active && <Text style={s.small}>inactivo hoy</Text>}
                            </View>
                            {r.cells.slice(from, from + PER_BLOCK).map((c, i) => (
                                <View key={i} style={{ flex: 1 }}>
                                    <Text style={[{ textAlign: 'right' }, c ? {} : s.small]}>{c ? clp(c.price) : 'Sin ventas'}</Text>
                                    {c && <Text style={[s.small, { textAlign: 'right' }]}>{dec(c.units)} {c.units === 1 ? 'vendido' : 'vendidos'}</Text>}
                                </View>
                            ))}
                        </View>
                    ))}
                </View>
            ))}
        </View>
    );
}

function BeforeAfter({ tables, config }: { tables: SimTables; config: SimConfig }) {
    const data = compareSold(tables, config);
    if (!data?.rows.length) return null;
    const num = (flex: number) => ({ flex, textAlign: 'right' as const });
    return (
        <View wrap={data.rows.length > KEEP}>
            <View wrap={false} minPresenceAhead={40}>
                <Text style={s.h2}>Antes y ahora</Text>
                <Text style={s.small}>Cada plan y peso vendido, con el plan y precio que le toca en la tabla {t(tables.next.name)}. Con las cantidades vendidas.</Text>
                <View style={s.tr}>
                    <Text style={[s.th, { flex: 2.6 }]}>Vendiste</Text><Text style={[s.th, num(0.6)]}>Al mes</Text><Text style={[s.th, num(1)]}>Cobraste</Text>
                    <Text style={[s.th, { flex: 2.6, paddingLeft: 16 }]}>Ahora sería</Text><Text style={[s.th, num(1)]}>Precio nuevo</Text><Text style={[s.th, num(1.5)]}>Diferencia</Text>
                </View>
            </View>
            {data.rows.map((r, n) => (
                <View key={n} style={s.tr} wrap={false}>
                    <View style={{ flex: 2.6 }}><Text style={s.bold}>{t(r.from)}</Text><Text style={s.small}>{t(r.fromSize)}</Text></View>
                    <Text style={num(0.6)}>{dec(r.units)}</Text>
                    <Text style={num(1)}>{clp(r.before)}</Text>
                    <View style={{ flex: 2.6, paddingLeft: 16 }}><Text style={s.bold}>{t(r.to)}</Text><Text style={s.small}>{t(r.toSize)}</Text>
                        {!!r.note && <Text style={s.small}>{r.note}</Text>}</View>
                    <Text style={[num(1), s.bold]}>{r.after === null ? '–' : clp(r.after)}</Text>
                    <Text style={[num(1.5), { color: tone((r.after ?? r.before) - r.before) }]}>{r.after === null ? '–' : diff(r.before, r.after)}</Text>
                </View>
            ))}
            <View style={[s.tr, { backgroundColor: '#f8fafc' }]} wrap={false}>
                <Text style={[s.bold, { flex: 2.6 }]}>Total ventas al mes</Text>
                <Text style={[num(0.6), s.bold]}>{dec(data.units)}</Text><Text style={[num(1), s.bold]}>{clp(data.before)}</Text>
                <Text style={{ flex: 2.6, paddingLeft: 16 }} /><Text style={[num(1), s.bold]}>{clp(data.after)}</Text>
                <Text style={[num(1.5), s.bold, { color: tone(data.after - data.before) }]}>{diff(data.before, data.after)}</Text>
            </View>
        </View>
    );
}

export default function SimulationPDF({ tenantName, logo, title, result, config, tables }: SimulationPdfProps) {
    const { base, sim } = result.totals;
    const be = result.breakeven;
    const sold = tables?.view === 'sold' ? tables.sold : null;
    const notes = [...(config.notes ?? []), ...moveNotes(config),
        `Solo el valor de los planes${config.target ? ' con su recargo por peso' : ''}: sin adicionales${config.target ? '' : ', recargos'}, traslado ni descuentos.`,
        'Es una estimación con ventas pasadas: no asegura ventas futuras.'];
    return (
        <Document title={`Simulación de precios · ${t(title)}`} author={t(tenantName)}>
            <Page size="A4" orientation="landscape" style={s.page}>
                <View style={s.head}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        {/* eslint-disable-next-line jsx-a11y/alt-text */}
                        {logo && <Image src={logo} style={{ height: 30, maxWidth: 110, objectFit: 'contain' }} />}
                        <Text style={{ fontSize: 12, fontFamily: 'Helvetica-Bold', color: NAVY }}>{t(tenantName)}</Text>
                    </View>
                    <Text style={s.small}>{date(new Date())} · Uso interno</Text>
                </View>

                <Text style={s.h1}>{t(title)}</Text>
                <Text style={s.sub}>
                    Simulación de precios · base {t(config.period ?? 'escrita a mano')}{config.target_name ? ` · con la tabla ${t(config.target_name)}` : ''}. Valores por mes.
                </Text>

                <View style={s.tiles}>
                    <Tile label="Ventas de planes" from={base.sales} to={sim.sales} />
                    {base.margin !== null && sim.margin !== null
                        ? <Tile label="Ganancia" from={base.margin} to={sim.margin} />
                        : <View style={s.tile}><Text style={s.small}>Ganancia</Text><Text style={[s.bold, { marginTop: 4, color: NAVY }]}>Falta el costo</Text>
                            <Text style={[s.small, { marginTop: 2 }]}>Hay planes sin costo registrado.</Text></View>}
                    <Tile label="Precio promedio por plan" from={base.avg_price} to={sim.avg_price} />
                    <Tile label="Planes" from={base.units} to={sim.units} money={false} />
                </View>
                {be && (
                    <Text style={s.note}>
                        <Text style={s.bold}>Punto de equilibrio: </Text>
                        con estos precios se necesitan {dec(be.units)} planes al mes para {be.metric === 'margin' ? 'ganar' : 'vender'} lo mismo que hoy. Se simularon {dec(be.simulated_units)}
                        {be.loss_pct >= 0.05 ? `: se podría perder hasta un ${dec(be.loss_pct)} % sin quedar peor.` : be.loss_pct <= -0.05 ? `: habría que vender un ${dec(-be.loss_pct)} % más.` : '.'}
                    </Text>
                )}

                <ResultTable title="Resultado por plan" head="Plan" rows={[
                    ...result.plans.map(p => ({ name: `${p.name}${p.is_new ? ' (nuevo)' : ''}`, pair: p })), { name: 'Total', pair: result.totals, total: true }]} />
                {!!result.sizes?.length && <ResultTable title="Resultado por rango de peso" head="Rango" rows={result.sizes.map(x => ({ name: x.label, pair: x }))} />}
                <ResultTable title="Resultado por tipo de mascota" head="Mascota" rows={result.species.map(x => ({ name: x.label, pair: x }))} />

                <Limits result={result} volumes={config.volumes ?? []} />

                {tables && (
                    <View>
                        {tables.late && <Text style={s.note}>La simulación se guardó sin sus tablas de precios: estas son las vigentes al {date(tables.current.at)}.</Text>}
                        {sold ? <Sold table={sold} period={config.period} /> : <Prices title="Precios actuales" table={tables.current} />}
                        <Prices title={config.target ? 'Planes nuevos' : 'Precios simulados'} table={tables.next} tables={tables} />
                        {!sold && !sameTiers(tables.current, tables.next) && <Text style={[s.small, { marginTop: 5 }]}>Los rangos de peso son distintos: no se calcula el cambio celda por celda.</Text>}
                        <Text style={[s.small, { marginTop: 5 }]}>«base» = el plan no tiene precio propio en ese rango y se cobra su precio base.</Text>
                        {sold && <BeforeAfter tables={tables} config={config} />}
                    </View>
                )}

                <View wrap={notes.length > 2 * KEEP}>
                    <Text style={s.h2} minPresenceAhead={40}>Cómo se hizo</Text>
                    {notes.map((n, i) => <Text key={i} style={{ marginTop: 4 }}>• {t(n)}</Text>)}
                </View>

                <View style={s.footer} fixed>
                    <Text>{t(tenantName)} · Simulación de precios · Uso interno</Text>
                    <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
                </View>
            </Page>
        </Document>
    );
}
