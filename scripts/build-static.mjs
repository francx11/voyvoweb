/* Static export for GitHub Pages.
 *
 * Phase 1 of the migration off WordPress: the site goes live on the official
 * domain with no server behind it. There is no second renderer — this script
 * boots the real Express app on an ephemeral port and freezes every public
 * GET to dist/api/<name>.json, so the shipped HTML/CSS/JS is byte-identical
 * to what the Node deployment serves and the two can never drift.
 *
 * What is left out: the admin panel. And online ordering, unless ORDERS_API says
 * where the server that takes the orders is (cloudflare/): a static host cannot
 * take one. With it, /carta/ takes orders and /pedido.html is published too and only those two
 * pages talk to that server.
 *
 * Usage: pnpm build:static   →   dist/
 */
import './lib/build-env.mjs'; // the first one, see there
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  renderCarta,
  applyCategories,
  renderContacto,
  renderADomicilio,
  render404,
  applyJustEat,
  justEatVisible,
  applyGallery,
  applyHomeMeta,
  applyBusinessTerms,
  applyHeroMode,
  applyFavorites,
  applyOffers,
  galleryVisible,
  cartaItems,
  menuPhoto,
  esc,
} from './lib/pages.mjs';
import { applyLayout, hasLayout, LAYOUT_PAGES } from './lib/layout.mjs';
import { HTML_PAGES, MANIFEST } from './sync-theme.mjs';
import { applySecurityMeta } from './lib/security-meta.mjs';

const require = createRequire(import.meta.url);
const {
  PUBLIC_DIR,
  DIST_DIR,
  SITE_DOMAIN,
  STATIC_EXCLUDE,
  BUSINESS,
  ANALYTICS,
  CSP,
  ORDERS_API,
  REFERRER_POLICY,
} = require('../src/config');
const { applyOrderingBlocks } = require('../src/lib/ordering-blocks');
const { readJSON } = require('../src/lib/json-store');
const { createApp } = require('../src/app');
const { ensureThemeCss, themeColor } = require('../src/services/theme-store');

// Public GETs the storefront makes, mirroring apiUrl() in public/js/main.js.
const ENDPOINTS = [
  'site',
  'menu',
  'monthly-special',
  'offers',
  'stamp-card',
  'gallery',
  'reviews',
  'ordering/config',
  'features',
];

const log = (msg) => console.log(`  ${msg}`);

async function snapshot(base) {
  for (const name of ENDPOINTS) {
    const res = await fetch(`${base}/api/${name}`);
    if (!res.ok) throw new Error(`GET /api/${name} → ${res.status}`);
    const body = await res.json();
    if (name === 'features') body.static = true;
    const file = path.join(DIST_DIR, 'api', `${name}.json`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(body, null, 2));
    log(`api/${name}.json`);
  }
}

async function copyPublic() {
  const skip = new Set(STATIC_EXCLUDE.map((f) => path.join(PUBLIC_DIR, f)));
  await fs.cp(PUBLIC_DIR, DIST_DIR, {
    recursive: true,
    filter: (src) => !skip.has(src),
  });
}

// Two build-time rewrites of the published HTML:
//
//   1. window.VV_STATIC in index.html, so main.js asks for /api/menu.json
//      instead of /api/menu — the one behavioural difference between the two
//      deployments.
//   2. SITE_DOMAIN in every absolute URL of every page. Asset paths are
//      root-relative and carry no domain, but canonical, og:url, og:image and
//      the JSON-LD cannot be: a relative canonical or og:image is ignored by
//      Google and by WhatsApp. The domain they are written with in the source
//      files is taken from index.html's <link rel="canonical">, so the value
//      lives in one place and `SITE_DOMAIN=otro.com pnpm build:static` comes
//      out whole — legal pages included.
async function htmlFiles(dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await htmlFiles(full)));
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

// Without orders no page may say it takes them. After every
// page is written, because the header and the call bar carry both versions.
async function dropOrderingTexts() {
  for (const file of await htmlFiles(DIST_DIR)) {
    const before = await fs.readFile(file, 'utf-8');
    const after = applyOrderingBlocks(before, Boolean(ORDERS_API));
    if (after !== before) await fs.writeFile(file, after);
  }
}

