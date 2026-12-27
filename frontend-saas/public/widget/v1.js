/* =========================================================================
 * Vinzer · Widget Embebible v1
 * -------------------------------------------------------------------------
 * Modos de uso (generados desde el panel Admin → Widgets Web):
 *
 * 1) Catálogo + Seguimiento (por defecto):
 *   <div id="vinzer-widget-root"
 *        data-vinzer-key="pk_vinzer_live_xxx"
 *        data-vinzer-api="https://app.vinzer.cl"></div>
 *   <script src="https://app.vinzer.cl/widget/v1.js" defer></script>
 *
 * 2) Últimas Mascotas / En Memoria:
 *   <div id="vinzer-pets-widget"
 *        data-vinzer-section="pets"
 *        data-vinzer-limit="8"
 *        data-vinzer-key="pk_vinzer_live_xxx"
 *        data-vinzer-api="https://app.vinzer.cl"></div>
 *   <script src="https://app.vinzer.cl/widget/v1.js" defer></script>
 *
 * Opcional: data-vinzer-section="catalog" (solo catálogo) | "tracking" (solo seguimiento),
 *           data-vinzer-color="#0E7490" (color de acento, hex).
 * Páginas que agregan el contenedor después de cargar (SPA): window.VinzerWidget.mount().
 *
 * Se dibuja dentro de un Shadow DOM: los estilos del sitio no deforman el widget
 * y los del widget no tocan el sitio. Usa la tipografía del sitio (no carga
 * fuentes externas). Todo texto se escapa y solo se enlazan URLs http(s).
 * ========================================================================= */
