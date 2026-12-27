import React from 'react';
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import { clp, dec, pctChange, signedClp, type Pair, type PriceTable, type SimConfig, type SimResult, type SimTables } from '@/lib/tenant/priceSimulator';
import { cellChange, cellText, sameTiers } from '@/lib/tenant/simulatorTables';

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

export default function SimulationPDF({ tenantName, logo, title, result, config, tables }: SimulationPdfProps) {
    const { base, sim } = result.totals;
    const be = result.breakeven;
    const notes = [...(config.notes ?? []),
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

                {tables && (
                    <View>
                        {tables.late && <Text style={s.note}>La simulación se guardó sin sus tablas de precios: estas son las vigentes al {date(tables.current.at)}.</Text>}
                        <Prices title="Precios actuales" table={tables.current} />
                        <Prices title="Precios simulados" table={tables.next} tables={tables} />
                        {!sameTiers(tables.current, tables.next) && <Text style={[s.small, { marginTop: 5 }]}>Los rangos de peso son distintos: no se calcula el cambio celda por celda.</Text>}
                        <Text style={[s.small, { marginTop: 5 }]}>«base» = el plan no tiene precio propio en ese rango y se cobra su precio base.</Text>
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
