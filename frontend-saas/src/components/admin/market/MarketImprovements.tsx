"use client";

import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, FileUp, Loader2, Pencil, Trash2 } from 'lucide-react';
import { apiRequest } from '@/lib/admin/api';
import { MARKET_API, fmtBytes, type CrematoryFull, type Improvements } from '@/lib/admin/marketStudy';
import MarkdownView from './MarkdownView';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';

const TEMPLATE = `# Mejoras para {nombre}

## Lo que hace bien
-

## Lo que podría mejorar
- [ ]

## Cómo lo resuelve Vinzer
-

## Próximos pasos
1.
`;

function fmtDateTime(iso?: string | null) {
    if (!iso) return '';
    return new Date(iso).toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function MarketImprovements({ crematory }: { crematory: CrematoryFull }) {
    const qc = useQueryClient();
    const { showToast } = useToast();
    const fileRef = useRef<HTMLInputElement>(null);
    const docKey = ['admin', 'market', 'improvements', crematory.id, crematory.improvements?.url ?? null];

    const { data, isLoading } = useQuery<Improvements>({
        queryKey: docKey,
        queryFn: () => apiRequest(`${MARKET_API}/${crematory.id}/improvements`),
        enabled: Boolean(crematory.improvements),
        staleTime: Infinity,
    });
    const saved = crematory.improvements ? data?.text ?? '' : '';

    const [draft, setDraft] = useState<string | null>(null); // null = viendo
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [confirmReplace, setConfirmReplace] = useState<File | null>(null);
    const editing = draft !== null;

    const after = (res: Improvements, msg: string) => {
        qc.setQueryData<CrematoryFull>(['admin', 'market', 'detail', crematory.id], old => old && ({
            ...old, improvements: res.url ? { url: res.url, filename: res.filename ?? null, size: res.size ?? null, updated_at: res.updated_at ?? null, updated_by: res.updated_by ?? null } : null,
        }));
        if (res.url) qc.setQueryData(['admin', 'market', 'improvements', crematory.id, res.url], res);
        qc.invalidateQueries({ queryKey: ['admin', 'market', 'list'] });
        setDraft(null);
        showToast(msg, 'success');
    };

    const save = useMutation({
        mutationFn: () => apiRequest(`${MARKET_API}/${crematory.id}/improvements`, { method: 'PUT', body: { text: draft } }),
        onSuccess: (r: Improvements) => after(r, 'Documento guardado'),
        onError: (e: Error) => showToast(e.message, 'error'),
    });
    const upload = useMutation({
        mutationFn: (f: File) => {
            const fd = new FormData();
            fd.append('file', f, f.name);
            return apiRequest(`${MARKET_API}/${crematory.id}/improvements/upload`, { method: 'POST', body: fd });
        },
        onSuccess: (r: Improvements) => { setConfirmReplace(null); after(r, 'Documento subido'); },
        onError: (e: Error) => { setConfirmReplace(null); showToast(e.message, 'error'); },
    });
    const remove = useMutation({
        mutationFn: () => apiRequest(`${MARKET_API}/${crematory.id}/improvements`, { method: 'DELETE' }),
        onSuccess: (r: Improvements) => { setConfirmDelete(false); after(r, 'Documento eliminado'); },
        onError: (e: Error) => showToast(e.message, 'error'),
    });

    const pickFile = (f?: File) => {
        if (fileRef.current) fileRef.current.value = '';
        if (!f) return;
        if (!/\.(md|markdown|txt)$/i.test(f.name)) return showToast('Sube un archivo .md o .txt', 'error');
        if (f.size > 300 * 1024) return showToast('El archivo supera 300 KB', 'error');
        if (crematory.improvements) setConfirmReplace(f);
        else upload.mutate(f);
    };

    const download = () => {
        const blob = new Blob([saved], { type: 'text/markdown;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = crematory.improvements?.filename || 'mejoras.md';
        a.click();
        URL.revokeObjectURL(a.href);
    };

    const busy = save.isPending || upload.isPending || remove.isPending;
    const btn = 'px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border border-white/10 text-white/70 hover:text-white hover:bg-white/5 disabled:opacity-40';

    return (
        <div className="space-y-4">
            <input ref={fileRef} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden onChange={e => pickFile(e.target.files?.[0])} />

            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-white/45">
                    {crematory.improvements
                        ? <>Un solo documento por crematorio · {crematory.improvements.filename} · {fmtBytes(crematory.improvements.size)} · {fmtDateTime(crematory.improvements.updated_at)}{crematory.improvements.updated_by ? ` · ${crematory.improvements.updated_by}` : ''}</>
                        : 'Un solo documento por crematorio: escríbelo aquí o sube un archivo Markdown (.md).'}
                </p>
                {!editing && (
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className={btn} disabled={busy} onClick={() => setDraft(saved || TEMPLATE.replace('{nombre}', crematory.name))}>
                            <Pencil size={13} /> {crematory.improvements ? 'Editar' : 'Escribir'}
                        </button>
                        <button type="button" className={btn} disabled={busy} onClick={() => fileRef.current?.click()}>
                            {upload.isPending ? <Loader2 size={13} className="animate-spin" /> : <FileUp size={13} />} Subir .md
                        </button>
                        {crematory.improvements && (
                            <>
                                <button type="button" className={btn} disabled={!saved} onClick={download}><Download size={13} /> Descargar</button>
                                {confirmDelete ? (
                                    <span className="flex items-center gap-2 text-xs px-1">
                                        <button type="button" onClick={() => remove.mutate()} disabled={busy} className="font-bold text-red-300 hover:underline">Eliminar</button>
                                        <button type="button" onClick={() => setConfirmDelete(false)} className="text-white/50 hover:underline">Cancelar</button>
                                    </span>
                                ) : (
                                    <button type="button" aria-label="Eliminar documento" className="p-2 rounded-xl text-white/40 hover:text-red-300 hover:bg-white/5" onClick={() => setConfirmDelete(true)}>
                                        <Trash2 size={14} />
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                )}
            </div>

            {confirmReplace && (
                <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-100">
                    <span>«{confirmReplace.name}» reemplazará el documento actual. Descárgalo antes si quieres conservarlo.</span>
                    <span className="flex gap-2">
                        <button type="button" onClick={() => upload.mutate(confirmReplace)} disabled={busy} className="px-3 py-1.5 rounded-lg font-bold bg-amber-400 text-black">Reemplazar</button>
                        <button type="button" onClick={() => setConfirmReplace(null)} className="px-3 py-1.5 rounded-lg font-bold text-amber-100 hover:bg-white/10">Cancelar</button>
                    </span>
                </div>
            )}

            {editing ? (
                <div className="grid lg:grid-cols-2 gap-4">
                    <div className="space-y-2">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-white/45 flex items-center gap-1.5"><Pencil size={11} /> Markdown</p>
                        <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={22} spellCheck
                            className="w-full rounded-xl bg-black/30 border border-white/10 p-3 font-mono text-xs leading-relaxed text-white/90 focus:outline-none focus:border-primary/60 resize-y" />
                        <p className="text-[11px] text-white/35"># título · **negrita** · *cursiva* · - lista · - [ ] tarea · [texto](https://enlace) · &gt; cita</p>
                    </div>
                    <div className="space-y-2">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-white/45 flex items-center gap-1.5"><Eye size={11} /> Vista previa</p>
                        <div className="rounded-xl bg-white/[0.03] border border-white/10 p-4 min-h-[200px] max-h-[560px] overflow-y-auto">
                            {draft?.trim() ? <MarkdownView text={draft} /> : <p className="text-sm text-white/35">Vacío</p>}
                        </div>
                    </div>
                    <div className="lg:col-span-2 flex justify-end gap-2">
                        <button type="button" onClick={() => setDraft(null)} className="px-4 py-2.5 rounded-xl text-sm font-bold text-white/70 hover:bg-white/10">Cancelar</button>
                        <button type="button" disabled={busy || !draft?.trim() || draft === saved} onClick={() => save.mutate()}
                            className="px-4 py-2.5 rounded-xl text-sm font-bold bg-primary text-white hover:brightness-110 disabled:opacity-40 flex items-center gap-2">
                            {save.isPending && <Loader2 size={15} className="animate-spin" />} Guardar documento
                        </button>
                    </div>
                </div>
            ) : crematory.improvements ? (
                <div className="bg-white/5 border border-white/10 rounded-2xl p-5 sm:p-6">
                    {isLoading ? <Loader2 className="animate-spin text-primary mx-auto" /> : <MarkdownView text={saved} />}
                </div>
            ) : (
                <div className="border-2 border-dashed border-white/10 rounded-2xl py-10 text-center text-sm text-white/40"
                    onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); pickFile(e.dataTransfer.files?.[0]); }}>
                    Aún no hay documento de mejoras. Escríbelo con la plantilla o arrastra un archivo .md aquí.
                </div>
            )}
        </div>
    );
}
