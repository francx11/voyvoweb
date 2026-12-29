// Central configuration: environment, paths and tunable constants.
// DATA_DIR/PUBLIC_DIR can be overridden via env (used by the test suite).
require('dotenv').config();

const path = require('path');

// Address of the server that takes the orders when the website is published as
// static files (cloudflare/). Empty: the website takes none.
const ORDERS_API = process.env.ORDERS_API || '';

// Cloudflare has neither a folder nor files to serve.
const ROOT = path.join(typeof __dirname === 'string' ? __dirname : '/', '..');
const PUBLIC_DIR = process.env.PUBLIC_DIR || path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');

module.exports = {
  PORT: Number(process.env.PORT) || 3000,
  PROD: process.env.NODE_ENV === 'production',

  // Feature flags. Online ordering ships OFF: the transitional site (static
  // export on GitHub Pages) has no backend that could take an order, and the
  // flag is the single switch that turns the whole feature on later —
  // it overrides `enabled` in ordering.json, never the other way round.
  FEATURES: {
    ordering: process.env.ORDERING_ENABLED === 'true',
    // Card payment on the website (Stripe). Off on purpose: customers pay at
    // the door, in cash or on the courier's card terminal. Having Stripe keys
    // in .env is not enough to turn it on.
    onlinePayment: process.env.ORDERING_ONLINE_PAYMENT === 'true',
  },

  // Quién es este negocio en las fuentes de fuera. Vive aquí y no en
  // data/config.json porque no se edita desde el panel, y porque el JSON-LD de
  // public/index.html tiene que llevar exactamente lo mismo: el build falla si
  // los dos se separan (assertBusinessData en scripts/build-static.mjs).
  //
  // Las coordenadas son las que Google tiene para la ficha, no las de un clic
  // en el mapa: así el `geo` del schema refuerza la ficha en vez de discutirle
  // dónde está el local. La URL de Maps va por Place ID, que es la forma
  // estable — el enlace de "Compartir" es un acortador y la URL larga arrastra
  // parámetros de sesión.
  BUSINESS: {
    placeId: 'ChIJk6fHXwz_cQ0R2Wk0sAhpZ9s',
    alternateName: 'Voy Volando Santa Fe',
    // Muchas búsquedas de «voy volando» son de locales de otros pueblos.
    disambiguation:
      'Pizzería Voy Volando de Santa Fe (Granada), en C. Cristóbal Colón, 7. No confundir con las pizzerías Voy Volando de otros pueblos.',
    geo: { latitude: 37.19014, longitude: -3.71875 },
    mapsUrl: 'https://www.google.com/maps/place/?q=place_id:ChIJk6fHXwz_cQ0R2Wk0sAhpZ9s',
    sameAs: [
      'https://www.google.com/maps/place/?q=place_id:ChIJk6fHXwz_cQ0R2Wk0sAhpZ9s',
      'https://www.instagram.com/voy_volando_santafe/',
    ],
  },

  // El despliegue de Node ya solo sirve el panel: el escaparate vive en GitHub
  // Pages. Search Console encontró gestion.voyvolandosantafe.com indexado (el
  // PDF de la carta y las fotos en crudo de la galería), compitiendo con el
  // sitio bueno. Con NOINDEX=true ese despliegue pide a los rastreadores que no
  // entren; public/robots.txt no sirve para esto, porque solo vale para el host
  // desde el que se sirve y allí dice Allow: /.
  NOINDEX: process.env.NOINDEX === 'true',

  ROOT,
  PUBLIC_DIR,
  DATA_DIR,
  DIST_DIR: process.env.DIST_DIR || path.join(ROOT, 'dist'),
  ASSETS_DIR: path.join(PUBLIC_DIR, 'assets'),
  GALLERY_DIR: path.join(PUBLIC_DIR, 'assets', 'gallery'),
  MENU_IMG_DIR: path.join(PUBLIC_DIR, 'assets', 'menu'),
  OFFERS_IMG_DIR: path.join(PUBLIC_DIR, 'assets', 'ofertas'),
  SPECIAL_IMG_DIR: path.join(PUBLIC_DIR, 'assets', 'especial'),

  SESSION_TTL: 8 * 60 * 60 * 1000, // 8h, sliding
  SESSION_COOKIE: 'vv_sess',

  LOGIN_MAX_FAILS: 5,
  LOGIN_WINDOW: 15 * 60 * 1000,

  REVIEWS_CACHE_TTL: 10 * 60 * 1000,

  // Online ordering
  ORDERS_FILE: 'orders.json',
  ORDERING_FILE: 'ordering.json',
  ORDER_PENDING_TTL: 60 * 60 * 1000, // unpaid Stripe orders expire after 1h
  ORDER_MAX_QTY: 20,
  ORDER_MAX_ITEMS: 30,
  ORDER_CONTACT_DAYS: 7, // then the order is deleted, with its name, phone and address
  ORDER_RETENTION_DAYS: 90, // how long we remember (as a hash) that a phone has ordered before
  ONLINE_FILE: 'online.json', // pause, sold out and today's wait (online-state.js)
  TILL_FILE: 'till.json',
  BOT_FILE: 'bot-check.json',
  ORDER_MAX_FAILS: 10, // orders per IP per window
  ORDER_WINDOW: 15 * 60 * 1000,
  ORDER_MAX_WAITING: Number(process.env.ORDER_MAX_WAITING) || 15, // unanswered orders at once; beyond this it is a flood, not a busy night
  ORDER_POW_BITS: Number(process.env.ORDER_POW_BITS) || 17, // work per order (bot-check.js)
  ORDER_POW_TTL: 60 * 60 * 1000,
  PLACES_MAX: 60, // address lookups per visitor in ORDER_WINDOW: each one costs money
  // Fake-order control (src/services/order-guard.js)
  BLOCKED_PHONES_FILE: 'blocked-phones.json',
  ORDER_CONFIRM_NEW: process.env.ORDER_CONFIRM_NEW !== 'false', // call first-time customers
  ORDER_CONFIRM_TTL: 20 * 60 * 1000, // nobody accepted it: expires, never reaches the kitchen
  ORDER_WAIT: { min: 40, max: 45 }, // minutes from order to door when ordering.json does not say
  // The shop's till reads and answers the orders with this token (routes/tpv.js).
  ORDERS_TPV_TOKEN: process.env.ORDERS_TPV_TOKEN || '',
  // Rehearsal server (pnpm prueba): says so on every page, orders are not real.
  ORDERS_TEST_MODE: process.env.ORDERS_TEST_MODE === 'true',
  ORDER_MAX_ACTIVE_PER_PHONE: Number(process.env.ORDER_MAX_ACTIVE_PER_PHONE) || 2,
  ORDER_REVIEW_TOTAL: 60, // € from which even a known customer gets a call, unless ordering.json says other
  ORDER_BLOCK_DAYS: 180,
  ORDER_CANCEL_WINDOW: 5 * 60 * 1000, // self-cancel for orders already paid online
  PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL || 'http://localhost:3000',

  UPLOAD_IMAGE_MAX_BYTES: 15 * 1024 * 1024,
  UPLOAD_IMAGE_MAX_FILES: 30,
  UPLOAD_PDF_MAX_BYTES: 20 * 1024 * 1024,

  IMAGE_MAX_DIMENSION: 1600,
  IMAGE_WEBP_QUALITY: 80,

  // Static export (scripts/build-static.mjs): custom domain written to
  // dist/CNAME, and the files the admin-only half of the site lives in.
  SITE_DOMAIN: process.env.SITE_DOMAIN || 'voyvolandosantafe.com',
  // Google Tag Manager (y, si hiciera falta, GA4 directo). Solo entran en el
  // build estático (scripts/build-static.mjs), que es lo que se publica en el
  // dominio: ni `pnpm dev` ni el despliegue del panel mandan visitas a
  // Analytics. Los IDs son públicos (van en el HTML de cualquier web que los
  // use), por eso viven aquí y no en .env. public/js/consent.js no carga
  // ninguno hasta que el visitante acepta el banner de cookies.
  //
  // GA4 (G-3RFQEGM4YJ) va configurado DENTRO del contenedor de GTM, como
  // "Etiqueta de Google" con el activador Initialization - All Pages. Por eso
  // ga4 está vacío: cargarlo también desde aquí contaría cada visita dos veces.
  ANALYTICS: {
    ga4: process.env.GA_MEASUREMENT_ID ?? '',
    gtm: process.env.GTM_CONTAINER_ID ?? 'GTM-T3G79KW8',
  },
  // Content-Security-Policy del build estático. GitHub Pages no deja poner
  // cabeceras, así que va como <meta http-equiv> en cada página publicada
  // (scripts/build-static.mjs), con el hash SHA-256 de cada <script> inline
  // calculado en build time: nada de 'unsafe-inline' para scripts.
  //
  // Los orígenes de Google son los que pide la documentación de GTM + GA4 y
  // solo se usan tras aceptar el banner. El contenedor no tiene etiquetas de
  // HTML ni JavaScript personalizados; si se añade una, la CSP la bloqueará
  // y habrá que ampliar script-src aquí. style-src lleva 'unsafe-inline' por
  // los atributos style="" (color de etiqueta de la carta, 404).
  // frame-ancestors no funciona en <meta>: el navegador lo ignora.
  CSP: {
    'default-src': ["'self'"],
    'script-src': ["'self'", 'https://*.googletagmanager.com'],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': [
      "'self'",
      'data:',
      'https://*.google-analytics.com',
      'https://*.googletagmanager.com',
    ],
    'font-src': ["'self'"],
    'connect-src': [
      "'self'",
      'https://*.google-analytics.com',
      'https://*.analytics.google.com',
      'https://*.googletagmanager.com',
    ],
    // Mapa del pie (scripts/lib/layout.mjs): el iframe de Google Maps solo se
    // crea cuando el visitante pulsa «Ver mapa» (ui.js), nunca al cargar.
    'frame-src': ['https://www.google.com'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'upgrade-insecure-requests': [],
  },
  ORDERS_API,
  REFERRER_POLICY: 'strict-origin-when-cross-origin',
  STATIC_EXCLUDE: [
    'admin.html',
    'css/admin.css',
    'js/admin.js',
    ...(ORDERS_API
      ? []
      : [
          'pedido.html',
          'js/order-status.js',
          'pedir',
          'pedir/index.html',
          'css/pedir.css',
          'js/pedir.js',
          'js/cart.js',
          'js/checkout.js',
          'js/order-offers.js',
        ]),
  ],
};
