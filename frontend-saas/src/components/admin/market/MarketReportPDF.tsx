import React from 'react';
import { Document, Image, Link, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import {
    ACTIVITY_META, KIND_LABELS, STATUS_META, daysText, fmtDate, linkFor,
    type CrematoryFull, type MarketMeta,
} from '@/lib/admin/marketStudy';
import { parseMarkdown, type Span } from '@/lib/admin/miniMarkdown';

const NAVY = '#0f2a4a';
const INK = '#1e293b';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const CYAN = '#0284c7';
const STATE_HEX: Record<string, string> = { active: '#059669', slow: '#d97706', inactive: '#dc2626', unknown: '#94a3b8' };
const TONE_HEX: Record<string, string> = { good: '#059669', mid: '#d97706', bad: '#64748b' };

const s = StyleSheet.create({
    page: { paddingTop: 34, paddingBottom: 50, paddingHorizontal: 36, fontSize: 9.5, fontFamily: 'Helvetica', color: INK },
    band: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: NAVY, marginHorizontal: -36, marginTop: -34, paddingHorizontal: 36, paddingVertical: 14 },
    bandText: { color: '#cbd5e1', fontSize: 8.5 },
    title: { fontSize: 20, lineHeight: 1.2, fontFamily: 'Helvetica-Bold', color: NAVY, marginTop: 18 },
    sub: { color: MUTED, marginTop: 4, lineHeight: 1.3 },
    chip: { fontSize: 8, fontFamily: 'Helvetica-Bold', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: '#e0f2fe', color: CYAN, alignSelf: 'flex-start' },
    h2: { fontSize: 12.5, fontFamily: 'Helvetica-Bold', color: NAVY, marginTop: 18, marginBottom: 7, paddingBottom: 3, borderBottomWidth: 1, borderBottomColor: LINE },
    row: { flexDirection: 'row' },
    box: { borderWidth: 1, borderColor: LINE, borderRadius: 6, padding: 10 },
    label: { fontSize: 7.5, color: MUTED, textTransform: 'uppercase', fontFamily: 'Helvetica-Bold', letterSpacing: 0.5 },
    kv: { flexDirection: 'row', paddingVertical: 2.5, borderBottomWidth: 0.5, borderBottomColor: LINE },
    k: { width: 120, color: MUTED },
    v: { flex: 1 },
    bar: { height: 5, backgroundColor: LINE, borderRadius: 3, marginTop: 2 },
    th: { fontSize: 7.5, color: MUTED, fontFamily: 'Helvetica-Bold', textTransform: 'uppercase' },
    td: { paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: LINE },
    logEntry: { marginBottom: 7, paddingLeft: 8, borderLeftWidth: 2, borderLeftColor: LINE },
    footer: { position: 'absolute', bottom: 22, left: 36, right: 36, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7.5, color: MUTED },
    mdP: { marginBottom: 5, lineHeight: 1.4 },
    code: { fontFamily: 'Courier', fontSize: 8.5, backgroundColor: '#f1f5f9' },
});

export interface ReportImage { src: string; caption: string; meta: string }
export interface ReportOptions { log: boolean; images: boolean; improvements: boolean }

function yesNo(v: boolean | null) { return v === true ? 'Sí' : v === false ? 'No' : 'Sin dato'; }

function MdSpans({ spans }: { spans: Span[] }) {
    return (
        <>
            {spans.map((sp, i) => {
                const style = { fontFamily: sp.code ? 'Courier' : sp.bold && sp.italic ? 'Helvetica-BoldOblique' : sp.bold ? 'Helvetica-Bold' : sp.italic ? 'Helvetica-Oblique' : 'Helvetica' };
                return sp.href
                    ? <Link key={i} src={sp.href} style={{ ...style, color: CYAN }}>{sp.text}</Link>
                    : <Text key={i} style={style}>{sp.text}</Text>;
            })}
        </>
    );
}

