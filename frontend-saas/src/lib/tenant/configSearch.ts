import type { ConfigSectionId } from './configSections';

export interface ConfigSearchEntry {
    id: string;
    title: string;
    section: ConfigSectionId;
    sectionLabel: string;
    tarjeta?: string;
    keywords: string[];
    description: string;
}

/**
 * Índice estático para el buscador «¿Qué quieres configurar?» del Centro de Configuración.
 * Permite encontrar cualquier ajuste por lenguaje natural (p. ej. "comuna", "folio", "logo").
 */
export const CONFIG_SEARCH_INDEX: ConfigSearchEntry[] = [
    // Mi crematorio
    {
        id: 'empresa-identidad',
        title: 'Logo, nombre y datos legales',
        section: 'crematorio',
        sectionLabel: 'Mi crematorio',
        tarjeta: 'empresa',
        keywords: ['logo', 'imagen', 'marca', 'nombre', 'corto', 'slug', 'url', 'rut', 'empresa', 'razon social', 'representante', 'legal'],
        description: 'Actualiza el logo, nombre comercial, URL pública (slug), RUT y representante legal.',
    },
    {
        id: 'empresa-contacto',
        title: 'Teléfono oficial, correo y dirección',
        section: 'crematorio',
        sectionLabel: 'Mi crematorio',
        tarjeta: 'contacto',
        keywords: ['telefono', 'whatsapp', 'numero', 'correo', 'email', 'direccion', 'ciudad', 'region', 'pais', 'zona horaria', 'timezone', 'evoapi', 'contacto'],
        description: 'Un solo teléfono oficial sincronizado con documentos, catálogo y EvoAPI.',
    },
    {
        id: 'empresa-redes',
        title: 'Redes sociales y enlace de reseñas de Google',
        section: 'crematorio',
        sectionLabel: 'Mi crematorio',
        tarjeta: 'redes',
        keywords: ['instagram', 'facebook', 'tiktok', 'web', 'sitio', 'pagina', 'google', 'resenas', 'reseñas', 'review', 'link', 'enlace', 'estrellas', 'redes'],
        description: 'Enlaces de Instagram, Facebook, TikTok, sitio web y link para pedir reseñas en Google.',
    },

    // Precios
    {
        id: 'precios-pesos',
        title: 'Rangos de peso y tarifas por plan',
        section: 'precios',
        sectionLabel: 'Precios',
        keywords: ['peso', 'pesos', 'kg', 'kilos', 'rango', 'rangos', 'tramo', 'tramos', 'precio', 'precios', 'tarifa', 'tarifas', 'recargo', 'tabla', 'promocion', 'lista'],
        description: 'Define tramos de peso, recargos o tabla de precios por plan y listas promocionales.',
    },
    {
        id: 'precios-traslados',
        title: 'Traslados por comuna y servicios especiales',
        section: 'precios',
        sectionLabel: 'Precios',
        keywords: ['traslado', 'traslados', 'retiro', 'despacho', 'envio', 'comuna', 'comunas', 'zona', 'cobertura', 'especial', 'servicios especiales', 'recargo'],
        description: 'Costos de retiro/traslado por comuna y cargos adicionales opcionales.',
    },

    // Formulario para familias
    {
        id: 'form-pasos',
        title: 'Pasos, campos y mensajes del formulario',
        section: 'formulario',
        sectionLabel: 'Formulario para familias',
        keywords: ['formulario', 'pasos', 'campos', 'fases', 'obligatorio', 'visible', 'bienvenida', 'video', 'fondo', 'background', 'plazo', 'entrega', 'proceso', 'personalizado', 'plantilla'],
        description: 'Configura pasos, campos obligatorios, fondo, mensaje/video de bienvenida y formularios personalizados.',
    },

    // Catálogo y enlaces
    {
        id: 'catalogo-online',
        title: 'Catálogo online (textos, lema y portada)',
        section: 'catalogo',
        sectionLabel: 'Catálogo y enlaces',
        tarjeta: 'online',
        keywords: ['catalogo', 'online', 'lema', 'intro', 'portada', 'tema', 'diseno', 'diseño', 'consultas', 'tiendita'],
        description: 'Personaliza el lema, texto de introducción, tema y WhatsApp de consultas del catálogo.',
    },
    {
        id: 'catalogo-enlaces',
        title: 'Enlaces oficiales (formulario, planes y productos)',
        section: 'catalogo',
        sectionLabel: 'Catálogo y enlaces',
        tarjeta: 'enlaces',
        keywords: ['enlaces', 'oficiales', 'link', 'links', 'compartir', 'planes', 'productos', 'tiendita', 'recuerdos'],
        description: 'Define el formulario oficial y los catálogos oficiales de planes y productos.',
    },

    // Seguimiento y avisos
    {
        id: 'seg-flujo',
        title: 'Flujo operativo y etapas del servicio',
        section: 'seguimiento',
        sectionLabel: 'Seguimiento y avisos',
        tarjeta: 'flujo',
        keywords: ['flujo', 'operativo', 'etapas', 'fases', 'pasos', 'concluir', 'finalizar', 'aviso', 'notificar'],
        description: 'Ordena las etapas del servicio y define qué fases avisan a la familia.',
    },
    {
        id: 'seg-diseno',
        title: 'Diseño de la página de seguimiento',
        section: 'seguimiento',
        sectionLabel: 'Seguimiento y avisos',
        tarjeta: 'diseno',
        keywords: ['seguimiento', 'tracking', 'diseno', 'diseño', 'plantilla', 'celestial', 'tema', 'colores', 'familias'],
        description: 'Elige la plantilla visual que ven las familias al seguir la cremación.',
    },
    {
        id: 'seg-resenas',
        title: 'Invitación automática a reseñas en Google',
        section: 'seguimiento',
        sectionLabel: 'Seguimiento y avisos',
        tarjeta: 'resenas',
        keywords: ['google', 'resenas', 'reseñas', 'invitacion', 'correo', 'automatico', 'entrega', 'estrellas', 'opinion'],
        description: 'Activa y programa el correo automático para solicitar reseñas tras la entrega.',
    },
    {
        id: 'seg-whatsapp',
        title: 'Estado de WhatsApp automático (EvoAPI)',
        section: 'seguimiento',
        sectionLabel: 'Seguimiento y avisos',
        tarjeta: 'whatsapp',
        keywords: ['whatsapp', 'evo', 'evoapi', 'moon', 'angelito', 'automatico', 'chip', 'baja', 'horario', 'nocturno', 'estadisticas'],
        description: 'Revisa el estado del canal automático de WhatsApp y las métricas de los últimos 30 días.',
    },

    // Documentos
    {
        id: 'doc-certificados',
        title: 'Certificados (plantilla, textos y folio)',
        section: 'documentos',
        sectionLabel: 'Documentos',
        tarjeta: 'certificados',
        keywords: ['certificado', 'certificados', 'plantilla', 'folio', 'correlativo', 'numero', 'firma', 'texto', 'pdf'],
        description: 'Define la plantilla predeterminada, textos oficiales y numeración de folio.',
    },
    {
        id: 'doc-auto',
        title: 'Documentos automáticos («Generar todo»)',
        section: 'documentos',
        sectionLabel: 'Documentos',
        tarjeta: 'documentos-auto',
        keywords: ['automatico', 'automaticos', 'generar todo', 'carta', 'despedida', 'recibo', 'comprobante', 'plantillas'],
        description: 'Configura las plantillas que se emiten juntas con el botón «Generar todo».',
    },

    // Equipo
    {
        id: 'equipo-roles',
        title: 'Usuarios, roles y permisos del equipo',
        section: 'equipo',
        sectionLabel: 'Equipo',
        keywords: ['equipo', 'usuario', 'usuarios', 'rol', 'roles', 'permisos', 'modulos', 'acceso', 'invitar', 'operador', 'recepcion', 'admin'],
        description: 'Administra los usuarios de tu crematorio, sus roles y acceso por módulo.',
    },

    // Plan y pagos
    {
        id: 'plan-facturacion',
        title: 'Mi plan, boletas y pagos',
        section: 'plan',
        sectionLabel: 'Plan y pagos',
        keywords: ['plan', 'planes', 'facturacion', 'pago', 'pagos', 'suscripcion', 'boleta', 'historial', 'cambiar', 'mejorar', 'renovacion', 'cancelar', 'desactivar'],
        description: 'Revisa tu plan actual, cambia de plan, descarga historial o desactiva la renovación.',
    },
    {
        id: 'plan-creditos',
        title: 'Compra de créditos IA',
        section: 'plan',
        sectionLabel: 'Plan y pagos',
        tarjeta: 'creditos',
        keywords: ['creditos', 'créditos', 'ia', 'inteligencia artificial', 'saldo', 'comprar', 'imagen', 'ilustracion', 'homenaje'],
        description: 'Consulta tu saldo y compra paquetes adicionales de créditos de IA.',
    },
];

function normalize(text: string): string {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}

export function searchConfigEntries(query: string): ConfigSearchEntry[] {
    const q = normalize(query.trim());
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return CONFIG_SEARCH_INDEX.filter(entry => {
        const haystack = normalize(
            `${entry.title} ${entry.sectionLabel} ${entry.description} ${entry.keywords.join(' ')}`,
        );
        return tokens.every(t => haystack.includes(t));
    });
}