// The two pages that need the orders server get its address, and it gets the menu
// from here: what is seen and what is charged come out of the same build.
const ORDER_PAGES = ['carta/index.html', 'pedido.html'];
async function connectOrders() {
  const { origin } = new URL(ORDERS_API);
  for (const page of ORDER_PAGES) {
    const file = path.join(DIST_DIR, page);
    const html = await fs.readFile(file, 'utf-8');
    const tag = `<script>window.VV_STATIC = true; window.VV_ORDERS_API = ${JSON.stringify(origin)};</script>\n</head>`;
    await fs.writeFile(
      file,
      html.replace('</head>', () => tag)
    );
  }
  CSP['connect-src'].push(origin);
  await fs.mkdir(path.join(DIST_DIR, 'pedir'), { recursive: true });
  // Links shared before the menu and the order were one page.
  await fs.writeFile(
    path.join(DIST_DIR, 'pedir', 'index.html'),
    `<!DOCTYPE html>\n<html lang="es">\n<head>\n  <meta charset="UTF-8">\n  <title>Pizzería Voy Volando</title>\n  <link rel="canonical" href="https://${SITE_DOMAIN}/carta/">\n  <script>location.replace('/carta/' + location.search + location.hash);</script>\n</head>\n<body>\n  <p><a href="/carta/">Ver la carta y pedir</a></p>\n</body>\n</html>\n`
  );
  const { phone } = readJSON('config.json', {}).site || {};
  await fs.writeFile(
    path.join(DIST_DIR, 'pedir', 'datos.json'),
    JSON.stringify({
      menu: readJSON('menu.json', []),
      ordering: readJSON('ordering.json', {}),
      config: { site: { phone } },
    })
  );
}

async function rewriteHtml() {
  const index = path.join(DIST_DIR, 'index.html');
  let html = await fs.readFile(index, 'utf-8');

  const marker = '<script src="/js/main.js"';
  if (!html.includes(marker)) throw new Error('index.html: main.js script tag not found');
  html = html.replace(marker, `<script>window.VV_STATIC = true;</script>\n  ${marker}`);
  html = applyJustEat(html, await readSnapshot('site'));
  html = applyGallery(html, await readSnapshot('site'));
  const offers = await readSnapshot('offers');
  const ordering = await readSnapshot('ordering/config');
  html = applyBusinessTerms(html, ordering);
  html = applyHeroMode(html, { offers, ordering });
  const menu = await readSnapshot('menu');
  html = applyHomeMeta(html, { menu, ordering });
  html = applyFavorites(html, {
    menu,
    site: await readSnapshot('site'),
    ordering,
  });
  html = applyCategories(html, { menu, ordering, site: await readSnapshot('site') });
  html = applyOffers(html, offers, ordering);
  await fs.writeFile(index, html);

  const canonical = html.match(/<link rel="canonical" href="https:\/\/([^/"]+)\//);
  if (!canonical) throw new Error('index.html: <link rel="canonical"> not found');
  const sourceDomain = canonical[1];
  if (sourceDomain === SITE_DOMAIN) return 0;

  let rewritten = 0;
  for (const file of await htmlFiles(DIST_DIR)) {
    const before = await fs.readFile(file, 'utf-8');
    const after = before.replaceAll(`https://${sourceDomain}`, () => {
      rewritten += 1;
      return `https://${SITE_DOMAIN}`;
    });
    if (after !== before) await fs.writeFile(file, after);
  }
  if (!rewritten) throw new Error(`no absolute ${sourceDomain} URL to rewrite`);
  return rewritten;
}

// The old WordPress had real pages at these paths and Google has had them
// indexed since 2024. GitHub Pages cannot issue a 30x, so each one becomes a
// directory with a meta-refresh page: Google treats a 0-second refresh as a
// permanent redirect and the canonical tells it which URL to keep, while a
// visitor arriving from a stale search result lands on the right section
// instead of on a 404.
//
// /carta/ and /contacto/ are NOT here: Search Console shows they still earn
// real traffic (534 and 21 clicks a year), so they keep their own indexable
// page with the content inside — see writeContentPages().
//
// No `noindex` on these stubs on purpose: Google asks not to combine a
// redirect with noindex, because the noindex can end up applied to the target.
const LEGACY_PATHS = {
  galeria: '/#gallery',
  'quienes-somos': '/#story',
  resenas: '/',
};

async function writeLegacyRedirects() {
  for (const [from, to] of Object.entries(LEGACY_PATHS)) {
    const dir = path.join(DIST_DIR, from);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, 'index.html'),
      `<!DOCTYPE html>\n<html lang="es">\n<head>\n  <meta charset="UTF-8">\n  <title>Pizzería Voy Volando</title>\n  <link rel="canonical" href="https://${SITE_DOMAIN}${to.split('#')[0]}">\n  <meta http-equiv="refresh" content="0; url=${to}">\n</head>\n<body>\n  <p>Esta página se ha movido. <a href="${to}">Ir a la página actual</a>.</p>\n  <script>location.replace('${to}');</script>\n</body>\n</html>\n`
    );
  }
  return Object.keys(LEGACY_PATHS).length;
}

