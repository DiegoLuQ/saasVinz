"use client";

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, Trash2, RotateCcw, Camera } from 'lucide-react';

interface CancellationModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** Recibe el motivo escrito ('' si no se indicó) */
    onConfirm: (reason: string) => void;
    title?: string;
    /** Número que se muestra, ej. «OC 1018» */
    orderCode?: string;
}

const CancellationModal: React.FC<CancellationModalProps> = ({
    isOpen,
    onClose,
    onConfirm,
    title = "Confirmar Cancelación",
    orderCode
}) => {
    const [reason, setReason] = useState('');
    const close = () => { setReason(''); onClose(); };
    return (
        <AnimatePresence>
            {isOpen && (
                <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={close}>
                    <motion.div
                        initial={{ scale: 0.9, opacity: 0, y: 20 }}
                        animate={{ scale: 1, opacity: 1, y: 0 }}
                        exit={{ scale: 0.9, opacity: 0, y: 20 }}
                        onClick={(e) => e.stopPropagation()}
                        className="bg-white dark:bg-[#0f1115] w-full max-w-md max-h-[94vh] overflow-y-auto rounded-[2rem] border border-white/10 shadow-2xl"
                    >
                        {/* Header with Warning Icon */}
                        <div className="bg-red-500/10 p-4 flex flex-col items-center text-center border-b border-white/5">
                            <div className="w-12 h-12 rounded-full bg-red-500/20 flex items-center justify-center mb-3 ring-8 ring-red-500/5">
                                <AlertTriangle className="text-red-500" size={24} />
                            </div>
                            <h2 className="text-xl font-bold text-white">{title}</h2>
                            {orderCode && <span className="text-xs font-mono text-red-600 dark:text-red-400 mt-1 uppercase tracking-widest">Orden {orderCode}</span>}
                        </div>

                        {/* Content */}
                        <div className="p-6 space-y-4">
                            <p className="text-sm text-slate-600 dark:text-gray-400 text-center leading-relaxed">
                                ¿Estás seguro de que deseas cancelar este pedido? Esta acción es irreversible y realizará los siguientes cambios:
                            </p>

                            <div className="space-y-3">
                                <div className="flex items-start gap-3 bg-white/5 p-3 rounded-2xl border border-white/5 group hover:border-red-500/30 transition-colors">
                                    <div className="mt-1 p-1.5 bg-red-500/10 rounded-lg text-red-500">
                                        <RotateCcw size={14} />
                                    </div>
                                    <div>
                                        <p className="text-xs font-bold text-white uppercase tracking-wider">Restaurar Bodega</p>
                                        <p className="text-[11px] text-muted-foreground mt-0.5">Los productos se devolverán automáticamente al stock.</p>
                                    </div>
                                </div>

                                <div className="flex items-start gap-3 bg-white/5 p-3 rounded-2xl border border-white/5 group hover:border-red-500/30 transition-colors">
                                    <div className="mt-1 p-1.5 bg-red-500/10 rounded-lg text-red-500">
                                        <Trash2 size={14} />
                                    </div>
                                    <div>
                                        <p className="text-xs font-bold text-white uppercase tracking-wider">Eliminar Servicios</p>
                                        <p className="text-[11px] text-muted-foreground mt-0.5">Todos los servicios y planes serán quitados del pedido y el total quedará en $0.</p>
                                    </div>
                                </div>

                                <div className="flex items-start gap-3 bg-white/5 p-3 rounded-2xl border border-white/5 group hover:border-red-500/30 transition-colors">
                                    <div className="mt-1 p-1.5 bg-emerald-500/10 rounded-lg text-emerald-500">
                                        <Camera size={14} />
                                    </div>
                                    <div>
                                        <p className="text-xs font-bold text-white uppercase tracking-wider">Conservar Fotos</p>
                                        <p className="text-[11px] text-muted-foreground mt-0.5">Las fotos de la mascota y de la orden no se borran.</p>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <label htmlFor="cancel-reason" className="text-xs font-bold text-white">Motivo de la cancelación (opcional)</label>
                                <textarea
                                    id="cancel-reason"
                                    value={reason}
                                    onChange={(e) => setReason(e.target.value)}
                                    maxLength={300}
                                    rows={2}
                                    placeholder="Ej.: la familia eligió otro servicio"
                                    className="w-full rounded-2xl bg-white/5 border border-white/10 px-4 py-3 text-sm text-white placeholder:text-muted-foreground/60 outline-none focus:border-red-500/40 resize-none"
                                />
                            </div>
                        </div>

                        {/* Footer Buttons */}
                        <div className="p-4 bg-white/5 flex gap-3">
                            <button
                                onClick={close}
                                className="flex-1 px-6 py-3 rounded-2xl bg-white/5 border border-white/10 text-white font-bold text-sm hover:bg-white/10 transition-all active:scale-95"
                            >
                                Mantener pedido
                            </button>
                            <button
                                onClick={() => {
                                    onConfirm(reason.trim());
                                    close();
                                }}
                                className="flex-1 px-6 py-3 rounded-2xl bg-red-600 text-white font-bold text-sm hover:bg-red-700 shadow-lg shadow-red-900/20 transition-all active:scale-95 flex items-center justify-center gap-2"
                            >
                                <AlertTriangle size={16} />
                                Confirmar Cancelación
                            </button>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    );
};

export default CancellationModal;
