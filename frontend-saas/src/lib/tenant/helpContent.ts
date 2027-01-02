/**
 * Contenido del Centro de Ayuda del tenant (/dashboard/ayuda).
 *
 * Cada paso o pregunta con `href` se oculta si el usuario no puede abrir esa
 * ruta (módulo del rol + característica del plan, ver lib/tenant/moduleRoutes)
 * o si le falta la característica extra `feature`. Al cambiar una función del
 * sistema, actualizar aquí su explicación: la ayuda debe decir lo que la app hace.
 * El contacto de soporte sale de Configuración Global → Datos del SaaS (usePlatformInfo).
 */

export interface HelpLink {
    href?: string;
    linkText?: string;
    /** Característica del plan adicional a la de la ruta (p. ej. una pestaña de Configuración). */
    feature?: string;
    /** Sin enlace: ruta cuyo acceso decide si el contenido aplica al usuario. */
    checkPath?: string;
}

export interface GuideStep extends HelpLink {
    title: string;
    desc: string;
}

export interface Guide {
    id: string;
    title: string;
    badge?: string;
    intro: string;
    steps: GuideStep[];
}

export interface Faq extends HelpLink {
    category: FaqCategory;
    q: string;
    a: string;
}

export const FAQ_CATEGORIES = [
    'Formulario público',
    'Registros y órdenes',
    'Seguimiento y operación',
    'Documentos',
    'IA y créditos',
    'Memoriales',
    'Usuarios y permisos',
    'Catálogo y plan',
] as const;
export type FaqCategory = typeof FAQ_CATEGORIES[number];

export const GUIDES: Guide[] = [
    {
        id: 'formulario',
        title: 'Desde el formulario público',
        badge: 'Recomendado',
        intro: 'La familia completa sus datos desde su celular y tú procesas todo con un par de clics.',
        steps: [
            {
                title: 'Comparte el formulario',
                desc: 'Con el botón de compartir de la barra superior eliges el enlace: Permanente (no vence; ideal para tu web, Instagram o WhatsApp Business), Temporal (vence en 3 días) o Específicos (formularios propios, por ejemplo «Eutanasia»).',
                href: '/dashboard/configuracion?tab=formulario', linkText: 'Configurar formulario', feature: 'configuracion:formulario',
            },
            {
                title: 'Recibe la solicitud',
                desc: 'Cuando la familia envía el formulario te llega un aviso en la campana y aparece en el Dashboard como «solicitud web pendiente».',
                href: '/dashboard', linkText: 'Ir al Dashboard',
            },
            {
                title: 'Procesa el registro',
                desc: 'Abre la solicitud y usa «Procesar registro»: crea lo que falte del cliente, la mascota y la orden (si ya existen, los reutiliza) e incluye el recargo por peso elegido. Al terminar te lleva a «Recepción y Pedidos» con la orden abierta.',
                checkPath: '/dashboard/registros',
            },
            {
                title: 'Genera los documentos (opcional)',
                desc: '«Generar todo» procesa el registro y además crea los documentos que configuraste en Documentos automáticos: certificado, tarjeta de homenaje e imagen para redes.',
                href: '/dashboard/configuracion?seccion=documentos&tarjeta=documentos-auto', linkText: 'Documentos automáticos', feature: 'certificados:generar_todo',
            },
            {
                title: 'Avanza las etapas y comparte el seguimiento',
                desc: 'En el Panel de Trabajo inicias la orden y la avanzas por las etapas de tu flujo (puedes adjuntar foto y notas). Comparte el enlace de seguimiento con la familia por WhatsApp.',
                href: '/dashboard/operaciones/lista', linkText: 'Panel de Trabajo',
            },
            {
                title: 'Entrega',
                desc: 'Al finalizar la última etapa la orden queda «Entregado», el estado final del servicio.',
                checkPath: '/dashboard/operaciones',
            },
        ],
    },
    {
        id: 'manual',
        title: 'Registro manual (en mostrador)',
        intro: 'Cuando atiendes a la familia en persona o por teléfono.',
        steps: [
            {
                title: 'Registra al cliente',
                desc: 'Ingresa nombre, teléfono y correo del tutor. Si ya existe, búscalo para no duplicarlo.',
                href: '/dashboard/clientes', linkText: 'Ir a Clientes',
            },
            {
                title: 'Registra la mascota',
                desc: 'Nombre, especie, raza, edad, peso y fotos. Si el cliente aún no existe, puedes crearlo ahí mismo con «Nuevo Cliente Rápido».',
                href: '/dashboard/mascotas', linkText: 'Ir a Mascotas',
            },
            {
                title: 'Crea la orden',
                desc: 'En Recepción y Pedidos eliges el servicio o plan, agregas productos (urnas, huellas, traslados) y el recargo por peso se calcula según tus tramos.',
                href: '/dashboard/recepcion-pedidos', linkText: 'Recepción y Pedidos',
            },
            {
                title: 'Avanza las etapas y comparte el seguimiento',
                desc: 'Desde el Panel de Trabajo, igual que en el flujo con formulario. La familia ve el avance en tiempo real con su enlace.',
                href: '/dashboard/operaciones/lista', linkText: 'Panel de Trabajo',
            },
            {
                title: 'Emite los documentos',
                desc: 'Certificado en PDF, tarjeta de homenaje e imagen para redes con IA. El certificado se puede emitir en cualquier momento y queda en el Repositorio.',
                href: '/dashboard/documentos', linkText: 'Emitir Certificado',
            },
        ],
    },
];