// /carta/ and /contacto/ as real, indexable pages.
//
// The storefront is one page with anchored sections and the menu is painted in
// the browser from /api/menu.json, so for Google the whole site is a single
// URL — a #fragment is not indexable on its own. Search Console says /carta/
// brought 534 clicks in 12 months (30 % of the site) and /contacto/ another 21,
// which is more than enough to justify two real URLs.
//
// They are rendered from the JSON snapshot that snapshot() just froze, not
// from data/ directly: whatever the storefront shows is exactly what these
// pages say, with no second source of truth to drift.
async function readSnapshot(name) {
  return JSON.parse(await fs.readFile(path.join(DIST_DIR, 'api', `${name}.json`), 'utf-8'));
}

// La portada lleva su JSON-LD escrito a mano en el HTML y /carta/ y /contacto/
// lo generan desde BUSINESS. Son dos sitios para el mismo dato, y para Google
// una discrepancia ahí son dos negocios distintos. Si alguien mueve las
// coordenadas o cambia la ficha en un lado y se olvida del otro, el build para
// aquí en vez de publicar la contradicción.
async function assertBusinessData() {
  const html = await fs.readFile(path.join(DIST_DIR, 'index.html'), 'utf-8');
  const expected = [
    `"latitude": ${BUSINESS.geo.latitude}`,
    `"longitude": ${BUSINESS.geo.longitude}`,
    BUSINESS.placeId,
    `"alternateName": "${BUSINESS.alternateName}"`,
    BUSINESS.disambiguation,
    ...BUSINESS.sameAs,
  ];
  // Las zonas de reparto de ordering.json, una a una, en el areaServed.
  const ordering = await readSnapshot('ordering/config');
  for (const zone of (ordering.delivery && ordering.delivery.zones) || []) {
    expected.push(`{ "@type": "Place", "name": ${JSON.stringify(zone)} }`);
  }
  const missing = expected.filter((value) => !html.includes(value));
  if (missing.length) {
    throw new Error(
      `index.html no coincide con BUSINESS (src/config.js). Falta: ${missing.join(', ')}`
    );
  }
}

// theme-color vive en el HTML y en el manifest porque el navegador lo lee
// antes de tener CSS, así que es el mismo dato en dos sitios que el de arriba:
// si el tema cambia y nadie ejecuta `pnpm theme:sync`, la barra del navegador
// se publica con la paleta anterior. Mismo remedio, parar en vez de publicar.
async function assertThemeColor() {
  const { light, dark } = themeColor();
  const wrong = [];

  // pedido.html y el panel no se exportan (STATIC_EXCLUDE): theme:sync sí los
  // sincroniza, para el despliegue Node, pero aquí no existen. /carta/ y
  // /contacto/ no están en HTML_PAGES porque no son un fichero estático que
  // theme:sync reescriba — pages.mjs los genera en build time leyendo
  // themeColor() directamente, así que nunca deberían desajustarse. Se
  // comprueban igual: es la misma invariante y el coste es cero.
  const published = [
    ...HTML_PAGES.filter((p) => !STATIC_EXCLUDE.includes(p)),
    'carta/index.html',
    'contacto/index.html',
    'a-domicilio/index.html',
  ];

  for (const page of published) {
    const html = await fs.readFile(path.join(DIST_DIR, page), 'utf-8');
    const found = (html.match(/<meta name="theme-color"[^>]*content="(#[0-9a-fA-F]{6})"/g) || [])
      .map((m) => m.match(/content="(#[0-9a-fA-F]{6})"/)[1].toLowerCase())
      .sort();
    const expected = [light, dark].map((c) => c.toLowerCase()).sort();
    if (found.join() !== expected.join()) {
      wrong.push(`${page} (tiene ${found.join(', ') || 'nada'})`);
    }
  }

  const manifest = JSON.parse(await fs.readFile(path.join(DIST_DIR, MANIFEST), 'utf-8'));
  if (manifest.theme_color?.toLowerCase() !== light.toLowerCase()) {
    wrong.push(`${MANIFEST} (tiene ${manifest.theme_color})`);
  }

  if (wrong.length) {
    throw new Error(
      `theme-color no coincide con el tema activo (claro ${light}, oscuro ${dark}).\n` +
        `  Desajustado en: ${wrong.join(', ')}\n` +
        `  Ejecuta: pnpm theme:sync`
    );
  }
}

