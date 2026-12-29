/* Páginas con contenido real para el export estático: /carta/ y /contacto/.
 *
 * Por qué existen. La portada es una sola página con secciones ancladas y la
 * carta se pinta en el navegador desde /api/menu.json. Para Google eso es una
 * URL, no tres: un fragmento (#menu) no se indexa por separado. Search Console
 * dice que /carta/ traía 534 clics al año — el 30 % del sitio — y /contacto/
 * otros 21, así que esas dos rutas necesitan seguir siendo URLs de verdad con
 * el contenido dentro del HTML, no una redirección al ancla.
 *
 * Su contenido no lo pinta JavaScript a propósito: se genera en el build a
 * partir de los mismos JSON congelados que consume la portada, así que no hay
 * un segundo renderizador que pueda desincronizarse. Lo único que cargan es
 * js/ui.js —el mismo de la portada— para que la cabecera se comporte igual:
 * botón de modo oscuro y menú hamburguesa. Sin él siguen siendo legibles y
 * navegables, porque main.css ya resuelve el tema por prefers-color-scheme.
 */

import { orderMenuBody } from './order-menu.mjs';
import { createRequire } from 'node:module';
import { metaTags } from '../sync-theme.mjs';
import { siteHeader, siteFooter, hoursOf } from './layout.mjs';

const require = createRequire(import.meta.url);
const { themeColor } = require('../../src/services/theme-store');

const escapeMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

// La sección «Pide en Just Eat» de la portada se puede apagar desde el panel
// (site.justEat.enabled = false en config.json): a veces no interesa mandar
// pedidos por ahí, con su comisión. Se quita del HTML en el build, no se
// esconde con JS, para que no llegue ni a Google ni a quien no ejecuta JS.
// Sin el campo, se muestra: es lo que había antes de existir el interruptor.
export const justEatVisible = (site) => !(site && site.justEat && site.justEat.enabled === false);

const JUST_EAT = /[ \t]*<!-- JUST EAT -->\s*<section[^>]*id="just-eat"[\s\S]*?<\/section>\r?\n?/;

export function applyJustEat(html, site) {
  if (justEatVisible(site)) return html;
  if (!JUST_EAT.test(html)) throw new Error('index.html: sección #just-eat no encontrada');
  return html.replace(JUST_EAT, '');
}

// La galería «Momentos en Voy Volando» se apaga igual (site.gallery.enabled =
// false): decisión de socios del 2026-11-17, hasta tener fotos del local, el
// horno o el equipo (las de pizzas ya salen en la carta y en su carrusel). Las
// fotos se quedan en data/gallery.json para cuando se vuelva a encender.
export const galleryVisible = (site) => !(site && site.gallery && site.gallery.enabled === false);

const GALLERY = /[ \t]*<!-- GALLERY -->\s*<section[^>]*id="gallery"[\s\S]*?<\/section>\r?\n?/;

export function applyGallery(html, site) {
  if (galleryVisible(site)) return html;
  if (!GALLERY.test(html)) throw new Error('index.html: sección #gallery no encontrada');
  return html.replace(GALLERY, '');
}

// Rellena un elemento vacío o con texto de reserva de la portada, por su id.
function fillById(html, id, value) {
  const re = new RegExp(`(<(\\w+)[^>]*\\bid="${id}"[^>]*>)[^<]*(</\\2>)`);
  if (!re.test(html)) throw new Error(`index.html: #${id} no encontrado`);
  return html.replace(re, (_, open, _tag, close) => open + value + close);
}

// Descripción de la portada en Google, con el precio y el horario de los datos
// (ordering.json y menu.json) para que nunca anuncie uno viejo. El horario solo
// entra si hay una franja que se repite los siete días.
export function homeDescription({ menu, ordering } = {}) {
  const { tiers = {}, schedule = {} } = ordering || {};
  const prices = cartaItems(menu || [], ordering || {})
    .filter((item) => /^pizzas/i.test(item.category || ''))
    .flatMap((item) => (sizesOf(item, tiers) || [item]).map((s) => Number(s.price)))
    .filter((price) => price > 0);
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => schedule[d] || []);
  const daily = days[0].find(([open, close]) =>
    days.every((windows) => windows.some((w) => w[0] === open && w[1] === close))
  );
  return (
    'Pizza artesanal en Santa Fe (Granada), a domicilio o para recoger' +
    (prices.length ? `, desde ${euro(Math.min(...prices))}` : '') +
    '.' +
    (daily ? ` Todos los días de ${daily[0]} a ${daily[1]}.` : '') +
    ' Llama al 958 44 28 47.'
  );
}