export const FAQS: Faq[] = [
    // --- Formulario público ---
    {
        category: 'Formulario público',
        q: '¿Qué enlaces del formulario puedo compartir?',
        a: 'Desde el botón de compartir de la barra superior: Permanente (no vence, para tu web o redes), Temporal (vence en 3 días, para enviar a una familia puntual) y Específicos (formularios propios con nombre y mensaje distintos, por ejemplo «Eutanasia»).',
        href: '/dashboard/configuracion?tab=formulario', linkText: 'Configurar formulario', feature: 'configuracion:formulario',
    },
    {
        category: 'Formulario público',
        q: '¿Cómo creo un formulario específico (ej. Eutanasia)?',
        a: 'En Configuración → Formulario y Pesos → Enlaces creas el formulario con su nombre, descripción y, si quieres, su propio mensaje de bienvenida. Aparece de inmediato en Compartir → Específicos.',
        href: '/dashboard/configuracion?tab=formulario', linkText: 'Ir a Enlaces', feature: 'configuracion:formulario',
    },
    {
        category: 'Formulario público',
        q: '¿Puedo elegir qué datos pide el formulario?',
        a: 'Sí. En «Pasos y datos» activas las fases (Familia, Ángel, Camino, Recuerdos) y decides qué campos se muestran y cuáles son obligatorios. Siempre se piden el nombre y teléfono del tutor y el nombre y especie de la mascota.',
        href: '/dashboard/configuracion?tab=formulario', linkText: 'Pasos y datos', feature: 'configuracion:formulario',
    },
    {
        category: 'Formulario público',
        q: '¿Cómo funcionan los tramos de peso y el recargo?',
        a: 'Defines hasta 20 tramos «desde – hasta» en kilos con su precio; el último puede quedar abierto. El recargo es el del tramo que cubre el peso de la mascota. Los precios se muestran a la familia solo si activas «mostrar precios». Si una orden no tiene kilos, se mantiene el recargo guardado y puedes editarlo o quitarlo.',
        href: '/dashboard/configuracion?tab=formulario', linkText: 'Pesos y precios', feature: 'configuracion:formulario',
    },
    {
        category: 'Formulario público',
        q: '¿Qué ve la familia en «Homenaje» dentro del seguimiento?',
        a: 'La tarjeta de homenaje, la imagen creada con IA si ya la guardaste para esa mascota, y el collage si tu plan lo incluye y la mascota tiene 3 fotos distintas. Todo se puede descargar desde el mismo enlace de seguimiento.',
        href: '/dashboard/recepcion-pedidos', linkText: 'Recepción y Pedidos',
    },
    {
        category: 'Formulario público',
        q: '¿Qué hago si un plan no incluye retiro ni entrega?',
        a: 'En Gestión de Servicios edita el plan y usa «Formulario para este plan»: marca si la familia trae a su mascota al local, si retira ahí las cenizas y si se oculta la sección Recuerdos. Al elegir ese plan, el formulario deja de pedir esas direcciones, no cobra ese traslado y muestra la dirección de tu local (la de Configuración → General). La comuna queda opcional.',
        href: '/dashboard/gestion-servicios', linkText: 'Gestión de Servicios',
    },
    {
        category: 'Formulario público',
        q: '¿Cómo cobro el traslado según la comuna?',
        a: 'En Formulario y Pesos → Pesos y precios → «Traslados por comuna» creas zonas con un precio de traslado (por ejemplo «Zona urbana» sin cargo y «Zona 2» a $8.000) y les asignas comunas; una comuna solo puede estar en una zona. Se cobra una sola vez por servicio (cubre retiro y entrega de cenizas): eliges si cuenta la comuna de retiro, la de entrega o ambas, y si caen en zonas distintas se cobra la más cara. En el formulario la familia ve el valor al elegir la comuna y se suma al total; si la comuna no está en ninguna zona ve un aviso y puede enviar igual (queda «a cotizar»). El valor llega al registro y a la orden, donde puedes editarlo. Los convenios no descuentan el traslado.',
        href: '/dashboard/configuracion?tab=formulario', linkText: 'Pesos y precios', feature: 'configuracion:formulario',
    },
    {
        category: 'Formulario público',
        q: '¿Puedo mostrar un mensaje o un video de bienvenida?',
        a: 'Sí, en «Bienvenida y avisos». El mensaje puede ser general o distinto en cada formulario específico. El botón «Ver video» (hasta 30 segundos, subido o desde Vimeo / Cloudflare Stream) está disponible en los planes PRO y ULTRA.',
        href: '/dashboard/configuracion?tab=formulario', linkText: 'Bienvenida y avisos', feature: 'configuracion:formulario',
    },
    {
        category: 'Formulario público',
        q: '¿Cómo le explico a la familia el proceso de cremación?',
        a: 'En «Bienvenida y avisos» → «Proceso de cremación» activa la guía (viene apagada). Puedes usar la infografía de Vinzer o subir tu propia imagen (vertical 2:3, cuadrada 1:1 u horizontal 16:9) y escribir un título y una introducción. Al enviar el formulario, la familia ve el botón «Conoce el proceso de cremación», que abre la imagen; también va en el correo de confirmación, junto al enlace del seguimiento, y en la página de seguimiento.',
        href: '/dashboard/configuracion?tab=formulario', linkText: 'Bienvenida y avisos', feature: 'configuracion:formulario',
    },

    // --- Registros y órdenes ---
    {
        category: 'Registros y órdenes',
        q: 'Llegó una solicitud web, ¿qué hago?',
        a: 'Ábrela desde el aviso de la campana o desde el Dashboard. Revisa los datos y usa «Procesar registro»: crea lo que falte del cliente, la mascota y la orden, reutilizando los que ya existan. Al terminar te lleva a «Recepción y Pedidos» con la orden abierta.',
        href: '/dashboard', linkText: 'Ir al Dashboard',
    },
    {
        category: 'Registros y órdenes',
        q: '¿Qué hace «Generar todo»?',
        a: 'Procesa el registro y luego crea los documentos que elegiste en Configuración → Documentos automáticos: certificado (queda en el Repositorio), tarjeta de homenaje e imagen para redes. Si la plantilla de redes usa IA, gasta 1 crédito y se te avisa antes. Verás el avance paso a paso; no cierres la pestaña mientras termina.',
        href: '/dashboard/configuracion?seccion=documentos&tarjeta=documentos-auto', linkText: 'Documentos automáticos', feature: 'certificados:generar_todo',
    },
    {
        category: 'Registros y órdenes',
        q: '¿Puedo registrar una mascota si el cliente aún no existe?',
        a: 'Sí. En Mascotas, al crear la ficha puedes registrar al tutor en el momento con «Nuevo Cliente Rápido», sin perder lo que ya escribiste de la mascota.',
        href: '/dashboard/mascotas', linkText: 'Ir a Mascotas',
    },
    {
        category: 'Registros y órdenes',
        q: '¿Cuál es la diferencia entre Recepción y Pedidos y «Crear seguimiento»?',
        a: 'Recepción y Pedidos es el formulario completo de la orden: servicios, productos, cobro y documentos. «Crear seguimiento» es la versión rápida para generar el enlace de seguimiento en terreno. Ambos crean el mismo tipo de orden.',
        href: '/dashboard/recepcion-pedidos', linkText: 'Recepción y Pedidos',
    },
    {
        category: 'Registros y órdenes',
        q: '¿Cómo marco una orden como pagada?',
        a: 'En Recepción y Pedidos abre la orden, entra a la pestaña del monto y en «Pago» elige con qué pagó la familia. La orden queda «Pagada». Si después sube el total, muestra cuánto falta. El filtro «Por cobrar» reúne todas las pendientes. La familia no ve esta marca.',
        href: '/dashboard/recepcion-pedidos', linkText: 'Recepción y Pedidos',
    },
    {
        category: 'Registros y órdenes',
        q: '¿Cómo elimino una orden?',
        a: 'Al eliminar eliges el alcance: solo la orden (devuelve el stock y no toca las fotos de la mascota), la orden y la mascota (si la mascota no tiene otras órdenes) o todo, incluido el cliente (si no tiene otras mascotas). Cada opción requiere el permiso de eliminar correspondiente.',
        href: '/dashboard/recepcion-pedidos', linkText: 'Recepción y Pedidos',
    },

    // --- Seguimiento y operación ---
    {
        category: 'Seguimiento y operación',
        q: '¿Dónde veo las invitaciones a reseña de Google?',
        a: 'En Clientes → Comunicación con familias → Reseñas de Google ves las invitaciones programadas y enviadas, quién abrió Google, las que tuvieron error y puedes adelantarlas con «Enviar ahora». El enlace y los días de envío se configuran en Configuración → Reseñas en Google.',
        href: '/dashboard/comunicacion/resenas', linkText: 'Reseñas de Google', feature: 'configuracion:resena_google',
    },
    {
        category: 'Seguimiento y operación',
        q: '¿Cómo sé qué familias aceptaron los avisos por WhatsApp?',
        a: 'En Clientes → Comunicación con familias → WhatsApp con Moon ves a cuántas familias se les ofreció Moon al terminar el formulario, cuántas activaron los avisos (y si fue desde el botón, el QR o el correo), quiénes tocaron «No, gracias», quiénes abrieron WhatsApp sin enviar y quiénes se dieron de baja. Desde cada fila abres su orden.',
        href: '/dashboard/comunicacion/whatsapp', linkText: 'WhatsApp con Moon', feature: 'operaciones:whatsapp_familias',
    },
    {
        category: 'Seguimiento y operación',
        q: '¿Cómo sigue la familia el servicio?',
        a: 'Cada orden tiene un código de 10 caracteres (por ejemplo GJ4U520AHB) y un enlace público. Con él, la familia ve en tiempo real cada etapa del servicio y las fotos o notas que adjuntes, sin crear cuenta. Puedes enviarle el enlace por WhatsApp desde el Panel de Trabajo.',
        href: '/dashboard/operaciones/lista', linkText: 'Panel de Trabajo',
    },
    {
        category: 'Seguimiento y operación',
        q: '¿Los avisos por WhatsApp pueden salir solos?',
        a: 'En los planes PRO y ULTRA, una vez que Vinzer activa el WhatsApp automático, al avanzar una orden el aviso sale solo, sin abrir WhatsApp. PRO envía desde el número oficial de Vinzer con un texto fijo; ULTRA, desde el WhatsApp de tu crematorio con el texto que escribas. Entre 21:30 y 08:30 el aviso queda programado para las 08:30, salvo que marques «Enviar ahora». Si la familia responde BAJA, deja de recibirlos. En los demás planes el WhatsApp se abre con el mensaje listo para enviarlo tú.',
        href: '/dashboard/configuracion/whatsapp', linkText: 'WhatsApp Evo',
    },
    {
        category: 'Seguimiento y operación',
        q: '¿Cómo avanzo una orden por sus etapas?',
        a: 'En el Panel de Trabajo inicias la orden (pasa a la primera etapa y queda «En proceso»), la avanzas etapa por etapa y la finalizas en la última, con lo que queda «Entregado». Adjuntar foto, notas o firma en cada etapa es opcional.',
        href: '/dashboard/operaciones/lista', linkText: 'Panel de Trabajo',
    },
    {
        category: 'Seguimiento y operación',
        q: '¿Puedo cambiar las etapas del servicio?',
        a: 'Sí. Cada crematorio define sus propias etapas, su orden y nombres en Configuración → Flujo Operativo. Son las que ven tus operadores y la familia en el seguimiento.',
        href: '/dashboard/configuracion?seccion=seguimiento&tarjeta=flujo', linkText: 'Flujo Operativo', feature: 'configuracion:flujo',
    },
    {
        category: 'Seguimiento y operación',
        q: '¿Qué significan los estados de una orden?',
        a: 'Pendiente (recibida, sin iniciar) → En proceso (avanzando por las etapas) → Entregado (estado final; cuenta en tus ingresos). También puede quedar Cancelada.',
    },

    // --- Documentos ---
    {
        category: 'Documentos',
        q: '¿Cuándo puedo emitir el certificado de cremación?',
        a: 'En cualquier momento, desde Documentos → Emitir Certificado, o automáticamente con «Generar todo». Se genera en PDF con tu diseño y queda guardado en el Repositorio. La plantilla y sus textos se ajustan en Configuración → Certificados.',
        href: '/dashboard/documentos', linkText: 'Emitir Certificado',
    },
    {
        category: 'Documentos',
        q: '¿Qué es la tarjeta de homenaje?',
        a: 'Una imagen digital con el nombre, la dedicatoria y la foto de la mascota para entregar a la familia. Se diseña en Documentos → Tarjetas de Homenaje y también puede crearse sola con «Generar todo».',
        href: '/dashboard/documentos/disenos', linkText: 'Tarjetas de Homenaje',
    },
    {
        category: 'Documentos',
        q: '¿Dónde encuentro lo que ya generé?',
        a: 'Los certificados quedan en Documentos → Repositorio. Las tarjetas, diseños para redes e ilustraciones con IA están en Diseños para Redes → «Mis diseños generados», y también en la ficha de la orden.',
        href: '/dashboard/documentos/repositorio', linkText: 'Repositorio',
    },

    // --- IA y créditos ---
    {
        category: 'IA y créditos',
        q: '¿Qué es un crédito?',
        a: 'Los créditos sirven para los diseños para redes con IA (1 crédito = 1 diseño: una plantilla para una mascota con 3 intentos de generación, vigente 7 días; generar texto e ilustración juntos cuenta como 1 intento y, si la IA falla, el intento se devuelve) y para los videos de homenaje en los planes que los incluyen.',
        href: '/dashboard/documentos/redes', linkText: 'Diseños para Redes',
    },
    {
        category: 'IA y créditos',
        q: '¿Qué pasa cuando uso los 3 intentos?',
        a: 'Puedes seguir generando variaciones: el sistema te pedirá confirmar el uso de 1 crédito adicional, que te da 3 intentos más para ese mismo diseño. Ver o descargar el diseño no gasta créditos.',
        href: '/dashboard/documentos/redes', linkText: 'Diseños para Redes',
    },
    {
        category: 'IA y créditos',
        q: '¿Cuántos créditos tengo y cómo compro más?',
        a: 'Tu plan incluye créditos cada mes, que no se acumulan; los comprados o regalados no vencen, y siempre se usan primero los del mes. El administrador del crematorio compra más en Configuración → Compra de créditos: packs de 10, 25, 50 o 100, u otra cantidad desde 5, con el precio de tu plan. Con «Pagar ahora» pagas con tarjeta en Mercado Pago y se suman solos en segundos; por transferencia, cuando Vinzer confirma el pago. Puedes pedir la devolución total dentro de 10 días si no has usado ninguno de los créditos comprados.',
        href: '/dashboard/configuracion?seccion=plan&tarjeta=creditos', linkText: 'Compra de créditos', feature: 'configuracion:creditos_ia',
    },
    {
        category: 'IA y créditos',
        q: '¿Puedo mover, achicar u ocultar elementos de una plantilla?',
        a: 'Sí, solo para tu diseño: activa «Ajustar elementos» bajo la imagen, toca un elemento para moverlo o cambiar su tamaño, u ocúltalo con el ojo. La plantilla original no cambia y el diseño guardado conserva tus ajustes.',
        href: '/dashboard/documentos/redes', linkText: 'Diseños para Redes',
    },

    {
        category: 'IA y créditos',
        q: '¿Cómo hago un collage de una mascota para la familia?',
        a: 'En la orden, pestaña de recuerdos → «Imágenes generadas»: el collage de la mascota aparece ya armado con hasta 3 fotos (las que subió la familia) y su nombre; descárgalo directo o pulsa «Editar» para cambiar la plantilla, el orden de las fotos, el formato o la frase, y con «Ajustar elementos» mover, agrandar u ocultar partes del diseño. Se descarga como imagen PNG para enviársela a la familia y no se guarda en Vinzer. No usa créditos.',
        href: '/dashboard/recepcion-pedidos', linkText: 'Recepción y Pedidos', feature: 'certificados:collage_mascota',
    },
    {
        category: 'IA y créditos',
        q: '¿Cómo creo un video de homenaje?',
        a: 'En Diseños para Redes → «Video de homenaje» elige «Fotos» (una foto por cada mascota entregada, con su nombre) o «Collages» (las fotos juntas con una plantilla), el periodo, el formato (Reels, publicación, vertical 3:4 o cuadrado) y los segundos por foto. En «Fotos» puedes elegir un «Diseño»: una plantilla con fondo, logo y adornos donde cada foto pasa por un marco con el nombre de la mascota (el precio es el mismo); con «Ajustar elementos» mueves, achicas u ocultas el nombre u otros elementos solo para ese video. Cada cambio tiene un fundido suave; eliges el tipo de letra y el tamaño del nombre, tu logo va en una esquina (con o sin fondo claro) y puedes agregar música (las mismas melodías de los memoriales). Solo se usan fotos que la familia autorizó. El video se crea en tu equipo y se descarga como MP4 (no se guarda en la nube); se paga con créditos (un precio base hasta cierta cantidad de fotos o collages y unos créditos más por cada bloque extra; antes de crearlo ves el desglose) y, si se corta, lo puedes volver a crear sin costo durante 24 horas. Usa un navegador actualizado, de preferencia Google Chrome, desde un computador: es más rápido y permite incluir la música.',
        href: '/dashboard/documentos/redes', linkText: 'Diseños para Redes', feature: 'certificados:video_homenaje',
    },

    // --- Memoriales ---
    {
        category: 'Memoriales',
        q: '¿Cómo creo un memorial para una mascota?',
        a: 'Desde la ficha de la mascota en Mascotas. Obtienes el enlace público del memorial y un PIN de Gestión Familiar: entrégale ambos a la familia para que agregue fotos y administre el memorial.',
        href: '/dashboard/mascotas', linkText: 'Ir a Mascotas',
    },
    {
        category: 'Memoriales',
        q: '¿Quién aprueba las dedicatorias del memorial?',
        a: 'La familia, desde la página de gestión del memorial con su PIN. Las dedicatorias que dejan otras personas quedan pendientes y solo se publican cuando la familia las aprueba.',
        checkPath: '/dashboard/mascotas',
    },

    // --- Usuarios y permisos ---
    {
        category: 'Usuarios y permisos',
        q: '¿Quién decide a qué módulos accede cada rol?',
        a: 'El acceso de cada rol (Administrador, Operador, Recepción…) lo define Vinzer y en Roles y Módulos lo ves en modo lectura. Lo que sí ajustas tú es cada usuario de tu equipo.',
        href: '/dashboard/configuracion?seccion=equipo', linkText: 'Roles y Módulos',
    },
    {
        category: 'Usuarios y permisos',
        q: '¿Cómo limito lo que puede hacer un usuario?',
        a: 'En Roles y Módulos → tu equipo → «Editar Permisos»: por cada módulo activas o desactivas Ver, Crear, Editar y Eliminar, o apagas el módulo completo para esa persona. Nunca puede superar lo que incluye tu plan.',
        href: '/dashboard/configuracion?seccion=equipo', linkText: 'Roles y Módulos',
    },

    // --- Catálogo y plan ---
    {
        category: 'Catálogo y plan',
        q: '¿Qué me falta configurar para empezar?',
        a: 'En Configuración está la guía «Puesta en marcha»: te lleva por etapas (tus datos, lo que ofreces, precios, lo que ve la familia y una prueba final) y cada paso se marca solo. Si aún no tienes planes, «Partir con un ejemplo» los crea con tus precios, y «Crear por mí» arma tus enlaces oficiales. Lo recomendado y lo opcional no te frenan. Si la cierras, vuelve con «Ver guía de puesta en marcha».',
        href: '/dashboard/configuracion', linkText: 'Ir a Configuración',
    },
    {
        category: 'Catálogo y plan',
        q: '¿Cómo comparto mi catálogo de servicios?',
        a: 'En Catálogo de Servicios usa el botón de compartir para generar el enlace del catálogo online o de planes y enviarlo a la familia.',
        href: '/dashboard/gestion-servicios', linkText: 'Catálogo de Servicios',
    },
    {
        category: 'Catálogo y plan',
        q: '¿Cómo pruebo precios nuevos antes de cambiarlos?',
        a: 'En Indicadores → Simulador de precios escribe los precios nuevos o agrega planes, revisa cuántos planes de cada tipo simular al mes (vienen de tus ventas reales) y compara ventas, ganancia y participación. Con «Simular con» puedes elegir otra tabla de precios: tus ventas pasan solas a sus rangos y precios. Al simular puedes indicar cuántas familias pasarían a otro plan, y el resultado muestra qué pasa si vendes otra cantidad y cuánto puede bajar cada plan. Puedes guardar cada simulación y descargarla en PDF con lo que vendiste, los planes nuevos (de todos o de un grupo) y la comparación «Antes y ahora»; tus planes y tu catálogo no cambian.',
        href: '/dashboard/indicadores/simulador', linkText: 'Simulador de precios',
    },
    {
        category: 'Catálogo y plan',
        q: '¿Cómo pago o cambio mi plan?',
        a: 'En Configuración → Plan y pagos elige un plan y la forma de pago. Mensual: autorizas tu tarjeta una vez en Mercado Pago y se cobra solo cada mes; lo cancelas cuando quieras. Anual: un solo pago por 12 meses, sin cobros automáticos. Si subes de plan pagas solo la diferencia por los días que te quedan y cambia al tiro; si bajas, el cambio parte cuando termina lo que ya pagaste. También puedes pagar por transferencia. Si tu plan vence tienes 7 días para pagar antes de que se pausen sus funciones; tus datos no se borran.',
        href: '/dashboard/configuracion?seccion=plan', linkText: 'Plan y pagos',
    },
    {
        category: 'Catálogo y plan',
        q: '¿Por qué veo «no incluida en tu plan»?',
        a: 'Esa función no forma parte de tu plan actual. En Configuración → Facturación ves tu plan, lo que incluye cada uno y cómo cambiarte.',
        href: '/dashboard/configuracion?seccion=plan', linkText: 'Facturación',
    },
];
