// La carta estática (/carta/) y las secciones opcionales de la portada. Se prueba aquí y no en build-static.test.js porque aquel ejecuta
// el build real contra data/ de verdad, así que no puede fijar un escenario.
const test = require('node:test');
const assert = require('node:assert');

const MENU = [
  { name: 'Margarita', category: 'Pizzas Clásicas', active: true, price: 8.5 },
  { name: 'Romana', category: 'Pizzas Clásicas', active: true, price: 9.5 },
];
const ORDERING = { enabled: false, tiers: {} };

async function carta(site, menu = MENU) {
  const { renderCarta } = await import('../scripts/lib/pages.mjs');
  return renderCarta({ domain: 'ejemplo.test', menu, ordering: ORDERING, site });
}

test('/carta/ no lleva botón de vuelta a la carta de la portada (el carrusel ya está aquí)', async () => {
  const menu = [{ ...MENU[0], image: '/assets/menu/abc.webp' }, MENU[1]];
  for (const photos of ['auto', 'always', 'never']) {
    const html = await carta({ menu: { photos } }, menu);
    assert.ok(!html.includes('href="/#menu"'), photos);
    assert.ok(!html.includes('Ver la carta'), photos);
  }
});

const FOTO = (name) => ({
  image: `/assets/menu/${name}-960.webp`,
  imageThumb: `/assets/menu/${name}-240.webp`,
  imageAlt: `Pizza ${name}`,
});
const CARRUSEL = /<section class="dish-carousel"[\s\S]*?<\/section>/;

test('/carta/: sección completa → miniatura en la fila, con alt, tamaño y srcset; sin carrusel', async () => {
  const menu = [
    { ...MENU[0], ...FOTO('margarita'), imageAlt: 'Pizza con tomate, mozzarella y orégano' },
    { ...MENU[1], ...FOTO('romana') },
  ];
  const html = await carta({ menu: { photos: 'auto' } }, menu);
  const imgs = html.match(/<img class="carta-item-photo"[^>]*>/g) || [];
  assert.equal(imgs.length, 2);
  const img = imgs[0];
  assert.match(img, /src="\/assets\/menu\/margarita-240\.webp"/);
  assert.match(img, /srcset="[^"]*-240\.webp 240w, [^"]*-960\.webp 960w"/);
  assert.match(img, /alt="Pizza con tomate, mozzarella y orégano"/);
  assert.match(img, /width="240" height="240"/, 'sin tamaño la página salta al cargar');
  assert.match(img, /loading="lazy"/);
  // El nombre ya es el <h3> de al lado: el alt no lo repite.
  assert.ok(!/alt="Margarita"/.test(html));
  assert.ok(!CARRUSEL.test(html), 'sin secciones a medias no hay carrusel');
  // JSON-LD: la foto grande, con URL absoluta.
  assert.ok(html.includes('"image": "https://ejemplo.test/assets/menu/margarita-960.webp"'));
});

test('/carta/: sección a medias → ninguna miniatura en sus filas y sus fotos en el carrusel', async () => {
  const menu = [
    { ...MENU[0], ...FOTO('margarita') },
    MENU[1],
    { name: 'Coca Cola', category: 'Bebidas', active: true, price: 2, ...FOTO('coca') },
  ];
  const html = await carta({ menu: { photos: 'auto' } }, menu);
  assert.ok(!html.includes('carta-item-photo'), 'Clásicas a medias no enseña miniaturas');
  const carrusel = html.match(CARRUSEL)[0];
  assert.match(carrusel, /aria-labelledby="dish-carousel-title"/);
  assert.match(carrusel, /data-carousel tabindex="0"/, 'la pista se puede pasar con el teclado');
  assert.match(carrusel, /data-carousel-count aria-hidden="true"/, 'contador visible');
  assert.match(
    carrusel,
    /data-carousel-status aria-live="polite"/,
    'el lector de pantalla oye dónde está'
  );
  assert.ok(!/ disabled/.test(carrusel), 'nada disabled: los botones no pierden el foco');
  assert.match(
    carrusel,
    /<img src="\/assets\/menu\/margarita-960\.webp"[^>]*alt="Pizza margarita"/
  );
  assert.match(carrusel, /<span class="dish-carousel-name">Margarita<\/span>/);
  assert.ok(!carrusel.includes('coca'), 'Bebidas nunca lleva foto, ni en el carrusel');
  assert.ok(!/autoplay|setInterval/.test(carrusel));
  // Google sigue viendo la foto: está en el carrusel y en el JSON-LD.
  assert.ok(html.includes('"image": "https://ejemplo.test/assets/menu/margarita-960.webp"'));
});