const HOME_META = /(<meta (?:name="description"|property="og:description") content=")[^"]*(">)/g;

export function applyHomeMeta(html, data) {
  if ((html.match(HOME_META) || []).length !== 2) {
    throw new Error('index.html: faltan description u og:description');
  }
  const text = esc(homeDescription(data));
  return html.replace(HOME_META, (_, open, close) => open + text + close);
}

// Selector «A domicilio / Para recoger» del hero: va ya escrito desde el build.
// Si lo rellenara solo main.js, llegaría tarde y empujaría el hero (la píldora
// de oferta que había antes medía CLS 0,28 en móvil). Mismas reglas que
// heroMode() de public/js/main.js; si tocas una, toca la otra.
export function applyHeroMode(html, { offers, ordering } = {}) {
  let out = html;
  const delivery = (ordering && ordering.delivery) || {};
  if (delivery.fee != null) {
    out = fillById(out, 'hero-home-title', esc(`Envío ${euro(delivery.fee)}`));
  }
  if (delivery.minimum) {
    const note = delivery.minimumNote ? ` ${delivery.minimumNote}` : '';
    out = fillById(out, 'hero-home-text', esc(`Pedido mínimo ${euro(delivery.minimum)}${note}.`));
  }
  const first = offers && offers.active && Array.isArray(offers.items) && offers.items[0];
  if (first && first.title) {
    out = fillById(out, 'hero-pickup-title', esc(first.title));
    if (first.description) out = fillById(out, 'hero-pickup-text', esc(first.description));
  }
  return out;
}

// Escaparate de la portada: hasta seis platos con foto. Primero los que el
// panel etiqueta «Favorita», luego los «Nueva» y, si faltan, el resto en el
// orden de la carta. Misma regla y mismo marcado que favorites()/favHtml() de
// public/js/main.js.
const FAV_COUNT = 6;
const SCHEMA_DAYS = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

// Pueblos y horario de los datos de Google de la portada, sacados de
// ordering.json: se cambian desde el panel y no se quedan viejos aquí.
export function applyBusinessTerms(html, ordering) {
  const { delivery = {}, schedule = {} } = ordering || {};
  const windows = new Map();
  for (const [day, name] of Object.entries(SCHEMA_DAYS)) {
    for (const [opens, closes] of schedule[day] || []) {
      const key = `${opens}-${closes}`;
      windows.set(key, [...(windows.get(key) || []), name]);
    }
  }
  const put = (field, rows) => {
    const block = new RegExp(`"${field}": \\[[\\s\\S]*?\\n    \\]`);
    if (!block.test(html)) throw new Error(`index.html sin ${field}`);
    // Un nombre escrito en el panel no puede cerrar el <script>.
    const text = rows.map((r) => `      ${r.replace(/</g, '\\u003c')}`).join(',\n');
    html = html.replace(block, () => `"${field}": [\n${text}\n    ]`);
  };
  if (delivery.zones?.length) {
    put(
      'areaServed',
      delivery.zones.map((z) => `{ "@type": "Place", "name": ${JSON.stringify(z)} }`)
    );
  }
  if (windows.size) {
    put(
      'openingHoursSpecification',
      [...windows].map(([key, dayOfWeek]) => {
        const [opens, closes] = key.split('-');
        return JSON.stringify({
          '@type': 'OpeningHoursSpecification',
          dayOfWeek,
          opens,
          closes,
        });
      })
    );
  }
  return html;
}

export function favorites(menu, ordering, site) {
  const withPhoto = cartaItems(menu, ordering).filter(
    (item) =>
      menuPhoto(item, site) &&
      !item.addOn &&
      item.category !== PROMO_CATEGORY &&
      !NO_PHOTO_CATEGORIES.includes(item.category || '')
  );
  const rank = (item) => ({ Favorita: 0, Nueva: 1 })[item.tag] ?? 2;
  return withPhoto.sort((a, b) => rank(a) - rank(b)).slice(0, FAV_COUNT);
}

// Abre /carta/ con ese plato u oferta ya elegido. Igual que en public/js/main.js.
const orderHref = (id) => `/carta/?plato=${encodeURIComponent(id)}`;

function priceFrom(item, tiers) {
  const sizes = sizesOf(item, tiers);
  if (sizes && sizes.length) {
    return `desde ${euro(Math.min(...sizes.map((s) => Number(s.price))))}`;
  }
  return item.price != null ? euro(item.price) : '';
}

function favHtml(item, tiers) {
  const price = priceFrom(item, tiers);
  const set = item.imageThumb
    ? ` srcset="${esc(item.imageThumb)} 240w, ${esc(item.image)} 960w" sizes="(max-width: 640px) 45vw, 340px"`
    : '';
  const tag = ['Favorita', 'Nueva'].includes(item.tag)
    ? `<span class="fav-tag">${esc(item.tag)}</span>`
    : '';
  return (
    `<li><a class="fav" href="/carta/#cat-${esc(slug(item.category || ''))}">` +
    `<span class="fav-photo"><img src="${esc(item.image)}"${set} alt="${esc(item.imageAlt || '')}" width="960" height="960" loading="lazy" decoding="async">${tag}</span>` +
    `<span class="fav-name">${esc(item.name)}</span>` +
    (item.description ? `<span class="fav-desc">${esc(item.description)}</span>` : '') +
    (price ? `<span class="fav-price">${esc(price)}</span>` : '') +
    '</a></li>'
  );
}

export function applyFavorites(html, { menu, ordering, site }) {
  const tiers = (ordering && ordering.tiers) || {};
  const items = favorites(menu, ordering, site).map((item) => favHtml(item, tiers));
  return fillById(html, 'fav-grid', items.join(''));
}

// Portada con pedidos por la web: una tarjeta por categoría que abre su parte de
// la carta. Las que no tienen ninguna foto van debajo, como botones.
export function applyCategories(html, { menu, ordering, site }) {
  const tiers = (ordering && ordering.tiers) || {};
  const groups = orderGroups(menu, ordering).map((group) => ({
    ...group,
    href: `/carta/#cat-${esc(slug(group.category))}`,
    photo:
      !NO_PHOTO_CATEGORIES.includes(group.category) &&
      (group.items.find((i) => i.tag === 'Favorita' && menuPhoto(i, site)) ||
        group.items.find((i) => menuPhoto(i, site))),
  }));
  const from = (items) => {
    const prices = items.flatMap((i) => {
      const sizes = (sizesOf(i, tiers) || []).filter((s) => !s.addOn);
      return sizes.length ? sizes.map((s) => Number(s.price)) : [Number(i.price)];
    });
    return `desde ${euro(Math.min(...prices))}`;
  };
  const cards = groups
    .filter((g) => g.photo)
    .map(({ category, items, href, photo }) => {
      const set = photo.imageThumb
        ? ` srcset="${esc(photo.imageThumb)} 240w, ${esc(photo.image)} 960w" sizes="(max-width: 640px) 45vw, 340px"`
        : '';
      return (
        `<li><a class="cat-card" href="${href}">` +
        `<img src="${esc(photo.image)}"${set} alt="" width="960" height="960" loading="lazy" decoding="async">` +
        `<span class="cat-card-text"><b>${esc(category)}</b><span>${from(items)}</span></span></a></li>`
      );
    });
  const rest = groups
    // En Extras solo queda la salsa: se ofrece en la carta, no es por donde empezar.
    .filter((g) => !g.photo && g.category !== 'Extras')
    .map((g) => `<li><a href="${g.href}">${esc(g.category)}</a></li>`);
  return fillById(
    html,
    'cat-cards',
    (cards.length ? `<ul class="cat-grid">${cards.join('')}</ul>` : '') +
      (rest.length ? `<ul class="cat-rest">${rest.join('')}</ul>` : '')
  );
}

// Banda de ofertas: también va escrita desde el build, con el mismo marcado
// que pinta loadOffers() en public/js/main.js (si cambia uno, cambia el
// otro). Antes la sección salía oculta y vacía hasta que main.js la
// rellenaba, y en tablet empujaba la carta hacia abajo ya con la página a la
// vista (CLS 0,056). main.js la vuelve a pintar igual con los datos del
// panel, así que no se mueve nada.
const OFFERS =
  /<section class="section section-alt" id="offers" aria-labelledby="offers-title" hidden>([\s\S]*?<p class="section-intro" id="offers-intro">)<\/p>(\s*<div class="offers-grid" id="offers-grid">)<\/div>/;

const offerPhoto = (o) => {
  const set = o.imageThumb
    ? ` srcset="${esc(o.imageThumb)} 600w, ${esc(o.image)} 1200w"` +
      ' sizes="(max-width: 640px) 84px, (max-width: 860px) 50vw, 33vw"'
    : '';
  return `<div class="offer-media"><img src="${esc(o.image)}"${set} alt="${esc(o.imageAlt || '')}" width="1200" height="900" loading="lazy" decoding="async"></div>`;
};

const priceMarked = (title) =>
  esc(title).replace(/(\d+(?:,\d+)?\s?€)/, '<span class="offer-price">$1</span>');

export function applyOffers(html, offers, ordering) {
  if (!OFFERS.test(html)) throw new Error('index.html: sección #offers no encontrada');
  const items = (offers && offers.active && Array.isArray(offers.items) && offers.items) || [];
  if (!items.length) return html;
  const cards = items
    .map(
      (o) =>
        '<article class="offer reveal">' +
        (o.image ? offerPhoto(o) : '') +
        '<div class="offer-body">' +
        `<h3>${priceMarked(o.title)}</h3>` +
        (o.description ? `<p>${esc(o.description)}</p>` : '') +
        (ordering && ordering.enabled && o.itemId
          ? `<a class="btn btn-primary offer-order" href="${orderHref(o.itemId)}" aria-label="Pedir: ${esc(o.title)}">Pedir</a>`
          : '') +
        '</div></article>'
    )
    .join('');
  return html.replace(
    OFFERS,
    (_, head, grid) =>
      `<section class="section section-alt" id="offers" aria-labelledby="offers-title">${head}${esc(offers.intro || '')}</p>${grid}${cards}</div>`
  );
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"]/g, (c) => escapeMap[c]);
}

const euro = (n) => `${Number(n).toFixed(2).replace('.', ',')} €`;

// Un plato con varios tamaños guarda solo el tierId (tabla compartida en
// ordering.json) o su propio array de tamaños; el precio suelto es el resto.
export function sizesOf(item, tiers) {
  const pricing = item.pricing || {};
  if (pricing.mode === 'tier') {
    const tier = tiers[pricing.tierId];
    return tier && tier.sizes && tier.sizes.length ? tier.sizes : null;
  }
  if (pricing.mode === 'sizes' && Array.isArray(pricing.sizes) && pricing.sizes.length) {
    return pricing.sizes;
  }
  return null;
}

// "Pequeña 30 cm · 1
// persona" queda en "Pequeña" junto al precio; el diámetro y las personas van
// una sola vez bajo el título de la categoría (tierLine).
const shortSizeLabel = (label) =>
  String(label || '')
    .replace(/\s*\d+(?:[.,]\d+)?\s*cm\b.*$/i, '')
    .trim() || label;

export function priceText(item, tiers) {
  const sizes = sizesOf(item, tiers);
  if (sizes) return sizes.map((s) => `${shortSizeLabel(s.label)} ${euro(s.price)}`).join(' · ');
  return item.price != null ? euro(item.price) : '';
}

// Los tamaños de la tarifa compartida por todo el grupo (las pizzas), o ''.
export function tierLine(items, tiers) {
  const first = items[0] && items[0].pricing;
  if (!first || first.mode !== 'tier') return '';
  const same = items.every(
    (item) => item.pricing && item.pricing.mode === 'tier' && item.pricing.tierId === first.tierId
  );
  const tier = same && tiers[first.tierId];
  if (!tier || !tier.sizes || !tier.sizes.length) return '';
  return tier.sizes.map(tierHtml).join('');
}

// Una medida de la tarifa: «Pequeña 30 cm · 1 persona» se reparte en nombre,
// diámetro y personas, y el círculo se dibuja a escala (--cm) para comparar.
function tierHtml(size) {
  const [label, ...people] = String(size.label || '').split(' · ');
  const cm = (label.match(/(\d+(?:[.,]\d+)?)\s*cm\b/i) || [])[1];
  const name = shortSizeLabel(label);
  return (
    '<li class="size">' +
    (cm
      ? `<span class="size-disc" style="--cm: ${esc(cm.replace(',', '.'))}">${esc(cm)} cm</span>`
      : '') +
    `<span class="size-name">${esc(name)}</span>` +
    (people.length ? `<span class="size-people">${esc(people.join(' · '))}</span>` : '') +
    `<strong class="size-price">${esc(euro(size.price))}</strong></li>`
  );
}

function offersOf(item, tiers) {
  const sizes = sizesOf(item, tiers);
  if (sizes) {
    return sizes.map((s) => ({
      '@type': 'Offer',
      name: s.label,
      price: Number(s.price).toFixed(2),
      priceCurrency: 'EUR',
    }));
  }
  if (item.price != null) {
    return [{ '@type': 'Offer', price: Number(item.price).toFixed(2), priceCurrency: 'EUR' }];
  }
  return [];
}

// Agrupa respetando el orden de menu.json: el panel ordena los platos a mano
// y ese orden es el que ve el cliente en la portada.
function groupByCategory(items) {
  const groups = [];
  const byName = new Map();
  for (const item of items) {
    const category = item.category || '';
    let group = byName.get(category);
    if (!group) {
      group = { category, items: [] };
      byName.set(category, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

// El JSON-LD se incrusta en un <script>: un "<" dentro de una cadena cerraría
// la etiqueta antes de tiempo, así que se escapa siempre.
const jsonLdBlock = (data) =>
  `  <script type="application/ld+json">\n${JSON.stringify(data, null, 2).replace(
    /</g,
    '\\u003c'
  )}\n  </script>`;

// Esqueleto común de las páginas generadas en el build. La cabecera y el pie
// salen de layout.mjs, los mismos que llevan la portada y las legales.
// indexable: false es para la 404: sin canonical ni og:url (no tiene URL
// propia que declarar) y con noindex.
export function shell({
  domain,
  path,
  title,
  description,
  jsonLd = [],
  body,
  site,
  ordering,
  indexable = true,
  preloadFonts = [],
  bodyClass = '',
  styles = [],
  scripts = [],
}) {
  const url = `https://${domain}${path}`;
  const robots = indexable ? 'index, follow, max-image-preview:large' : 'noindex';
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">

  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <meta name="robots" content="${robots}">${indexable ? `\n  <link rel="canonical" href="${url}">` : ''}
  ${metaTags(themeColor())}

  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/favicon-32.png">
  <link rel="icon" type="image/png" sizes="16x16" href="/assets/favicon-16.png">
  <link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">

  <meta property="og:type" content="website">
  <meta property="og:locale" content="es_ES">
  <meta property="og:site_name" content="Pizzería Voy Volando">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
${indexable ? `  <meta property="og:url" content="${url}">\n` : ''}  <meta property="og:image" content="https://${domain}/assets/og-image.jpg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">

${jsonLd.map(jsonLdBlock).join('\n')}

  <link rel="preload" href="/assets/fonts/barlow-400-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/alfa-slab-one-400-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/barlow-condensed-700-latin.woff2" as="font" type="font/woff2" crossorigin>
${preloadFonts
  .map(
    (f) => `  <link rel="preload" href="/assets/fonts/${f}" as="font" type="font/woff2" crossorigin>
`
  )
  .join('')}
  <!-- Tema elegido a mano (ui.js lo guarda en vv_theme): se aplica aquí, antes
       de pintar, para que no parpadee el del sistema. La CSP del build lo
       autoriza por su hash (scripts/lib/security-meta.mjs). Va ANTES de las
       hojas de estilo: un script detrás de un <link rel="stylesheet"> espera a
       que esa hoja llegue, y frenaba la descarga de main.css (~0,25 s en 4G). -->
  <script>try{var t=localStorage.getItem('vv_theme');if(t==='dark'||t==='light')document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>
  <!-- theme.css primero: define los tokens de color que main.css consume. -->
  <link rel="stylesheet" href="/css/theme.css">
  <link rel="stylesheet" href="/css/main.css">${styles.map((f) => `\n  <link rel="stylesheet" href="/css/${f}">`).join('')}
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>

  <a class="skip-link" href="#content">Saltar al contenido</a>

${siteHeader(path, ordering)}

  <main id="content">
${body}
  </main>

${siteFooter({ site, ordering, path })}

  <script src="/js/ui.js" defer></script>${scripts.map((f) => `\n  <script src="/js/${f}" defer></script>`).join('')}

</body>
</html>
`;
}

const breadcrumb = (domain, name, path) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Inicio', item: `https://${domain}/` },
    { '@type': 'ListItem', position: 2, name, item: `https://${domain}${path}` },
  ],
});

// La categoría "Ofertas"
// repite palabra por palabra las promos de la sección #offers de la portada, y
// solo existe para poder añadirlas al carrito. Con los pedidos apagados es
// copia muerta — y aquí además sería contenido duplicado en otra URL, que es
// justo lo que esta página viene a evitar.
const PROMO_CATEGORY = 'Ofertas';

// Foto de un plato para /carta/, el JSON-LD y el sitemap de imágenes, o null.
// Mismo interruptor que la portada (site.menu.photos), salvo el placeholder de
// "always": aquí solo cuentan fotos de verdad, que es lo que Google indexa.
export function menuPhoto(item, site) {
  const mode = (site && site.menu && site.menu.photos) || 'auto';
  if (mode === 'never' || !item || !item.image) return null;
  return { src: item.image, thumb: item.imageThumb || '', alt: item.imageAlt || '' };
}

// Platos que salen en /carta/ (activos y sin las promos duplicadas con los
// pedidos apagados; con ellos, sin los extras, que se eligen dentro del plato). Lo comparten la página y el sitemap.
export function cartaItems(menu, ordering) {
  const orderingOn = !!(ordering && ordering.enabled);
  return menu.filter(
    (item) => item.active !== false && (orderingOn ? !item.addOn : item.category !== PROMO_CATEGORY)
  );
}

// Secciones a medio fotografiar (decisión de socios, 2026-11-17): la fila solo
// lleva miniatura cuando TODA su sección tiene foto; las fotos de las demás van
// al carrusel de arriba. Bebidas y Extras nunca llevan foto.
export const NO_PHOTO_CATEGORIES = ['Bebidas', 'Extras'];
export function photoSections(items) {
  const all = new Map();
  for (const item of items) {
    const cat = item.category || '';
    if (NO_PHOTO_CATEGORIES.includes(cat)) continue;
    all.set(cat, all.get(cat) !== false && !!item.image);
  }
  return new Set([...all].filter(([, complete]) => complete).map(([cat]) => cat));
}

// Platos con foto para el carrusel: los de secciones que aún no están completas.
export function carouselItems(items, site) {
  const complete = photoSections(items);
  return items.filter(
    (item) =>
      menuPhoto(item, site) &&
      !NO_PHOTO_CATEGORIES.includes(item.category || '') &&
      !complete.has(item.category || '')
  );
}

// Los botones los activa ui.js. Va en el HTML, así Google ve las fotos sin ejecutar nada.
// Va DEBAJO de la lista, en todos los anchos (decisión 2026-11-18): en /carta/
// se viene a elegir y ver precios, y arriba empujaba la primera pizza a más de
// una pantalla en móvil. Ninguna de las pizzerías de referencia mirada (Domino's,
// Papa John's, Grosso) pone una galería entre el título y la carta.
function dishCarousel(slides, tiers = {}) {
  if (!slides.length) return '';
  return `        <section class="dish-carousel" aria-labelledby="dish-carousel-title">
          <div class="dish-carousel-head">
            <h2 class="dish-carousel-title" id="dish-carousel-title">Así salen del horno</h2>
            <div class="dish-carousel-nav">
              <span class="dish-carousel-count" data-carousel-count aria-hidden="true"></span>
              <button type="button" class="dish-carousel-btn" data-carousel-prev aria-label="Fotos anteriores">&lsaquo;</button>
              <button type="button" class="dish-carousel-btn" data-carousel-next aria-label="Más fotos">&rsaquo;</button>
            </div>
          </div>
          <p class="visually-hidden" data-carousel-status aria-live="polite"></p>
          <ul class="dish-carousel-track" data-carousel tabindex="0" aria-label="Fotos de nuestros platos: ${
            slides.length
          }. Desliza o usa las flechas para ver más">
${slides
  .map((item) => {
    const set = item.imageThumb
      ? ` srcset="${esc(item.imageThumb)} 240w, ${esc(item.image)} 960w" sizes="(min-width: 960px) 25vw, (min-width: 600px) 50vw, 100vw"`
      : '';
    return `            <li class="dish-carousel-slide">
              <figure>
                <img src="${esc(item.image)}"${set} alt="${esc(
                  item.imageAlt || ''
                )}" width="960" height="960" loading="lazy" decoding="async">
                <figcaption><span class="dish-carousel-name">${esc(
                  item.name
                )}</span><span class="dish-carousel-cat">${esc(
                  [item.category, priceFrom(item, tiers)].filter(Boolean).join(' · ')
                )}</span></figcaption>
              </figure>
            </li>`;
  })
  .join('\n')}
          </ul>
        </section>

`;
}

// Índice de categorías de /carta/ (auditoría móvil, nov-2026): a 390 px la
// primera categoría empezaba a más de una pantalla de la cabecera. Va justo
// antes de la lista y se queda pegado bajo la cabecera al bajar,
// así que se salta a «Postres» con un toque desde cualquier punto de la carta.
// Son enlaces normales a los id de los h2: sin JavaScript también funcionan.
// ui.js solo marca la categoría que se está viendo.
function cartaNav(groups) {
  if (groups.length < 2) return '';
  return `        <nav class="carta-nav" aria-label="Categorías de la carta">
          <ul class="carta-nav-list">
${groups
  .map(
    (group) =>
      `            <li><a href="#cat-${esc(slug(group.category))}">${esc(group.category)}</a></li>`
  )
  .join('\n')}
          </ul>
        </nav>

`;
}

// Filtro de alérgenos de /carta/, plegado para no empujar la primera pizza.
// Sale oculto y ui.js lo activa: sin JavaScript no filtraría nada. Un plato se
// esconde tanto si lleva el alérgeno como si puede tener trazas.
const allergensAndTraces = (item) => [...(item.allergens || []), ...(item.traces || [])];
// Sin nada declarado no es «sin alérgenos»: es que falta el dato. Van marcados
// con «?» y cualquier filtro los esconde también.
const allergenData = (item) => allergensAndTraces(item).join('|') || '?';
function allergenBox(items) {
  const all = [...new Set(items.flatMap(allergensAndTraces))];
  if (!all.length) return '';
  return `        <details class="allergen-box" data-allergen-filter hidden>
          <summary>Filtrar por alérgenos</summary>
          <div class="allergen-chips">
${all
  .map(
    (a) =>
      `            <button type="button" class="chip" aria-pressed="false" data-allergen="${esc(a)}">Sin ${esc(a)}</button>`
  )
  .join('\n')}
          </div>
          <p class="allergen-note">Quita los platos que lo llevan, los que pueden tener trazas y los que aún no tienen el dato. Todo sale de la misma cocina: si tienes alergia, dínoslo al llamar.</p>
        </details>
        <p class="allergen-status" data-allergen-status role="status"></p>

`;
}

// El botón principal de cada página: con pedidos por la web lleva a /carta/; sin
// ellos, al teléfono. `call`: con pedidos, el teléfono se queda al lado.
function orderButton(ordering, { source, phoneText, text = 'Pedir online', mode, call = true }) {
  const phone = (cls, label) =>
    `<a href="tel:958442847" class="btn ${cls}" data-source="${source}">${label}</a>`;
  if (!ordering || !ordering.enabled) return phone('btn-primary', phoneText);
  const online = `<a href="/carta/${mode ? `?modo=${mode}` : ''}" class="btn btn-primary" data-source="${source}">${text}</a>`;
  return call ? `${online}\n          ${phone('btn-outline', 'Llamar · 958 44 28 47')}` : online;
}

// Las secciones de la carta con pedidos: solo lo que se puede pedir (como
// isOrderable en public/js/cart.js). Las ofertas van aparte.
function orderGroups(menu, ordering) {
  const tiers = (ordering && ordering.tiers) || {};
  const items = cartaItems(menu, { enabled: true }).filter(
    (item) =>
      item.category !== PROMO_CATEGORY &&
      ((sizesOf(item, tiers) || []).some((s) => !s.addOn) || item.price != null)
  );
  return groupByCategory(items);
}

export function renderCarta({ domain, menu, ordering, site, offers }) {
  const tiers = (ordering && ordering.tiers) || {};
  const orderingOn = !!(ordering && ordering.enabled);
  const items = cartaItems(menu, ordering);
  const complete = photoSections(items);
  const rowPhoto = (item) => (complete.has(item.category || '') ? menuPhoto(item, site) : null);
  const groups = groupByCategory(items);
  const pdf = site && site.menu && site.menu.pdf;

  const sections = groups
    .map(
      (group) => `        <section class="carta-group" aria-labelledby="cat-${esc(
        slug(group.category)
      )}">
          <h2 class="section-title" id="cat-${esc(slug(group.category))}">${esc(
            group.category
          )}</h2>${
            tierLine(group.items, tiers)
              ? `\n          <ul class="sizes">${tierLine(group.items, tiers)}</ul>`
              : ''
          }
          <ul class="carta-list">
${group.items
  .map((item) => renderItem(item, tiers, rowPhoto(item), !!tierLine(group.items, tiers)))
  .join('\n')}
          </ul>
        </section>`
    )
    .join('\n\n');

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Menu',
      '@id': `https://${domain}/carta/#carta`,
      name: 'Carta de Pizzería Voy Volando, Santa Fe (Granada)',
      inLanguage: 'es-ES',
      url: `https://${domain}/carta/`,
      hasMenuSection: groups.map((group) => ({
        '@type': 'MenuSection',
        name: group.category,
        hasMenuItem: group.items.map((item) => ({
          '@type': 'MenuItem',
          name: item.name,
          ...(item.description ? { description: item.description } : {}),
          ...(menuPhoto(item, site) ? { image: `https://${domain}${item.image}` } : {}),
          ...(offersOf(item, tiers).length ? { offers: offersOf(item, tiers) } : {}),
        })),
      })),
    },
    breadcrumb(domain, 'La carta', '/carta/'),
  ];

  // Con pedidos por la web, la misma carta con el pedido al lado.
  const body = orderingOn
    ? orderMenuBody({
        groups: orderGroups(menu, ordering),
        ordering,
        offers,
        site,
      })
    : `    <section class="section">
      <div class="container">
        <header class="carta-header">
          <span class="eyebrow">Nuestras pizzas</span>
          <h1 class="section-title">La carta de Voy Volando en Santa Fe</h1>
          <p class="section-intro">Clásicas y gourmet, con ingredientes frescos. Pídelas a domicilio en Santa Fe y alrededores o pasa a recogerlas por ${esc((site && site.address) || 'C. Cristóbal Colón, 7')}. Carta y precios solo del Voy Volando de Santa Fe (Granada).</p>
          <p class="carta-quick"><a href="tel:958442847" class="carta-quick-call" data-source="carta-cabecera">Pedir · 958 44 28 47</a><a href="/a-domicilio/#zonas">Zonas y condiciones de reparto</a></p>
        </header>

${cartaNav(groups)}${allergenBox(items)}${sections}

${dishCarousel(carouselItems(items, site), tiers)}
        <div class="airmail-rule" aria-hidden="true"></div>
        <p class="actions-row">
          ${orderButton(ordering, { source: 'carta', phoneText: 'Pedir por teléfono · 958 44 28 47' })}${
            pdf
              ? `\n          <a href="${esc(
                  pdf
                )}" class="btn btn-outline" target="_blank" rel="noopener">Carta en PDF</a>`
              : ''
          }
        </p>
      </div>
    </section>`;

  return shell({
    domain,
    path: '/carta/',
    // Las seminegritas pintan la fila de categorías y los precios por tamaño,
    // ya en la primera pantalla. Sin precarga llegaban después del primer
    // pintado y, al cambiar de letra, la fila y los precios se movían
    // (CLS 0,035 en móvil).
    preloadFonts: ['barlow-600-latin.woff2', 'barlow-condensed-600-latin.woff2'],
    site,
    ordering,
    title: 'Carta de Voy Volando Santa Fe (Granada) con precios',
    description:
      'Carta y precios de la Pizzería Voy Volando de Santa Fe (Granada): pizzas, gratinados, tacos franceses, camperos y pastas. Pide al 958 44 28 47.',
    jsonLd,
    body,
    ...(orderingOn && {
      bodyClass: 'od-page',
      styles: ['pedir.css'],
      scripts: ['order-offers.js', 'cart.js', 'checkout.js', 'pedir.js'],
    }),
  });
}

// Con foto, el texto va en su columna y la miniatura a la derecha, como en la
// portada. La foto va escrita en el HTML (no pintada por JS) para que Google la
// vea; lazy porque la carta empieza bajo la cabecera de la página.
function photoTag(photo) {
  const set = photo.thumb
    ? ` srcset="${esc(photo.thumb)} 240w, ${esc(photo.src)} 960w" sizes="104px"`
    : '';
  return `<img class="carta-item-photo" src="${esc(photo.thumb || photo.src)}"${set} alt="${esc(
    photo.alt
  )}" width="240" height="240" loading="lazy" decoding="async">`;
}

