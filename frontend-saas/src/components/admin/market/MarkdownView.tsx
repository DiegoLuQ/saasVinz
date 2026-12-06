"use client";

import React, { useMemo } from 'react';
import { parseMarkdown, type Span } from '@/lib/admin/miniMarkdown';

function Inline({ spans }: { spans: Span[] }) {
    return (
        <>
            {spans.map((s, i) => {
                let el: React.ReactNode = s.text;
                if (s.code) el = <code className="px-1 py-0.5 rounded bg-white/10 text-[0.9em] text-sky-200">{el}</code>;
                if (s.bold) el = <strong className="font-bold text-white">{el}</strong>;
                if (s.italic) el = <em>{el}</em>;
                if (s.href) el = <a href={s.href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">{el}</a>;
                return <React.Fragment key={i}>{el}</React.Fragment>;
            })}
        </>
    );
}

/** Vista del documento de mejoras (ver lib/admin/miniMarkdown.ts). */
export default function MarkdownView({ text }: { text: string }) {
    const blocks = useMemo(() => parseMarkdown(text), [text]);
    return (
        <div className="space-y-3 text-sm leading-relaxed text-white/80">
            {blocks.map((b, i) => {
                switch (b.type) {
                    case 'heading': {
                        const cls = b.level === 1 ? 'text-xl font-bold text-white pt-2' : b.level === 2 ? 'text-lg font-bold text-white pt-1' : 'text-base font-bold text-white';
                        return <p key={i} role="heading" aria-level={b.level + 1} className={cls}><Inline spans={b.spans} /></p>;
                    }
                    case 'paragraph': return <p key={i}><Inline spans={b.spans} /></p>;
                    case 'quote': return <blockquote key={i} className="border-l-2 border-primary/60 pl-3 text-white/65 italic"><Inline spans={b.spans} /></blockquote>;
                    case 'code': return <pre key={i} className="p-3 rounded-lg bg-black/40 border border-white/10 text-xs overflow-x-auto"><code>{b.text}</code></pre>;
                    case 'hr': return <hr key={i} className="border-white/10" />;
                    case 'list': {
                        const Tag = b.ordered ? 'ol' : 'ul';
                        return (
                            <Tag key={i} className={`${b.ordered ? 'list-decimal' : 'list-disc'} pl-5 space-y-1 marker:text-white/40`}>
                                {b.items.map((it, j) => (
                                    <li key={j} className={it.checked !== undefined ? 'list-none -ml-5 flex gap-2' : ''}>
                                        {it.checked !== undefined && (
                                            <span aria-label={it.checked ? 'Hecho' : 'Pendiente'}
                                                className={`mt-1 w-3.5 h-3.5 shrink-0 rounded border flex items-center justify-center text-[9px] ${it.checked ? 'bg-emerald-500/30 border-emerald-400 text-emerald-200' : 'border-white/30'}`}>
                                                {it.checked ? '✓' : ''}
                                            </span>
                                        )}
                                        <span className={it.checked ? 'line-through text-white/45' : ''}><Inline spans={it.spans} /></span>
                                    </li>
                                ))}
                            </Tag>
                        );
                    }
                }
            })}
        </div>
    );
}
