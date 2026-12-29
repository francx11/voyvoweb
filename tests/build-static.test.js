// El export estático es lo que se publica en producción: si el dominio se
// queda a medio reescribir, el canonical y el og:image apuntan al dominio
// viejo y no lo nota nadie hasta que Google indexa mal.
const { test, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-dist-'));
const DOMAIN = 'dominio-de-prueba.example';

after(() => fs.rmSync(OUT, { recursive: true, force: true }));

test('el build estático reescribe el dominio en todas partes', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-static.mjs')], {
    cwd: ROOT,
    env: { ...process.env, SITE_DOMAIN: DOMAIN, DIST_DIR: OUT },
    stdio: 'pipe',
  });

  const html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf-8');
  assert.match(html, new RegExp(`<link rel="canonical" href="https://${DOMAIN}/"`));
  assert.match(html, new RegExp(`<meta property="og:image" content="https://${DOMAIN}/`));
  assert.ok(html.includes('window.VV_STATIC = true'), 'falta la bandera VV_STATIC');

  // Ninguna URL del sitio puede quedarse con el dominio de partida (las de
  // schema.org y Google Fonts son externas y siguen igual, claro).
  const stray = html.match(/https:\/\/[a-z0-9.-]*voyvolandosantafe\.com\S*/gi) || [];
  assert.deepStrictEqual(stray, [], `URLs sin reescribir: ${stray.join(', ')}`);
  // El correo lleva el dominio dentro y no es una URL del sitio: no se toca.
  assert.ok(html.includes('info@voyvolandosantafe.com'), 'el email no debe reescribirse');

  // Las páginas legales llevan su propio canonical absoluto: si la reescritura
  // solo mirara index.html, se quedarían apuntando al dominio anterior.
  for (const page of ['aviso-legal', 'privacidad']) {
    const legal = fs.readFileSync(path.join(OUT, page, 'index.html'), 'utf-8');
    assert.match(legal, new RegExp(`<link rel="canonical" href="https://${DOMAIN}/${page}/"`));
    assert.ok(!legal.includes('voyvolandosantafe.com/'), `${page}: URL sin reescribir`);
  }

  // Las URLs del WordPress viejo siguen indexadas: cada una tiene que seguir
  // llevando a algún sitio en vez de a un 404. Sin noindex: Google pide no
  // mezclar redirección y noindex, porque acaba aplicándolo al destino.
  for (const [from, to] of [
    ['galeria', '/#gallery'],
    ['quienes-somos', '/#story'],
    ['resenas', '/'],
  ]) {
    const page = fs.readFileSync(path.join(OUT, from, 'index.html'), 'utf-8');
    assert.match(page, new RegExp(`content="0; url=${to}"`));
    assert.ok(!page.includes('noindex'), `${from}: la redirección no debe llevar noindex`);
  }

  // /carta/ y /contacto/ no son redirecciones: son las dos páginas con tráfico
  // real del sitio (534 y 21 clics al año) y tienen que ser indexables, con el
  // contenido dentro del HTML y no pintado por JavaScript.
  for (const page of ['carta', 'contacto']) {
    const html = fs.readFileSync(path.join(OUT, page, 'index.html'), 'utf-8');
    assert.match(html, new RegExp(`<link rel="canonical" href="https://${DOMAIN}/${page}/"`));
    assert.ok(!html.includes('noindex'), `${page}: la página debe ser indexable`);
    assert.ok(!html.includes('voyvolandosantafe.com/'), `${page}: URL sin reescribir`);
    assert.match(html, /<h1[^>]*>/, `${page}: falta el h1`);
    assert.ok(html.includes('Santa Fe'), `${page}: el título local no aparece`);
  }

  // La carta tiene que traer los platos y sus precios escritos, que es lo que
  // se perdía al redirigir /carta/ a un fragmento (#menu no se indexa aparte).
  const carta = fs.readFileSync(path.join(OUT, 'carta', 'index.html'), 'utf-8');
  const menu = JSON.parse(fs.readFileSync(path.join(OUT, 'api', 'menu.json'), 'utf-8'));
  // Con los pedidos apagados —que es como sale el build estático— la categoría
  // "Ofertas" no entra: repite las promos de #offers y aquí sería contenido
  // duplicado en otra URL.
  const activos = menu.filter((item) => item.active !== false && item.category !== 'Ofertas');
  const promos = menu.filter((item) => item.active !== false && item.category === 'Ofertas');
  assert.ok(activos.length > 0, 'la carta de prueba está vacía');
  for (const item of activos) {
    assert.ok(carta.includes(item.name), `la carta no incluye "${item.name}"`);
  }
  for (const item of promos) {
    assert.ok(!carta.includes(item.name), `la carta duplica la oferta "${item.name}"`);
  }
  assert.ok(carta.includes('"@type": "Menu"'), 'falta el JSON-LD de tipo Menu');

  // El placeholder de pizza no puede colarse en lo que se publica mientras no
  // haya fotos de verdad. Se comprueba el invariante contra los datos reales en
  // vez de una cadena fija: el día que suban una foto, el assert se adapta solo.
  const conFoto = menu.filter((item) => item.active !== false && item.image);
  if (!conFoto.length) {
    assert.ok(!carta.includes('con fotos'), '/carta/ promete fotos que no existen');
    assert.ok(!carta.includes('menu-placeholder.svg'), '/carta/ sirve el placeholder de pizza');
  }
  assert.match(carta, /\d+,\d{2} €/, 'la carta no muestra ningún precio');

  // La cabecera es la misma en las tres páginas: mismo marcado, mismo id y el
  // mismo js/ui.js que enciende el botón de tema y el hamburguesa. Si alguien
  // vuelve a darle a /carta/ una barra propia, el móvil se queda sin menú.
  const contactoHtml = fs.readFileSync(path.join(OUT, 'contacto', 'index.html'), 'utf-8');
  // El cliente tiene que ver lo que le cobra el TPV: gastos de envío y mínimo
  // salen de ordering.json, no de un texto escrito a mano.
  const ordering = JSON.parse(fs.readFileSync(path.join('data', 'ordering.json'), 'utf-8'));
  const euro = (n) => `${Number(n).toFixed(2).replace('.', ',')} €`;
  assert.ok(
    contactoHtml.includes(`Envío ${euro(ordering.delivery.fee)}`),
    'contacto no muestra los gastos de envío'
  );
  for (const [name, page] of [
    ['portada', html],
    ['carta', carta],
    ['contacto', contactoHtml],
  ]) {
    assert.ok(page.includes('id="site-nav"'), `${name}: sin la barra de navegación común`);
    assert.ok(page.includes('id="nav-toggle"'), `${name}: sin el botón de menú móvil`);
    assert.ok(page.includes('id="theme-toggle"'), `${name}: sin el botón de modo oscuro`);
    assert.ok(page.includes('src="/js/ui.js"'), `${name}: no carga js/ui.js`);
    for (const label of ['Carta', 'A domicilio', 'Nosotros', 'Contacto']) {
      assert.ok(page.includes(`>${label}</a>`), `${name}: la barra no lleva "${label}"`);
    }
  }
  assert.ok(fs.existsSync(path.join(OUT, 'js', 'ui.js')), 'js/ui.js no llega al build');

  // El negocio es solo domicilio y recogida: no hay comedor. Si vuelve a
  // colarse en el copy, Google y el cliente leen que se puede comer allí.
  for (const [name, page] of [
    ['portada', html],
    ['carta', carta],
    ['contacto', contactoHtml],
  ]) {
    for (const frase of ['comer en el local', 'reservar mesa', 'Reservar mesa']) {
      assert.ok(!page.includes(frase), `${name}: sigue diciendo "${frase}"`);
    }
  }
  assert.ok(html.includes('"acceptsReservations": false'), 'la portada sigue aceptando reservas');

  // geo y sameAs son los que le dicen a Google cuál de los negocios llamados
  // Voy Volando de la provincia es este. Tienen que estar en las tres páginas
  // y decir lo mismo: una discrepancia cuenta como dos negocios.
  const { BUSINESS } = require(path.join(ROOT, 'src', 'config'));
  for (const [name, page] of [
    ['portada', html],
    ['contacto', contactoHtml],
  ]) {
    assert.ok(page.includes(String(BUSINESS.geo.latitude)), `${name}: sin latitud`);
    assert.ok(page.includes(String(BUSINESS.geo.longitude)), `${name}: sin longitud`);
    assert.ok(page.includes(BUSINESS.placeId), `${name}: sin Place ID de la ficha`);
    for (const profile of BUSINESS.sameAs) {
      assert.ok(page.includes(profile), `${name}: sameAs sin ${profile}`);
    }
  }

  // Sin enlaces desde la portada las dos páginas quedan huérfanas y Google
  // tarda mucho más en encontrarlas.
  assert.ok(html.includes('href="/carta/"'), 'la portada no enlaza /carta/');
  assert.ok(html.includes('href="/contacto/"'), 'la portada no enlaza /contacto/');

  assert.strictEqual(fs.readFileSync(path.join(OUT, 'CNAME'), 'utf-8').trim(), DOMAIN);
  assert.ok(fs.readFileSync(path.join(OUT, 'sitemap.xml'), 'utf-8').includes(`https://${DOMAIN}/`));
  assert.ok(fs.readFileSync(path.join(OUT, 'robots.txt'), 'utf-8').includes(`https://${DOMAIN}/`));

  const sitemap = fs.readFileSync(path.join(OUT, 'sitemap.xml'), 'utf-8');
  for (const loc of [
    '/',
    '/carta/',
    '/a-domicilio/',
    '/contacto/',
    '/aviso-legal/',
    '/privacidad/',
  ]) {
    assert.ok(sitemap.includes(`<loc>https://${DOMAIN}${loc}</loc>`), `sitemap sin ${loc}`);
  }

  // theme.css es un artefacto generado y gitignored. Llega a dist/ porque
  // copyPublic() copia public/ literalmente, y eso solo funciona si
  // ensureThemeCss() corre ANTES de copyPublic(). Si alguien mueve esa llamada
  // después (junto al arranque del servidor, que es lo natural), dist/ sale sin
  // paleta y el sitio se publica sin estilos. Esta aserción convierte ese fallo
  // mudo en un build roto.
  const themeCss = fs.readFileSync(path.join(OUT, 'css', 'theme.css'), 'utf-8');
  for (const token of ['--paper', '--ink', '--tomato', '--shadow-rgb']) {
    assert.ok(themeCss.includes(token + ':'), `theme.css sin ${token}`);
  }
  assert.strictEqual(
    (themeCss.match(/--paper:/g) || []).length,
    3,
    'theme.css debe definir los tres bloques: :root, media query y [data-theme="dark"]'
  );

  // El orden de la cascada es el contrato: main.css no define ningún color, así
  // que cargarlo antes que theme.css dejaría la página sin paleta.
  for (const [name, page] of [
    ['portada', html],
    ['carta', carta],
    ['contacto', contactoHtml],
    ['404', fs.readFileSync(path.join(OUT, '404.html'), 'utf-8')],
  ]) {
    const t = page.indexOf('/css/theme.css');
    const m = page.indexOf('/css/main.css');
    assert.ok(t !== -1, `${name}: no enlaza theme.css`);
    assert.ok(t < m, `${name}: theme.css debe ir antes que main.css`);
  }

  // Analítica: la etiqueta de consent.js va en todas las páginas que ve un
  // visitante, con el ID de GA4 de config. Y ninguna página puede cargar Google
  // directamente desde el HTML: eso instalaría cookies antes del banner.
  const { ANALYTICS } = require(path.join(ROOT, 'src', 'config'));
  for (const page of [
    'index.html',
    'carta/index.html',
    'contacto/index.html',
    'a-domicilio/index.html',
    'aviso-legal/index.html',
    'privacidad/index.html',
    '404.html',
  ]) {
    const source = fs.readFileSync(path.join(OUT, page), 'utf-8');
    const tags = source.match(/<script src="\/js\/consent\.js"[^>]*>/g) || [];
    assert.strictEqual(tags.length, 1, `${page}: consent.js debe aparecer una vez`);
    if (ANALYTICS.ga4)
      assert.ok(tags[0].includes(`data-ga4="${ANALYTICS.ga4}"`), `${page}: sin GA4`);
    if (ANALYTICS.gtm)
      assert.ok(tags[0].includes(`data-gtm="${ANALYTICS.gtm}"`), `${page}: sin GTM`);
    assert.ok(source.indexOf(tags[0]) < source.indexOf('</head>'), `${page}: fuera del <head>`);
    // Solo src/href: el dominio también aparece en la CSP, como origen permitido.
    assert.ok(
      !/(src|href)="https:\/\/[^"]*googletagmanager\.com/.test(source),
      `${page}: carga Google sin consentimiento`
    );
  }
  // Las redirecciones no cuentan visitas: el visitante nunca llega a verlas.
  for (const from of ['galeria', 'quienes-somos', 'resenas']) {
    const page = fs.readFileSync(path.join(OUT, from, 'index.html'), 'utf-8');
    assert.ok(!page.includes('consent.js'), `${from}: la redirección no debe medir`);
  }
  assert.ok(fs.existsSync(path.join(OUT, 'js', 'consent.js')), 'js/consent.js no llega al build');
  const privacidad = fs.readFileSync(path.join(OUT, 'privacidad', 'index.html'), 'utf-8');
  assert.ok(privacidad.includes('data-cookie-settings'), '/privacidad/ sin botón de cookies');
  assert.ok(privacidad.includes('id="cookies"'), '/privacidad/ sin ancla #cookies del banner');

  // CSP en cada HTML publicado, justo tras <meta charset> (una CSP de <meta>
  // no cubre lo que va antes), y con el hash de cada script inline: si uno no
  // casa, ese script no se ejecuta en producción y nadie lo ve en `pnpm dev`.
  const { createHash } = require('node:crypto');
  const walk = (dir) =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((e) =>
        e.isDirectory()
          ? walk(path.join(dir, e.name))
          : e.name.endsWith('.html')
            ? [path.join(dir, e.name)]
            : []
      );
  for (const file of walk(OUT)) {
    const page = fs.readFileSync(file, 'utf-8');
    const rel = path.relative(OUT, file);
    const csp = page.match(
      /<meta charset="UTF-8">\n\s*<meta http-equiv="Content-Security-Policy" content="([^"]+)">/
    );
    assert.ok(csp, `${rel}: sin CSP justo después de <meta charset>`);
    assert.match(
      page,
      /<meta name="referrer" content="strict-origin-when-cross-origin">/,
      `${rel}: sin referrer`
    );
    assert.ok(
      !/script-src[^;]*'unsafe-inline'/.test(csp[1]),
      `${rel}: script-src con 'unsafe-inline'`
    );
    for (const [, attrs, body] of page.matchAll(
      /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g
    )) {
      if (attrs.includes('ld+json')) continue;
      const hash = createHash('sha256').update(body, 'utf8').digest('base64');
      assert.ok(csp[1].includes(`'sha256-${hash}'`), `${rel}: script inline sin su hash en la CSP`);
    }
  }
});