// sharedPrice: el grupo ya enseña sus tamaños y precios bajo el título, así que
// la fila no los repite.
function renderItem(item, tiers, photo, sharedPrice) {
  const text = renderItemText(item, sharedPrice ? '' : priceText(item, tiers));
  const attrs = `class="carta-item" data-alerg="${esc(allergenData(item))}"`;
  if (!photo) return `            <li ${attrs}>${text}\n            </li>`;
  return `            <li ${attrs}>
              <div class="carta-item-text">${text}
              </div>
              ${photoTag(photo)}
            </li>`;
}

// Los alérgenos, siempre a la vista; las trazas (hasta ocho por plato, casi
// iguales en todos) se abren tocando la misma línea.
function allergenLine(item) {
  const list = (names) => names.map(esc).join(', ');
  const has = item.allergens && item.allergens.length;
  const contains = has ? `<strong>Contiene</strong> ${list(item.allergens)}` : '';
  if (item.traces && item.traces.length) {
    return `\n              <details class="carta-item-alerg"><summary><span>${
      contains ? `${contains} ` : ''
    }<u>${contains ? '+ trazas' : 'Posibles trazas'}</u></span></summary><p>Puede contener trazas de: ${list(item.traces)}.</p></details>`;
  }
  if (contains) return `\n              <p class="carta-item-alerg">${contains}</p>`;
  if (item.category === 'Bebidas') return '';
  return '\n              <p class="carta-item-alerg">Alérgenos: pregúntanos al pedir.</p>';
}