test('/carta/: foto sin alt revisado sale decorativa (alt vacío), y "never" no pinta ninguna', async () => {
  const menu = [
    { ...MENU[0], image: '/assets/menu/x.webp' },
    { ...MENU[1], image: '/assets/menu/y.webp' },
  ];
  const auto = await carta({ menu: { photos: 'auto' } }, menu);
  assert.match(auto, /<img class="carta-item-photo" src="\/assets\/menu\/x\.webp" alt=""/);
  const never = await carta({ menu: { photos: 'never' } }, menu);
  assert.ok(!never.includes('carta-item-photo'));
  assert.ok(!never.includes('dish-carousel'));
  assert.ok(!never.includes('"image": "https://ejemplo.test/assets/menu/'));
});

test('"always" no inventa fotos en /carta/: el placeholder no es una foto', async () => {
  const html = await carta({ menu: { photos: 'always' } });
  assert.ok(!html.includes('carta-item-photo'));
});

test('Just Eat: sin interruptor o encendido se publica; apagado se quita entera', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { applyJustEat } = await import('../scripts/lib/pages.mjs');
  const index = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf-8');

  assert.strictEqual(applyJustEat(index, {}), index);
  assert.strictEqual(applyJustEat(index, { justEat: { enabled: true } }), index);

  const sin = applyJustEat(index, { justEat: { enabled: false } });
  assert.ok(!sin.includes('id="just-eat"'), 'sigue la sección');
  assert.ok(!sin.includes('just-eat.es'), 'sigue el enlace a Just Eat');
  assert.ok(sin.includes('id="gallery"'), 'se ha llevado la sección siguiente');
  assert.strictEqual(index.length - sin.length < 1200, true, 'ha quitado más de la cuenta');

  // Si alguien cambia el HTML y la sección ya no se reconoce, el build para.
  assert.throws(() => applyJustEat('<main></main>', { justEat: { enabled: false } }), /just-eat/);
});

test('Galería «Momentos»: sin interruptor o encendida se publica; apagada se quita entera', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { applyGallery } = await import('../scripts/lib/pages.mjs');
  const index = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf-8');

  assert.strictEqual(applyGallery(index, {}), index);
  assert.strictEqual(applyGallery(index, { gallery: { enabled: true } }), index);

  const sin = applyGallery(index, { gallery: { enabled: false } });
  assert.ok(!sin.includes('id="gallery"'), 'sigue la sección');
  assert.ok(!sin.includes('Momentos en Voy Volando'), 'sigue el título');
  assert.ok(
    sin.includes('id="reviews"') || sin.includes('</main>'),
    'se ha llevado lo que va detrás'
  );
  assert.strictEqual(index.length - sin.length < 800, true, 'ha quitado más de la cuenta');
  assert.throws(() => applyGallery('<main></main>', { gallery: { enabled: false } }), /gallery/);
});

// Datos del titular (art. 10 LSSI-CE): si alguien deja un [campo] por rellenar
// o pierde el NIF/CIF al editar, se publicaría así en las dos páginas legales.
test('las páginas legales no publican campos de titular sin rellenar', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const page of ['aviso-legal', 'privacidad']) {
    const file = path.join(__dirname, '..', 'public', page, 'index.html');
    const visible = fs.readFileSync(file, 'utf-8').replace(/<!--[\s\S]*?-->/g, '');
    const dl = visible.match(/<dl class="legal-data">[\s\S]*?<\/dl>/);
    assert.ok(dl, `${page}: falta el bloque de datos del titular`);
    assert.ok(!/\[[^\]]+\]/.test(dl[0]), `${page}: hay un [campo] sin rellenar`);
    assert.match(dl[0], /NIF|CIF/, `${page}: falta el NIF/CIF del titular`);
  }
});