function Markdown({ text }: { text: string }) {
    return (
        <View>
            {parseMarkdown(text).map((b, i) => {
                switch (b.type) {
                    case 'heading':
                        return <Text key={i} style={{ fontSize: b.level === 1 ? 13 : b.level === 2 ? 11.5 : 10.5, fontFamily: 'Helvetica-Bold', color: NAVY, marginTop: 6, marginBottom: 4 }}><MdSpans spans={b.spans} /></Text>;
                    case 'paragraph':
                        return <Text key={i} style={s.mdP}><MdSpans spans={b.spans} /></Text>;
                    case 'quote':
                        return <Text key={i} style={{ ...s.mdP, paddingLeft: 8, borderLeftWidth: 2, borderLeftColor: CYAN, color: MUTED }}><MdSpans spans={b.spans} /></Text>;
                    case 'code':
                        return <Text key={i} style={{ ...s.code, padding: 6, marginBottom: 5 }}>{b.text}</Text>;
                    case 'hr':
                        return <View key={i} style={{ borderBottomWidth: 0.5, borderBottomColor: LINE, marginVertical: 6 }} />;
                    case 'list':
                        return (
                            <View key={i} style={{ marginBottom: 5 }}>
                                {b.items.map((it, j) => (
                                    <View key={j} style={{ flexDirection: 'row', marginBottom: 2 }} wrap={false}>
                                        <Text style={{ width: 16, color: it.checked ? '#059669' : CYAN, fontFamily: 'Helvetica-Bold' }}>
                                            {it.checked === true ? '[x]' : it.checked === false ? '[ ]' : b.ordered ? `${j + 1}.` : '•'}
                                        </Text>
                                        <Text style={{ flex: 1, color: it.checked ? MUTED : INK }}><MdSpans spans={it.spans} /></Text>
                                    </View>
                                ))}
                            </View>
                        );
                }
            })}
        </View>
    );
}