function renderItemText(item, price) {
  return `
              <h3 class="carta-item-name">${esc(item.name)}</h3>${
                item.description
                  ? `\n              <p class="carta-item-desc">${esc(item.description)}</p>`
                  : ''
              }${price ? `\n              <p class="carta-item-price">${esc(price)}</p>` : ''}${allergenLine(item)}`;
}

// Identificador estable para el aria-labelledby de cada categoría.
export function slug(value) {
  return String(value)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function deliveryTermsOf(delivery) {
  return [
    delivery.fee != null ? `Envío ${euro(delivery.fee)}` : '',
    delivery.minimum
      ? `pedido mínimo ${euro(delivery.minimum)}${delivery.minimumNote ? ` ${delivery.minimumNote}` : ''}`
      : '',
  ].filter(Boolean);
}

// La ficha del negocio que repiten /contacto/ y /a-domicilio/. Mismo @id que la
// portada: para Google son la misma entidad vista desde tres URL.
function restaurantLd({ domain, address, zones, business }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    '@id': `https://${domain}/#restaurant`,
    name: 'Pizzería Voy Volando',
    alternateName: business.alternateName,
    disambiguatingDescription: business.disambiguation,
    url: `https://${domain}/`,
    telephone: '+34958442847',
    email: 'info@voyvolandosantafe.com',
    address: {
      '@type': 'PostalAddress',
      streetAddress: address,
      addressLocality: 'Santa Fe',
      addressRegion: 'Granada',
      postalCode: '18320',
      addressCountry: 'ES',
    },
    ...(zones.length ? { areaServed: zones.map((z) => ({ '@type': 'Place', name: z })) } : {}),
    geo: { '@type': 'GeoCoordinates', ...business.geo },
    hasMap: business.mapsUrl,
    sameAs: business.sameAs,
  };
}

