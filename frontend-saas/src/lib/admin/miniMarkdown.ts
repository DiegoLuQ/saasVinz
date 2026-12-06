/**
 * Markdown mínimo (títulos, listas, citas, código, separadores, negrita, cursiva, `código`, enlaces)
 * para el documento de mejoras del Estudio de mercado. Se usa igual en pantalla y en el PDF
 * (react-pdf), por eso devuelve bloques en vez de HTML. Nunca interpreta HTML.
 */

export interface Span { text: string; bold?: boolean; italic?: boolean; code?: boolean; href?: string }

export type MdBlock =
    | { type: 'heading'; level: 1 | 2 | 3; spans: Span[] }
    | { type: 'paragraph'; spans: Span[] }
    | { type: 'list'; ordered: boolean; items: { spans: Span[]; checked?: boolean }[] }
    | { type: 'quote'; spans: Span[] }
    | { type: 'code'; text: string }
    | { type: 'hr' };

const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

export function parseInline(text: string): Span[] {
    const out: Span[] = [];
    let last = 0;
    for (const m of text.matchAll(INLINE)) {
        const t = m[0];
        if (m.index! > last) out.push({ text: text.slice(last, m.index) });
        if (t.startsWith('**') || t.startsWith('__')) out.push({ text: t.slice(2, -2), bold: true });
        else if (t.startsWith('`')) out.push({ text: t.slice(1, -1), code: true });
        else if (t.startsWith('[')) {
            const mm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t)!;
            const href = /^https?:\/\//i.test(mm[2]) ? mm[2] : undefined; // solo http(s)
            out.push({ text: mm[1], href });
        } else out.push({ text: t.slice(1, -1), italic: true });
        last = m.index! + t.length;
    }
    if (last < text.length) out.push({ text: text.slice(last) });
    return out;
}

export function parseMarkdown(src: string): MdBlock[] {
    const lines = (src || '').replace(/\r\n?/g, '\n').split('\n');
    const blocks: MdBlock[] = [];
    let para: string[] = [];
    const flush = () => {
        if (para.length) blocks.push({ type: 'paragraph', spans: parseInline(para.join(' ')) });
        para = [];
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const t = line.trim();
        if (!t) { flush(); continue; }

        if (t.startsWith('```')) {
            flush();
            const code: string[] = [];
            while (++i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i]);
            blocks.push({ type: 'code', text: code.join('\n') });
            continue;
        }
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flush(); blocks.push({ type: 'hr' }); continue; }
        const h = /^(#{1,6})\s+(.*)$/.exec(t);
        if (h) {
            flush();
            blocks.push({ type: 'heading', level: Math.min(h[1].length, 3) as 1 | 2 | 3, spans: parseInline(h[2].replace(/\s+#+$/, '')) });
            continue;
        }
        if (t.startsWith('>')) {
            flush();
            const q: string[] = [];
            while (i < lines.length && lines[i].trim().startsWith('>')) { q.push(lines[i].trim().replace(/^>\s?/, '')); i++; }
            i--;
            blocks.push({ type: 'quote', spans: parseInline(q.join(' ')) });
            continue;
        }
        const li = /^([-*+]|\d+[.)])\s+(.*)$/.exec(t);
        if (li) {
            flush();
            const ordered = /\d/.test(li[1]);
            const items: { spans: Span[]; checked?: boolean }[] = [];
            while (i < lines.length) {
                const m = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
                if (m && /\d/.test(m[1]) === ordered) {
                    const task = /^\[( |x|X)\]\s+(.*)$/.exec(m[2]);
                    items.push(task ? { spans: parseInline(task[2]), checked: task[1] !== ' ' } : { spans: parseInline(m[2]) });
                } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
                    items[items.length - 1].spans.push({ text: ' ' }, ...parseInline(lines[i].trim()));
                } else break;
                i++;
            }
            i--;
            blocks.push({ type: 'list', ordered, items });
            continue;
        }
        para.push(t);
    }
    flush();
    return blocks;
}