test('security-meta: CSP con hash por script inline, tras <meta charset>', async () => {
  const { applySecurityMeta, inlineScriptHashes } =
    await import('../scripts/lib/security-meta.mjs');
  const { createHash } = require('node:crypto');
  const html =
    '<head>\n  <meta charset="UTF-8">\n  <title>x</title>\n' +
    '  <script type="application/ld+json">{"a":1}</script>\n' +
    '  <script>window.VV_STATIC = true;</script>\n  <script src="/js/a.js"></script>\n</head>';
  const sha = createHash('sha256').update('window.VV_STATIC = true;').digest('base64');

  assert.deepStrictEqual(inlineScriptHashes(html), [`'sha256-${sha}'`], 'JSON-LD y src no cuentan');

  const out = applySecurityMeta(html, {
    csp: { 'default-src': ["'self'"], 'script-src': ["'self'"], 'upgrade-insecure-requests': [] },
    referrer: 'strict-origin-when-cross-origin',
  });
  assert.ok(
    out.includes(
      `<meta charset="UTF-8">\n  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'sha256-${sha}'; upgrade-insecure-requests">`
    )
  );
  assert.ok(out.includes('<meta name="referrer" content="strict-origin-when-cross-origin">'));
  assert.strictEqual(applySecurityMeta(out, { csp: {}, referrer: 'x' }), out, 'no duplica');
  assert.throws(() => applySecurityMeta('<head></head>', { csp: {}, referrer: 'x' }), /charset/);
});

test('/carta/: índice antes de la lista, carrusel debajo, un ancla por sección', async () => {
  const menu = [
    // Clásicas a medio fotografiar: su foto va al carrusel.
    { ...MENU[0], image: '/assets/menu/x.webp' },
    MENU[1],
    { name: 'Tiramisú', category: 'Postres', active: true, price: 4 },
  ];
  const html = await carta({ menu: { photos: 'auto' } }, menu);
  const nav = html.indexOf('class="carta-nav"');
  assert.ok(nav > 0, 'sin índice de categorías');
  const carousel = html.indexOf('class="dish-carousel"');
  assert.ok(carousel > 0, 'sin carrusel');
  assert.ok(nav < html.indexOf('class="carta-group"'), 'el índice va antes de la lista');
  assert.ok(
    carousel > html.lastIndexOf('class="carta-group"'),
    'el carrusel va debajo de la lista, no antes'
  );
  for (const id of ['cat-pizzas-clasicas', 'cat-postres']) {
    assert.ok(html.includes(`href="#${id}"`), `sin enlace a ${id}`);
    assert.ok(html.includes(`id="${id}"`), `sin destino ${id}`);
  }
  assert.ok(html.includes('href="/a-domicilio/#zonas"'), 'sin acceso a zonas y condiciones');
});

test('zoneTermsOf: mínimo propio, «Consúltanos» si falta y el general sin zoneTerms', async () => {
  const { zoneTermsOf } = await import('../scripts/lib/pages.mjs');
  const zones = ['Santa Fe', 'Belicena'];
  assert.deepStrictEqual(zoneTermsOf({ fee: 2, minimum: 8, zones }), [
    { name: 'Santa Fe', fee: 2, minimum: 8 },
    { name: 'Belicena', fee: 2, minimum: 8 },
  ]);
  assert.deepStrictEqual(
    zoneTermsOf({
      fee: 2,
      minimum: 8,
      zones,
      zoneTerms: { 'Santa Fe': { minimum: 8 }, Belicena: { fee: 3 } },
    }),
    [
      { name: 'Santa Fe', fee: 2, minimum: 8 },
      { name: 'Belicena', fee: 3, minimum: null },
    ]
  );
});

