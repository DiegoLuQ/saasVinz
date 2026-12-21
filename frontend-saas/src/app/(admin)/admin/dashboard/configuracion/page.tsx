"use client";

import React, { Suspense, useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { apiRequest, getImageUrl } from '@/lib/admin/api';
import { useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Save, Plus, Trash2, Layout, Building2, Globe, MapPin, Upload, ImageIcon } from 'lucide-react';
import ImageCropper from '@/components/tenant/ImageCropper';
import BackupSettings from './BackupSettings';
import AiProvidersSettings from './AiProvidersSettings';
import PaymentSettings from './PaymentSettings';
import DashboardBannerSettings from './DashboardBannerSettings';
import TourContentSettings from './TourContentSettings';
import FormTemplatesSettings from './FormTemplatesSettings';
import FormBackgroundsSettings from './FormBackgroundsSettings';
import ProcessGuideSettings from './ProcessGuideSettings';
import CatalogThemesSettings from './CatalogThemesSettings';
import TrackingTemplateSettings from './TrackingTemplateSettings';
import ModuleTelemetrySettings from './ModuleTelemetrySettings';
import WhatsappEvoSettings from './WhatsappEvoSettings';
import TestEmailButton from './TestEmailButton';
import ShareImageSettings from './ShareImageSettings';
import { DEFAULT_CONFIG_TAB, configSectionOf, isConfigTab } from '@/lib/admin/configSections';
import HeroAssetSelector from '@/components/admin/landing/HeroAssetSelector';
import MediaSelector from '@/components/admin/media/MediaSelector';

/** Abre la pestaña de ?tab= (accesos directos del menú: WhatsApp automático, Plataformas IA…). */
function TabFromUrl({ onTab }: { onTab: (tab: string) => void }) {
    const tab = useSearchParams().get('tab');
    // Una pestaña que ya no existe (p. ej. la antigua ?tab=plans) abre la de por defecto
    useEffect(() => { if (tab) onTab(isConfigTab(tab) ? tab : DEFAULT_CONFIG_TAB); }, [tab, onTab]);
    return null;
}

export default function LandingConfigPage() {
    const router = useRouter();
    const queryClient = useQueryClient();
    const [config, setConfig] = useState<any>({
        // Solo lo editable de vinzer.cl (backend services/landing_config.py): los textos viven en el código.
        seo: {},
        hero: {},
        carousel: { enabled: false, images: [], transition: 'fade', borderRadius: '1.5rem', ctaText: 'Solicitar Demo por WhatsApp', ctaUrl: 'https://wa.me/56998239540' },
        whatsapp: { show: false, phone: '56998239540', message: 'Hola, me gustaría más información.', color: '#25D366' }
    });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [saasConfig, setSaasConfig] = useState<any>(null);
    // Pestaña abierta (?tab=); define la sección que se muestra (lib/admin/configSections.ts)
    const [activeTab, setActiveTab] = useState(DEFAULT_CONFIG_TAB);
    const section = configSectionOf(activeTab);
    // El botón superior guarda la landing (sección web) o los Datos del SaaS; las demás pestañas guardan solas.
    const showSave = section.id === 'web' || activeTab === 'institucional';

    // Media Selector for Carousel
    const [isMediaSelectorOpen, setIsMediaSelectorOpen] = useState(false);
    const [currentEditingImageIdx, setCurrentEditingImageIdx] = useState<number | null>(null);

    // Logo Upload State
    const [showCropper, setShowCropper] = useState(false);
    const [selectedImage, setSelectedImage] = useState<string | null>(null);
    const [uploadingLogo, setUploadingLogo] = useState(false);

    // Unsaved changes tracking
    const baseConfigRef = useRef<string>('');
    const baseSaasRef = useRef<string>('');

    useEffect(() => {
        fetchConfig();
    }, []);

    // Capture baseline after initial load
    useEffect(() => {
        if (!loading) {
            baseConfigRef.current = JSON.stringify(config);
            baseSaasRef.current = JSON.stringify(saasConfig);
        }
    }, [loading]); // eslint-disable-line react-hooks/exhaustive-deps

    const isDirty = !loading && (
        JSON.stringify(config) !== baseConfigRef.current ||
        JSON.stringify(saasConfig) !== baseSaasRef.current
    );

    // Block browser navigation when there are unsaved changes
    useEffect(() => {
        if (!isDirty) return;
        const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', handler);
        return () => window.removeEventListener('beforeunload', handler);
    }, [isDirty]);


    const fetchConfig = async () => {
        try {
            const data = await apiRequest('/api/public/landing-config');
            if (data && data.config) {
                // Merge with defaults to ensure all keys exist
                setConfig((prev: any) => ({
                    ...prev,
                    ...data.config,
                    seo: { ...prev.seo, ...(data.config.seo || {}), keywords: '', ogImage: '', ...(data.config.seo || {}) },
                    hero: {
                        h1: '', h2: '', subtitle: '',
                        badge: '✨ La plataforma #1 para la industria funeraria pet',
                        backgroundImage: '',
                        bgOpacity: 0.5,
                        bgCenter: true,
                        bgStretch: true,
                        button1Text: 'Crear mi Sede Virtual',
                        button1Url: '/register',
                        button2Text: 'Ver Cotización',
                        button2Url: '#pricing',
                        ...(data.config.hero || {})
                    },
                    carousel: {
                        images: [],
                        transition: 'fade', // fade, slide, zoom
                        ctaText: 'Solicitar Demo por WhatsApp',
                        ctaUrl: 'https://wa.me/56998239540',
                        borderRadius: '2rem',
                        ...(data.config.carousel || {})
                    },
                    whatsapp: { ...prev.whatsapp, ...(data.config.whatsapp || {}) }
                }));
            }

            // Fetch SaaS Global Config
            const saasData = await apiRequest('/api/internal/creator/config');
            if (saasData) {
                setSaasConfig(saasData);
            }
        } catch (error) {
            console.error('Error fetching config, using defaults:', error);
            // Config is already initialized with defaults, so we just stop loading
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            await apiRequest('/api/internal/landing/landing-config', {
                method: 'PUT',
                body: {
                    key: "main_landing",
                    config: config
                }
            });
            baseConfigRef.current = JSON.stringify(config);
            
            // Revalidate landing page cache
            await fetch('/api/revalidate-landing', { method: 'POST' }).catch(() => {});

            setFeedbackModal({
                isOpen: true,
                title: 'Éxito',
                message: 'Configuración guardada exitosamente',
                variant: 'success'
            });
        } catch (error) {
            setFeedbackModal({
                isOpen: true,
                title: 'Error',
                message: 'Error al guardar configuración',
                variant: 'danger'
            });
        } finally {
            setSaving(false);
        }
    };

    const handleSaveSaas = async () => {
        setSaving(true);
        try {
            const data = await apiRequest('/api/internal/creator/config', {
                method: 'PUT',
                body: saasConfig
            });
            setSaasConfig(data);
            baseSaasRef.current = JSON.stringify(data);

            // Revalidate landing page cache
            await fetch('/api/revalidate-landing', { method: 'POST' }).catch(() => {});

            setFeedbackModal({
                isOpen: true,
                title: 'Éxito',
                message: 'Datos institucionales guardados',
                variant: 'success'
            });
        } catch (error) {
            setFeedbackModal({
                isOpen: true,
                title: 'Error',
                message: 'Error al guardar datos institucionales',
                variant: 'danger'
            });
        } finally {
            setSaving(false);
        }
    };

    const updateNestedStart = (path: string, value: any) => {
        setConfig((prev: any) => {
            const newConfig = { ...prev };
            const keys = path.split('.');
            let current = newConfig;
            for (let i = 0; i < keys.length - 1; i++) {
                if (!current[keys[i]]) current[keys[i]] = {};
                current = current[keys[i]];
            }
            current[keys[keys.length - 1]] = value;
            return newConfig;
        });
    };

    const updateSaasField = (field: string, value: any) => {
        setSaasConfig((prev: any) => ({ ...prev, [field]: value }));
    };

    // Helper to add item to list
    const addListItem = (listName: string, template: any) => {
        setConfig((prev: any) => ({
            ...prev,
            [listName]: [...(prev[listName] || []), template]
        }));
    };

    // Helper to remove item
    const removeListItem = (listName: string, index: number) => {
        setConfig((prev: any) => ({
            ...prev,
            [listName]: prev[listName].filter((_: any, i: number) => i !== index)
        }));
    };

    // Feedback Modal State
    const [feedbackModal, setFeedbackModal] = useState<{
        isOpen: boolean;
        title: string;
        message: string;
        variant: 'success' | 'danger' | 'warning' | 'info';
    }>({
        isOpen: false,
        title: '',
        message: '',
        variant: 'success'
    });

    const closeFeedback = () => setFeedbackModal(prev => ({ ...prev, isOpen: false }));

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files.length > 0) {
            const file = e.target.files[0];
            const reader = new FileReader();
            reader.addEventListener('load', () => {
                setSelectedImage(reader.result as string);
                setShowCropper(true);
            });
            reader.readAsDataURL(file);
            // Reset input
            e.target.value = '';
        }
    };

    const handleCropComplete = async (croppedBlob: Blob) => {
        setShowCropper(false);
        setUploadingLogo(true);

        const formData = new FormData();
        formData.append('file', croppedBlob);

        try {
            const response = await apiRequest('/api/internal/creator/config/logo', {
                method: 'POST',
                body: formData, // apiRequest handles headers for FormData if not set manually often, but let's check lib
            });

            if (response && response.logo_url) {
                setSaasConfig((prev: any) => ({ ...prev, logo: response.logo_url }));
                queryClient.invalidateQueries({ queryKey: ['admin-bootstrap'] });
                queryClient.invalidateQueries({ queryKey: ['admin-saas-config'] });
                setFeedbackModal({
                    isOpen: true,
                    title: 'Éxito',
                    message: 'Logo actualizado correctamente',
                    variant: 'success'
                });
            }
        } catch (error) {
            console.error('Error uploading logo:', error);
            setFeedbackModal({
                isOpen: true,
                title: 'Error',
                message: 'Error al subir el logo',
                variant: 'danger'
            });
        } finally {
            setUploadingLogo(false);
            setSelectedImage(null);
        }
    };

    if (loading) return <div className="p-8 text-white">Cargando configuración...</div>;

    return (
        <div className="min-h-screen bg-[#0a192f] text-white p-8 pb-32">
            <Suspense fallback={null}><TabFromUrl onTab={setActiveTab} /></Suspense>
            {/* Unsaved changes banner */}
            {isDirty && (
                <div className="sticky top-0 z-30 -mx-8 -mt-8 mb-4 px-8 py-3 bg-amber-500/10 border-b border-amber-500/20 flex items-center gap-4">
                    <div className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                    <span className="text-amber-300 text-sm font-bold flex-1">Tienes cambios sin guardar</span>
                    <button
                        onClick={activeTab === 'institucional' ? handleSaveSaas : handleSave}
                        disabled={saving}
                        className="bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs py-2 px-4 rounded-xl transition-all active:scale-95 disabled:opacity-50"
                    >
                        {saving ? 'Guardando...' : 'Guardar ahora'}
                    </button>
                </div>
            )}

            <header className="flex justify-between items-center mb-10 sticky top-0 bg-[#0a192f]/90 backdrop-blur-md z-20 py-4 border-b border-white/10">
                <div>
                    <h1 className="text-3xl font-black mb-1">{section.title}</h1>
                    <p className="text-white/40">{section.description}</p>
                </div>
                {showSave && <button
                    onClick={activeTab === 'institucional' ? handleSaveSaas : handleSave}
                    disabled={saving}
                    className="bg-primary hover:bg-primary/90 text-white px-6 py-3 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-primary/20"
                >
                    <Save size={18} /> {saving ? 'Guardando...' : 'Guardar Cambios'}
                </button>}
            </header>

            <div className="flex gap-6">
                {/* Sidebar Navigation */}
                <nav className="vz-scroll w-64 shrink-0 space-y-5 sticky top-32 h-fit max-h-[calc(100vh-9rem)] overflow-y-auto py-3 pr-2">
                    {[{ title: section.title, items: section.tabs }].map(group => (
                        <div key={group.title} className="space-y-1.5">
                            {group.items.map(tab => (
                                <button
                                    key={tab.id}
                                    onClick={() => { setActiveTab(tab.id); router.replace(`/dashboard/configuracion?tab=${tab.id}`, { scroll: false }); }}
                                    className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-bold transition-all text-left ${activeTab === tab.id ? 'bg-primary text-white' : 'bg-white/5 text-white/50 hover:bg-white/10'
                                        }`}
                                >
                                    <tab.icon size={17} /> {tab.label}
                                </button>
                            ))}
                        </div>
                    ))}
                </nav>

                {/* Content Area */}
                <div className="flex-1 space-y-8 max-w-4xl">

                    {/* Backups Section */}
                    {activeTab === 'backups' && (
                        <BackupSettings />
                    )}

                    {activeTab === 'ai' && (
                        <AiProvidersSettings />
                    )}

                    {activeTab === 'pagos' && (
                        <PaymentSettings />
                    )}

                    {activeTab === 'panel' && (
                        <DashboardBannerSettings />
                    )}

                    {activeTab === 'formularios' && (
                        <FormTemplatesSettings />
                    )}

                    {activeTab === 'fondos_formulario' && (
                        <FormBackgroundsSettings />
                    )}

                    {activeTab === 'proceso_cremacion' && (
                        <ProcessGuideSettings />
                    )}

                    {activeTab === 'temas_catalogo' && (
                        <CatalogThemesSettings />
                    )}

                    {activeTab === 'tour' && (
                        <TourContentSettings />
                    )}

                    {activeTab === 'seguimiento' && (
                        <TrackingTemplateSettings />
                    )}

                    {activeTab === 'telemetria' && (
                        <ModuleTelemetrySettings />
                    )}

                    {activeTab === 'whatsapp_evo' && (
                        <WhatsappEvoSettings />
                    )}

                    {/* Imagen al compartir (lo único del SEO editable; los textos viven en el código) */}
                    {activeTab === 'general' && (
                        <ShareImageSettings
                            value={config.seo?.ogImage || ''}
                            onChange={(url) => updateNestedStart('seo.ogImage', url)}
                        />
                    )}

                    {/* Carousel Section */}
                    {activeTab === 'carousel' && (
                        <div className="space-y-6">
                            <div className="bg-white/5 border border-white/10 rounded-2xl p-6 space-y-6">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-4">
                                    <div>
                                        <h3 className="text-xl font-bold flex items-center gap-2">
                                            <ImageIcon className="text-primary" size={22} />
                                            Carrusel de la Landing Page
                                        </h3>
                                        <p className="text-xs text-white/40 mt-1">
                                            Muestra capturas o fotos de la plataforma con navegación interactiva en la página principal.
                                        </p>
                                    </div>
                                    <label className="flex items-center gap-3 cursor-pointer p-3 bg-white/5 border border-white/10 rounded-xl hover:bg-white/10 transition-colors">
                                        <input
                                            type="checkbox"
                                            checked={config.carousel?.enabled || false}
                                            onChange={(e) => updateNestedStart('carousel.enabled', e.target.checked)}
                                            className="w-5 h-5 rounded border-white/20 text-primary focus:ring-primary accent-primary"
                                        />
                                        <span className="text-xs font-bold text-white">
                                            {config.carousel?.enabled ? '✓ Visible en la Landing' : 'Oculto en la Landing'}
                                        </span>
                                    </label>
                                </div>

                                <div className="grid md:grid-cols-2 gap-6">
                                    <div>
                                        <label className="text-xs uppercase font-bold text-white/40 mb-2 block">Efecto de Transición</label>
                                        <div className="flex gap-2">
                                            {['fade', 'slide', 'zoom'].map((effect) => (
                                                <button
                                                    key={effect}
                                                    type="button"
                                                    onClick={() => updateNestedStart('carousel.transition', effect)}
                                                    className={`px-4 py-2 rounded-xl border text-xs font-bold capitalize transition-all ${
                                                        config.carousel?.transition === effect
                                                            ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20'
                                                            : 'bg-white/5 text-white/50 border-white/10 hover:bg-white/10'
                                                    }`}
                                                >
                                                    {effect}
                                                </button>
                                            ))}
                                        </div>
                                    </div>

                                    <div>
                                        <label className="text-xs uppercase font-bold text-white/40 mb-2 block">Bordes del Marco</label>
                                        <div className="flex gap-2">
                                            {[
                                                { label: 'Sutil', value: '0.75rem' },
                                                { label: 'Normal', value: '1.5rem' },
                                                { label: 'Redondo', value: '2.5rem' },
                                            ].map((radius) => (
                                                <button
                                                    key={radius.value}
                                                    type="button"
                                                    onClick={() => updateNestedStart('carousel.borderRadius', radius.value)}
                                                    className={`px-4 py-2 rounded-xl border text-xs font-bold transition-all ${
                                                        config.carousel?.borderRadius === radius.value
                                                            ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20'
                                                            : 'bg-white/5 text-white/50 border-white/10 hover:bg-white/10'
                                                    }`}
                                                >
                                                    {radius.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>

                                <div className="grid md:grid-cols-2 gap-4 pt-4 border-t border-white/10">
                                    <div>
                                        <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Texto Botón WhatsApp / CTA</label>
                                        <input
                                            value={config.carousel?.ctaText || ''}
                                            onChange={(e) => updateNestedStart('carousel.ctaText', e.target.value)}
                                            className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary text-sm"
                                            placeholder="Solicitar Demo por WhatsApp"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Enlace de Destino (ctaUrl)</label>
                                        <input
                                            value={config.carousel?.ctaUrl || ''}
                                            onChange={(e) => updateNestedStart('carousel.ctaUrl', e.target.value)}
                                            className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary font-mono text-xs"
                                            placeholder="https://wa.me/... o #demo"
                                        />
                                    </div>
                                </div>
                            </div>

                            <div className="bg-white/5 border border-white/10 rounded-2xl p-6 space-y-4">
                                <div className="flex justify-between items-center">
                                    <div>
                                        <h3 className="text-xl font-bold">Diapositivas / Imágenes del Carrusel ({config.carousel?.images?.length || 0}/10)</h3>
                                        <p className="text-xs text-white/40 mt-1">Formato sugerido: <span className="text-primary font-mono">16:9 (1920x1080)</span>.</p>
                                    </div>
                                    {(!config.carousel?.images || config.carousel.images.length < 10) && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const newImages = [...(config.carousel?.images || []), ''];
                                                updateNestedStart('carousel.images', newImages);
                                            }}
                                            className="px-4 py-2 bg-primary/20 text-primary hover:bg-primary/30 border border-primary/30 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all"
                                        >
                                            <Plus size={16} /> Agregar Foto
                                        </button>
                                    )}
                                </div>

                                <div className="space-y-3">
                                    {config.carousel?.images?.map((url: string, idx: number) => (
                                        <div key={idx} className="bg-[#0a192f] border border-white/10 rounded-xl p-3 flex flex-col sm:flex-row gap-3 items-center">
                                            {/* Preview Thumbnail */}
                                            <div className="w-24 h-16 rounded-lg bg-black/40 border border-white/10 overflow-hidden shrink-0 flex items-center justify-center relative">
                                                {url ? (
                                                    <img src={url} alt={`Slide ${idx + 1}`} className="w-full h-full object-cover" />
                                                ) : (
                                                    <ImageIcon size={20} className="text-white/20" />
                                                )}
                                            </div>

                                            <div className="flex-1 w-full space-y-1">
                                                <div className="flex items-center justify-between text-xs text-white/40">
                                                    <span className="font-bold">Diapositiva #{idx + 1}</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setCurrentEditingImageIdx(idx);
                                                            setIsMediaSelectorOpen(true);
                                                        }}
                                                        className="text-primary hover:underline text-[11px] font-bold flex items-center gap-1"
                                                    >
                                                        <Upload size={12} /> Elegir de Biblioteca
                                                    </button>
                                                </div>
                                                <input
                                                    value={url}
                                                    onChange={(e) => {
                                                        const newImages = [...config.carousel.images];
                                                        newImages[idx] = e.target.value;
                                                        updateNestedStart('carousel.images', newImages);
                                                    }}
                                                    className="w-full bg-white/5 border border-white/10 rounded-lg p-2 outline-none focus:border-primary font-mono text-xs text-white"
                                                    placeholder="https://ejemplo.com/foto.jpg o selecciona de la biblioteca..."
                                                />
                                            </div>

                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const newImages = config.carousel.images.filter((_: any, i: number) => i !== idx);
                                                    updateNestedStart('carousel.images', newImages);
                                                }}
                                                className="p-2.5 text-red-400 hover:bg-red-400/10 rounded-lg transition-colors shrink-0"
                                                title="Eliminar diapositiva"
                                            >
                                                <Trash2 size={16} />
                                            </button>
                                        </div>
                                    ))}

                                    {(!config.carousel?.images || config.carousel.images.length === 0) && (
                                        <div className="text-center py-10 text-white/30 border border-dashed border-white/10 rounded-xl space-y-2">
                                            <ImageIcon size={32} className="mx-auto text-white/20" />
                                            <p className="text-xs">No hay imágenes en el carrusel.</p>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    updateNestedStart('carousel.images', ['']);
                                                }}
                                                className="text-primary text-xs font-bold hover:underline"
                                            >
                                                + Agregar primera foto
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Hero Section */}
                    {activeTab === 'hero' && (
                        <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
                            <h3 className="text-xl font-bold mb-4 flex items-center gap-2"><Layout className="text-primary" size={20} /> Fondo de la portada</h3>
                            <div className="space-y-4">
                                <p className="text-sm text-white/50">
                                    Imagen o video de fondo de la portada de vinzer.cl. Los textos (título, subtítulo y botones) están en el código.
                                </p>
                                <HeroAssetSelector
                                    value={{
                                        mediaType: config.hero?.mediaType || (config.hero?.backgroundImage?.match(/\.(mp4|webm|mov)(\?.*)?$/i) ? 'video' : 'image'),
                                        backgroundImage: config.hero?.backgroundImage || '',
                                        bgOpacity: config.hero?.bgOpacity ?? 0.8,
                                        bgCenter: config.hero?.bgCenter,
                                        bgStretch: config.hero?.bgStretch,
                                        videoPosterUrl: config.hero?.videoPosterUrl || ''
                                    }}
                                    onChange={(updated) => {
                                        setConfig((prev: any) => ({
                                            ...prev,
                                            hero: {
                                                ...(prev.hero || {}),
                                                ...updated
                                            }
                                        }));
                                    }}
                                />

                            </div>
                        </div>
                    )}

                    {activeTab === 'whatsapp' && (
                        <div className="bg-white/5 border border-white/10 rounded-2xl p-6 space-y-6">
                            <h3 className="text-xl font-bold mb-4 flex items-center gap-2">Configuración de WhatsApp</h3>

                            <div className="flex items-center gap-3 p-4 bg-green-500/10 border border-green-500/20 rounded-xl">
                                <input
                                    type="checkbox"
                                    checked={config.whatsapp?.show || false}
                                    onChange={(e) => updateNestedStart('whatsapp.show', e.target.checked)}
                                    className="w-5 h-5 rounded border-green-500/50 text-green-500 focus:ring-green-500"
                                />
                                <div>
                                    <div className="font-bold text-green-400">Habilitar Botón Flotante</div>
                                    <div className="text-xs text-green-400/60">Muestra un botón de WhatsApp fijo en la esquina inferior derecha.</div>
                                </div>
                            </div>

                            <div className="grid md:grid-cols-2 gap-6">
                                <div>
                                    <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Número (con código país)</label>
                                    <input
                                        value={config.whatsapp?.phone || ''}
                                        onChange={(e) => updateNestedStart('whatsapp.phone', e.target.value)}
                                        className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-green-500 placeholder:text-white/10"
                                        placeholder="56998239540"
                                    />
                                </div>
                                <div>
                                    <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Color del Botón</label>
                                    <div className="flex items-center gap-3 bg-[#0a192f] border border-white/10 rounded-xl p-2 px-3">
                                        <input
                                            type="color"
                                            value={config.whatsapp?.color || '#25D366'}
                                            onChange={(e) => updateNestedStart('whatsapp.color', e.target.value)}
                                            className="w-8 h-8 rounded cursor-pointer bg-transparent border-none"
                                        />
                                        <span className="text-sm font-mono text-white/60">{config.whatsapp?.color || '#25D366'}</span>
                                    </div>
                                </div>
                            </div>

                            <div>
                                <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Mensaje Predefinido</label>
                                <textarea
                                    value={config.whatsapp?.message || ''}
                                    onChange={(e) => updateNestedStart('whatsapp.message', e.target.value)}
                                    className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-green-500 min-h-[80px]"
                                    placeholder="Hola, me gustaría más información."
                                />
                            </div>
                        </div>
                    )}

                    {/* SaaS Institutional Data */}
                    {activeTab === 'institucional' && saasConfig && (
                        <div className="space-y-8 pb-20">
                            <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
                                <h3 className="text-xl font-bold mb-6 flex items-center gap-2"><Building2 className="text-primary" size={20} /> Información General</h3>

                                <div className="mb-8 p-6 bg-black/20 rounded-2xl border border-white/5 flex flex-col md:flex-row items-center gap-8">
                                    <div className="relative group w-32 h-32 bg-black/40 rounded-full border border-white/10 overflow-hidden flex items-center justify-center shrink-0">
                                        {saasConfig.logo ? (
                                            <img
                                                src={getImageUrl(saasConfig.logo)}
                                                alt="Logo SaaS"
                                                className="w-full h-full object-contain p-4"
                                            />
                                        ) : (
                                            <ImageIcon size={40} className="text-white/20" />
                                        )}
                                        {uploadingLogo && (
                                            <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                                                <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
                                            </div>
                                        )}
                                    </div>
                                    <div className="flex-1 text-center md:text-left space-y-3">
                                        <div>
                                            <h4 className="font-bold text-lg text-white">Logo del SaaS</h4>
                                            <p className="text-xs text-white/40">Este logo se mostrará en la cabecera del sitio público y en documentos.</p>
                                        </div>
                                        <label className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold cursor-transition-all ${uploadingLogo ? 'bg-white/5 text-white/20 cursor-not-allowed' : 'bg-primary text-white hover:bg-primary/90 shadow-lg shadow-primary/20 cursor-pointer'}`}>
                                            <Upload size={16} />
                                            {uploadingLogo ? 'Subiendo...' : 'Subir Nuevo Logo'}
                                            <input
                                                type="file"
                                                className="hidden"
                                                accept="image/*"
                                                onChange={handleFileSelect}
                                                disabled={uploadingLogo}
                                            />
                                        </label>
                                    </div>
                                </div>

                                <div className="grid md:grid-cols-2 gap-6">
                                    <div className="space-y-4">
                                        <div>
                                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Nombre del SaaS</label>
                                            <input
                                                value={saasConfig.name || ''}
                                                onChange={(e) => updateSaasField('name', e.target.value)}
                                                className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary placeholder:text-white/10"
                                                placeholder="SaaS Crematorio"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">RUT / ID Fiscal</label>
                                            <input
                                                value={saasConfig.rut || ''}
                                                onChange={(e) => updateSaasField('rut', e.target.value)}
                                                className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary placeholder:text-white/10"
                                                placeholder="76.123.456-7"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-4">
                                        <div>
                                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Slug (URL)</label>
                                            <input
                                                value={saasConfig.slug || ''}
                                                onChange={(e) => updateSaasField('slug', e.target.value)}
                                                className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary font-mono text-xs placeholder:text-white/10"
                                                placeholder="saas-crematorio"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Eslogan</label>
                                            <input
                                                value={saasConfig.eslogan || ''}
                                                onChange={(e) => updateSaasField('eslogan', e.target.value)}
                                                className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary placeholder:text-white/10"
                                                placeholder="Gestión profesional para crematorios"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
                                <h3 className="text-xl font-bold mb-6 flex items-center gap-2"><MapPin className="text-primary" size={20} /> Ubicación y Contacto</h3>
                                <div className="grid md:grid-cols-2 gap-6">
                                    <div className="space-y-4">
                                        <div>
                                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Dirección</label>
                                            <input
                                                value={saasConfig.direccion || ''}
                                                onChange={(e) => updateSaasField('direccion', e.target.value)}
                                                className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary placeholder:text-white/10"
                                                placeholder="Av. Principal 123"
                                            />
                                        </div>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div>
                                                <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Ciudad</label>
                                                <input
                                                    value={saasConfig.ciudad || ''}
                                                    onChange={(e) => updateSaasField('ciudad', e.target.value)}
                                                    className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary"
                                                />
                                            </div>
                                            <div>
                                                <label className="text-xs uppercase font-bold text-white/40 mb-1 block">País</label>
                                                <input
                                                    value={saasConfig.pais || ''}
                                                    onChange={(e) => updateSaasField('pais', e.target.value)}
                                                    className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                    <div className="space-y-4">
                                        <div>
                                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Correo Electrónico</label>
                                            <input
                                                value={saasConfig.correo || ''}
                                                onChange={(e) => updateSaasField('correo', e.target.value)}
                                                className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Correo para recibir mensajes</label>
                                            <input
                                                type="text"
                                                inputMode="email"
                                                value={saasConfig.notification_email || ''}
                                                onChange={(e) => updateSaasField('notification_email', e.target.value)}
                                                placeholder="ventas@vinzer.cl, otro@vinzer.cl"
                                                className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary placeholder:text-white/20"
                                            />
                                            <p className="text-[11px] text-white/40 mt-1">
                                                Aquí llegan las solicitudes de «Demostración guiada» y de memorial de la web. Puedes poner varios separados por coma (máx. 5). Vacío: se usa el correo del sistema (MAIL_FROM).
                                            </p>
                                            <TestEmailButton />
                                        </div>
                                        <div>
                                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">WhatsApp Corporativo</label>
                                            <input
                                                value={saasConfig.whatsapp || ''}
                                                onChange={(e) => updateSaasField('whatsapp', e.target.value)}
                                                className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
                                <h3 className="text-xl font-bold mb-6 flex items-center gap-2"><Globe className="text-primary" size={20} /> Identidad Institucional</h3>
                                <div className="space-y-6">
                                    <div>
                                        <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Descripción Breve</label>
                                        <textarea
                                            value={saasConfig.descripcion || ''}
                                            onChange={(e) => updateSaasField('descripcion', e.target.value)}
                                            className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary min-h-[80px]"
                                        />
                                    </div>
                                    <div className="grid md:grid-cols-2 gap-6">
                                        <div>
                                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Misión</label>
                                            <textarea
                                                value={saasConfig.mision || ''}
                                                onChange={(e) => updateSaasField('mision', e.target.value)}
                                                className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary min-h-[100px]"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-xs uppercase font-bold text-white/40 mb-1 block">Visión</label>
                                            <textarea
                                                value={saasConfig.vision || ''}
                                                onChange={(e) => updateSaasField('vision', e.target.value)}
                                                className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary min-h-[100px]"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
                                <div className="flex justify-between items-center mb-6">
                                    <h3 className="text-xl font-bold flex items-center gap-2"><Globe className="text-primary" size={20} /> Redes Sociales</h3>
                                    <button
                                        onClick={() => {
                                            const newSocial = [...(saasConfig.redes_sociales || []), { name: '', link: '' }];
                                            updateSaasField('redes_sociales', newSocial);
                                        }}
                                        className="text-primary text-sm font-bold flex items-center gap-1 hover:underline"
                                    >
                                        <Plus size={16} /> Agregar Red
                                    </button>
                                </div>
                                <div className="space-y-4">
                                    {(saasConfig.redes_sociales || []).map((social: any, idx: number) => (
                                        <div key={idx} className="flex gap-4 items-end">
                                            <div className="flex-1">
                                                <label className="text-[10px] uppercase font-bold text-white/30">Nombre (ej: Instagram)</label>
                                                <input
                                                    value={social.name}
                                                    onChange={(e) => {
                                                        const newSocial = [...saasConfig.redes_sociales];
                                                        newSocial[idx].name = e.target.value;
                                                        updateSaasField('redes_sociales', newSocial);
                                                    }}
                                                    className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary"
                                                />
                                            </div>
                                            <div className="flex-[2]">
                                                <label className="text-[10px] uppercase font-bold text-white/30">Link / URL</label>
                                                <input
                                                    value={social.link}
                                                    onChange={(e) => {
                                                        const newSocial = [...saasConfig.redes_sociales];
                                                        newSocial[idx].link = e.target.value;
                                                        updateSaasField('redes_sociales', newSocial);
                                                    }}
                                                    className="w-full bg-[#0a192f] border border-white/10 rounded-xl p-3 outline-none focus:border-primary font-mono text-xs"
                                                />
                                            </div>
                                            <button
                                                onClick={() => {
                                                    const newSocial = saasConfig.redes_sociales.filter((_: any, i: number) => i !== idx);
                                                    updateSaasField('redes_sociales', newSocial);
                                                }}
                                                className="p-3 text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
                                            >
                                                <Trash2 size={18} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    )}

                </div>
            </div>

            {showCropper && selectedImage && (
                <ImageCropper
                    image={selectedImage!}
                    aspect={4 / 3}
                    onCropComplete={handleCropComplete}
                    onCancel={() => { setShowCropper(false); setSelectedImage(null); }}
                    title="Recortar Logo SaaS"
                    cropShape="rect"
                />
            )}

            <ConfirmModal
                isOpen={feedbackModal.isOpen}
                onClose={closeFeedback}
                onConfirm={closeFeedback}
                title={feedbackModal.title}
                message={feedbackModal.message}
                variant={feedbackModal.variant}
                confirmText="Aceptar"
                cancelText="Cerrar"
            />

            <MediaSelector
                isOpen={isMediaSelectorOpen}
                onClose={() => {
                    setIsMediaSelectorOpen(false);
                    setCurrentEditingImageIdx(null);
                }}
                onSelect={(url) => {
                    if (currentEditingImageIdx !== null && currentEditingImageIdx >= 0) {
                        const newImages = [...(config.carousel?.images || [])];
                        newImages[currentEditingImageIdx] = url;
                        updateNestedStart('carousel.images', newImages);
                    } else {
                        // Append if index wasn't set
                        const newImages = [...(config.carousel?.images || []), url];
                        updateNestedStart('carousel.images', newImages);
                    }
                    setIsMediaSelectorOpen(false);
                    setCurrentEditingImageIdx(null);
                }}
                categoryFilter=""
            />
        </div>
    );
}