// Cabecera y pie de las páginas que se copian de public/, regenerados con los
// datos congelados del build (horario y zonas del pie). Así lo publicado
// siempre lleva el layout actual, aunque nadie haya ejecutado layout:sync.
async function applySiteLayout() {
  const [site, ordering] = await Promise.all([
    readSnapshot('site'),
    readSnapshot('ordering/config'),
  ]);
  let pages = 0;
  for (const [page, route] of Object.entries(LAYOUT_PAGES)) {
    if (STATIC_EXCLUDE.includes(page)) continue;
    const file = path.join(DIST_DIR, page);
    const html = await fs.readFile(file, 'utf-8');
    if (!hasLayout(html)) throw new Error(`${page}: sin los marcadores de layout:header/footer`);
    await fs.writeFile(file, applyLayout(html, { path: route, site, ordering }));
    pages += 1;
  }
  return pages;
}

async function writeContentPages() {
  const [menu, ordering, site, offers] = await Promise.all([
    readSnapshot('menu'),
    readSnapshot('ordering/config'),
    readSnapshot('site'),
    readSnapshot('offers'),
  ]);

  const pages = {
    carta: renderCarta({ domain: SITE_DOMAIN, menu, ordering, site, offers }),
    contacto: renderContacto({ domain: SITE_DOMAIN, site, ordering, business: BUSINESS }),
    'a-domicilio': renderADomicilio({ domain: SITE_DOMAIN, site, ordering, business: BUSINESS }),
  };
  for (const [dir, html] of Object.entries(pages)) {
    await fs.mkdir(path.join(DIST_DIR, dir), { recursive: true });
    await fs.writeFile(path.join(DIST_DIR, dir, 'index.html'), html);
  }
  // Cuenta lo que acaba en la página, no lo que hay en menu.json: la carta
  // deja fuera las promos duplicadas de #offers cuando los pedidos están
  // apagados.
  const items = (pages.carta.match(/class="(?:carta-item|od-dish)"/g) || []).length;
  return { pages: Object.keys(pages).length, items };
}