// El selector del hero va escrito en el HTML del build: si lo rellenara solo
// main.js, llegaría tarde y empujaría el hero (CLS medido con la píldora: 0,28).
test('selector del hero: envío, mínimo y primera oferta, escapados y desde el build', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { applyHeroMode } = await import('../scripts/lib/pages.mjs');
  const index = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf-8');
  const offers = {
    active: true,
    items: [{ title: 'Familiar <b>a</b> 10 €', description: 'Solo a recoger.' }],
  };
  const ordering = { delivery: { fee: 2, minimum: 8, minimumNote: 'en Santa Fe' } };

  const con = applyHeroMode(index, { offers, ordering });
  assert.ok(con.includes('id="hero-home-title">Envío 2,00 €</strong>'));
  assert.ok(con.includes('id="hero-home-text">Pedido mínimo 8,00 € en Santa Fe.</span>'));
  assert.ok(con.includes('id="hero-pickup-title">Familiar &lt;b&gt;a&lt;/b&gt; 10 €</strong>'));
  assert.ok(con.includes('id="hero-pickup-text">Solo a recoger.</span>'));

  // Sin ofertas ni reparto configurados se queda el texto de reserva.
  assert.strictEqual(applyHeroMode(index, { offers: { active: false, items: [] } }), index);
  assert.throws(() => applyHeroMode('<main></main>', { offers }), /hero-pickup-title/);
});

test('escaparate: favoritas, luego nuevas, solo con foto y como mucho seis', async () => {
  const { favorites, applyFavorites } = await import('../scripts/lib/pages.mjs');
  const dish = (name, tag, extra) => ({
    name,
    tag,
    category: 'Pizzas',
    active: true,
    price: 9,
    ...extra,
  });
  const menu = [
    dish('Normal', 'Clásica', FOTO('n')),
    dish('Sin foto', 'Favorita'),
    dish('Nueva', 'Nueva', FOTO('nu')),
    dish('Refresco', 'Favorita', { ...FOTO('r'), category: 'Bebidas' }),
    dish('Retirada', 'Favorita', { ...FOTO('x'), active: false }),
    dish('Favorita', 'Favorita', {
      ...FOTO('f'),
      pricing: {
        mode: 'sizes',
        sizes: [
          { label: 'G', price: 12 },
          { label: 'P', price: 7 },
        ],
      },
    }),
  ];
  assert.deepStrictEqual(
    favorites(menu, ORDERING, {}).map((item) => item.name),
    ['Favorita', 'Nueva', 'Normal']
  );
  const many = Array.from({ length: 9 }, (_, i) => dish(`P${i}`, '', FOTO(`p${i}`)));
  assert.strictEqual(favorites(many, ORDERING, {}).length, 6);
  assert.strictEqual(favorites(menu, ORDERING, { menu: { photos: 'never' } }).length, 0);

  const html = applyFavorites('<ul id="fav-grid"></ul>', { menu, ordering: ORDERING, site: {} });
  assert.ok(html.includes('href="/carta/#cat-pizzas"'));
  assert.ok(html.includes('desde 7,00 €'));
});

test('/carta/: con tarifa común los precios van una vez y la fila no los repite', async () => {
  const { renderCarta } = await import('../scripts/lib/pages.mjs');
  const tiers = {
    c: {
      sizes: [
        { label: 'Pequeña 30 cm · 1 persona', price: 6.7 },
        { label: 'Familiar 40 cm', price: 11.7 },
      ],
    },
  };
  const menu = MENU.map((item) => ({ ...item, pricing: { mode: 'tier', tierId: 'c' } }));
  const html = await renderCarta({
    domain: 'x.test',
    menu,
    ordering: { enabled: false, tiers },
    site: {},
  });
  assert.strictEqual(html.split('6,70 €').length - 1, 1);
  assert.match(html, /class="size-disc" style="--cm: 30">30 cm/);
  assert.ok(!html.includes('carta-item-price'));
});

