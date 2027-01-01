'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '@/lib/admin/api';
import { useToast } from '@/app/(tenant)/tenant/context/ToastContext';
import {
    Table, TableBody, TableCell, TableHead, TableHeader, TableRow
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import {
    Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter
} from '@/components/ui/dialog';
import { ChevronLeft, ChevronRight, Loader2, Search, X, Edit, CalendarClock, CreditCard, ExternalLink, Route, Plus, Link2, Mail, Tags, Trash2, MessageSquareHeart } from 'lucide-react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { formatPrice } from '@/lib/memorialPlans';
import { getPublicMemorialPath } from '@/lib/memorialUrls';
import { getMemorialBaseUrl } from '@/lib/publicUrls';
import EditMemorialDialog, { type AdminMemorial, type AssignablePlan } from '@/components/admin/memorials/EditMemorialDialog';
import FamilyEmailsModal from '@/components/admin/memorials/FamilyEmailsModal';
import MemorialContractsModal from '@/components/admin/memorials/MemorialContractsModal';
import MemorialPaymentsModal from '@/components/admin/memorials/MemorialPaymentsModal';
import { MemorialInvitesModal, MemorialPlansStudio, NewMemorialModal } from '@/components/admin/memorials/VinzerMemorialModals';

const PAGE_SIZE = 15;
const NO_FILTERS = { tenant_id: '', plan: '', status: '' };
const STATUS_OPTIONS = [['active', 'Activo'], ['pending', 'Pendiente'], ['expired', 'Vencido'], ['archived', 'Archivado']];
const selectCls = 'min-w-0 rounded-xl border border-white/10 bg-[#0f121d] px-3 py-2.5 text-xs text-white outline-none focus:border-primary/50';
const rowLink = 'inline-flex h-9 w-9 items-center justify-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white';
const memorialUrl = (m: AdminMemorial) =>
    `${getMemorialBaseUrl()}${getPublicMemorialPath({ id_recuerdo: m.id_recuerdo, tenantSlug: m.tenant_slug, petName: m.pet_name, shortCode: m.short_code })}`;
const pageBtn = 'inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-white/5';

interface MemorialPage {
    items: AdminMemorial[];
    total: number;
    page: number;
    pages: number;
    companies: { id: number; name: string }[];
    plans: string[];
}

export default function AdminMemorialsPage() {
    const { showToast } = useToast();
    const [memorials, setMemorials] = useState<AdminMemorial[]>([]);
    const [plans, setPlans] = useState<AssignablePlan[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [query, setQuery] = useState('');       // lo escrito, ya sin teclear por un momento
    const [filters, setFilters] = useState(NO_FILTERS);
    const [page, setPage] = useState(1);
    const [info, setInfo] = useState<Omit<MemorialPage, 'items'>>({ total: 0, page: 1, pages: 1, companies: [], plans: [] });
    const lastRequest = useRef(0);
    const [editingMemorial, setEditingMemorial] = useState<AdminMemorial | null>(null);
    const [newOpen, setNewOpen] = useState(false);
    // Eliminar (individual o varios). Los memoriales con mensajes no se pueden eliminar.
    const [selected, setSelected] = useState<Set<number>>(new Set());
    const [toDelete, setToDelete] = useState<AdminMemorial[] | null>(null);
    const [deleting, setDeleting] = useState(false);
    const deletable = (m: AdminMemorial) => !(m.dedications_count || 0);
    const toggleSelected = (id: number) =>
        setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    const deletableIds = memorials.filter(deletable).map((m) => m.id);
    const allSelected = deletableIds.length > 0 && deletableIds.every((id) => selected.has(id));
    const confirmDelete = async () => {
        if (!toDelete?.length) return;
        setDeleting(true);
        try {
            const res = await apiRequest('/api/internal/creator/memorials/bulk-delete', {
                method: 'POST',
                body: JSON.stringify({ ids: toDelete.map((m) => m.id) }),
            });
            const ok = res?.deleted?.length || 0;
            const skipped = res?.skipped || [];
            if (ok) showToast(`${ok} memorial${ok === 1 ? '' : 'es'} eliminado${ok === 1 ? '' : 's'}`, 'success');
            if (skipped.length) {
                showToast(`No se eliminaron ${skipped.length}: ${skipped.map((s: { name: string; reason: string }) => `${s.name} (${s.reason.toLowerCase()})`).join(', ')}`, 'error');
            }
            setSelected(new Set());
            setToDelete(null);
            fetchMemorials();
        } catch (e) {
            showToast((e as { message?: string } | null)?.message || 'No se pudieron eliminar los memoriales', 'error');
        } finally {
            setDeleting(false);
        }
    };
    const [invitesOpen, setInvitesOpen] = useState(false);
    const [plansOpen, setPlansOpen] = useState(false);
    const [paymentsOpen, setPaymentsOpen] = useState(false);
    const [contractsOpen, setContractsOpen] = useState(false);
    const [emailsOpen, setEmailsOpen] = useState(false);

    const fetchMemorials = useCallback(async () => {
        const request = ++lastRequest.current;
        setLoading(true);
        try {
            const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE) });
            if (query) params.set('search', query);
            Object.entries(filters).forEach(([k, v]) => { if (v) params.set(k, v); });
            const { items, ...rest }: MemorialPage = await apiRequest(`/api/internal/creator/memorials?${params}`);
            if (request !== lastRequest.current) return;  // llegó tarde: ya se pidió otra búsqueda
            setMemorials(items);
            setInfo(rest);
            setPage(rest.page);
            setSelected(new Set());
        } catch (error) {
            if (request === lastRequest.current) showToast((error as { message?: string } | null)?.message || 'No se pudieron cargar los memoriales', 'error');
        } finally {
            if (request === lastRequest.current) setLoading(false);
        }
    }, [page, query, filters]); // eslint-disable-line react-hooks/exhaustive-deps -- showToast cambia en cada render

    useEffect(() => { fetchMemorials(); }, [fetchMemorials]);

    useEffect(() => {
        apiRequest('/api/internal/creator/memorials/plans').then(setPlans).catch(() => undefined);
    }, [plansOpen]);

    useEffect(() => {
        const timer = setTimeout(() => { setQuery(searchTerm.trim()); setPage(1); }, 400);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    const setFilter = (key: keyof typeof NO_FILTERS, value: string) => {
        setFilters((prev) => ({ ...prev, [key]: value }));
        setPage(1);
    };
    const hasFilters = Boolean(searchTerm || Object.values(filters).some(Boolean));
    const planName = (key: string) => plans.find((p) => p.name_db === key)?.name || key;

    if (plansOpen) {
        return (
            <div className="p-8 max-w-7xl mx-auto">
                <MemorialPlansStudio onBack={() => { setPlansOpen(false); fetchMemorials(); }} />
            </div>
        );
    }

    return (
        <div className="p-8 max-w-7xl mx-auto space-y-10">
            <header className="flex justify-between items-center">
                <div>
                    <h1 className="text-3xl font-black mb-1 text-white">Recuerdos Globales</h1>
                    <p className="text-white/40">Gestión centralizada de memoriales y suscripciones.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setPlansOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/10">
                    <Tags size={14} /> Planes y precios
                </button>
                <button type="button" onClick={() => setContractsOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/10">
                    <CalendarClock size={14} /> Fundadores y renovaciones
                </button>
                <button type="button" onClick={() => setEmailsOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/10">
                    <Mail size={14} /> Correos a familias
                </button>
                <button type="button" onClick={() => setPaymentsOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/10">
                    <CreditCard size={14} /> Pagos
                </button>
                <button type="button" onClick={() => setInvitesOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/10">
                    <Link2 size={14} /> Enlace para familia
                </button>
                <button type="button" onClick={() => setNewOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-black text-slate-950 hover:bg-amber-400">
                    <Plus size={14} /> Nuevo memorial
                </button>
                </div>
            </header>
            <div className="flex flex-wrap items-center gap-2" role="search">
                <div className="relative min-w-[240px] flex-1">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-white/40" size={16} />
                    <input
                        type="search" maxLength={100} aria-label="Buscar memoriales"
                        placeholder="Buscar por mascota, familia, correo, ciudad o código del enlace"
                        className="w-full rounded-xl border border-white/10 bg-white/5 py-2.5 pl-10 pr-4 text-xs text-white outline-none transition-colors placeholder:text-white/40 focus:border-primary/50"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                </div>
                <select aria-label="Empresa" className={selectCls} value={filters.tenant_id} onChange={(e) => setFilter('tenant_id', e.target.value)}>
                    <option value="">Todas las empresas</option>
                    {info.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <select aria-label="Plan" className={selectCls} value={filters.plan} onChange={(e) => setFilter('plan', e.target.value)}>
                    <option value="">Todos los planes</option>
                    {info.plans.map((k) => <option key={k} value={k}>{planName(k)}</option>)}
                </select>
                <select aria-label="Estado" className={selectCls} value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
                    <option value="">Todos los estados</option>
                    {STATUS_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                {hasFilters && (
                    <button type="button" onClick={() => { setSearchTerm(''); setFilters(NO_FILTERS); setPage(1); }}
                        className="inline-flex items-center gap-1 rounded-xl px-3 py-2.5 text-xs font-bold text-white/70 hover:bg-white/10 hover:text-white">
                        <X size={14} /> Limpiar
                    </button>
                )}
            </div>
            {newOpen && <NewMemorialModal onClose={() => setNewOpen(false)} onCreated={fetchMemorials} />}

            {selected.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/25 bg-rose-500/10 px-4 py-3">
                    <span className="text-sm font-bold text-rose-100">{selected.size} seleccionado{selected.size === 1 ? '' : 's'}</span>
                    <div className="flex items-center gap-2">
                        <button type="button" onClick={() => setSelected(new Set())}
                            className="rounded-xl px-3 py-2 text-xs font-bold text-white/60 hover:bg-white/10 hover:text-white">Quitar selección</button>
                        <button type="button" onClick={() => setToDelete(memorials.filter((m) => selected.has(m.id)))}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-black text-white hover:bg-rose-500">
                            <Trash2 size={14} /> Eliminar seleccionados
                        </button>
                    </div>
                </div>
            )}
            {emailsOpen && <FamilyEmailsModal onClose={() => setEmailsOpen(false)} />}
            {contractsOpen && <MemorialContractsModal onClose={() => setContractsOpen(false)} />}
            {paymentsOpen && <MemorialPaymentsModal onClose={() => setPaymentsOpen(false)} onChanged={fetchMemorials} />}
            {invitesOpen && <MemorialInvitesModal onClose={() => setInvitesOpen(false)} />}


            <div className="bg-white/5 border border-white/10 rounded-3xl overflow-hidden backdrop-blur-sm">
                <Table>
                    <TableHeader className="bg-white/5">
                        <TableRow className="border-white/5 hover:bg-transparent">
                            <TableHead className="w-10 h-14">
                                <input type="checkbox" aria-label="Seleccionar todos los que se pueden eliminar"
                                    title="Selecciona los memoriales sin mensajes"
                                    checked={allSelected} disabled={!deletableIds.length}
                                    onChange={() => setSelected(allSelected ? new Set() : new Set(deletableIds))}
                                    className="h-4 w-4 accent-rose-500 cursor-pointer disabled:opacity-30" />
                            </TableHead>
                            <TableHead className="text-[10px] uppercase font-bold text-white/40 h-14">Mascota</TableHead>
                            <TableHead className="text-[10px] uppercase font-bold text-white/40 h-14">Cliente</TableHead>
                            <TableHead className="text-[10px] uppercase font-bold text-white/40 h-14">Empresa</TableHead>
                            <TableHead className="text-[10px] uppercase font-bold text-white/40 h-14">Plan Actual</TableHead>
                            <TableHead className="text-[10px] uppercase font-bold text-white/40 h-14">Vence</TableHead>
                            <TableHead className="text-[10px] uppercase font-bold text-white/40 h-14">Estado</TableHead>
                            <TableHead className="text-[10px] uppercase font-bold text-white/40 h-14">Mensajes</TableHead>
                            <TableHead className="text-[10px] uppercase font-bold text-white/40 h-14 text-right">Acciones</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (
                            <TableRow className="border-white/5">
                                <TableCell colSpan={9} className="h-32 text-center">
                                    <Loader2 className="animate-spin mx-auto text-primary" size={24} />
                                </TableCell>
                            </TableRow>
                        ) : memorials.length === 0 ? (
                            <TableRow className="border-white/5">
                                <TableCell colSpan={9} className="h-32 text-center text-white/30 italic">
                                    No se encontraron recuerdos que coincidan con tu búsqueda.
                                </TableCell>
                            </TableRow>
                        ) : (
                            memorials.map((memorial) => (
                                <TableRow key={memorial.id} className="border-white/5 hover:bg-white/5 transition-colors group">
                                    <TableCell className="py-4">
                                        <input type="checkbox" aria-label={`Seleccionar ${memorial.pet_name}`}
                                            checked={selected.has(memorial.id)} disabled={!deletable(memorial)}
                                            title={deletable(memorial) ? undefined : 'Tiene mensajes: no se puede eliminar'}
                                            onChange={() => toggleSelected(memorial.id)}
                                            className="h-4 w-4 accent-rose-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-30" />
                                    </TableCell>
                                    <TableCell className="font-bold text-white text-base py-4 py-4">
                                        <div className="flex items-center gap-3">
                                            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-white/10 to-white/5 flex items-center justify-center text-white/50">
                                                <span className="text-xs font-black">{memorial.pet_name.substring(0, 2).toUpperCase()}</span>
                                            </div>
                                            {memorial.pet_name}
                                        </div>
                                    </TableCell>
                                    <TableCell className="text-white/70 py-4">
                                        {memorial.customer_name}
                                        {memorial.customer_location && <span className="block text-xs text-white/50">{memorial.customer_location}</span>}
                                        {memorial.heard_from && <span className="block text-xs text-white/50">Por: {memorial.heard_from}</span>}
                                    </TableCell>
                                    <TableCell className="py-4">
                                        <div className="flex items-center gap-2">
                                            <span className="text-[10px] font-bold text-white/40 bg-white/5 px-2 py-0.5 rounded border border-white/5 uppercase tracking-wide">
                                                {memorial.tenant_name}
                                            </span>
                                        </div>
                                    </TableCell>
                                    <TableCell className="py-4">
                                        <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wide border ${memorial.plan?.toLowerCase() === 'ultra' || memorial.plan?.toLowerCase() === 'paraiso'
                                            ? 'bg-purple-500/10 text-purple-400 border-purple-500/20 shadow-[0_0_10px_rgba(168,85,247,0.2)]'
                                            : memorial.plan?.toLowerCase() === 'pro' || memorial.plan?.toLowerCase() === 'vinculo'
                                                ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                                : memorial.plan?.toLowerCase() === 'normal' || memorial.plan?.toLowerCase() === 'huella'
                                                    ? 'bg-orange-500/10 text-orange-400 border-orange-500/20'
                                                    : 'bg-white/5 text-white/40 border-white/10'
                                            }`}>
                                            {plans.find(p => p.name_db === memorial.plan?.toLowerCase())?.name || memorial.plan || 'N/A'}
                                            <span className="ml-1.5 opacity-40 text-[8px] font-black">
                                                ({memorial.plan?.toLowerCase() || 'N/A'})
                                            </span>
                                        </span>
                                        {memorial.plan_price != null && memorial.plan_billing !== 'included' && (
                                            <span className="block mt-1 text-[10px] text-white/40" title="Precio congelado del contrato">
                                                ${formatPrice(memorial.plan_price)} {memorial.plan_currency || 'USD'} {memorial.plan_billing === 'biennial' ? '· 2 años' : memorial.plan_billing === 'one_time' ? 'pago único' : '/ año'}{memorial.is_founder && ' · fundador'}
                                            </span>
                                        )}
                                    </TableCell>
                                    <TableCell className="py-4">
                                        {memorial.valid_until ? (
                                            <div className={`text-xs font-bold ${new Date(memorial.valid_until) < new Date() ? 'text-red-400' : 'text-white/60'}`}>
                                                {format(new Date(memorial.valid_until), 'dd MMM yyyy', { locale: es }).toUpperCase()}
                                            </div>
                                        ) : (
                                            <span className="text-[10px] font-black text-white/20 uppercase tracking-widest">Sin fecha</span>
                                        )}
                                    </TableCell>
                                    <TableCell className="py-4">
                                        <span className={`inline-flex items-center px-2 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${memorial.status === 'active'
                                            ? 'text-green-400 bg-green-400/10'
                                            : memorial.status === 'expired'
                                                ? 'text-red-400 bg-red-400/10'
                                                : 'text-white/30 bg-white/5'
                                            }`}>
                                            <span className={`w-1.5 h-1.5 rounded-full mr-2 ${memorial.status === 'active' ? 'bg-green-400 animate-pulse' : memorial.status === 'expired' ? 'bg-red-400' : 'bg-white/30'}`} />
                                            {memorial.status === 'active' ? 'ACTIVE' : memorial.status === 'expired' ? 'EXPIRED' : memorial.status.toUpperCase()}
                                        </span>
                                    </TableCell>
                                    <TableCell className="py-4">
                                        {(memorial.dedications_count || 0) > 0 ? (
                                            <span className="inline-flex items-center gap-1 text-xs font-bold text-white/70" title="Con mensajes no se puede eliminar">
                                                <MessageSquareHeart size={13} className="text-rose-300" /> {memorial.dedications_count}
                                            </span>
                                        ) : (
                                            <span className="text-xs text-white/25">0</span>
                                        )}
                                    </TableCell>
                                    <TableCell className="text-right py-4">
                                        <div className="flex items-center justify-end gap-1">
                                        <a href={memorialUrl(memorial)} target="_blank" rel="noreferrer" className={rowLink}
                                            title="Ver memorial" aria-label={`Ver memorial de ${memorial.pet_name}`}><ExternalLink size={16} /></a>
                                        {memorial.tracking_url ? (
                                            <a href={memorial.tracking_url} target="_blank" rel="noreferrer" className={`${rowLink} text-sky-300`}
                                                title={`Ver seguimiento de la orden ${memorial.order_number || ''}`} aria-label={`Ver seguimiento de ${memorial.pet_name}`}><Route size={16} /></a>
                                        ) : (
                                            <span className="inline-flex h-9 w-9 items-center justify-center text-white/15" title="Sin orden: no tiene seguimiento"><Route size={16} /></span>
                                        )}
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => setEditingMemorial(memorial)}
                                            className="hover:bg-white/10 text-white/40 hover:text-white rounded-lg transition-colors"
                                        >
                                            <Edit size={16} />
                                        </Button>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            disabled={!deletable(memorial)}
                                            title={deletable(memorial) ? 'Eliminar memorial' : `Tiene ${memorial.dedications_count} mensaje(s): no se puede eliminar`}
                                            aria-label={`Eliminar memorial de ${memorial.pet_name}`}
                                            onClick={() => setToDelete([memorial])}
                                            className="hover:bg-rose-500/10 text-white/30 hover:text-rose-400 rounded-lg transition-colors disabled:opacity-20"
                                        >
                                            <Trash2 size={16} />
                                        </Button>
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))
                        )}
                    </TableBody>
                </Table>
                {info.total > 0 && (
                    <nav aria-label="Páginas" className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-5 py-4">
                        <p className="text-xs text-white/60 tabular-nums">
                            {(info.page - 1) * PAGE_SIZE + 1}–{Math.min(info.page * PAGE_SIZE, info.total)} de {info.total} memorial{info.total === 1 ? '' : 'es'}
                        </p>
                        {info.pages > 1 && (
                            <div className="flex items-center gap-3">
                                <button type="button" className={pageBtn} disabled={loading || info.page <= 1} onClick={() => setPage(info.page - 1)}>
                                    <ChevronLeft size={14} /> Anterior
                                </button>
                                <span className="text-xs font-bold text-white/70 tabular-nums">Página {info.page} de {info.pages}</span>
                                <button type="button" className={pageBtn} disabled={loading || info.page >= info.pages} onClick={() => setPage(info.page + 1)}>
                                    Siguiente <ChevronRight size={14} />
                                </button>
                            </div>
                        )}
                    </nav>
                )}
            </div>


            <Dialog open={!!toDelete} onOpenChange={(o) => { if (!o && !deleting) setToDelete(null); }}>
                <DialogContent className="bg-[#0f121d] border-white/10 text-white sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-lg font-bold">
                            {toDelete?.length === 1 ? `¿Eliminar el memorial de ${toDelete[0].pet_name}?` : `¿Eliminar ${toDelete?.length || 0} memoriales?`}
                        </DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 text-sm text-white/70">
                        <p>Se borran el memorial, su enlace, su línea de tiempo, video/voz y sus fotos que ya nadie use. <b className="text-white">No se puede deshacer.</b></p>
                        <p className="text-xs text-white/50">La mascota, sus órdenes y sus fotos de la ficha no se tocan. Los memoriales con mensajes no se eliminan.</p>
                        {toDelete && toDelete.length > 1 && (
                            <ul className="max-h-40 overflow-y-auto rounded-xl border border-white/10 bg-white/5 p-2 text-xs">
                                {toDelete.map((m) => <li key={m.id} className="py-0.5">{m.pet_name} · <span className="text-white/40">{m.tenant_name}</span></li>)}
                            </ul>
                        )}
                    </div>
                    <DialogFooter className="gap-2">
                        <Button variant="ghost" onClick={() => setToDelete(null)} disabled={deleting} className="text-white/60 hover:bg-white/10">Cancelar</Button>
                        <Button onClick={confirmDelete} disabled={deleting} className="bg-rose-600 hover:bg-rose-500 text-white font-bold">
                            {deleting ? <Loader2 size={15} className="animate-spin mr-1.5" /> : <Trash2 size={15} className="mr-1.5" />} Eliminar
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {editingMemorial && (
                <EditMemorialDialog key={editingMemorial.id} memorial={editingMemorial} plans={plans} showToast={showToast}
                    onClose={() => setEditingMemorial(null)} onSaved={fetchMemorials} />
            )}
        </div>
    );
}