(function () {
    "use strict";

    if (window.__vinzerWidgetV1Loaded) return;
    window.__vinzerWidgetV1Loaded = true;

    var CELESTE = "#0284C7";
    var CELESTE_BRIGHT = "#19B5FE";
    var DORADO = "#E0B84D";

    var CSS = [
        ":host{display:block}",
        ".vinzer-w{--vc:" + CELESTE_BRIGHT + ";--vcd:" + CELESTE + ";--vd:" + DORADO + ";font-family:inherit;color:#0f172a;line-height:1.5;max-width:1120px;margin:0 auto;-webkit-font-smoothing:antialiased;text-align:left}",
        ".vinzer-w *{box-sizing:border-box}",
        ".vinzer-w img{max-width:100%}",
        ".vinzer-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}",
        /* Encabezado de sección */
        ".vinzer-head{display:flex;align-items:center;gap:12px;margin:0 0 18px}",
        ".vinzer-dot{width:34px;height:34px;border-radius:11px;display:flex;align-items:center;justify-content:center;background:rgba(2,132,199,.1);color:var(--vcd);flex:none}",
        ".vinzer-head h3{font-size:19px;font-weight:800;margin:0;letter-spacing:-.01em;color:#0f172a;line-height:1.3}",
        ".vinzer-sub{display:block;font-size:12px;color:#64748b;font-weight:500}",
        ".vinzer-count{margin-left:auto;font-size:12px;font-weight:700;color:#64748b;background:#f1f5f9;border-radius:999px;padding:3px 10px}",
        ".vinzer-group{margin-bottom:34px}",
        ".vinzer-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:18px}",
        /* Tarjetas */
        ".vinzer-card{position:relative;border:1px solid #e2e8f0;border-radius:24px;background:#fff;padding:18px;display:flex;flex-direction:column;gap:10px;box-shadow:0 4px 14px -4px rgba(15,23,42,.05);transition:transform .25s ease,box-shadow .25s ease,border-color .25s ease;overflow:hidden}",
        ".vinzer-card:hover{transform:translateY(-4px);box-shadow:0 18px 40px -12px rgba(15,23,42,.16);border-color:rgba(25,181,254,.5)}",
        ".vinzer-thumb{position:relative;width:100%;aspect-ratio:16/10;border-radius:13px;overflow:hidden;background:linear-gradient(135deg,#f1f5f9,#e2e8f0)}",
        ".vinzer-thumb img{width:100%;height:100%;object-fit:cover;display:block}",
        ".vinzer-thumb .vinzer-badge{position:absolute;top:10px;left:10px}",
        ".vinzer-card h4{margin:0;font-size:16px;font-weight:800;color:#0f172a;letter-spacing:-.01em;line-height:1.3}",
        ".vinzer-desc{margin:0;font-size:13px;color:#64748b;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}",
        ".vinzer-spacer{flex:1}",
        ".vinzer-note{margin:0;font-size:12px;font-weight:600;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:6px 10px}",
        ".vinzer-chips{display:flex;flex-wrap:wrap;gap:6px}",
        ".vinzer-chip{font-size:11px;font-weight:600;color:#0369a1;background:rgba(25,181,254,.1);border-radius:999px;padding:3px 9px}",
        ".vinzer-chip.more{color:#64748b;background:#f1f5f9}",
        ".vinzer-foot{display:flex;align-items:flex-end;justify-content:space-between;gap:8px;margin-top:4px;padding-top:12px;border-top:1px solid #f1f5f9}",
        ".vinzer-price{font-weight:800;font-size:17px;color:#0f172a;line-height:1.2}",
        ".vinzer-price small{display:block;font-size:10px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:.08em;margin-bottom:2px}",
        ".vinzer-price s{display:block;font-size:12px;font-weight:600;color:#94a3b8}",
        ".vinzer-price .vinzer-quote{font-size:15px;color:#0369a1}",
        ".vinzer-cta{display:inline-flex;align-items:center;gap:5px;padding:8px 14px;border-radius:12px;font-size:12px;font-weight:800;text-decoration:none;background:var(--vcd);color:#fff;transition:background .2s,color .2s;white-space:nowrap}",
        ".vinzer-cta:hover,.vinzer-cta:focus-visible{background:#0369A1;color:#fff}",
        ".vinzer-w a:focus-visible,.vinzer-w button:focus-visible,.vinzer-w input:focus-visible{outline:2px solid var(--vc);outline-offset:2px}",
        ".vinzer-badge{display:inline-block;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;border-radius:999px;padding:4px 10px;background:#fff;color:#0f172a;box-shadow:0 2px 8px rgba(15,23,42,.15)}",
        ".vinzer-tags{display:flex;flex-wrap:wrap;gap:6px}",
        ".vinzer-pill{font-size:11px;font-weight:700;border-radius:999px;padding:3px 9px}",
        ".vinzer-pill.order{color:#6d28d9;background:#f5f3ff}",
        ".vinzer-pill.out{color:#b91c1c;background:#fef2f2}",
        ".vinzer-pill.off{color:#047857;background:#ecfdf5}",
        ".vinzer-pill.kg{color:#475569;background:#f1f5f9}",
        /* Plan */
        ".vinzer-card.vinzer-plan{border-color:#e2e8f0;background:#fff}",
        ".vinzer-card.vinzer-plan:before{content:'';position:absolute;top:0;left:0;right:0;height:4px;background:var(--vcd)}",
        ".vinzer-tag{align-self:flex-start;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.1em;color:#fff;background:var(--vcd);border-radius:999px;padding:4px 10px}",
        ".vinzer-card.vinzer-featured{border-color:var(--vd);box-shadow:0 10px 30px -12px rgba(224,184,77,.45)}.vinzer-card.vinzer-plan.vinzer-featured:before{background:var(--vd)}.vinzer-featured .vinzer-tag{background:var(--vd);color:#020210}",
        /* Seguimiento */
        ".vinzer-track-wrap{border-radius:24px;box-shadow:0 24px 50px -20px rgba(2,2,16,.45)}",
        ".vinzer-track{border-radius:24px;background:#020210;border:1px solid rgba(255,255,255,.1);color:#fff;padding:26px;position:relative;overflow:hidden}",
        ".vinzer-track:after{content:'';position:absolute;width:280px;height:280px;right:-90px;top:-120px;border-radius:50%;background:radial-gradient(circle,rgba(25,181,254,.25),transparent 70%);pointer-events:none}",
        ".vinzer-eyebrow{display:inline-flex;align-items:center;gap:7px;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.12em;color:var(--vd);margin-bottom:10px}",
        ".vinzer-track h4{margin:0 0 6px;font-size:22px;font-weight:800;letter-spacing:-.02em;color:#fff;line-height:1.25}",
        ".vinzer-track p{margin:0 0 18px;font-size:14px;color:#94a3b8;max-width:520px}",
        ".vinzer-row{display:flex;gap:10px;flex-wrap:wrap;position:relative;z-index:1}",
        ".vinzer-field{position:relative;flex:1;min-width:200px}",
        ".vinzer-field svg{position:absolute;left:14px;top:50%;transform:translateY(-50%);color:#64748b}",
        ".vinzer-row input{width:100%;height:52px;padding:0 14px 0 42px;border:1px solid rgba(255,255,255,.14);border-radius:14px;font-size:16px;background:rgba(255,255,255,.06);color:#fff;font-family:inherit;font-weight:600;letter-spacing:.04em;outline:none;transition:border-color .2s,box-shadow .2s;text-transform:uppercase}",
        ".vinzer-row input::placeholder{color:#64748b;letter-spacing:normal;font-weight:500;text-transform:none}",
        ".vinzer-row input:focus{border-color:var(--vc);box-shadow:0 0 0 4px rgba(25,181,254,.18)}",
        ".vinzer-row button{height:52px;padding:0 24px;border:0;border-radius:14px;background:var(--vc);color:#020210;font-weight:800;font-size:14px;font-family:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:8px;transition:filter .2s,transform .1s}",
        ".vinzer-row button:hover{filter:brightness(1.08)}",
        ".vinzer-row button:active{transform:scale(.98)}",
        ".vinzer-row button:disabled{opacity:.6;cursor:not-allowed}",
        ".vinzer-result{margin-top:18px;position:relative;z-index:1}",
        ".vinzer-result:empty{display:none}",
        ".vinzer-status{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:16px 18px}",
        ".vinzer-status-main{display:flex;align-items:center;gap:14px;min-width:200px;flex:1}",
        ".vinzer-ic{width:52px;height:52px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;background:var(--vc);color:#020210;overflow:hidden;border:2px solid rgba(25,181,254,.45)}",
        ".vinzer-ic img{width:100%;height:100%;object-fit:cover;display:block}",
        ".vinzer-st-label{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#94a3b8}",
        ".vinzer-st-val{font-size:17px;font-weight:800;color:#fff}",
        ".vinzer-st-stage{font-size:13px;color:var(--vc);font-weight:700;margin-top:2px}",
        ".vinzer-prog{width:100%;max-width:220px;height:6px;background:rgba(255,255,255,.1);border-radius:999px;overflow:hidden;margin-top:8px}",
        ".vinzer-prog-bar{height:100%;background:var(--vc);border-radius:999px;transition:width .5s ease}",
        ".vinzer-track-link{display:inline-flex;align-items:center;gap:7px;padding:10px 16px;border-radius:12px;background:rgba(25,181,254,.16);border:1px solid rgba(25,181,254,.4);color:#7dd3fc;font-size:13px;font-weight:700;text-decoration:none;transition:all .2s;white-space:nowrap}",
        ".vinzer-track-link:hover{background:var(--vc);color:#020210;border-color:var(--vc)}",
        ".vinzer-msg{font-size:14px;color:#cbd5e1;padding:4px 2px}",
        ".vinzer-msg.err{color:#fca5a5}",
        /* Últimas mascotas */
        ".vinzer-pets-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:16px}",
        ".vinzer-pet-card{position:relative;border:1px solid #e2e8f0;border-radius:24px;background:#fff;padding:20px 16px 16px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;box-shadow:0 4px 16px -4px rgba(15,23,42,.05);transition:transform .25s ease,box-shadow .25s ease,border-color .25s ease;overflow:hidden}",
        ".vinzer-pet-card:hover{transform:translateY(-4px);box-shadow:0 16px 34px -12px rgba(2,132,199,.16);border-color:rgba(25,181,254,.45)}",
        ".vinzer-pet-card:before{content:'';position:absolute;top:0;left:0;right:0;height:3px;background:var(--vc);opacity:.85}",
        ".vinzer-pet-avatar{width:88px;height:88px;border-radius:50%;padding:3px;background:rgba(25,181,254,.45);box-shadow:0 8px 20px -6px rgba(2,132,199,.2);margin-bottom:4px}",
        ".vinzer-pet-avatar-in{width:100%;height:100%;border-radius:50%;overflow:hidden;background:linear-gradient(135deg,#f0f9ff,#e0f2fe);display:flex;align-items:center;justify-content:center;color:#0284c7;border:2px solid #fff}",
        ".vinzer-pet-avatar-in img{width:100%;height:100%;object-fit:cover;display:block}",
        ".vinzer-pet-name{margin:0;font-size:16px;font-weight:800;color:#0f172a;letter-spacing:-.01em;line-height:1.25}",
        ".vinzer-pet-meta{margin:0;font-size:12px;font-weight:500;color:#64748b;text-transform:capitalize}",
        ".vinzer-pet-date{display:inline-flex;align-items:center;gap:5px;margin-top:4px;padding:4px 10px;border-radius:999px;background:#f1f5f9;border:1px solid #e2e8f0;font-size:11px;font-weight:700;color:#475569;letter-spacing:.02em}",
        ".vinzer-pet-date span{color:#b45309}",
        ".vinzer-pet-memlink{margin-top:4px;font-size:12px;font-weight:700;color:var(--vcd);text-decoration:none;display:inline-flex;align-items:center;gap:4px}",
        ".vinzer-pet-memlink:hover{text-decoration:underline}",
        /* Estados */
        ".vinzer-empty{font-size:14px;color:#64748b;padding:10px 0}",
        ".vinzer-skel{border:1px solid #e8edf3;border-radius:18px;height:210px;background:linear-gradient(100deg,#f8fafc 30%,#eef2f7 50%,#f8fafc 70%);background-size:200% 100%;animation:vinzer-sk 1.2s infinite}",
        "@keyframes vinzer-sk{0%{background-position:200% 0}100%{background-position:-200% 0}}",
        ".vinzer-error-box{font-size:14px;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;border-radius:14px;padding:14px 16px}",
        /* Marca */
        ".vinzer-brand{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:26px;font-size:11px;font-weight:700;color:#94a3b8;letter-spacing:.04em}",
        ".vinzer-brand a{color:#0284C7;text-decoration:none;font-weight:800}",
        "@media (max-width:520px){.vinzer-track{padding:20px}.vinzer-track h4{font-size:19px}.vinzer-row button{width:100%;justify-content:center}}",
        "@media (prefers-reduced-motion:reduce){.vinzer-card,.vinzer-pet-card,.vinzer-prog-bar{transition:none}.vinzer-card:hover,.vinzer-pet-card:hover{transform:none}.vinzer-skel{animation:none}}"
    ].join("");

    var ICON_SEARCH = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    var PAW_PATH = '<circle cx="5.5" cy="11" r="2"/><circle cx="9.5" cy="6" r="2"/><circle cx="14.5" cy="6" r="2"/><circle cx="18.5" cy="11" r="2"/><path d="M12 11c-2.5 0-4.5 2-4.5 4 0 1.6 1.2 2.5 2.7 2.5.9 0 1.2-.4 1.8-.4s.9.4 1.8.4c1.5 0 2.7-.9 2.7-2.5 0-2-2-4-4.5-4z"/>';
    var ICON_PAW = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + PAW_PATH + '</svg>';
    var ICON_PAW_LG = '<svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + PAW_PATH + '</svg>';
    var ICON_CHECK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
    var ICON_TAG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 7v5l9 9 5-5-9-9H3z"/><circle cx="7" cy="11" r="1.5" fill="currentColor" stroke="none"/></svg>';
    var ICON_BOX = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8 12 3 3 8l9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/></svg>';
    var ICON_STAR = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.6 6.3L21 9l-4.8 4.2L17.6 20 12 16.5 6.4 20l1.4-6.8L3 9l6.4-.7z"/></svg>';
    var ICON_HEART = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';

    function esc(s) {
        return String(s == null ? "" : s)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }
    /** Solo URLs http(s) absolutas: nunca javascript:, data: ni rutas relativas al sitio del cliente. */
    function safeUrl(u) {
        if (!u) return "";
        try {
            var url = new URL(String(u));
            return (url.protocol === "https:" || url.protocol === "http:") ? url.href : "";
        } catch (e) { return ""; }
    }
    /** Precio en CLP; vacío (= «Consultar») si no hay o es 0. */
    function clp(v) {
        if (v === null || v === undefined || v === "" || isNaN(v) || Number(v) <= 0) return "";
        try { return "$" + Math.round(Number(v)).toLocaleString("es-CL"); } catch (e) { return "$" + v; }
    }
    function img(src, alt) {
        var u = safeUrl(src);
        return u ? '<img src="' + esc(u) + '" alt="' + esc(alt) + '" loading="lazy" decoding="async">' : "";
    }
    function link(href, cls, text, label) {
        var u = safeUrl(href);
        if (!u) return "";
        return '<a class="' + cls + '" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer"' +
            (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + text + '</a>';
    }

    function whatsappUrl(tenant, itemName) {
        var digits = String((tenant && tenant.phone) || "").replace(/\D/g, "");
        if (digits.length < 8) return "";
        if (digits.length === 9 && digits.charAt(0) === "9") digits = "56" + digits; // celular chileno sin código
        return "https://wa.me/" + digits + "?text=" + encodeURIComponent("Hola, me gustaría consultar por: " + (itemName || "sus servicios"));
    }

    function priceBlock(caption, value, extra) {
        if (!value) return '<span class="vinzer-price"><small>Precio</small><span class="vinzer-quote">Consultar</span></span>';
        return '<span class="vinzer-price"><small>' + esc(caption) + '</small>' + (extra || "") + esc(value) + '</span>';
    }

    function chips(list) {
        if (!list || !list.length) return "";
        var shown = list.slice(0, 4).map(function (s) { return '<span class="vinzer-chip">' + esc(s) + '</span>'; }).join("");
        if (list.length > 4) shown += '<span class="vinzer-chip more">+' + (list.length - 4) + ' más</span>';
        return '<div class="vinzer-chips">' + shown + '</div>';
    }

    function planCard(p, tenant) {
        var price;
        if (p.precio_texto) price = '<span class="vinzer-price"><small>Valor</small>' + esc(p.precio_texto) + '</span>';
        else price = priceBlock(p.desde ? "Desde" : "Valor", clp(p.precio));
        var cta = link(tenant.form_url || whatsappUrl(tenant, p.nombre), "vinzer-cta", "Solicitar →", "Solicitar " + (p.nombre || "plan"));
        var pesos = [p.peso_minimo ? "Desde " + p.peso_minimo + " kg" : "", p.peso_maximo ? (p.peso_minimo ? "hasta " : "Hasta ") + p.peso_maximo + " kg" : ""].join(" ").trim();
        var tags = pesos ? '<div class="vinzer-tags"><span class="vinzer-pill kg">' + esc(pesos) + '</span></div>' : "";
        return (
            '<article class="vinzer-card vinzer-plan' + (p.destacado ? ' vinzer-featured' : '') + '">' +
            (p.imagen ? '<div class="vinzer-thumb">' + img(p.imagen, p.nombre) + '</div>' : '') +
            '<span class="vinzer-tag">' + (p.destacado ? 'Más solicitado' : 'Plan') + '</span>' +
            '<h4>' + esc(p.nombre) + '</h4>' +
            (p.descripcion ? '<p class="vinzer-desc">' + esc(p.descripcion) + '</p>' : '') +
            chips(p.servicios) + tags +
            (p.nota ? '<p class="vinzer-note">' + esc(p.nota) + '</p>' : '') +
            '<div class="vinzer-spacer"></div>' +
            '<div class="vinzer-foot">' + price + cta + '</div>' +
            '</article>'
        );
    }

    function serviceCard(s, tenant) {
        var price = s.precio_a_cotizar
            ? '<span class="vinzer-price"><small>Precio</small><span class="vinzer-quote">A cotizar</span></span>'
            : priceBlock("Valor", clp(s.precio));
        var cta = link(whatsappUrl(tenant, s.nombre) || tenant.form_url, "vinzer-cta", "Consultar →", "Consultar por " + (s.nombre || "servicio"));
        return (
            '<article class="vinzer-card">' +
            (s.imagen ? '<div class="vinzer-thumb">' + img(s.imagen, s.nombre) + '</div>' : '') +
            '<h4>' + esc(s.nombre) + '</h4>' +
            (s.descripcion ? '<p class="vinzer-desc">' + esc(s.descripcion) + '</p>' : '') +
            (s.nota ? '<p class="vinzer-note">' + esc(s.nota) + '</p>' : '') +
            '<div class="vinzer-spacer"></div>' +
            '<div class="vinzer-foot">' + price + cta + '</div>' +
            '</article>'
        );
    }

    function productCard(p, tenant) {
        var available = p.disponible !== false;
        var tags = [];
        if (p.a_pedido) tags.push('<span class="vinzer-pill order">A pedido</span>');
        else if (!available) tags.push('<span class="vinzer-pill out">Agotado</span>');
        if (p.descuento) tags.push('<span class="vinzer-pill off">-' + esc(Math.round(p.descuento)) + '%</span>');
        var price = priceBlock("Valor", clp(p.precio), p.precio_original ? '<s>' + esc(clp(p.precio_original)) + '</s>' : "");
        var href = available ? (tenant.products_url || whatsappUrl(tenant, p.nombre)) : whatsappUrl(tenant, p.nombre);
        var cta = link(href, "vinzer-cta", available && tenant.products_url ? "Ver →" : "Consultar →", "Ver " + (p.nombre || "producto"));
        return (
            '<article class="vinzer-card">' +
            '<div class="vinzer-thumb">' + img(p.imagen, p.nombre) +
            (p.etiqueta ? '<span class="vinzer-badge">' + esc(p.etiqueta) + '</span>' : '') + '</div>' +
            '<h4>' + esc(p.nombre) + '</h4>' +
            (p.descripcion ? '<p class="vinzer-desc">' + esc(p.descripcion) + '</p>' : '') +
            (tags.length ? '<div class="vinzer-tags">' + tags.join("") + '</div>' : '') +
            (p.nota ? '<p class="vinzer-note">' + esc(p.nota) + '</p>' : '') +
            '<div class="vinzer-spacer"></div>' +
            '<div class="vinzer-foot">' + price + cta + '</div>' +
            '</article>'
        );
    }

    function group(title, icon, items, render, tenant) {
        if (!items || !items.length) return "";
        return (
            '<section class="vinzer-group" aria-label="' + esc(title) + '">' +
            '<div class="vinzer-head"><span class="vinzer-dot">' + icon + '</span><h3>' + esc(title) + '</h3>' +
            '<span class="vinzer-count">' + items.length + '</span></div>' +
            '<div class="vinzer-grid">' + items.map(function (it) { return render(it, tenant); }).join("") + '</div>' +
            '</section>'
        );
    }

    /** Imagen que no carga: se quita su recuadro (en vez de dejar un cuadro gris vacío). */
    function hideBroken(container) {
        var imgs = container.querySelectorAll(".vinzer-thumb img,.vinzer-ic img,.vinzer-pet-avatar-in img");
        Array.prototype.forEach.call(imgs, function (im) {
            im.addEventListener("error", function () {
                var thumb = im.closest(".vinzer-thumb");
                if (thumb && !thumb.querySelector(".vinzer-badge")) thumb.parentNode.removeChild(thumb);
                else im.parentNode.removeChild(im);
            });
        });
    }

    function renderCatalog(container, data) {
        var t = data.tenant || {};
        var html =
            group("Planes", ICON_STAR, data.plans, planCard, t) +
            group("Servicios", ICON_TAG, data.services, serviceCard, t) +
            group("Productos", ICON_BOX, data.products, productCard, t);
        container.innerHTML = html || '<p class="vinzer-empty">No hay servicios publicados por ahora.</p>';
        hideBroken(container);
    }

    function renderRecentPets(container, data) {
        var list = (data && data.mascotas) ? data.mascotas : [];
        if (!list.length) {
            container.innerHTML = '<p class="vinzer-empty">Aún no hay mascotas para mostrar.</p>';
            return;
        }
        var cards = list.map(function (pet) {
            var avatar = img(pet.imagen, pet.nombre) || ICON_PAW_LG;
            var meta = [pet.especie, pet.raza].filter(Boolean).join(" · ");
            return (
                '<article class="vinzer-pet-card">' +
                '<div class="vinzer-pet-avatar"><div class="vinzer-pet-avatar-in">' + avatar + '</div></div>' +
                '<h4 class="vinzer-pet-name">' + esc(pet.nombre) + '</h4>' +
                (meta ? '<p class="vinzer-pet-meta">' + esc(meta) + '</p>' : '') +
                (pet.fecha_fallecimiento ? '<div class="vinzer-pet-date"><span aria-hidden="true">✦</span> ' + esc(pet.fecha_fallecimiento) + '</div>' : '') +
                link(pet.memorial_url, "vinzer-pet-memlink", "Ver memorial →", "Ver memorial de " + (pet.nombre || "la mascota")) +
                '</article>'
            );
        }).join("");
        container.innerHTML =
            '<section class="vinzer-group" aria-label="En memoria">' +
            '<div class="vinzer-head"><span class="vinzer-dot">' + ICON_HEART + '</span>' +
            '<div><h3>En Memoria</h3><span class="vinzer-sub">Últimas mascotas acompañadas</span></div>' +
            '<span class="vinzer-count">' + list.length + '</span></div>' +
            '<div class="vinzer-pets-grid">' + cards + '</div>' +
            '</section>';
        hideBroken(container);
    }

    function skeleton(title, n) {
        var s = "";
        for (var i = 0; i < n; i++) s += '<div class="vinzer-skel"></div>';
        return '<div class="vinzer-group" aria-busy="true"><div class="vinzer-head"><span class="vinzer-dot">' + ICON_PAW +
            '</span><h3>' + esc(title) + '</h3></div><div class="vinzer-grid">' + s + '</div></div>';
    }

    function errorText(status, what) {
        if (status === 429) return "Hay muchas consultas en este momento. Intenta de nuevo en un minuto.";
        if (status === 401 || status === 403) return "Este " + what + " no está disponible en este sitio.";
        return "No se pudo cargar " + (what === "catálogo" ? "el catálogo" : "la información") + " en este momento.";
    }

    function getJson(url) {
        return fetch(url, { credentials: "omit" }).then(function (r) {
            if (!r.ok) { var e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
            return r.json();
        });
    }

    function brandFooter(show) {
        if (!show) return "";
        return '<div class="vinzer-brand">' + ICON_PAW + ' Con tecnología de <a href="https://vinzer.cl/?utm_source=widget" target="_blank" rel="noopener noreferrer">Vinzer</a></div>';
    }

    function renderTrackingResult(result, d) {
        var icon = img(d.imagen, d.mascota || "Mascota") || ICON_CHECK;
        var prog = typeof d.progreso === "number" ? Math.max(0, Math.min(100, d.progreso)) : 0;
        result.innerHTML =
            '<div class="vinzer-status">' +
            '<div class="vinzer-status-main"><span class="vinzer-ic">' + icon + '</span>' +
            '<div><div class="vinzer-st-label">' + (d.mascota ? esc(d.mascota) + ' · ' : '') + 'Estado del servicio</div>' +
            '<div class="vinzer-st-val">' + esc(d.status || "En proceso") + '</div>' +
            (d.etapa ? '<div class="vinzer-st-stage">Etapa actual: ' + esc(d.etapa) + '</div>' : '') +
            (prog > 0 ? '<div class="vinzer-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + prog + '"><div class="vinzer-prog-bar" style="width:' + prog + '%"></div></div>' : '') +
            '</div></div>' +
            link(d.tracking_url, "vinzer-track-link", "Ver seguimiento en vivo →") +
            '</div>';
        hideBroken(result);
    }

    function setupTracking(section, src) {
        var input = section.querySelector(".vinzer-code");
        var button = section.querySelector(".vinzer-btn");
        var result = section.querySelector(".vinzer-result");

        function msg(text, err) { result.innerHTML = '<div class="vinzer-msg' + (err ? ' err' : '') + '">' + esc(text) + '</div>'; }

        function search() {
            var code = (input.value || "").trim().toUpperCase();
            if (!code) { msg("Ingresa tu código de seguimiento."); input.focus(); return; }
            if (!/^[A-Z0-9_-]{4,64}$/.test(code)) { msg("El código solo tiene letras y números. Revísalo e inténtalo de nuevo.", true); return; }
            button.disabled = true;
            msg("Buscando…");
            src.tracking(code)
                .then(function (d) { renderTrackingResult(result, d); })
                .catch(function (e) {
                    msg(e && e.message === "preview"
                        ? "Vista previa: solo se puede consultar el código de ejemplo."
                        : e && e.status === 404
                            ? "No encontramos un seguimiento con ese código. Revísalo e inténtalo de nuevo."
                            : errorText(e && e.status, "seguimiento"), true);
                })
                .then(function () { button.disabled = false; });
        }
        button.addEventListener("click", search);
        input.addEventListener("keydown", function (e) { if (e.key === "Enter") search(); });
        return { input: input, search: search };
    }

    function trackingBlock() {
        return '<div class="vinzer-track-wrap"><div class="vinzer-track">' +
            '<span class="vinzer-eyebrow">' + ICON_PAW + ' Seguimiento en tiempo real</span>' +
            '<h4>Sigue el proceso de tu mascota</h4>' +
            '<p>Ingresa el código que te entregó el crematorio para ver la etapa actual y abrir el seguimiento en vivo.</p>' +
            '<div class="vinzer-row"><div class="vinzer-field">' + ICON_SEARCH +
            '<label class="vinzer-sr" for="vinzer-code">Código de seguimiento</label>' +
            '<input id="vinzer-code" class="vinzer-code" type="text" maxlength="64" placeholder="Ej: HNIHLZULB3" autocomplete="off" autocapitalize="characters" spellcheck="false"></div>' +
            '<button class="vinzer-btn" type="button">' + ICON_SEARCH + ' Buscar</button></div>' +
            '<div class="vinzer-result" aria-live="polite"></div>' +
            '</div></div>';
    }

    /** parts: {catalog, tracking}. Con solo seguimiento no se pide el catálogo. */
    function initCatalog(root, src, parts) {
        root.innerHTML =
            (parts.catalog ? '<div class="vinzer-products-section">' + skeleton("Cargando…", 3) + '</div>' : '') +
            (parts.tracking ? trackingBlock() : '') +
            '<div class="vinzer-brand-slot"></div>';

        var tracker = parts.tracking ? setupTracking(root.querySelector(".vinzer-track"), src) : null;
        if (tracker && src.trackingSample) {
            tracker.input.value = src.trackingSample;
            tracker.search();
        }
        src.catalog()
            .then(function (data) {
                if (parts.catalog) renderCatalog(root.querySelector(".vinzer-products-section"), data);
                root.querySelector(".vinzer-brand-slot").innerHTML = brandFooter(data.tenant && data.tenant.show_vinzer_brand);
            })
            .catch(function (err) {
                if (parts.catalog) root.querySelector(".vinzer-products-section").innerHTML =
                    '<div class="vinzer-error-box">' + esc(errorText(err && err.status, "catálogo")) + '</div>';
                if (window.console) console.error("[Vinzer Widget]", err);
            });
    }

    function initPets(root, src) {
        root.innerHTML = '<div class="vinzer-pets-section">' + skeleton("Cargando…", 4) + '</div><div class="vinzer-brand-slot"></div>';
        var section = root.querySelector(".vinzer-pets-section");
        src.pets()
            .then(function (data) {
                renderRecentPets(section, data);
                root.querySelector(".vinzer-brand-slot").innerHTML = brandFooter(data.show_vinzer_brand);
            })
            .catch(function (err) {
                section.innerHTML = '<div class="vinzer-error-box">' + esc(errorText(err && err.status, "contenido")) + '</div>';
                if (window.console) console.error("[Vinzer Pets Widget]", err);
            });
    }

    function scriptOrigin() {
        var s = document.currentScript;
        try { return s && s.src ? new URL(s.src).origin : ""; } catch (e) { return ""; }
    }
    var SCRIPT_ORIGIN = scriptOrigin();

    function limitOf(host) {
        var limit = parseInt(host.getAttribute("data-vinzer-limit") || "8", 10);
        if (isNaN(limit) || limit < 1) limit = 8;
        return Math.min(limit, 24);
    }

    /** Origen de datos: la API (sitio real) o datos entregados (vista previa del panel). */
    function apiSource(cfg, host) {
        var q = "api_key=" + encodeURIComponent(cfg.key);
        return {
            catalog: function () { return getJson(cfg.api + "/api/public/widget/products-services?" + q); },
            pets: function () { return getJson(cfg.api + "/api/public/widget/recent-pets?limit=" + limitOf(host) + "&" + q); },
            tracking: function (code) { return getJson(cfg.api + "/api/public/widget/tracking/" + encodeURIComponent(code) + "?" + q); }
        };
    }

    function dataSource(data, host) {
        var sample = data.tracking || null;
        return {
            catalog: function () { return Promise.resolve(data.catalog || { tenant: {}, plans: [], services: [], products: [] }); },
            pets: function () {
                var p = data.pets || { mascotas: [] };
                return Promise.resolve({ show_vinzer_brand: p.show_vinzer_brand, mascotas: (p.mascotas || []).slice(0, limitOf(host)) });
            },
            tracking: function (code) {
                if (sample && String(sample.codigo || "").toUpperCase() === code) return Promise.resolve(sample);
                return Promise.reject(new Error("preview"));
            },
            trackingSample: sample ? String(sample.codigo || "") : ""
        };
    }

    function setupHost(host) {
        var root = host.attachShadow ? (host.shadowRoot || host.attachShadow({ mode: "open" })) : host; // sin Shadow DOM: sin aislamiento
        var style = document.createElement("style");
        style.textContent = CSS;
        var wrap = document.createElement("div");
        wrap.className = "vinzer-w";
        var color = (host.getAttribute("data-vinzer-color") || "").trim();
        if (/^#[0-9a-fA-F]{6}$/.test(color)) {
            wrap.style.setProperty("--vc", color);
            wrap.style.setProperty("--vcd", color);
        }
        root.innerHTML = "";
        root.appendChild(style);
        root.appendChild(wrap);
        return wrap;
    }

    /** data-vinzer-section: (vacío) catálogo + seguimiento · catalog · tracking · pets */
    function render(host, wrap, src) {
        var section = (host.getAttribute("data-vinzer-section") || "").toLowerCase();
        if (section === "pets" || section === "memorials" || host.id === "vinzer-pets-widget") initPets(wrap, src);
        else if (section === "catalog") initCatalog(wrap, src, { catalog: true, tracking: false });
        else if (section === "tracking") initCatalog(wrap, src, { catalog: false, tracking: true });
        else initCatalog(wrap, src, { catalog: true, tracking: true });
    }

    function mount(host) {
        if (host.getAttribute("data-vinzer-mounted") === "1") return;
        host.setAttribute("data-vinzer-mounted", "1");
        var cfg = {
            key: (host.getAttribute("data-vinzer-key") || "").trim(),
            api: (safeUrl(host.getAttribute("data-vinzer-api")) || SCRIPT_ORIGIN).replace(/\/$/, "")
        };
        var wrap = setupHost(host);
        if (!cfg.key || !cfg.api) {
            wrap.innerHTML = '<div class="vinzer-error-box">Falta configurar la clave del widget.</div>';
            return;
        }
        render(host, wrap, apiSource(cfg, host));
    }

    function init() {
        var nodes = document.querySelectorAll("#vinzer-widget-root,#vinzer-pets-widget,[data-vinzer-key]");
        for (var i = 0; i < nodes.length; i++) mount(nodes[i]);
    }

    /** Vista previa (panel de Vinzer): dibuja con datos ya cargados, sin llamar a la API.
     *  data = {catalog, pets, tracking} con el mismo formato que la API. */
    function preview(host, data) {
        host.setAttribute("data-vinzer-mounted", "1");
        render(host, setupHost(host), dataSource(data || {}, host));
    }

    window.VinzerWidget = { mount: init, preview: preview };

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
})();