export function renderContacto({ domain, site, ordering, business }) {
  const delivery = (ordering && ordering.delivery) || {};
  const zones = delivery.zones || [];
  const deliveryTerms = deliveryTermsOf(delivery);
  const hours = String((site && site.hours) || '')
    .split('\n')
    .filter(Boolean);
  const address = (site && site.address) || 'C. Cristóbal Colón, 7';
  const city = (site && site.city) || '18320 Santa Fe, Granada';
  // Enlace por Place ID: apunta a esta ficha concreta, no a una búsqueda que
  // podría resolver en otro de los Voy Volando de la provincia.
  const maps = business.mapsUrl;

  const jsonLd = [
    restaurantLd({ domain, address, zones, business }),
    breadcrumb(domain, 'Contacto', '/contacto/'),
  ];

  const body = `    <section class="section">
      <div class="container-narrow">
        <span class="eyebrow">Encuéntranos</span>
        <h1 class="section-title">Pizzería Voy Volando en Santa Fe: dónde estamos y cómo pedir</h1>
        <p class="section-intro">Estamos en el centro de Santa Fe (Granada). Trabajamos solo a domicilio y para recoger: los pedidos se hacen por teléfono, sin intermediarios ni comisiones.</p>

        <dl>
          <div class="info-item">
            <dt>Teléfono</dt>
            <dd><a href="tel:958442847" data-source="contacto-ficha">958 44 28 47</a></dd>
          </div>
          <div class="info-item">
            <dt>Dirección</dt>
            <dd>${esc(address)}<br>${esc(city)} · <a href="${esc(maps)}" target="_blank" rel="noopener">Ver en Google Maps</a></dd>
          </div>
          <div class="info-item">
            <dt>Email</dt>
            <dd><a href="mailto:info@voyvolandosantafe.com">info@voyvolandosantafe.com</a></dd>
          </div>${
            hours.length
              ? `\n          <div class="info-item">
            <dt>Horario</dt>
            <dd>${hours.map(esc).join('<br>')}</dd>
          </div>`
              : ''
          }${
            zones.length
              ? `\n          <div class="info-item">
            <dt>Reparto a domicilio</dt>
            <dd>${zones.map(esc).join(' · ')}<br><a href="/a-domicilio/">Zonas y condiciones de reparto</a></dd>
          </div>`
              : ''
          }${
            deliveryTerms.length
              ? `
          <div class="info-item">
            <dt>Gastos de envío</dt>
            <dd>${esc(deliveryTerms.join(' · '))}</dd>
          </div>`
              : ''
          }
        </dl>

        <p class="actions-row">
          ${orderButton(ordering, { source: 'contacto', phoneText: 'Llamar · 958 44 28 47' })}
          <a href="/carta/" class="btn btn-outline">Ver la carta</a>
        </p>
        <div class="airmail-rule" aria-hidden="true"></div>
        <h2 class="contact-form-title" id="form-title">Escríbenos</h2>
        <form class="contact-form" id="contact-form" aria-labelledby="form-title" data-email="${esc((site && site.email) || 'info@voyvolandosantafe.com')}">
          <div class="form-row">
            <div class="field">
              <label for="f-name">Nombre</label>
              <input type="text" id="f-name" name="name" autocomplete="name" required>
            </div>
            <div class="field">
              <label for="f-phone">Teléfono (opcional)</label>
              <input type="tel" id="f-phone" name="phone" autocomplete="tel">
            </div>
          </div>
          <div class="field">
            <label for="f-reason">¿Qué necesitas?</label>
            <select id="f-reason" name="reason">
              <option value="">Selecciona una opción</option>
              <option>Hacer un pedido</option>
              <option>Consulta general</option>
              <option>Evento o grupo</option>
            </select>
          </div>
          <div class="field">
            <label for="f-message">Mensaje</label>
            <textarea id="f-message" name="message" required></textarea>
          </div>
          <button type="submit" class="btn btn-primary">Enviar mensaje</button>
          <p class="form-note">El mensaje se abre en tu gestor de correo: nos llega directo, sin intermediarios.</p>
        </form>
      </div>
    </section>`;

  return shell({
    domain,
    path: '/contacto/',
    site,
    ordering,
    title: 'Contacto, horario y reparto — Pizzería Voy Volando (Santa Fe, Granada)',
    description:
      'Teléfono, dirección, horario y zona de reparto de Pizzería Voy Volando en Santa Fe (Granada). Pide a domicilio o para recoger llamando al 958 44 28 47.',
    jsonLd,
    body,
  });
}