export default function MarketReportPDF({ c, meta, logo, images, improvements, options }: {
    c: CrematoryFull; meta?: MarketMeta; logo: string | null; images: ReportImage[]; improvements: string;
    options: ReportOptions;
}) {
    const today = new Date().toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' });
    const label = (list: { key: string; label: string }[] | undefined, k: string | null) => list?.find(x => x.key === k)?.label ?? '';
    const pdfText = (t: string) => t.replace(/\s*★/g, ' / 5'); // Helvetica no tiene la estrella
    const links = [
        ['Sitio web', linkFor('web', c.website)], ['Instagram', linkFor('instagram', c.instagram)],
        ['Facebook', linkFor('facebook', c.facebook)], ['TikTok', linkFor('tiktok', c.tiktok)], ['Google Maps', c.google_maps_url],
    ].filter(([, h]) => h) as [string, string][];
    const contact = [['Dirección', c.address], ['Teléfono', c.phone], ['WhatsApp', c.whatsapp], ['Correo', c.email]].filter(([, v]) => v) as [string, string][];

    return (
        <Document title={`Estudio de mercado · ${c.name}`} author="Vinzer">
            <Page size="A4" style={s.page}>
                <View style={s.band} fixed>
                    {/* eslint-disable-next-line jsx-a11y/alt-text */}
                    {logo ? <Image src={logo} style={{ height: 22 }} /> : <Text style={{ color: '#fff', fontFamily: 'Helvetica-Bold', fontSize: 14 }}>VINZER</Text>}
                    <Text style={s.bandText}>Estudio de mercado · uso interno</Text>
                </View>

                <Text style={s.title}>{c.name}</Text>
                <Text style={s.sub}>
                    {[c.commune, c.region].filter(Boolean).join(', ') || 'Sin ubicación'}
                    {c.founded_year ? ` · Desde ${c.founded_year}` : ''}{c.responsible ? ` · Responsable: ${c.responsible}` : ''}
                </Text>
                <View style={[s.row, { marginTop: 6, gap: 6 }]}>
                    <Text style={s.chip}>{STATUS_META[c.status].label}</Text>
                    <Text style={[s.chip, { backgroundColor: '#f1f5f9', color: MUTED }]}>Informe del {today}</Text>
                </View>

                {/* Potencial + Google */}
                <View style={[s.row, { marginTop: 16, gap: 10 }]}>
                    <View style={[s.box, { flex: 2 }]}>
                        <View style={[s.row, { alignItems: 'center', gap: 10, marginBottom: 8 }]}>
                            <Text style={{ fontSize: 28, lineHeight: 1.1, fontFamily: 'Helvetica-Bold', color: TONE_HEX[c.score.tone] }}>{c.score.score}</Text>
                            <View>
                                <Text style={{ fontSize: 12, lineHeight: 1.2, fontFamily: 'Helvetica-Bold', color: NAVY }}>{c.score.label}</Text>
                                <Text style={{ color: MUTED, fontSize: 8 }}>Puntaje 0–100: volumen, lo que le falta y cuánto cuida su imagen</Text>
                            </View>
                        </View>
                        {c.score.breakdown.map(b => (
                            <View key={b.key} style={{ marginBottom: 4 }}>
                                <View style={[s.row, { justifyContent: 'space-between' }]}>
                                    <Text style={{ fontSize: 8.5 }}>{b.label}</Text>
                                    <Text style={{ fontSize: 8.5, fontFamily: 'Helvetica-Bold', color: b.points < 0 ? '#dc2626' : INK }}>{b.points}{b.max ? ` / ${b.max}` : ''}</Text>
                                </View>
                                {b.max > 0 && <View style={s.bar}><View style={{ height: 5, borderRadius: 3, backgroundColor: CYAN, width: `${Math.max(0, Math.round((b.points / b.max) * 100))}%` }} /></View>}
                            </View>
                        ))}
                        {c.score.unknown.length > 0 && <Text style={{ fontSize: 7.5, color: '#b45309', marginTop: 3 }}>Sin dato (no suma): {c.score.unknown.join(', ')}</Text>}
                    </View>
                    <View style={[s.box, { flex: 1 }]}>
                        <Text style={s.label}>Google</Text>
                        {c.google_rating !== null || c.google_reviews !== null ? (
                            <>
                                <Text style={{ fontSize: 22, lineHeight: 1.15, fontFamily: 'Helvetica-Bold', color: NAVY, marginTop: 4 }}>{c.google_rating?.toFixed(1).replace('.', ',') ?? '—'}<Text style={{ fontSize: 10, color: MUTED }}> / 5</Text></Text>
                                <Text>{c.google_reviews ?? '—'} reseñas</Text>
                                <Text style={{ color: MUTED, fontSize: 8, marginTop: 2 }}>Medido el {fmtDate(c.google_measured_on)}</Text>
                            </>
                        ) : <Text style={{ color: MUTED, marginTop: 4 }}>Sin medir</Text>}
                        {c.next_action && (
                            <View style={{ marginTop: 10 }}>
                                <Text style={s.label}>Próxima acción</Text>
                                <Text style={{ marginTop: 2 }}>{c.next_action}</Text>
                                {c.next_action_on && <Text style={{ color: MUTED, fontSize: 8 }}>{fmtDate(c.next_action_on)}</Text>}
                            </View>
                        )}
                    </View>
                </View>

                {/* Actividad */}
                <Text style={s.h2}>Actividad en redes y sitio web</Text>
                <View style={[s.row, s.td]}>
                    <Text style={[s.th, { width: 80 }]}>Canal</Text>
                    <Text style={[s.th, { width: 70 }]}>Estado</Text>
                    <Text style={[s.th, { flex: 1 }]}>Última publicación</Text>
                    <Text style={[s.th, { width: 70 }]}>Entre posts</Text>
                    <Text style={[s.th, { width: 60, textAlign: 'right' }]}>Revisiones</Text>
                </View>
                {c.activity.map(a => (
                    <View key={a.channel} style={[s.row, s.td]} wrap={false}>
                        <Text style={{ width: 80, fontFamily: 'Helvetica-Bold' }}>{a.label}</Text>
                        <Text style={{ width: 70, color: STATE_HEX[a.state], fontFamily: 'Helvetica-Bold' }}>{ACTIVITY_META[a.state].label}</Text>
                        <Text style={{ flex: 1 }}>
                            {a.last_activity_on ? `${fmtDate(a.last_activity_on)} (${daysText(a.days_since)})` : '—'}
                            {a.unchanged_since ? ` · sin cambios desde ${fmtDate(a.unchanged_since)}` : ''}
                        </Text>
                        <Text style={{ width: 70 }}>{a.gap_days != null ? `${a.gap_days} días` : '—'}</Text>
                        <Text style={{ width: 60, textAlign: 'right' }}>{a.checks ?? 0}</Text>
                    </View>
                ))}

                {/* Ficha */}
                <View style={[s.row, { gap: 14 }]}>
                    <View style={{ flex: 1 }}>
                        <Text style={s.h2}>Madurez digital</Text>
                        {([['Formulario en línea', c.has_online_form], ['Seguimiento para familias', c.has_tracking],
                            ['Certificado', c.has_certificate], ['Catálogo con precios', c.has_price_catalog]] as const).map(([k, v]) => (
                            <View key={k} style={s.kv}><Text style={s.k}>{k}</Text><Text style={[s.v, { fontFamily: 'Helvetica-Bold', color: v === false ? '#dc2626' : v ? '#059669' : MUTED }]}>{yesNo(v)}</Text></View>
                        ))}
                        {c.other_system && <View style={s.kv}><Text style={s.k}>Usa otro sistema</Text><Text style={s.v}>{c.other_system}</Text></View>}
                        {c.estimated_monthly != null && <View style={s.kv}><Text style={s.k}>Cremaciones al mes (est.)</Text><Text style={s.v}>{c.estimated_monthly}</Text></View>}
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={s.h2}>Contacto y presencia</Text>
                        {contact.map(([k, v]) => <View key={k} style={s.kv}><Text style={s.k}>{k}</Text><Text style={s.v}>{v}</Text></View>)}
                        {links.map(([k, h]) => <View key={k} style={s.kv}><Text style={s.k}>{k}</Text><Link src={h} style={[s.v, { color: CYAN }]}>{h.replace(/^https?:\/\//, '')}</Link></View>)}
                        {!contact.length && !links.length && <Text style={{ color: MUTED }}>Sin datos de contacto.</Text>}
                    </View>
                </View>

                {c.notes && (
                    <>
                        <Text style={s.h2}>Notas de la ficha</Text>
                        <Text style={{ lineHeight: 1.4 }}>{c.notes}</Text>
                    </>
                )}

                {options.improvements && improvements.trim() && (
                    <View>
                        <Text style={s.h2} minPresenceAhead={60}>Documento de mejoras</Text>
                        <Markdown text={improvements} />
                    </View>
                )}

                {options.images && images.length > 0 && (
                    <View>
                        <Text style={s.h2} minPresenceAhead={180}>Imágenes de referencia ({images.length})</Text>
                        <View style={[s.row, { flexWrap: 'wrap', gap: 10 }]}>
                            {images.map((im, i) => (
                                <View key={i} style={{ width: '48%', marginBottom: 6 }} wrap={false}>
                                    {/* eslint-disable-next-line jsx-a11y/alt-text */}
                                    <Image src={im.src} style={{ width: '100%', height: 170, objectFit: 'cover', borderRadius: 4 }} />
                                    <Text style={{ fontFamily: 'Helvetica-Bold', fontSize: 8.5, marginTop: 3 }}>{im.caption}</Text>
                                    <Text style={{ color: MUTED, fontSize: 7.5 }}>{im.meta}</Text>
                                </View>
                            ))}
                        </View>
                        <Text style={{ color: MUTED, fontSize: 7.5, marginTop: 4 }}>
                            Fotos de terceros (familias y el crematorio) tomadas de reseñas y redes. Solo para análisis interno.
                        </Text>
                    </View>
                )}

                {options.log && c.observations.length > 0 && (
                    <View>
                        <Text style={s.h2} minPresenceAhead={60}>Bitácora ({c.observations.length})</Text>
                        {c.observations.map(o => (
                            <View key={o.id} style={s.logEntry} wrap={false}>
                                <Text style={{ fontFamily: 'Helvetica-Bold', fontSize: 8.5 }}>
                                    {KIND_LABELS[o.kind]}{o.channel && o.kind !== 'reviews' ? ` · ${label(meta?.activity_channels, o.channel) || label(meta?.contact_channels, o.channel) || o.channel}` : ''}
                                    <Text style={{ fontFamily: 'Helvetica', color: MUTED }}> · {fmtDate(o.observed_on)}{o.author_name ? ` · ${o.author_name}` : ''}</Text>
                                </Text>
                                {o.summary && <Text style={{ lineHeight: 1.35 }}>{pdfText(o.summary)}</Text>}
                                {o.text && <Text style={{ lineHeight: 1.35, color: o.summary ? MUTED : INK }}>{o.text}</Text>}
                            </View>
                        ))}
                    </View>
                )}

                <View style={s.footer} fixed>
                    <Text>Vinzer · Estudio de mercado · Uso interno · {c.name}</Text>
                    <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
                </View>
            </Page>
        </Document>
    );
}