// Una cabecera y un pie para todo el sitio (scripts/lib/layout.mjs). Si alguna
// página vuelve a llevar los suyos, el visitante cambia de web al cambiar de
// página y el móvil se queda sin menú o sin teléfono.
test('todas las páginas publicadas llevan la misma cabecera y el mismo pie', () => {
  const pages = [
    'index.html',
    'carta/index.html',
    'contacto/index.html',
    'a-domicilio/index.html',
    'aviso-legal/index.html',
    'privacidad/index.html',
    '404.html',
  ];
  const headers = new Set();
  const footers = new Set();
  for (const page of pages) {
    const html = fs.readFileSync(path.join(OUT, page), 'utf-8');
    const header = html.match(/<header class="site-header">[\s\S]*?<\/header>/g) || [];
    const footer = html.match(/<footer class="site-footer[^>]*>[\s\S]*?<\/footer>/g) || [];
    assert.strictEqual(header.length, 1, `${page}: debe tener una sola cabecera común`);
    assert.strictEqual(footer.length, 1, `${page}: debe tener un solo pie común`);
    assert.ok(html.includes('src="/js/ui.js"'), `${page}: no carga js/ui.js`);
    assert.ok(html.includes('id="content"'), `${page}: sin <main id="content"> para el salto`);
    headers.add(header[0].replace(/ aria-current="page"/g, ''));
    footers.add(footer[0]);
  }
  assert.strictEqual(headers.size, 1, 'las cabeceras difieren entre páginas');
  assert.strictEqual(footers.size, 1, 'los pies difieren entre páginas');

  const carta = fs.readFileSync(path.join(OUT, 'carta', 'index.html'), 'utf-8');
  assert.ok(carta.includes('<a href="/carta/" aria-current="page">'), '/carta/ sin enlace activo');
});

test('/a-domicilio/ lista las zonas, el envío y el horario de los datos', () => {
  const page = fs.readFileSync(path.join(OUT, 'a-domicilio', 'index.html'), 'utf-8');
  const ordering = JSON.parse(fs.readFileSync(path.join('data', 'ordering.json'), 'utf-8'));
  const config = JSON.parse(fs.readFileSync(path.join('data', 'config.json'), 'utf-8'));
  const euro = (n) => `${Number(n).toFixed(2).replace('.', ',')} €`;
  for (const zone of ordering.delivery.zones) {
    assert.ok(page.includes(`</span>${zone}</th>`), `/a-domicilio/ sin la zona ${zone}`);
  }
  // Tabla por localidad: mínimo propio si zoneTerms lo da, «Consúltanos» si no.
  const terms = ordering.delivery.zoneTerms || {};
  for (const zone of ordering.delivery.zones) {
    const min = terms[zone] && terms[zone].minimum;
    const fee = terms[zone] && terms[zone].fee != null ? terms[zone].fee : ordering.delivery.fee;
    const row = `</span>${zone}</th><td>${min != null ? euro(min) : 'Consúltanos'}</td><td>${euro(fee)}</td>`;
    assert.ok(page.includes(row), `/a-domicilio/: fila de ${zone} no cuadra con ordering.json`);
  }
  assert.ok(page.includes('Sin pedido mínimo'), 'sin la ficha de recogida');
  assert.ok(page.includes(`Envío ${euro(ordering.delivery.fee)}`), 'sin gastos de envío');
  assert.ok(page.includes(config.site.hours.split('\n')[0]), 'sin horario');
  assert.match(page, /<h1 class="page-title"[^>]*>Pizza y comida a domicilio en Santa Fe/);
  assert.ok(page.includes('"@type": "FAQPage"'), 'sin FAQPage');
  // Cada pregunta del JSON-LD tiene que verse en la página: Google no quiere
  // marcado que el visitante no ve.
  for (const [, q] of page.matchAll(/"name": "(¿[^"]+)"/g)) {
    assert.ok(page.includes(`<summary>${q}</summary>`), `pregunta oculta: ${q}`);
  }
  for (const frase of ['comer en el local', 'reservar mesa']) {
    assert.ok(!page.includes(frase), `dice "${frase}"`);
  }
});