// Crawlers must be able to fetch the frozen JSON — the menu is rendered from
// it client-side, so a Disallow: /api/ would hide the whole carta from Google.
// /admin and the API routes do not exist in this build anyway.
async function writeHostingFiles() {
  const today = new Date().toISOString().slice(0, 10);
  const [site, ordering, menu] = await Promise.all([
    readSnapshot('site'),
    readSnapshot('ordering/config'),
    readSnapshot('menu'),
  ]);
  // Fotos de los platos que salen en /carta/, para Google Imágenes: la grande
  // (960 px), que es la que conviene que indexe.
  const cartaImages = cartaItems(menu, ordering)
    .map((item) => menuPhoto(item, site))
    .filter(Boolean)
    .map((photo) => photo.src);
  await fs.writeFile(path.join(DIST_DIR, 'CNAME'), `${SITE_DOMAIN}\n`);
  await fs.writeFile(path.join(DIST_DIR, '.nojekyll'), ''); // keep _-prefixed paths
  await fs.writeFile(
    path.join(DIST_DIR, 'robots.txt'),
    `User-agent: *\nAllow: /\n\nSitemap: https://${SITE_DOMAIN}/sitemap.xml\n`
  );
  const urls = [
    { loc: '/', changefreq: 'weekly', priority: '1.0' },
    { loc: '/carta/', changefreq: 'weekly', priority: '0.9', images: cartaImages },
    { loc: '/a-domicilio/', changefreq: 'monthly', priority: '0.8' },
    { loc: '/contacto/', changefreq: 'monthly', priority: '0.7' },
    { loc: '/aviso-legal/', changefreq: 'yearly', priority: '0.3' },
    { loc: '/privacidad/', changefreq: 'yearly', priority: '0.3' },
  ]
    .map(
      (u) =>
        `  <url>
    <loc>https://${SITE_DOMAIN}${u.loc}</loc>
` +
        `    <lastmod>${today}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
` +
        `    <priority>${u.priority}</priority>
` +
        (u.images || [])
          .map(
            (
              src
            ) => `    <image:image><image:loc>https://${SITE_DOMAIN}${esc(src)}</image:loc></image:image>
`
          )
          .join('') +
        `  </url>
`
    )
    .join('');
  await fs.writeFile(
    path.join(DIST_DIR, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>
` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls}</urlset>
`
  );
  await fs.writeFile(
    path.join(DIST_DIR, '404.html'),
    render404({ domain: SITE_DOMAIN, site, ordering })
  );
}

// Google Analytics / Tag Manager solo en lo que se publica: se inyecta aquí y
// no en public/ para que `pnpm dev` y el despliegue del panel no ensucien las
// estadísticas. Va en todas las páginas con <head> de verdad, 404 incluida;
// las redirecciones de LEGACY_PATHS no, porque el visitante no llega a verlas
// y contarían una visita doble. La etiqueta no carga nada de Google por sí
// misma: js/consent.js espera al sí del banner de cookies.
const ANALYTICS_ID = { ga4: /^G-[A-Z0-9]+$/, gtm: /^GTM-[A-Z0-9]+$/ };

async function injectAnalytics() {
  const ids = Object.entries(ANALYTICS).filter(([, id]) => id);
  if (!ids.length) return 0;
  for (const [kind, id] of ids) {
    if (!ANALYTICS_ID[kind].test(id)) throw new Error(`ID de ${kind} no válido: "${id}"`);
  }
  const attrs = ids.map(([kind, id]) => ` data-${kind}="${id}"`).join('');
  const tag = `  <script src="/js/consent.js"${attrs} defer></script>\n</head>`;

  let pages = 0;
  for (const file of await htmlFiles(DIST_DIR)) {
    const html = await fs.readFile(file, 'utf-8');
    if (html.includes('http-equiv="refresh"')) continue;
    if (!html.includes('</head>')) throw new Error(`${path.relative(DIST_DIR, file)}: sin </head>`);
    await fs.writeFile(
      file,
      html.replace('</head>', () => tag)
    );
    pages += 1;
  }
  return pages;
}

// CSP + Referrer-Policy en cada página publicada, redirecciones incluidas
// (también ejecutan un script inline). Ver scripts/lib/security-meta.mjs.
async function injectSecurityMeta() {
  const files = await htmlFiles(DIST_DIR);
  for (const file of files) {
    const html = await fs.readFile(file, 'utf-8');
    try {
      await fs.writeFile(file, applySecurityMeta(html, { csp: CSP, referrer: REFERRER_POLICY }));
    } catch (err) {
      throw new Error(`${path.relative(DIST_DIR, file)}: ${err.message}`, { cause: err });
    }
  }
  return files.length;
}

async function main() {
  await fs.rm(DIST_DIR, { recursive: true, force: true });
  await fs.mkdir(DIST_DIR, { recursive: true });

  console.log(`\nBuild estático → ${DIST_DIR}`);
  // Antes de copyPublic, no después: copyPublic es un fs.cp literal y corre
  // antes de que exista el servidor, así que la garantía de createApp llegaría
  // tarde y dist/ se llevaría un theme.css viejo, o ninguno.
  ensureThemeCss();
  await copyPublic();
  log(`public/ copiado (sin ${STATIC_EXCLUDE.join(', ')})`);

  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    await snapshot(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }

  const rewritten = await rewriteHtml();
  if (rewritten) log(`${rewritten} URLs absolutas → ${SITE_DOMAIN}`);
  if (!justEatVisible(await readSnapshot('site')))
    log('sección Just Eat quitada (apagada en config.json)');
  if (!galleryVisible(await readSnapshot('site')))
    log('galería «Momentos» quitada (apagada en config.json)');
  await assertBusinessData();
  log(`cabecera y pie comunes en ${await applySiteLayout()} páginas de public/`);
  const content = await writeContentPages();
  log(`${content.pages} páginas indexables (carta con ${content.items} platos)`);
  // Después de writeContentPages: comprueba también carta/index.html y
  // contacto/index.html, que hasta ahora no existen en dist/.
  await assertThemeColor();
  const redirects = await writeLegacyRedirects();
  log(`${redirects} redirecciones de URLs antiguas`);
  await writeHostingFiles();
  log(`CNAME ${SITE_DOMAIN}, robots.txt, sitemap.xml, 404.html, .nojekyll`);
  await dropOrderingTexts();
  if (ORDERS_API) {
    await connectOrders();
    log(`/carta/ recibe pedidos en ${ORDERS_API}`);
  }
  // La última: así cubre también carta/, contacto/ y 404.html, que se acaban
  // de escribir.
  const tracked = await injectAnalytics();
  if (tracked) {
    const which = Object.entries(ANALYTICS).filter(([, id]) => id);
    log(`${which.map(([, id]) => id).join(' + ')} en ${tracked} páginas (tras consentimiento)`);
  }
  // Después de todo: los hashes de los scripts inline tienen que salir del
  // HTML definitivo.
  log(`CSP + Referrer-Policy en ${await injectSecurityMeta()} páginas`);
  console.log('\nListo. Sirve dist/ con cualquier estático (GitHub Pages incluido).\n');
}

main().catch((err) => {
  console.error('\nBuild estático fallido:', err.message);
  process.exit(1);
});
