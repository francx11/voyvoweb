/* Voy Volando — public website. No frameworks: fetch + IntersectionObserver. */
(function () {
  'use strict';

  var $ = function (sel) { return document.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  /* El modo oscuro y el menú hamburguesa viven en js/ui.js: los comparten la
     portada y las páginas estáticas (/carta/, /contacto/), que llevan la misma
     cabecera pero ninguno del contenido que se pinta aquí. */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function formatPrice(n) { return Number(n).toFixed(2).replace('.', ',') + ' €'; }

  /* ── API endpoints ────────────────────────────────────
     Two deployments share this file: the Express server, where /api/menu is
     a live route, and the static export on GitHub Pages, where the same
     payloads are frozen next to the HTML as /api/menu.json. window.VV_STATIC
     is injected by scripts/build-static.mjs; everything below asks for URLs
     through apiUrl() so neither build needs its own copy of the file. ── */
  var STATIC = window.VV_STATIC === true;
  function apiUrl(name) { return '/api/' + name + (STATIC ? '.json' : ''); }

  var SITE = {}; // editable content loaded from /api/site
  var orderingConfig = null; // /api/ordering/config, needed for prices and the order buttons

  /* ── Subtle reveals ─────────────────────────────────── */
  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var io = null;
  if (!reducedMotion && 'IntersectionObserver' in window) {
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px' });
  }
  function observeReveals(scope) {
    $$((scope || '') + ' .reveal').forEach(function (el) {
      if (io) io.observe(el);
      else el.classList.add('in');
    });
  }
  observeReveals('');

  /* ── Editable content (/api/site) ───────────────────── */
  function setText(sel, val) {
    if (!val) return;
    $$(sel).forEach(function (el) { el.textContent = val; });
  }

  function applySite(s) {
    SITE = s || {};
    // Apagada desde el panel: en el build estático ya ni está en el HTML.
    if (s && s.justEat && s.justEat.enabled === false) {
      var je = $('#just-eat');
      if (je) je.remove();
    }
    // Galería «Momentos» apagada (site.gallery.enabled = false): igual que Just Eat.
    if (s && s.gallery && s.gallery.enabled === false) {
      var gal = $('#gallery');
      if (gal) gal.remove();
    }
    if (s.hero) {
      setText('#hero-eyebrow', s.hero.eyebrow);
      if (s.hero.title1 || s.hero.title2) {
        $('#hero-title').innerHTML =
          esc(s.hero.title1 || 'Pizza') + ' <em>' + esc(s.hero.title2 || 'auténtica.') + '</em>';
      }
      setText('#hero-sub', s.hero.sub);
    }
    if (s.story) {
      setText('#story-title', s.story.title);
      setText('#story-p1', s.story.paragraph1);
      setText('#story-p2', s.story.paragraph2);
    }
    setText('.js-address', s.address);
    setText('.js-city', s.city);
    setText('.js-email', s.email);
    if (s.email) $$('.js-email-link').forEach(function (a) { a.href = 'mailto:' + s.email; });
    if (s.phone) {
      var telHref = 'tel:' + s.phone.replace(/[^\d+]/g, '');
      $$('.js-tel-link, .js-order').forEach(function (a) { a.href = telHref; });
      setText('.js-phone', s.phone);
    }
  }

  /* ── Escaparate: seis platos con foto ─────────────────
     La portada no repite la carta: enseña unos pocos platos y manda a /carta/
     o, con los pedidos online, a /carta/ con ese plato abierto. Misma regla y
     mismo marcado que favorites()/favHtml() de scripts/lib/pages.mjs (allí sin
     los botones de pedir: el build estático no admite pedidos); si tocas uno,
     toca el otro. */
  function canOrder() { return !!(orderingConfig && orderingConfig.enabled); }
  var photosMode = 'auto'; // site.menu.photos: auto, always o never
  var NO_PHOTO_CATEGORIES = ['Bebidas', 'Extras'];
  // Sus platos repiten las promociones de la sección #offers.
  var PROMO_CATEGORY = 'Ofertas';
  var FAV_COUNT = 6;
  var FAV_RANK = { Favorita: 0, Nueva: 1 };

  // Mismo algoritmo que el slug() de scripts/lib/pages.mjs: son las anclas de /carta/.
  function slug(value) {
    return String(value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }
  function priceFrom(p) {
    var pricing = p.pricing || {};
    var tier = ((orderingConfig && orderingConfig.tiers) || {})[pricing.tierId];
    var sizes = pricing.mode === 'tier' ? tier && tier.sizes : pricing.mode === 'sizes' ? pricing.sizes : null;
    if (sizes && sizes.length) {
      return 'desde ' + formatPrice(Math.min.apply(null, sizes.map(function (s) { return Number(s.price); })));
    }
    return p.price != null ? formatPrice(p.price) : '';
  }
  function favorites(items) {
    if (photosMode === 'never') return [];
    var rank = function (p) { return p.tag in FAV_RANK ? FAV_RANK[p.tag] : 2; };
    return items.filter(function (p) {
      return p.active !== false && p.image && !p.addOn && p.category !== PROMO_CATEGORY &&
        NO_PHOTO_CATEGORIES.indexOf(p.category || '') === -1;
    }).sort(function (a, b) { return rank(a) - rank(b); }).slice(0, FAV_COUNT);
  }
  function orderHref(id) { return '/carta/?plato=' + encodeURIComponent(id); }
  function favHtml(p) {
    var price = priceFrom(p);
    var set = p.imageThumb
      ? ' srcset="' + esc(p.imageThumb) + ' 240w, ' + esc(p.image) + ' 960w" sizes="(max-width: 640px) 45vw, 340px"'
      : '';
    var href = canOrder() ? orderHref(p.id) : '/carta/#cat-' + slug(p.category || '');
    return '<li><a class="fav" href="' + esc(href) + '">' +
      '<span class="fav-photo"><img src="' + esc(p.image) + '"' + set + ' alt="' + esc(p.imageAlt || '') +
        '" width="960" height="960" loading="lazy" decoding="async">' +
        (p.tag in FAV_RANK ? '<span class="fav-tag">' + esc(p.tag) + '</span>' : '') + '</span>' +
      '<span class="fav-name">' + esc(p.name) + '</span>' +
      (p.description ? '<span class="fav-desc">' + esc(p.description) + '</span>' : '') +
      (price ? '<span class="fav-price">' + esc(price) + '</span>' : '') +
      (canOrder() ? '<span class="btn btn-primary fav-order">Pedir</span>' : '') +
    '</a></li>';
  }

  function loadMenu() {
    var mode = (SITE.menu && SITE.menu.mode) || 'products';
    var photos = SITE.menu && SITE.menu.photos;
    // GET /api/site devuelve config.json sin normalizar, así que el defecto se
    // aplica aquí (igual que con mode, justo arriba).
    photosMode = ['auto', 'always', 'never'].indexOf(photos) !== -1 ? photos : 'auto';
    var pdf = SITE.menu && SITE.menu.pdf;
    var pdfBox = $('#menu-pdf');
    var favGrid = $('#fav-grid');
    // PDF-only: the client uploaded their menu as a PDF; skip the products fetch
    if (mode === 'pdf' && pdf) {
      favGrid.hidden = true;
      pdfBox.hidden = false;
      $('#menu-pdf-link').href = pdf;
      return;
    }
    // "both": dishes AND a link to the PDF
    if (mode === 'both' && pdf) {
      pdfBox.hidden = false;
      $('#menu-pdf-link').href = pdf;
    } else {
      pdfBox.hidden = true;
    }
    // El build estático ya trae el escaparate escrito: ni se pide la carta.
    if (favGrid.children.length) return;
    fetch(apiUrl('menu'))
      .then(function (r) { return r.json(); })
      .then(function (items) { favGrid.innerHTML = favorites(items).map(favHtml).join(''); })
      .catch(function () { /* API unavailable: section keeps its default message */ });
  }

  /* ── Monthly special ("pizza del mes") ──────────────── */
  function loadMonthlySpecial() {
    fetch(apiUrl('monthly-special'))
      .then(function (r) { return r.json(); })
      .then(function (ms) {
        if (!ms.active || !ms.name) return;
        $('#ms-name').textContent = ms.name;
        $('#ms-desc').textContent = ms.description || '';
        if (ms.badge) { $('#ms-badge').textContent = ms.badge; $('#ms-badge').hidden = false; }
        if (ms.cta) $('#ms-cta').textContent = ms.cta;
        if (ms.image) {
          var img = $('#ms-image');
          img.src = ms.image;
          img.alt = 'Pizza del mes: ' + ms.name;
          img.hidden = false;
          $('#monthly-special .monthly-special-box').classList.add('has-image');
        }
        $('#monthly-special').hidden = false;
        observeReveals('#monthly-special');
      })
      .catch(function () {});
  }

  /* ── Stamp card ("tarjeta de sellos") ───────────────────
     The card drawing shows a card nearly done (all but three stamps) so the
     reward slot is the eye-catcher. No nav link: one more item wraps the
     "Pedir ahora" button at desktop widths; the section sits right under
     Ofertas instead. ── */
  var PLANE = '<svg viewBox="0 0 24 24"><path d="M2 11 22 3l-6 18-4-7z" fill="currentColor"/></svg>';
  function loadStampCard() {
    fetch(apiUrl('stamp-card'))
      .then(function (r) { return r.json(); })
      .then(function (sc) {
        if (!sc.active || !sc.title) return;
        $('#sc-title').textContent = sc.title;
        $('#sc-reward').textContent = sc.reward ? sc.goal + ' sellos = ' + sc.reward : '';
        $('#sc-intro').textContent = sc.intro || '';
        var stamps = '';
        for (var i = 1; i <= sc.goal; i++) {
          stamps += i === sc.goal
            ? '<span class="sc-stamp sc-prize">Gratis</span>'
            : i <= sc.goal - 3
              ? '<span class="sc-stamp on">' + PLANE + '</span>'
              : '<span class="sc-stamp"></span>';
        }
        $('#sc-stamps').innerHTML = stamps;
        $('#sc-steps').innerHTML = (sc.steps || []).map(function (s, i) {
          return '<li class="sc-step reveal"><span class="stamp stamp-sm" aria-hidden="true"><span class="stamp-mid">' + (i + 1) + '</span></span>' +
            '<h3>' + esc(s.title) + '</h3>' + (s.text ? '<p>' + esc(s.text) + '</p>' : '') + '</li>';
        }).join('');
        $('#sc-notes').innerHTML = (sc.notes || []).map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('');
        if (sc.privacy) { $('#sc-privacy').textContent = sc.privacy; $('#sc-privacy').hidden = false; }
        $('#stamp-card').hidden = false;
        observeReveals('#stamp-card');
      })
      .catch(function () {});
  }

  /* ── Offers ("ofertas") ─────────────────────────────── */
  /* La foto de la oferta va justo encima de su título, así que el alt no lo
     repite: describe lo que se ve (imageAlt, del panel) y, sin él, la foto es
     decorativa. Las del panel son 4:3 (1200×900) con su versión de 600 px. */
  function offerPhoto(o) {
    var set = o.imageThumb
      ? ' srcset="' + esc(o.imageThumb) + ' 600w, ' + esc(o.image) + ' 1200w"' +
        ' sizes="(max-width: 640px) 84px, (max-width: 860px) 50vw, 33vw"'
      : '';
    return '<div class="offer-media"><img src="' + esc(o.image) + '"' + set +
      ' alt="' + esc(o.imageAlt || '') + '" width="1200" height="900" loading="lazy" decoding="async"></div>';
  }

  /* El precio es lo primero que se busca en una oferta: la cifra con su €
     ("10 €", "6,50 €") sale grande y en rojo. Se escapa antes de envolver,
     así que el título sigue sin poder inyectar HTML. */
  function priceMarked(title) {
    return esc(title).replace(/(\d+(?:,\d+)?\s?€)/, '<span class="offer-price">$1</span>');
  }

  /* Lado «Para recoger» del selector del hero: la primera oferta, que es solo
     para recoger. Igual que applyHeroMode() de scripts/lib/pages.mjs. */
  function heroPickup(offer) {
    setText('#hero-pickup-title', offer.title);
    setText('#hero-pickup-text', offer.description);
  }

  function loadOffers() {
    if (STATIC) return; // el build ya las deja escritas en el HTML
    fetch(apiUrl('offers'))
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var items = (data && data.items) || [];
        if (!data.active || !items.length) return;
        if (data.intro) $('#offers-intro').textContent = data.intro;
        $('#offers-grid').innerHTML = items.map(function (o) {
          return '<article class="offer reveal">' +
            (o.image ? offerPhoto(o) : '') +
            '<div class="offer-body">' +
              '<h3>' + priceMarked(o.title) + '</h3>' +
              (o.description ? '<p>' + esc(o.description) + '</p>' : '') +
              (canOrder() && o.itemId
                ? '<a class="btn btn-primary offer-order" href="' + esc(orderHref(o.itemId)) + '" aria-label="Pedir: ' + esc(o.title) + '">Pedir</a>'
                : '') +
            '</div>' +
          '</article>';
        }).join('');
        $('#offers').hidden = false;
        observeReveals('#offers');
        heroPickup(items[0]);
      })
      .catch(function () {});
  }

  /* ── Gallery ────────────────────────────────────────── */
  function loadGallery() {
    if (!$('#gallery')) return; // apagada: ni se piden las fotos
    fetch(apiUrl('gallery'))
      .then(function (r) { return r.json(); })
      .then(function (files) {
        var grid = $('#gallery-grid');
        if (!files.length) {
          $('#gallery-empty').hidden = false;
          return;
        }
        grid.innerHTML = files.map(function (f, i) {
          return '<div class="gallery-cell">' +
            '<img src="' + esc(f.url) + '" alt="' + esc(f.alt || 'Pizzería Voy Volando, Santa Fe') + '"' +
            (i > 1 ? ' loading="lazy"' : '') + '>' +
          '</div>';
        }).join('');
        grid.hidden = false;
      })
      .catch(function () {});
  }

  /* ── Google reviews ─────────────────────────────────── */
  function stars(n) {
    var r = Math.round(n || 0);
    return '★★★★★'.slice(0, r) + '☆☆☆☆☆'.slice(0, 5 - r);
  }
  function loadReviews() {
    fetch(apiUrl('reviews'))
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data.configured || !data.reviews || !data.reviews.length) return;
        $('#reviews-score').textContent = data.rating || '';
        $('#reviews-stars').textContent = stars(data.rating);
        $('#reviews-total').textContent = (data.total || 0) + ' reseñas en Google';
        $('#reviews-grid').innerHTML = data.reviews.map(function (r) {
          return '<article class="review">' +
            '<div class="review-head">' +
              '<div><div class="review-name">' + esc(r.author_name) + '</div>' +
              '<div class="review-date">' + esc(r.relative_time_description || '') + '</div></div>' +
              '<div class="review-stars" aria-label="' + (r.rating || 0) + ' de 5">' + stars(r.rating) + '</div>' +
            '</div>' +
            '<p class="review-text">' + esc(r.text || '') + '</p>' +
          '</article>';
        }).join('');
        $('#reviews').hidden = false;
        observeReveals('#reviews');
      })
      .catch(function () {});
  }

  /* Lo que se elige en el hero («A domicilio» o «Para recoger») llega puesto a
     /carta/ (cart.js lee vv_mode). Solo si alguien lo cambia. */
  function rememberMode() {
    if (!canOrder()) return;
    ['delivery', 'pickup'].forEach(function (mode) {
      $(mode === 'pickup' ? '#modo-recoger' : '#modo-domicilio').addEventListener('change', function () {
        try { localStorage.setItem('vv_mode', mode); } catch (e) { /* storage blocked */ }
      });
    });
  }

  /* ── Gastos de envío (ordering.json → delivery) ─────── */
  function applyDelivery(cfg) {
    var d = (cfg && cfg.delivery) || {};
    if (d.fee != null) setText('#hero-home-title', 'Envío ' + formatPrice(d.fee));
    if (d.minimum) {
      setText('#hero-home-text', 'Pedido mínimo ' + formatPrice(d.minimum) +
        (d.minimumNote ? ' ' + d.minimumNote : '') + '.');
    }
    var parts = [];
    if (d.fee != null) parts.push('Envío ' + formatPrice(d.fee));
    if (d.minimum) {
      parts.push('pedido mínimo ' + formatPrice(d.minimum) + (d.minimumNote ? ' ' + d.minimumNote : ''));
    }
    if (!parts.length) return;
    $$('.js-delivery-terms').forEach(function (el) {
      el.textContent = parts.join(' · ') + '.';
      el.hidden = false;
    });
  }

  /* ── Init ─────────────────────────────────────────────
     /api/ordering/config is requested up front, alongside /api/site,
     rather than chained after it — the sections need both before they
     can decide whether to offer ordering, but neither fetch depends on the
     other so there is no reason to serialize them. ── */
  var sitePromise = fetch(apiUrl('site')).then(function (r) { return r.json(); }).catch(function () { return {}; });
  var orderingConfigPromise = fetch(apiUrl('ordering/config'))
    .then(function (r) { return r.json(); })
    .catch(function () { return null; });

  sitePromise.then(applySite);

  Promise.all([sitePromise, orderingConfigPromise]).then(function (results) {
    orderingConfig = results[1];
    rememberMode();
    applyDelivery(orderingConfig);
    loadMenu();
    loadMonthlySpecial();
    loadOffers();
    loadStampCard();
    loadGallery();
    loadReviews();
  });
})();