// Un plato sin alérgenos declarados no puede pasar por apto al filtrar.
test('/carta/: filtro de alérgenos con trazas y con los platos sin dato marcados', async () => {
  const html = await carta({}, [{ ...MENU[0], allergens: ['gluten'], traces: ['huevo'] }, MENU[1]]);
  assert.ok(html.includes('data-alerg="gluten|huevo"'));
  assert.ok(html.includes('data-alerg="?"'));
  assert.ok(
    html.includes('data-allergen="huevo">Sin huevo</button>'),
    'las trazas también filtran'
  );
  assert.ok(!html.includes('data-allergen="?"'));
  assert.match(html, /<details class="allergen-box" data-allergen-filter hidden>/);
});

test('banda de ofertas: la escribe el build con el mismo marcado que main.js', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { applyOffers } = await import('../scripts/lib/pages.mjs');
  const index = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf-8');

  const con = applyOffers(index, {
    active: true,
    intro: 'Solo a domicilio',
    items: [
      {
        title: 'Familiar <b>a</b> 10 €',
        description: 'Con bebida',
        image: '/a.webp',
        imageThumb: '/a-600.webp',
      },
      { title: 'Dos medianas' },
    ],
  });
  assert.match(
    con,
    /<section class="section section-alt" id="offers" aria-labelledby="offers-title">/
  );
  assert.ok(con.includes('id="offers-intro">Solo a domicilio</p>'));
  assert.ok(
    con.includes('<h3>Familiar &lt;b&gt;a&lt;/b&gt; <span class="offer-price">10 €</span></h3>')
  );
  assert.ok(con.includes('srcset="/a-600.webp 600w, /a.webp 1200w"'));
  assert.strictEqual((con.match(/<article class="offer reveal">/g) || []).length, 2);

  // Sin ofertas activas no se toca: queda oculta.
  assert.strictEqual(applyOffers(index, { active: false, items: [{ title: 'x' }] }), index);
  assert.strictEqual(applyOffers(index, { active: true, items: [] }), index);
  assert.throws(() => applyOffers('<main></main>', { active: true, items: [] }), /offers/);
});

test('descripción de la portada: precio y horario salen de los datos', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { homeDescription, applyHomeMeta } = await import('../scripts/lib/pages.mjs');
  const week = (w) =>
    Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, w]));
  const schedule = {
    ...week([['19:30', '23:30']]),
    sat: [
      ['13:30', '15:30'],
      ['19:30', '23:30'],
    ],
  };
  const menu = [...MENU, { name: 'Agua', category: 'Bebidas', active: true, price: 1 }];
  const text = homeDescription({ menu, ordering: { ...ORDERING, schedule } });
  assert.ok(text.includes('desde 8,50 €'), text); // la bebida no cuenta
  assert.ok(text.includes('Todos los días de 19:30 a 23:30'), text);

  // Un día cerrado: no se puede decir «todos los días».
  const closed = homeDescription({
    menu,
    ordering: { ...ORDERING, schedule: { ...schedule, mon: [] } },
  });
  assert.ok(!closed.includes('Todos los días'), closed);

  const index = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf-8');
  const html = applyHomeMeta(index, { menu, ordering: { ...ORDERING, schedule } });
  assert.ok(html.includes(`<meta name="description" content="${text}">`));
  assert.throws(() => applyHomeMeta('<head></head>', { menu }), /description/);
});

test('/carta/: «Pedir» en cada plato solo con los pedidos encendidos y si se puede pedir', async () => {
  const { renderCarta } = await import('../scripts/lib/pages.mjs');
  const menu = [
    { id: 'uno', name: 'Uno', category: 'Tacos', active: true, price: 5 },
    { id: 'sin-precio', name: 'Dos', category: 'Tacos', active: true },
    { id: 'suelto', name: 'Tres', category: 'Tacos', active: true, price: 2, addOn: true },
  ];
  const page = (enabled) =>
    renderCarta({ domain: 'x.test', menu, ordering: { enabled, tiers: {} }, site: {} });
  assert.deepEqual(
    [...page(true).matchAll(/od-dish" data-id="([\w-]+)/g)].map((m) => m[1]),
    ['uno']
  );
  assert.ok(page(true).includes('/js/pedir.js'));
  assert.ok(!/od-dish|pedir\.(js|css)/.test(page(false)));
});