test('sin pedidos online no queda rastro de /pedir/ en lo publicado', () => {
  for (const file of ['pedir/index.html', 'js/pedir.js', 'js/cart.js', 'js/checkout.js']) {
    assert.ok(!fs.existsSync(path.join(OUT, file)), file);
  }
  for (const page of ['', 'carta', 'contacto', 'a-domicilio', 'aviso-legal', 'privacidad']) {
    const html = fs.readFileSync(path.join(OUT, page, 'index.html'), 'utf-8');
    assert.ok(!/\/pedir\/|Pedir online|pedidos:(si|no)/.test(html), page || 'portada');
    assert.ok(html.includes('Llamar y pedir'), `${page || 'portada'}: sin la barra de llamar`);
  }
});

test('con ORDERS_API se puede pedir desde la portada y la carta; sin ella, nunca', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vv-pedidos-'));
  let broken = null;
  const build = (env) => {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-static.mjs')], {
      cwd: ROOT,
      env: { ...process.env, SITE_DOMAIN: DOMAIN, DIST_DIR: dir, ...env },
      stdio: 'pipe',
    });
    const config = JSON.parse(
      fs.readFileSync(path.join(dir, 'api', 'ordering', 'config.json'), 'utf-8')
    );
    const carta = fs.readFileSync(path.join(dir, 'carta', 'index.html'), 'utf-8');
    const home = fs.readFileSync(path.join(dir, 'index.html'), 'utf-8');
    const count = (html, text) => html.split(text).length - 1;
    if (env.ORDERS_API) {
      const links = [...home.matchAll(/href="\/carta\/#(cat-[\w-]+)"/g)].map((m) => m[1]);
      broken = links.filter((id) => !carta.includes(`id="${id}"`));
    }
    return {
      enabled: config.enabled,
      buttons: count(carta, 'class="od-dish"'),
      categories: count(home, 'cat-card"'),
      favorites: count(home, 'class="fav"'),
      offers: count(home, 'offer-order"'),
    };
  };
  try {
    const on = build({ ORDERS_API: 'https://pedidos.example' });
    assert.ok(
      on.enabled && on.buttons > 50 && on.categories > 5 && !on.favorites && on.offers > 3,
      JSON.stringify(on)
    );
    // Cada tarjeta de la portada abre una sección que existe en la carta.
    assert.deepEqual(broken, []);
    // Ni aunque el .env de quien publica los tenga encendidos.
    // Los enlaces de antes de juntar la carta y el pedido siguen abriendo su plato.
    const old = fs.readFileSync(path.join(dir, 'pedir', 'index.html'), 'utf-8');
    assert.ok(old.includes("location.replace('/carta/' + location.search"));
    const off = build({ ORDERS_API: '', ORDERING_ENABLED: 'true' });
    assert.deepStrictEqual(off, {
      enabled: false,
      buttons: 0,
      categories: 0,
      favorites: 6,
      offers: 0,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