// Condiciones de reparto pueblo a pueblo, para la tabla de /a-domicilio/.
//
// delivery.zoneTerms (ordering.json) es opcional y va por nombre de zona:
// { "Santa Fe": { "minimum": 8 }, "Belicena": { "minimum": 12, "fee": 3 } }.
//   - envío: el del pueblo, o el general (delivery.fee) si no tiene.
//   - mínimo: el del pueblo. Si existe zoneTerms y el pueblo no tiene mínimo,
//     sale «Consúltanos»: no se publica un mínimo que la tienda no ha dado para
//     ese pueblo. Sin zoneTerms en absoluto, todos llevan el general, que es lo
//     que se publicaba antes de existir el campo.
// Confirmado con la tienda (2026-11-18): envío 2 € en todas las zonas; mínimo
// 8 € en Santa Fe y El Jau; en El Ventorrillo, Belicena, Purchil y Ambroz el
// mínimo depende del pedido, así que se queda en «Consúltanos» a propósito.
export function zoneTermsOf(delivery = {}) {
  const per =
    delivery.zoneTerms && typeof delivery.zoneTerms === 'object' ? delivery.zoneTerms : null;
  const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  return (delivery.zones || []).map((name) => {
    const own = (per && per[name]) || {};
    const fee = own.fee != null ? num(own.fee) : num(delivery.fee);
    const minimum = own.minimum != null ? num(own.minimum) : per ? null : num(delivery.minimum);
    return { name, fee, minimum };
  });
}

