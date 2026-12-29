/* /carta/ when the website takes orders: the same menu, written in the HTML so
 * Google and slow phones get it at once, with the order next to it. pedir.js
 * brings it to life: it does not draw the dishes, it only marks what has run out.
 */
import { esc, menuPhoto, sizesOf, tierLine, slug } from './pages.mjs';

const euro = (n) => `${Number(n).toFixed(2).replace('.', ',')} €`;
const ICONS = {
  menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

// Sizes that only make sense inside a dish are not a price to start from.
function priceFrom(item, tiers) {
  const sizes = (sizesOf(item, tiers) || []).filter((s) => !s.addOn);
  if (!sizes.length) return euro(item.price);
  return `${sizes.length > 1 ? 'Desde ' : ''}${euro(Math.min(...sizes.map((s) => Number(s.price))))}`;
}

function dish(item, tiers, site) {
  const photo = menuPhoto(item, site);
  const has = item.allergens || [];
  return `            <li class="od-dish" data-id="${esc(item.id)}">
              <div class="od-dish-text">
                <h3><button type="button" class="od-name" data-act="dish" data-id="${esc(item.id)}">${esc(item.name)}</button></h3>${
                  item.description
                    ? `\n                <p class="od-desc">${esc(item.description)}</p>`
                    : ''
                }
                <p class="od-price">${priceFrom(item, tiers)}</p>
                <p class="od-tag" data-out hidden>Agotado</p>${
                  has.length
                    ? `\n                <p class="od-has">Contiene ${esc(has.join(', '))}</p>`
                    : ''
                }
              </div>${
                photo
                  ? `\n              <img src="${esc(photo.thumb || photo.src)}" alt="${esc(photo.alt)}" width="104" height="104" loading="lazy" decoding="async">`
                  : ''
              }
              <span class="od-ic od-plus" aria-hidden="true">${icon('plus')}</span>
            </li>`;
}

function offerList(ordering, offers) {
  const promos = (offers && offers.items) || [];
  const cards = (ordering.offers || []).filter((o) => o.tiers);
  if (!cards.length) return '';
  return `        <section id="cat-ofertas" class="od-cat" data-offers>
          <h2>Ofertas para recoger</h2>
          <ul class="od-offers">
${cards
  .map((o) => {
    const promo = promos.find((p) => p.itemId === o.id) || {};
    const image = promo.imageThumb || promo.image;
    const name = o.label.replace(/ (a|por) \d+([.,]\d+)? €$/, '');
    return `            <li><button type="button" data-act="offer" data-id="${esc(o.id)}">${
      image ? `<img src="${esc(image)}" alt="" width="600" height="450" decoding="async">` : ''
    }<span><b>${esc(name)}</b><span class="od-offer-price">${euro(o.cents / 100).replace(',00', '')}</span></span></button></li>`;
  })
  .join('\n')}
          </ul>
        </section>
`;
}

// Same rule as isOrderable in public/js/cart.js.
const hasPrice = (item, tiers) =>
  (sizesOf(item, tiers) || []).some((s) => !s.addOn) || item.price != null;

export function orderMenuBody({ groups: all, ordering, offers, site }) {
  const tiers = ordering.tiers || {};
  const groups = all
    .map((g) => ({ ...g, items: g.items.filter((item) => hasPrice(item, tiers)) }))
    .filter((g) => g.items.length);
  const deals = offerList(ordering, offers);
  const links = [
    ...(deals ? [['cat-ofertas', 'Ofertas']] : []),
    ...groups.map((g) => [`cat-${slug(g.category)}`, g.category.replace(/^Pizzas /, '')]),
  ];
  const pdf = site && site.menu && site.menu.pdf;
  const address = (site && site.address) || 'C. Cristóbal Colón, 7';
  return `    <div class="od-band section-navy">
      <div class="od-band-in">
        <h1>La carta de Voy&nbsp;Volando en Santa Fe</h1>
        <div class="od-mode-box" data-mode-box="page"></div>
        <p class="od-terms" id="od-terms"></p>
      </div>
    </div>
    <div class="airmail-rule" aria-hidden="true"></div>
    <p class="od-closed" id="od-closed" role="status" hidden></p>

    <div class="od-layout" id="od-layout">
      <div class="od-nav" id="od-nav">
        <button type="button" class="od-ic" data-act="cats" aria-label="Categorías y alérgenos">${icon('menu')}</button>
        <button type="button" class="od-ic" data-act="find" aria-label="Buscar en la carta" aria-expanded="false" aria-controls="od-find">${icon('search')}</button>
        <div class="od-find" id="od-find" role="search">
          <label class="visually-hidden" for="od-q">Buscar en la carta</label>
          <input type="search" id="od-q" placeholder="Buscar en la carta" autocomplete="off" enterkeyhint="search">
          <button type="button" class="od-ic" data-act="unfind" aria-label="Cerrar la búsqueda">${icon('close')}</button>
        </div>
        <nav aria-label="Categorías de la carta">
          <ul>
${links.map(([id, name]) => `            <li><a href="#${id}" data-act="jump">${esc(name)}</a></li>`).join('\n')}
          </ul>
        </nav>
        <button type="button" class="od-link od-nav-more" data-act="cats">Quitar alérgenos</button>
      </div>
      <div class="od-menu" id="od-menu">
        <noscript><p class="od-loading">Para pedir por la web hace falta JavaScript. También puedes llamarnos al <a href="tel:958442847">958 44 28 47</a>.</p></noscript>
${deals}${groups
    .map((g) => {
      const sizes = tierLine(g.items, tiers);
      return `        <section id="cat-${esc(slug(g.category))}" class="od-cat">
          <h2>${esc(g.category)}</h2>${sizes ? `\n          <ul class="sizes">${sizes}</ul>` : ''}
          <ul class="od-dishes">
${g.items.map((item) => dish(item, tiers, site)).join('\n')}
          </ul>
        </section>`;
    })
    .join('\n')}
        <p class="od-none" id="od-none" role="status" hidden></p>
        <section class="od-info" aria-label="Sobre la carta">
          <p>Pizzas clásicas, especiales y gourmet, con ingredientes frescos. Pídelas a domicilio en Santa Fe y alrededores o recógelas en ${esc(address)}. Carta y precios solo del Voy Volando de Santa Fe (Granada).</p>
          <p>¿Alergias? Todo sale de la misma cocina: llámanos antes de pedir.</p>
          <p class="od-info-links"><a href="tel:958442847" data-source="carta">Llamar · 958 44 28 47</a><a href="/a-domicilio/#zonas">Zonas y condiciones de reparto</a>${
            pdf ? `<a href="${esc(pdf)}" target="_blank" rel="noopener">Carta en PDF</a>` : ''
          }</p>
        </section>
      </div>
      <aside class="od-aside" aria-label="Tu pedido" id="od-aside"></aside>
    </div>

    <button type="button" class="od-cta od-bar" id="od-bar" hidden><span id="od-bar-label"></span><b id="od-bar-total"></b></button>
    <p class="visually-hidden" role="status" id="od-status"></p>
${[
  ['cats', 'cats-title'],
  ['product', 'product-title'],
  ['offer', 'offer-title'],
  ['cart', 'cart-title'],
  ['checkout', 'checkout-title'],
]
  .map(
    ([id, title]) =>
      `    <dialog class="od-dialog" id="od-${id}" aria-labelledby="od-${title}"></dialog>`
  )
  .join('\n')}`;
}