const minimumText = (m) => (m == null ? 'Consúltanos' : m === 0 ? 'Sin mínimo' : euro(m));
const feeText = (f) => (f == null ? 'Consúltanos' : f === 0 ? 'Gratis' : euro(f));

function zoneTable(rows) {
  return `        <div class="zone-table-wrap">
          <table class="zone-table">
            <caption class="visually-hidden">Pedido mínimo y gastos de envío por localidad</caption>
            <thead>
              <tr><th scope="col">Localidad</th><th scope="col">Pedido mínimo</th><th scope="col">Envío</th></tr>
            </thead>
            <tbody>
${rows
  .map(
    (r) =>
      `              <tr><th scope="row"><span class="zone-pin" aria-hidden="true"></span>${esc(
        r.name
      )}</th><td>${esc(minimumText(r.minimum))}</td><td>${esc(feeText(r.fee))}</td></tr>`
  )
  .join('\n')}
            </tbody>
          </table>
        </div>`;
}

const joinList = (items) =>
  items.length > 1
    ? `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`
    : items[0] || '';

// /a-domicilio/: la página de zonas de reparto (plan SEO local, nov-2026).
//
// Una sola página para todas las zonas y no una por pueblo: cinco páginas
// iguales con el nombre cambiado son «páginas puerta» para Google. Cuando haya
// datos propios de cada pueblo (tiempo de entrega medido, lo más pedido allí)
// y Search Console enseñe búsquedas con su nombre, se parte en
// /a-domicilio/<pueblo>/. Todo lo que dice sale de ordering.json y
// config.json: zonas, envío, mínimo y horario.
export function renderADomicilio({ domain, site, ordering, business }) {
  const delivery = (ordering && ordering.delivery) || {};
  const zones = delivery.zones || [];
  const terms = deliveryTermsOf(delivery);
  const hours = hoursOf(site);
  const address = (site && site.address) || 'C. Cristóbal Colón, 7';
  const city = (site && site.city) || '18320 Santa Fe, Granada';
  const zoneText = joinList(zones);
  const termsText = terms.length ? `${terms.join(' · ')}.` : '';

  // Los pueblos sin mínimo publicado tienen su propia pregunta, con su nombre.
  const askZones = zoneTermsOf(delivery).filter((z) => z.minimum == null);
  const askNames = joinList(askZones.map((z) => z.name));
  const sameFee = askZones.every((z) => z.fee === askZones[0].fee);
  const askFees = sameFee
    ? `Gastos de envío: ${feeText(askZones[0] && askZones[0].fee)}.`
    : `Gastos de envío: ${askZones.map((z) => `${z.name}, ${feeText(z.fee)}`).join('; ')}.`;

  const faq = [
    {
      q: '¿Hasta dónde lleváis las pizzas?',
      a: zones.length
        ? `Repartimos en ${zoneText}. Si vives cerca y no sabes si llegamos, llámanos al 958 44 28 47 y te lo decimos.`
        : 'Llámanos al 958 44 28 47 y te decimos si llegamos a tu casa.',
    },
    ...(termsText ? [{ q: '¿Cuánto cuesta el envío?', a: termsText }] : []),
    ...(askZones.length
      ? [
          {
            q: `¿Lleváis comida a domicilio a ${askNames}?`,
            a: `Sí. ${askFees} El pedido mínimo te lo decimos al llamar, según lo que pidas.`,
          },
        ]
      : []),
    {
      q: '¿Solo lleváis pizzas?',
      a: 'No. También gratinados, tacos franceses, camperos, pastas, ensaladas y postres. Está todo en la carta, con sus precios.',
    },
    {
      q: '¿Puedo pasar a recogerla?',
      a: `Sí. Pide ${ordering && ordering.enabled ? 'por la web o por teléfono' : 'por teléfono'} y recógela en ${address}, ${city}. No tenemos sala: solo reparto y recogida.`,
    },
    {
      q: '¿Cómo hago el pedido?',
      a: `${ordering && ordering.enabled ? 'En esta web o llamando' : 'Llamando'} al 958 44 28 47 en horario de apertura. El pedido nos llega directo, sin plataformas de por medio.`,
    },
  ];

  const jsonLd = [
    restaurantLd({ domain, address, zones, business }),
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a },
      })),
    },
    breadcrumb(domain, 'Pizza a domicilio', '/a-domicilio/'),
  ];

  // Las dos modalidades lado a lado (en móvil, una encima de otra): recoger no
  // tiene mínimo ni envío; el reparto depende del pueblo y va en la tabla. Las
  // zonas, el envío y los mínimos salen de ordering.json, como el pie y el
  // areaServed del JSON-LD: un solo sitio para el dato.
  const zonesSection = zones.length
    ? `
    <section class="section" id="zonas" aria-labelledby="zonas-title">
      <div class="container">
        <span class="eyebrow">Dónde repartimos</span>
        <h2 class="section-title" id="zonas-title">Recoger o a domicilio: ${zones.length} zonas, un mismo horno</h2>
        <div class="mode-grid">
          <article class="mode-card" aria-labelledby="modo-recogida">
            <span class="mode-tag">Recogida</span>
            <h3 class="mode-title" id="modo-recogida">Recógela en el local</h3>
            <ul class="mode-facts">
              <li><strong>Sin pedido mínimo</strong> y sin gastos de envío</li>
              <li>${esc(address)}, ${esc(city)}</li>
            </ul>
            <p class="mode-actions">
              ${orderButton(ordering, { source: 'reparto-recogida', phoneText: 'Pedir para recoger', text: 'Pedir para recoger', mode: 'recoger', call: false })}
              <a href="${esc(business.mapsUrl)}" class="btn btn-outline" target="_blank" rel="noopener">Cómo llegar</a>
            </p>
          </article>
          <article class="mode-card mode-card--delivery" aria-labelledby="modo-reparto">
            <span class="mode-tag">Reparto</span>
            <h3 class="mode-title" id="modo-reparto">Te la llevamos a casa</h3>
            <p class="mode-lead">Pedido mínimo y envío según la localidad:</p>
${zoneTable(zoneTermsOf(delivery))}
            <p class="mode-actions">
              ${orderButton(ordering, { source: 'reparto-domicilio', phoneText: 'Pedir a domicilio', text: 'Pedir a domicilio', mode: 'domicilio', call: false })}
            </p>
          </article>
        </div>
      </div>
    </section>
`
    : '';

  const hoursSection = hours.length
    ? `
    <section class="section" id="horario" aria-labelledby="horario-title">
      <div class="container-narrow">
        <span class="eyebrow">Horario</span>
        <h2 class="section-title" id="horario-title">Cuándo repartimos</h2>
        <ul class="hours-list">
${hours.map((h) => `          <li>${esc(h)}</li>`).join('\n')}
        </ul>
      </div>
    </section>
`
    : '';

  const faqItems = faq
    .map(
      (item) => `          <details>
            <summary>${esc(item.q)}</summary>
            <p>${esc(item.a)}</p>
          </details>`
    )
    .join('\n');

  const body = `    <section class="page-hero section-navy" aria-labelledby="page-title">
      <div class="container page-hero-inner">
        <span class="eyebrow">Reparto a domicilio</span>
        <h1 class="page-title" id="page-title">Pizza y comida a domicilio en Santa Fe y pueblos cercanos</h1>
        <p class="page-lead">Pizzas artesanas, tacos franceses, camperos y pastas recién hechos, llevados a tu puerta${
          zones.length ? ` en ${esc(zoneText)}` : ''
        }. Pide ${ordering && ordering.enabled ? 'aquí o por teléfono' : 'por teléfono'}: sin plataformas ni comisiones.</p>
        <div class="hero-actions">
          ${orderButton(ordering, { source: 'reparto-hero', phoneText: 'Llamar · 958 44 28 47' })}
          <a href="/carta/" class="btn btn-outline">Ver la carta</a>
        </div>
      </div>
    </section>
    <div class="airmail-rule" aria-hidden="true"></div>
${zonesSection}
    <section class="section section-alt" id="como-pedir" aria-labelledby="como-pedir-title">
      <div class="container">
        <span class="eyebrow">Cómo pedir</span>
        <h2 class="section-title" id="como-pedir-title">Tres pasos y a cenar</h2>
        <ol class="steps">
          <li class="step">
            <span class="step-num" aria-hidden="true">1</span>
            <h3 class="step-title">Elige en la carta</h3>
            <p>Pizzas pequeñas, medianas y familiares, tacos franceses, camperos y más. <a href="/carta/">Ver la carta con precios</a>.</p>
          </li>
          <li class="step">
            <span class="step-num" aria-hidden="true">2</span>
            <h3 class="step-title">${ordering && ordering.enabled ? 'Pide aquí o llama al 958 44 28 47' : 'Llama al 958 44 28 47'}</h3>
            <p>Dinos qué quieres y tu dirección. ${ordering && ordering.enabled ? 'Ves el total antes de pedir y pagas al recibirlo.' : 'Te confirmamos el total al momento.'}</p>
          </li>
          <li class="step">
            <span class="step-num" aria-hidden="true">3</span>
            <h3 class="step-title">Te la llevamos</h3>
            <p>O pasa a recogerla por ${esc(address)}, en Santa Fe, si te pilla de camino.</p>
          </li>
        </ol>
      </div>
    </section>
${hoursSection}
    <section class="section section-alt" id="faq" aria-labelledby="faq-title">
      <div class="container-narrow">
        <span class="eyebrow">Preguntas frecuentes</span>
        <h2 class="section-title" id="faq-title">Dudas sobre el reparto</h2>
        <div class="faq-list">
${faqItems}
        </div>
        <p class="actions-row">
          ${orderButton(ordering, { source: 'reparto-faq', phoneText: 'Pedir ahora · 958 44 28 47' })}
        </p>
      </div>
    </section>`;

  return shell({
    domain,
    path: '/a-domicilio/',
    site,
    ordering,
    title: 'Pizza y comida a domicilio en Santa Fe (Granada) | Voy Volando',
    description: `Pizza y comida a domicilio${
      zones.length ? ` en ${zoneText}` : ' en Santa Fe (Granada)'
    }.${delivery.fee != null ? ` Envío ${euro(delivery.fee)}.` : ''} Llama al 958 44 28 47.`,
    jsonLd,
    body,
  });
}

// 404 con la misma cabecera y pie que el resto: quien llega a una URL rota
// tiene a mano la carta, el teléfono y la navegación de siempre.
export function render404({ domain, site, ordering }) {
  const body = `    <section class="page-hero page-hero--center section-navy" aria-labelledby="page-title">
      <div class="container-narrow page-hero-inner">
        <span class="eyebrow">Error 404</span>
        <h1 class="page-title" id="page-title">Esta página no existe</h1>
        <p class="page-lead">Puede que el enlace sea antiguo. La carta y el teléfono siguen donde siempre.</p>
        <div class="hero-actions">
          <a href="/carta/" class="btn btn-primary">Ver la carta</a>
          <a href="/" class="btn btn-outline">Ir a la portada</a>
        </div>
      </div>
    </section>`;
  return shell({
    domain,
    path: '/404.html',
    site,
    ordering,
    title: 'Página no encontrada — Pizzería Voy Volando',
    description: 'La página que buscas no existe. Vuelve a la carta o llámanos al 958 44 28 47.',
    body,
    indexable: false,
  });
}
