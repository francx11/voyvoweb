/* Voy Volando — shopping cart + checkout for online ordering.
   No frameworks: fetch + event delegation, same IIFE style as main.js.
   The cart only ever stores references (itemId/sizeId/modifierIds/qty) in
   localStorage; every price shown here is a client-side mirror of
   src/services/order-pricing.js for display only — the server is the sole
   authority on what gets charged. */
(function () {
  'use strict';

  var VV = window.VV = window.VV || {};
  var esc = VV.esc || function (s) { return String(s == null ? '' : s); };
  var formatPrice = VV.formatPrice || function (n) { return Number(n).toFixed(2).replace('.', ',') + ' €'; };

  var $ = function (sel) { return document.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  var CART_KEY = 'vv_cart';
  var cart = [];
  var menuItems = [];
  var orderingConfig = null;
  var checkoutBuilt = false;
  var submitting = false;
  var openOverlays = 0;

  /* ── Persistence ─────────────────────────────────────── */
  function loadCart() {
    try {
      var parsed = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) { return []; }
  }
  function saveCart() {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* storage blocked */ }
  }
  cart = loadCart();

  /* ── Pricing/lookup helpers (mirror order-pricing.js) ───────────────── */
  function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }

  function getItem(itemId) {
    return menuItems.filter(function (m) { return m.id === itemId; })[0] || null;
  }
  function itemSizes(item) {
    var pricing = item.pricing || {};
    if (pricing.mode === 'tier') {
      var tier = (orderingConfig.tiers || {})[pricing.tierId];
      return tier && Array.isArray(tier.sizes) ? tier.sizes : [];
    }
    if (pricing.mode === 'sizes') return Array.isArray(pricing.sizes) ? pricing.sizes : [];
    return null;
  }
  function findSize(item, sizeId) {
    var sizes = itemSizes(item);
    if (!sizes) return null;
    return sizes.filter(function (s) { return s.id === sizeId; })[0] || null;
  }
  function resolveModifiers(item, modifierIds) {
    var groups = groupsForItem(item).map(function (g) { return g.group; });
    var result = [];
    (modifierIds || []).forEach(function (id) {
      for (var i = 0; i < groups.length; i++) {
        var opt = (groups[i].options || []).filter(function (o) { return o.id === id; })[0];
        if (opt) { result.push(opt); return; }
      }
    });
    return result;
  }
  function lineUnitPrice(item, sizeId) {
    var sizes = itemSizes(item);
    if (sizes) {
      var size = findSize(item, sizeId);
      return size ? Number(size.price) : 0;
    }
    return item.price != null ? Number(item.price) : 0;
  }
  function lineTotal(line) {
    var item = getItem(line.itemId);
    if (!item) return 0;
    var unit = lineUnitPrice(item, line.sizeId);
    var mods = resolveModifiers(item, line.modifierIds);
    var modsSum = mods.reduce(function (sum, m) { return sum + Number(m.price); }, 0);
    return round2((unit + modsSum) * line.qty);
  }
  function cartSubtotal() {
    return round2(cart.reduce(function (sum, line) { return sum + lineTotal(line); }, 0));
  }
  // Same rules as the server (order-offers.js).
  function cartDiscounts(fulfillmentType) {
    var cents = function (n) { return Math.round(Number(n) * 100); };
    var lines = cart.map(function (line) {
      var item = getItem(line.itemId) || {};
      var half = resolveModifiers(item, line.modifierIds).filter(function (m) { return m.id === 'mitad'; })[0];
      return {
        itemId: line.itemId, tierId: (item.pricing || {}).tierId, sizeId: line.sizeId, qty: line.qty,
        unitCents: cents(lineUnitPrice(item, line.sizeId)), halfCents: half ? cents(half.price) : 0,
      };
    });
    return VV.offerDiscounts(lines, orderingConfig.offers, fulfillmentType);
  }
  function cartDiscountTotal(fulfillmentType) {
    return cartDiscounts(fulfillmentType).reduce(function (sum, d) { return sum + d.cents; }, 0) / 100;
  }
  // Price of one pizza of this size when picked up, if there is an offer for it.
  function pickupPrice(item, size) {
    var offer = (orderingConfig.offers || []).filter(function (o) {
      return o.count === 1 && o.sizeId === size.id && o.tiers.indexOf((item.pricing || {}).tierId) !== -1;
    })[0];
    return offer && offer.cents < Math.round(size.price * 100) ? offer.cents / 100 : null;
  }
  function lineBlocked(line, fulfillmentType) {
    var item = getItem(line.itemId);
    if (!item) return false;
    if (item.fulfillment === 'pickup_only' && fulfillmentType !== 'pickup') return true;
    var size = findSize(item, line.sizeId);
    return !!(size && size.fulfillment && size.fulfillment !== fulfillmentType);
  }
  function lineBlockedLabel(line, fulfillmentType) {
    var item = getItem(line.itemId);
    var size = item && findSize(item, line.sizeId);
    if ((item && item.fulfillment === 'pickup_only') || (size && size.fulfillment === 'pickup')) {
      return fulfillmentType !== 'pickup' ? '(solo recogida)' : '';
    }
    if (size && size.fulfillment === 'delivery') {
      return fulfillmentType !== 'delivery' ? '(solo domicilio)' : '';
    }
    return '';
  }

  // If the panel removed an item (or its size) since it was added to the
  // cart, drop that line silently rather than let it crash the pricing.
  function sanitizeCartAgainstMenu() {
    var before = cart.length;
    var halfDropped = false;
    cart = cart.filter(function (line) {
      var item = getItem(line.itemId);
      if (!item || item.addOn) return false;
      var sizes = itemSizes(item);
      if (sizes && !findSize(item, line.sizeId)) return false;
      // The dish asks for something it did not ask before, or what was chosen is gone.
      var chosen = resolveModifiers(item, line.modifierIds);
      if (chosen.length !== (line.modifierIds || []).length) return false;
      var unanswered = groupsForItem(item).some(function (g) {
        return g.group.required && isAsked(g, line.modifierIds || []) && !g.group.options.some(function (o) { return chosen.indexOf(o) !== -1; });
      });
      if (unanswered) return false;
      if (line.halfItemId && !getItem(line.halfItemId)) { delete line.halfItemId; halfDropped = true; }
      return true;
    });
    if (cart.length !== before || halfDropped) saveCart();
  }

  /* ── Scroll lock while a drawer/modal is open ───────────────────────── */
  function lockScroll() { openOverlays++; document.body.classList.add('cart-scroll-lock'); }
  function unlockScroll() {
    openOverlays = Math.max(0, openOverlays - 1);
    if (openOverlays === 0) document.body.classList.remove('cart-scroll-lock');
  }

  /* ── DOM skeleton (injected once; index.html only carries the <script>) ─ */
  // Same strokes as the header icons (scripts/lib/layout.mjs).
  var ICONS = {
    close: '<path d="M5 5l14 14M19 5L5 19"/>',
    bag: '<path d="M5 8h14l-1 13H6L5 8z"/><path d="M9 10V6a3 3 0 016 0v4"/>',
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M5.5 9.5v5M18.5 9.5v5"/>',
    card: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M9 6h6v4H9zM9.5 14h.01M12 14h.01M14.5 14h.01M9.5 17.5h.01M12 17.5h.01M14.5 17.5h.01"/>',
  };
  // Phone and address as the footer shows them (main.js keeps them up to date).
  function onPage(selector) {
    var el = $(selector);
    return el ? el.textContent.trim() : '';
  }
  function icon(name) {
    return '<svg class="cart-icon" viewBox="0 0 24 24" aria-hidden="true">' + ICONS[name] + '</svg>';
  }

  // Bar at the bottom, only once there is something in the order: how many,
  // how much and where to go next.
  var FAB_HTML =
    '<button type="button" id="vv-cart-fab" class="cart-bar" hidden>' +
      '<span class="cart-bar-count" id="vv-cart-badge">0</span>' +
      '<span class="cart-bar-label">Ver tu pedido</span>' +
      '<span class="cart-bar-total" id="vv-cart-bar-total"></span>' +
    '</button>';

  var DRAWER_HTML =
    '<div class="cart-drawer-overlay" id="vv-cart-overlay">' +
      '<aside class="cart-drawer" role="dialog" aria-modal="true" aria-labelledby="vv-cart-title">' +
        '<div class="cart-drawer-header">' +
          '<img src="/assets/logo-voyvolando.png" alt="" width="52" height="52" class="brand-logo">' +
          '<span class="brand-name">Voy Volando</span>' +
          '<button type="button" class="icon-btn" id="vv-cart-close" aria-label="Volver a la carta">' + icon('close') + '</button>' +
        '</div>' +
        '<div class="cart-drawer-body">' +
          '<div class="cart-poster section-navy">' +
            '<h2 class="cart-poster-title" id="vv-cart-title">Tu pedido <span>sale volando.</span></h2>' +
            '<div id="vv-cart-mode"></div>' +
          '</div>' +
          '<div class="airmail-rule" aria-hidden="true"></div>' +
          '<div class="cart-sheet">' +
            '<div id="vv-cart-lines"></div>' +
            '<div id="vv-cart-checkout-wrap"></div>' +
          '</div>' +
        '</div>' +
        '<div class="cart-drawer-footer" id="vv-cart-footer" hidden></div>' +
      '</aside>' +
    '</div>';

  var ITEM_MODAL_HTML =
    '<div class="modal-overlay" id="vv-item-overlay">' +
      '<div class="modal cart-item-modal" role="dialog" aria-modal="true" aria-labelledby="vv-item-title">' +
        '<div class="modal-header">' +
          '<h2 class="modal-title" id="vv-item-title"></h2>' +
          '<button type="button" class="icon-btn" id="vv-item-close" aria-label="Cerrar">' + icon('close') + '</button>' +
        '</div>' +
        '<div class="modal-body" id="vv-item-body"></div>' +
        '<div class="modal-footer">' +
          '<button type="button" class="btn btn-primary" id="vv-item-add">Añadir · <span id="vv-item-price"></span></button>' +
        '</div>' +
      '</div>' +
    '</div>';

  var fabEl, badgeEl, cartOverlayEl, modeEl, linesEl, checkoutWrapEl, footerEl;
  var itemOverlayEl, itemTitleEl, itemBodyEl, itemPriceEl;

  function initDom() {
    document.body.insertAdjacentHTML('beforeend', FAB_HTML + DRAWER_HTML + ITEM_MODAL_HTML);

    fabEl = $('#vv-cart-fab');
    badgeEl = $('#vv-cart-badge');
    cartOverlayEl = $('#vv-cart-overlay');
    modeEl = $('#vv-cart-mode');
    linesEl = $('#vv-cart-lines');
    checkoutWrapEl = $('#vv-cart-checkout-wrap');
    footerEl = $('#vv-cart-footer');
    itemOverlayEl = $('#vv-item-overlay');
    itemTitleEl = $('#vv-item-title');
    itemBodyEl = $('#vv-item-body');
    itemPriceEl = $('#vv-item-price');

    fabEl.addEventListener('click', openDrawer);
    $('#vv-cart-close').addEventListener('click', closeDrawer);
    cartOverlayEl.addEventListener('click', function (e) { if (e.target === cartOverlayEl) closeDrawer(); });
    linesEl.addEventListener('click', onLinesClick);

    $('#vv-item-close').addEventListener('click', closeItemModal);
    itemOverlayEl.addEventListener('click', function (e) { if (e.target === itemOverlayEl) closeItemModal(); });
    $('#vv-item-add').addEventListener('click', onAddItemToCart);

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (itemOverlayEl.classList.contains('open')) closeItemModal();
      else if (cartOverlayEl.classList.contains('open')) closeDrawer();
    });

    // The "Añadir" buttons live inside menu items rendered by main.js —
    // delegate from the document so nothing needs wiring per-item.
    document.addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('.btn-add-item');
      if (btn) openItemModal(btn.getAttribute('data-item-id'));
    });
  }

  /* ── Floating button + badge ─────────────────────────────────────────── */
  function updateBadge() {
    var count = cart.reduce(function (sum, l) { return sum + l.qty; }, 0);
    badgeEl.textContent = String(count);
    $('#vv-cart-bar-total').textContent = formatPrice(round2(cartSubtotal() - cartDiscountTotal(getSelectedFulfillmentType())));
    fabEl.setAttribute('aria-label', 'Ver tu pedido, ' + count + (count === 1 ? ' producto' : ' productos'));
    fabEl.hidden = count === 0;
    document.body.classList.toggle('has-cart', count > 0);
  }

  /* ── Drawer ──────────────────────────────────────────────────────────── */
  function openDrawer() {
    renderDrawer();
    cartOverlayEl.classList.add('open');
    lockScroll();
  }
  function closeDrawer() {
    cartOverlayEl.classList.remove('open');
    unlockScroll();
  }

  // What the home poster's switch says, until the order has its own.
  function homeChoice() {
    var pickup = document.getElementById('modo-recoger');
    return pickup && pickup.checked ? 'pickup' : 'delivery';
  }
  function getSelectedFulfillmentType() {
    var checked = document.querySelector('input[name="fulfillment"]:checked');
    return checked ? checked.value : homeChoice();
  }

  function renderDrawer() {
    renderLines();
    if (!cart.length) {
      checkoutWrapEl.innerHTML = '';
      modeEl.innerHTML = '';
      footerEl.innerHTML = '';
      footerEl.hidden = true;
      checkoutBuilt = false;
      return;
    }
    if (!checkoutBuilt) buildCheckout();
    else updateCheckoutDerived();
  }

  function renderLines() {
    if (!cart.length) {
      linesEl.innerHTML = '<p class="cart-empty">Aún no has elegido nada. Vuelve a la carta y toca «Pedir» en lo que te apetezca.</p>';
      return;
    }
    var fulfillmentType = getSelectedFulfillmentType();
    linesEl.innerHTML = stepTitleHtml(1, 'Qué te llevas') +
      '<ul class="cart-lines">' +
        cart.map(function (line, idx) { return renderLineHtml(line, idx, fulfillmentType); }).join('') +
      '</ul>';
  }

  function stepTitleHtml(n, title) {
    return '<h3 class="cart-step"><span class="cart-step-num" aria-hidden="true">' + n + '</span>' + title + '</h3>';
  }

  function renderLineHtml(line, idx, fulfillmentType) {
    var item = getItem(line.itemId);
    if (!item) return '';
    var size = findSize(item, line.sizeId);
    var mods = resolveModifiers(item, line.modifierIds);
    var blocked = lineBlocked(line, fulfillmentType);
    var blockedLabel = lineBlockedLabel(line, fulfillmentType);
    var img = item.imageThumb || item.image;
    return '<li class="cart-line' + (blocked ? ' cart-line-blocked' : '') + '">' +
      '<div class="cart-line-text">' +
        '<p class="cart-line-name">' + esc(item.name) + '</p>' +
        (size ? '<p class="cart-line-mods">' + esc(size.label) + '</p>' : '') +
        (line.halfItemId && getItem(line.halfItemId)
          ? '<p class="cart-line-mods">La otra mitad, ' + esc(getItem(line.halfItemId).name) + '</p>'
          : '') +
        mods.filter(function (m) { return !(m.id === 'mitad' && line.halfItemId); }).map(function (m) {
          return '<p class="cart-line-mods">+ ' + esc(m.label) + '</p>';
        }).join('') +
        (line.notes ? '<p class="cart-line-mods">«' + esc(line.notes) + '»</p>' : '') +
        (blockedLabel ? '<p class="cart-line-warning">' + esc(blockedLabel) + '</p>' : '') +
      '</div>' +
      (img ? '<img class="cart-line-photo" src="' + esc(img) + '" alt="" width="72" height="72" loading="lazy">' : '') +
      '<div class="cart-line-actions">' +
        '<div class="cart-qty">' +
          '<button type="button" class="cart-qty-btn" data-action="dec" data-idx="' + idx + '" aria-label="' +
            (line.qty === 1 ? 'Quitar ' + esc(item.name) : 'Una unidad menos') + '">–</button>' +
          '<span class="cart-qty-val">' + line.qty + '</span>' +
          '<button type="button" class="cart-qty-btn" data-action="inc" data-idx="' + idx + '" aria-label="Una unidad más">+</button>' +
        '</div>' +
        '<span class="cart-line-price">' + formatPrice(lineTotal(line)) + '</span>' +
      '</div>' +
    '</li>';
  }

  function onLinesClick(e) {
    var btn = e.target.closest && e.target.closest('button[data-action]');
    if (!btn) return;
    var idx = Number(btn.getAttribute('data-idx'));
    var line = cart[idx];
    if (!line) return;
    var action = btn.getAttribute('data-action');
    if (action === 'inc') line.qty = Math.min(20, line.qty + 1);
    else if (action === 'dec') { line.qty -= 1; if (line.qty <= 0) cart.splice(idx, 1); }
    saveCart();
    updateBadge();
    renderDrawer();
  }

  /* ── Checkout (built once per drawer session; never rebuilt on cart
     mutation so typed name/phone/address survive qty tweaks elsewhere) ─── */
  function closedBannerHtml() {
    var windows = (orderingConfig.todayWindows || []).map(function (w) { return w[0] + '–' + w[1]; }).join(', ');
    return '<p class="cart-banner cart-banner-closed">Ahora estamos cerrados.' +
      (windows ? ' Hoy abrimos: ' + esc(windows) + '.' : '') + '</p>';
  }

  function choiceHtml(value, title, hint, checked) {
    return '<label class="cart-choice"><input type="radio" name="payment" value="' + value + '"' +
      (checked ? ' checked' : '') + '>' + icon(value === 'cash' ? 'cash' : 'card') +
      '<span class="cart-choice-text"><strong>' + title + '</strong>' +
      '<span class="cart-choice-hint" id="vv-hint-payment-' + value + '">' + hint + '</span></span></label>';
  }

  // The same switch as the home poster, and it starts where that one was left.
  function modeHtml() {
    var pickup = homeChoice() === 'pickup';
    return '<fieldset class="cart-mode"><legend class="visually-hidden">¿A domicilio o para recoger?</legend>' +
      '<div class="cart-mode-tabs">' +
        '<label><input type="radio" name="fulfillment" value="delivery"' + (pickup ? '' : ' checked') + '><span>A domicilio</span></label>' +
        '<label><input type="radio" name="fulfillment" value="pickup"' + (pickup ? ' checked' : '') + '><span>Para recoger</span></label>' +
      '</div><p class="cart-mode-note" id="vv-c-mode-note"></p></fieldset>';
  }

  function fieldHtml(id, label, control) {
    return '<div class="field" data-field="' + id + '"><label for="' + id + '">' + label + '</label>' + control +
      '<p class="cart-field-error" id="' + id + '-error" hidden></p></div>';
  }

  // Order of the form = order of the customer's decisions: where, who, how they
  // pay. Payment is always at the door (or the counter); the card option on the
  // website only shows if the server has it switched on.
  function checkoutFormHtml() {
    var zones = (orderingConfig.delivery && orderingConfig.delivery.zones) || [];
    return '<form class="cart-checkout" id="vv-checkout-form" novalidate>' +
      (orderingConfig.open === false ? closedBannerHtml() : '') +
      '<section class="cart-section"><div id="vv-c-where"></div>' +
      '<div class="cart-delivery-fields" id="vv-c-delivery-fields">' +
        fieldHtml('vv-c-zone', 'Pueblo',
          '<select id="vv-c-zone" name="zone" autocomplete="off">' +
            '<option value="">Elige tu pueblo</option>' +
            zones.map(function (z) { return '<option value="' + esc(z) + '">' + esc(z) + '</option>'; }).join('') +
          '</select>') +
        fieldHtml('vv-c-address', 'Calle y número',
          '<div class="cart-address-wrap">' +
            '<input type="text" id="vv-c-address" name="address" autocomplete="street-address" maxlength="150">' +
            '<ul class="cart-address-suggestions" id="vv-c-address-suggestions" hidden></ul>' +
          '</div>') +
        fieldHtml('vv-c-door', 'Piso y puerta (opcional)',
          '<input type="text" id="vv-c-door" name="door" autocomplete="off" maxlength="40" placeholder="Ej.: 2.º B">') +
      '</div>' +
      fieldHtml('vv-c-name', 'Nombre',
        '<input type="text" id="vv-c-name" name="name" autocomplete="name" autocapitalize="words" maxlength="80">') +
      fieldHtml('vv-c-phone', 'Teléfono',
        '<input type="tel" id="vv-c-phone" name="phone" autocomplete="tel" inputmode="tel" maxlength="20">' +
        '<p class="cart-field-note">Si es tu primer pedido, te llamaremos para confirmarlo.</p>') +
      fieldHtml('vv-c-notes', 'Notas (opcional)',
        '<textarea id="vv-c-notes" name="notes" maxlength="300" rows="2" placeholder="Ej.: el telefonillo no funciona"></textarea>') +
      '</section>' +
      '<section class="cart-section">' + stepTitleHtml(3, 'Cómo pagas') +
      '<fieldset class="cart-payment"><legend class="visually-hidden">¿Cómo vas a pagar?</legend><div class="cart-choices">' +
        choiceHtml('cash', 'Efectivo', '', true) +
        choiceHtml('card', 'Tarjeta', '', false) +
        (orderingConfig.stripeEnabled ? choiceHtml('stripe', 'Pagar ahora', 'Con tarjeta, en la web', false) : '') +
      '</div></fieldset>' +
      '<div class="field" id="vv-c-cash-wrap"><label for="vv-c-cash">¿Necesitas cambio?</label>' +
        '<select id="vv-c-cash" name="cashWith"></select></div>' +
      '</section>' +
      // First layer of the privacy information (art. 13 RGPD, art. 11 LOPDGDD).
      // No tick box: the order itself is the legal basis and there is no advertising.
      '<section class="cart-legal" aria-label="Protección de datos">' +
        '<p><strong>Tus datos.</strong> Los trata VORTEX MASA Y FUEGO, S.L. para preparar, entregar y cobrar tu pedido y para evitar pedidos falsos. ' +
        'No los usamos para publicidad. Puedes pedir verlos, corregirlos o borrarlos: <a href="/privacidad/#pedidos" target="_blank" rel="noopener">más información</a>.</p>' +
        '<p>¿Alergias? No las escribas aquí: llámanos al <a href="tel:' + onPage('.js-phone').replace(/\D/g, '') + '">' + esc(onPage('.js-phone')) + '</a> antes de pedir.</p>' +
      '</section>' +
      // Trap for form-filling programs: out of sight and out of the tab order.
      '<div class="cart-trap" aria-hidden="true"><label for="vv-c-website">No rellenar</label>' +
        '<input type="text" id="vv-c-website" name="vv_website" tabindex="-1" autocomplete="off"></div>' +
    '</form>';
  }

  function checkoutFooterHtml() {
    return '<dl class="cart-sums" id="vv-c-sums"></dl>' +
      '<p class="cart-why" id="vv-c-why" role="status" hidden></p>' +
      '<p class="cart-error" id="vv-c-error" role="alert" hidden></p>' +
      '<button type="submit" form="vv-checkout-form" class="btn btn-primary cart-submit" id="vv-c-submit">Pedir con obligación de pago</button>' +
      '<p class="cart-terms">Al pedir aceptas las <a href="/aviso-legal/#pedidos" target="_blank" rel="noopener">condiciones</a>.</p>';
  }

  function buildCheckout() {
    modeEl.innerHTML = modeHtml();
    checkoutWrapEl.innerHTML = checkoutFormHtml();
    footerEl.innerHTML = checkoutFooterHtml();
    footerEl.hidden = false;
    checkoutBuilt = true;
    $('#vv-checkout-form').addEventListener('submit', onSubmitOrder);
    $('#vv-checkout-form').addEventListener('input', function (e) { setFieldError(e.target.id, ''); });
    $$('input[name="fulfillment"]').forEach(function (r) { r.addEventListener('change', onFulfillmentChange); });
    $$('input[name="payment"]').forEach(function (r) { r.addEventListener('change', updateCheckoutDerived); });
    wireAddressAutocomplete();
    onFulfillmentChange();
    prepareProof(); // done in the background while the form is filled in
  }

  function onFulfillmentChange() {
    var type = getSelectedFulfillmentType();
    $('#vv-c-delivery-fields').hidden = type !== 'delivery';
    $('#vv-c-where').innerHTML = stepTitleHtml(2, type === 'delivery' ? 'Dónde te lo llevamos' : 'Quién lo recoge');
    var wait = orderingConfig.wait;
    var fee = Number((orderingConfig.delivery || {}).fee || 0);
    $('#vv-c-mode-note').innerHTML = (wait ? '<strong>' + wait.min + '-' + wait.max + ' min</strong> ' : '') +
      (type === 'delivery'
        ? (fee ? 'Envío ' + formatPrice(fee) : 'Envío gratis') + ' · Pagas en la puerta'
        : esc(onPage('.js-address')) + ' · Pagas al recogerlo');
    $('#vv-hint-payment-cash').textContent = type === 'delivery' ? 'Al repartidor, en la puerta' : 'Al recogerlo';
    $('#vv-hint-payment-card').textContent = type === 'delivery' ? 'El repartidor lleva datáfono' : 'En el local, al recogerlo';
    updateBadge(); // the offers for pickup change the total
    renderLines(); // re-highlight lines blocked for the newly chosen type
    updateCheckoutDerived();
  }

  function getSelectedPayment() {
    var checked = document.querySelector('input[name="payment"]:checked');
    return checked ? checked.value : 'cash';
  }

  // Only banknotes that cover the total, so the courier leaves with change.
  function updateCashOptions(total) {
    var wrap = $('#vv-c-cash-wrap');
    var show = getSelectedPayment() === 'cash' && getSelectedFulfillmentType() === 'delivery';
    wrap.hidden = !show;
    if (!show) return;
    var select = $('#vv-c-cash');
    var current = select.value;
    var notes = [10, 20, 50, 100].filter(function (n) { return n > total; }).slice(0, 3);
    select.innerHTML = '<option value="">No, pago justo</option>' + notes.map(function (n) {
      return '<option value="' + n + '">Pagaré con ' + n + ' € (cambio: ' + formatPrice(round2(n - total)) + ')</option>';
    }).join('');
    if (notes.indexOf(Number(current)) !== -1) select.value = current;
  }

  function setFieldError(id, message) {
    var el = id && document.getElementById(id + '-error');
    if (!el) return;
    el.textContent = message;
    el.hidden = !message;
    var input = document.getElementById(id);
    if (message) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', id + '-error'); }
    else { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); }
  }

  // Says what is missing next to each field and takes the customer to the
  // first one. The server validates again: this is only to help.
  function validateCheckout() {
    var value = function (id) { return $('#' + id).value.trim(); };
    var delivery = getSelectedFulfillmentType() === 'delivery';
    var errors = {
      'vv-c-zone': delivery && !value('vv-c-zone') ? 'Elige tu pueblo' : '',
      'vv-c-address': delivery && value('vv-c-address').length < 5 ? 'Escribe la calle y el número' : '',
      'vv-c-name': value('vv-c-name').length < 2 ? 'Escribe tu nombre' : '',
      'vv-c-phone': value('vv-c-phone').replace(/\D/g, '').length < 9 ? 'Escribe un teléfono de 9 cifras' : '',
    };
    var first = null;
    Object.keys(errors).forEach(function (id) {
      setFieldError(id, errors[id]);
      if (errors[id] && !first) first = id;
    });
    if (first) $('#' + first).focus();
    return !first;
  }

  /* ── Address autocomplete (server-proxied Google Places; degrades to a
     plain text field when unconfigured or offline) ─────────────────── */
  var addressDebounceTimer = null;
  var addressAbortController = null;

  function wireAddressAutocomplete() {
    var input = $('#vv-c-address');
    var list = $('#vv-c-address-suggestions');
    if (!input || !list) return;

    input.addEventListener('input', function () {
      var q = input.value.trim();
      clearTimeout(addressDebounceTimer);
      if (q.length < 3) { hideAddressSuggestions(); return; }
      addressDebounceTimer = setTimeout(function () { fetchAddressSuggestions(q); }, 300);
    });
    // Delay the hide so a click on a suggestion registers before it disappears.
    input.addEventListener('blur', function () { setTimeout(hideAddressSuggestions, 150); });
    list.addEventListener('click', function (e) {
      var li = e.target.closest && e.target.closest('li[data-desc]');
      if (!li) return;
      input.value = li.getAttribute('data-desc');
      hideAddressSuggestions();
    });
  }

  function hideAddressSuggestions() {
    var list = $('#vv-c-address-suggestions');
    if (list) { list.hidden = true; list.innerHTML = ''; }
  }

  function fetchAddressSuggestions(q) {
    if (addressAbortController) addressAbortController.abort();
    addressAbortController = ('AbortController' in window) ? new AbortController() : null;
    fetch('/api/places/autocomplete?input=' + encodeURIComponent(q), {
      signal: addressAbortController ? addressAbortController.signal : undefined,
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var list = $('#vv-c-address-suggestions');
        if (!list) return;
        var preds = (data && data.predictions) || [];
        if (!preds.length) { hideAddressSuggestions(); return; }
        list.innerHTML = preds.map(function (p) {
          return '<li data-desc="' + esc(p.description) + '">' + esc(p.description) + '</li>';
        }).join('');
        list.hidden = false;
      })
      .catch(function () { /* offline/unconfigured: field still works as plain text */ });
  }

  function updateCheckoutDerived() {
    if (!checkoutBuilt) return;
    var type = getSelectedFulfillmentType();
    var subtotal = cartSubtotal();
    var delivery = orderingConfig.delivery || {};
    var fee = type === 'delivery' ? Number(delivery.fee || 0) : 0;
    var discounts = cartDiscounts(type);
    var total = round2(subtotal - cartDiscountTotal(type) + fee);
    var pickupTotal = round2(subtotal - cartDiscountTotal('pickup'));
    var offerAtShop = type === 'delivery' && cartDiscountTotal('pickup') > cartDiscountTotal(type);

    var row = function (label, value, cls) {
      return '<div' + (cls ? ' class="' + cls + '"' : '') + '><dt>' + label + '</dt><dd>' + value + '</dd></div>';
    };
    $('#vv-c-sums').innerHTML = (fee || discounts.length ? row('Productos', formatPrice(subtotal)) : '') +
      discounts.map(function (d) {
        return row('Oferta: ' + esc(d.label), '−' + formatPrice(d.cents / 100), 'cart-sums-offer');
      }).join('') +
      (fee ? row('Envío', formatPrice(fee)) : '') +
      row('Total <small>IVA incluido</small>', formatPrice(total), 'cart-sums-total') +
      (offerAtShop ? row('Si lo recoges tú', formatPrice(pickupTotal), 'cart-sums-offer') : '');
    updateCashOptions(total);

    var missing = type === 'delivery' ? round2(Number(delivery.minimum || 0) - subtotal) : 0;
    var hasBlockedLine = cart.some(function (line) { return lineBlocked(line, type); });
    var belowMinimum = type === 'delivery' && missing > 0;
    var closed = orderingConfig.open === false;
    var submitBtn = $('#vv-c-submit');
    // A grey button always says why, right above it.
    var why = '';
    if (closed) why = 'Ahora mismo estamos cerrados';
    else if (orderingConfig.tillMissing) why = 'Ahora mismo no podemos recibir pedidos por la web: llámanos al ' + onPage('.js-phone');
    else if (hasBlockedLine) why = 'Hay algo en tu pedido que no se puede pedir así: míralo arriba';
    else if (belowMinimum && cart.length) why = 'Te faltan ' + formatPrice(missing) + ' para el mínimo a domicilio (' + formatPrice(delivery.minimum) + ')';
    var whyEl = $('#vv-c-why');
    if (whyEl) { whyEl.textContent = why; whyEl.hidden = !why; }
    if (submitBtn) submitBtn.disabled = closed || orderingConfig.tillMissing || hasBlockedLine || belowMinimum || cart.length === 0 || submitting;
  }

  /* ── Sending: proof of work and a key that makes it safe to repeat ───── */
  var proofPromise = null;

  function toHex(buffer) {
    return Array.prototype.map.call(new Uint8Array(buffer), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function sha256(text) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)); }

  // Finds the number the server asks for (src/services/bot-check.js). In small
  // batches, so typing stays smooth meanwhile. No timers between them: browsers
  // slow timers down, a lot in a background tab.
  function solveChallenge(c) {
    var next = 0;
    function solves(buffer) { return new DataView(buffer).getUint32(0) >>> (32 - c.bits) === 0; }
    function batch() {
      var first = next;
      var jobs = [];
      for (; next < first + 500; next++) jobs.push(sha256(c.challenge + ':' + next));
      return Promise.all(jobs).then(function (hashes) {
        for (var i = 0; i < hashes.length; i++) if (solves(hashes[i])) return { challenge: c.challenge, nonce: first + i };
        return batch();
      });
    }
    return batch();
  }
  function prepareProof() {
    if (proofPromise) return proofPromise;
    proofPromise = fetch('/api/orders/challenge')
      .then(function (r) { return r.json(); })
      .then(solveChallenge);
    proofPromise.catch(function () { proofPromise = null; }); // offline: tried again when sending
    return proofPromise;
  }

  // Same order again (lost connection, page reloaded) → same key, and the server
  // answers with the order it already has. Only a fingerprint is kept, never the
  // customer's data; unanswered orders expire in 20 minutes, and so does this.
  var SENDING_KEY = 'vv_sending';
  var SENDING_TTL = 20 * 60 * 1000;
  function requestKey(bodyText) {
    return sha256(bodyText).then(function (hash) {
      var print = toHex(hash);
      try {
        var saved = JSON.parse(sessionStorage.getItem(SENDING_KEY) || 'null');
        if (saved && saved.print === print && Date.now() - saved.at < SENDING_TTL) return saved.key;
      } catch (e) { /* storage blocked */ }
      var key = toHex(crypto.getRandomValues(new Uint8Array(16)).buffer);
      try { sessionStorage.setItem(SENDING_KEY, JSON.stringify({ print: print, key: key, at: Date.now() })); } catch (e) { /* storage blocked */ }
      return key;
    });
  }
  function forgetRequestKey() {
    try { sessionStorage.removeItem(SENDING_KEY); } catch (e) { /* storage blocked */ }
  }

  function sendOrder(body, isRetry) {
    var key;
    return requestKey(JSON.stringify(body))
      .then(function (k) { key = k; return prepareProof(); })
      .then(function (proof) {
        var aborter = new AbortController();
        var timer = setTimeout(function () { aborter.abort(); }, 20000);
        return fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
          body: JSON.stringify(Object.assign({}, body, { proof: proof })),
          signal: aborter.signal,
        }).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (json) {
            clearTimeout(timer);
            return { ok: r.ok, status: r.status, json: json };
          });
        });
      })
      .then(function (res) {
        // The proof had expired: do another and send it again, once.
        if (res.status === 428) {
          proofPromise = null;
          if (!isRetry) return sendOrder(body, true);
        }
        // Nothing usable was created under this key.
        if (res.status === 422 || res.status === 502) forgetRequestKey();
        return res;
      });
  }

  function onSubmitOrder(e) {
    e.preventDefault();
    if (submitting || !validateCheckout()) return;

    var errorEl = $('#vv-c-error');
    errorEl.hidden = true;
    errorEl.textContent = '';

    var type = getSelectedFulfillmentType();
    var fulfillment = {
      type: type,
      notes: $('#vv-c-notes').value.trim(),
    };
    if (type === 'delivery') {
      fulfillment.zone = ($('#vv-c-zone') || {}).value || '';
      fulfillment.address = [$('#vv-c-address').value.trim(), $('#vv-c-door').value.trim()].filter(Boolean).join(', ');
    }
    var payment = getSelectedPayment();
    var items = cart.map(function (line) {
      var out = { itemId: line.itemId, modifierIds: line.modifierIds || [], qty: line.qty, notes: line.notes || '' };
      if (line.sizeId) out.sizeId = line.sizeId;
      if (line.halfItemId) out.halfItemId = line.halfItemId;
      return out;
    });
    var body = {
      customer: {
        name: $('#vv-c-name').value.trim(),
        phone: $('#vv-c-phone').value.trim(),
      },
      fulfillment: fulfillment,
      paymentMethod: payment === 'stripe' ? 'stripe' : 'on_receipt',
      items: items,
      website: $('#vv-c-website').value,
    };
    if (payment !== 'stripe') body.payAtDoor = payment;
    if (payment === 'cash' && type === 'delivery') body.cashWith = Number($('#vv-c-cash').value) || null;

    submitting = true;
    var submitBtn = $('#vv-c-submit');
    var originalLabel = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Enviando…';

    sendOrder(body)
      .then(function (res) {
        if (!res.ok) {
          submitting = false;
          submitBtn.textContent = originalLabel;
          errorEl.textContent = (res.json && res.json.error) || 'No se pudo enviar el pedido.';
          errorEl.hidden = false;
          updateCheckoutDerived();
          return;
        }
        if (res.json.checkoutUrl) {
          window.location.href = res.json.checkoutUrl;
          return;
        }
        forgetRequestKey();
        try { localStorage.removeItem(CART_KEY); } catch (err) { /* storage blocked */ }
        window.location.href = '/pedido.html?id=' + encodeURIComponent(res.json.orderId) +
          '&t=' + encodeURIComponent(res.json.token);
      })
      .catch(function () {
        submitting = false;
        submitBtn.textContent = originalLabel;
        errorEl.textContent = 'No sabemos si tu pedido ha llegado. Comprueba tu conexión y pulsa otra vez: no se hará dos veces.';
        errorEl.hidden = false;
        updateCheckoutDerived();
      });
  }

  /* ── Item modal (add to cart) ────────────────────────────────────────── */
  var modalItem = null;
  var modalSizeId = null;
  var modalModifiers = {}; // gid -> array of selected option ids
  var modalHalfId = null; // id of the pizza chosen for the other half, if any
  var modalQty = 1;

  // `when`: the option that opens the question (the menu of a taco asks for the
  // drink). It only counts while that option is chosen.
  function groupsForItem(item) {
    var all = orderingConfig.modifierGroups || {};
    var result = [];
    (item.modifierGroupIds || []).forEach(function (gid) {
      if (!all[gid]) return;
      result.push({ gid: gid, group: all[gid] });
      all[gid].options.forEach(function (o) {
        if (o.asks && all[o.asks]) result.push({ gid: o.asks, group: all[o.asks], when: o.id });
      });
    });
    return result;
  }
  function isAsked(g, chosenIds) { return !g.when || chosenIds.indexOf(g.when) !== -1; }
  function modalChosenIds() {
    return Object.keys(modalModifiers).reduce(function (acc, gid) { return acc.concat(modalModifiers[gid]); }, []);
  }
  // Shows or hides the questions that depend on another answer.
  function updateAskedGroups() {
    groupsForItem(modalItem).forEach(function (g) {
      if (!g.when) return;
      var asked = isAsked(g, modalChosenIds());
      itemBodyEl.querySelector('fieldset[data-gid="' + g.gid + '"]').hidden = !asked;
      if (asked) return;
      modalModifiers[g.gid] = [];
      $$('input[name="vv-mod-' + g.gid + '"]').forEach(function (i) { i.checked = false; });
    });
  }

  // "Mitad y mitad" is just a modifier option (+price); it doesn't by itself
  // say which pizza the other half should be. When an item offers it, show
  // a picker limited to the other pizzas that also offer it.
  function itemOffersHalf(item) {
    return groupsForItem(item).some(function (g) {
      return (g.group.options || []).some(function (o) { return o.id === 'mitad'; });
    });
  }
  function halfPizzaOptions(excludeId) {
    return menuItems.filter(function (m) {
      return m.id !== excludeId && m.active !== false && itemOffersHalf(m);
    });
  }
  function modalHasMitadSelected() {
    return Object.keys(modalModifiers).some(function (gid) { return modalModifiers[gid].indexOf('mitad') !== -1; });
  }
  function updateHalfFieldVisibility() {
    var field = $('#vv-half-field');
    if (!field) return;
    var show = modalHasMitadSelected();
    field.hidden = !show;
    if (!show) {
      modalHalfId = null;
      var sel = $('#vv-half-select');
      if (sel) sel.value = '';
    }
  }

  function openItemModal(itemId) {
    var item = getItem(itemId);
    if (!item || item.addOn) return;
    modalItem = item;
    modalQty = 1;
    modalModifiers = {};
    modalHalfId = null;
    var sizes = itemSizes(item);
    modalSizeId = sizes && sizes.length ? sizes[0].id : null;

    groupsForItem(item).forEach(function (g) {
      modalModifiers[g.gid] = []; // nothing chosen for the customer: the kitchen would cook it
    });

    itemTitleEl.textContent = item.name;
    itemBodyEl.innerHTML = itemModalBodyHtml(item, sizes);
    attachItemModalListeners(item);
    updateHalfFieldVisibility();
    updateItemModalPrice();
    itemOverlayEl.classList.add('open');
    lockScroll();
  }

  function itemModalBodyHtml(item, sizes) {
    var html = '';
    if (item.image) html += '<img class="cart-modal-photo" src="' + esc(item.image) + '" alt="" width="960" height="720">';
    if (item.description) html += '<p class="cart-modal-desc">' + esc(item.description) + '</p>';
    // Allergens have to be known before buying (Reglamento UE 1169/2011, art. 14).
    var phone = esc(onPage('.js-phone'));
    html += '<p class="cart-modal-allergens">' + ((item.allergens || []).length
      ? '<strong>Alérgenos:</strong> ' + item.allergens.map(esc).join(', ') +
        ((item.traces || []).length ? '. Puede contener trazas de ' + item.traces.map(esc).join(', ') : '') + '. Los extras pueden añadir otros.'
      : '<strong>Alérgenos:</strong> pregúntanos en el ' + phone + '.') + '</p>';
    if (sizes && sizes.length) {
      html += '<fieldset class="cart-modal-sizes"><legend>Tamaño</legend>' +
        sizes.map(function (s, i) {
          var suffix = s.fulfillment === 'pickup' ? ' (solo recoger)' :
            s.fulfillment === 'delivery' ? ' (solo domicilio)' : '';
          var atShop = pickupPrice(item, s);
          return '<label class="cart-radio"><input type="radio" name="vv-size" value="' + esc(s.id) + '"' +
            (i === 0 ? ' checked' : '') + '><span>' + esc(s.label) + esc(suffix) +
            (atShop ? '<small class="cart-offer-hint">' + formatPrice(atShop) + ' si lo recoges tú</small>' : '') + '</span><b>' + formatPrice(s.price) + '</b></label>';
        }).join('') +
      '</fieldset>';
    }
    groupsForItem(item).forEach(function (g) {
      var single = g.group.required && g.group.maxSelect === 1;
      var offer = g.group.options.some(function (o) { return o.asks; });
      html += '<fieldset class="cart-modal-mods' + (offer ? ' cart-modal-offer' : '') +
        '" data-gid="' + esc(g.gid) + '"' + (g.when ? ' hidden' : '') + '>' +
        '<legend>' + esc(g.group.label) + '</legend>' +
        (g.group.required ? '<p class="cart-modal-pick">Elige una opción</p>' : '') +
        g.group.options.map(function (o) {
          var dish = getItem(o.id);
          var allergens = dish && (dish.allergens || []).length
            ? '<small>Alérgenos: ' + dish.allergens.map(esc).join(', ') + '</small>' : '';
          var priceLabel = o.price ? '<b>+' + formatPrice(o.price) + '</b>' : '';
          return '<label class="cart-radio"><input type="' + (single ? 'radio' : 'checkbox') + '" ' +
            'name="vv-mod-' + esc(g.gid) + '" value="' + esc(o.id) + '"><span>' +
            esc(o.label) + allergens + '</span>' + priceLabel + '</label>';
        }).join('') +
      '</fieldset>';
    });
    if (itemOffersHalf(item)) {
      var halfOpts = halfPizzaOptions(item.id);
      html += '<div class="field cart-modal-half" id="vv-half-field" hidden>' +
        '<label for="vv-half-select">¿Con qué pizza quieres la otra mitad?</label>' +
        '<select id="vv-half-select"><option value="">Selecciona una pizza</option>' +
        halfOpts.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>'; }).join('') +
        '</select></div>';
    }
    html += '<div class="cart-modal-qty-row"><span>Cantidad</span><div class="cart-qty">' +
      '<button type="button" class="cart-qty-btn" id="vv-item-qty-dec" aria-label="Menos">–</button>' +
      '<span class="cart-qty-val" id="vv-item-qty-val">1</span>' +
      '<button type="button" class="cart-qty-btn" id="vv-item-qty-inc" aria-label="Más">+</button>' +
    '</div></div>';
    html += '<div class="field"><label for="vv-item-notes">Notas</label>' +
      '<textarea id="vv-item-notes" maxlength="200" placeholder="ej.: sin cebolla"></textarea></div>';
    return html;
  }

  function attachItemModalListeners(item) {
    $$('input[name="vv-size"]').forEach(function (r) {
      r.addEventListener('change', function () { modalSizeId = r.value; updateItemModalPrice(); });
    });
    groupsForItem(item).forEach(function (g) {
      $$('input[name="vv-mod-' + g.gid + '"]').forEach(function (inp) {
        inp.addEventListener('change', function () { onModifierChange(g); });
      });
    });
    var dec = $('#vv-item-qty-dec');
    var inc = $('#vv-item-qty-inc');
    if (dec) dec.addEventListener('click', function () { setModalQty(modalQty - 1); });
    if (inc) inc.addEventListener('click', function () { setModalQty(modalQty + 1); });

    var halfSelect = $('#vv-half-select');
    if (halfSelect) halfSelect.addEventListener('change', function () {
      modalHalfId = halfSelect.value || null;
      var field = $('#vv-half-field');
      if (field) field.classList.remove('cart-modal-invalid');
    });
  }

  function onModifierChange(g) {
    var single = g.group.required && g.group.maxSelect === 1;
    if (single) {
      var checked = document.querySelector('input[name="vv-mod-' + g.gid + '"]:checked');
      modalModifiers[g.gid] = checked ? [checked.value] : [];
    } else {
      var inputs = $$('input[name="vv-mod-' + g.gid + '"]');
      var selected = inputs.filter(function (i) { return i.checked; }).map(function (i) { return i.value; });
      modalModifiers[g.gid] = selected;
      var atMax = g.group.maxSelect && selected.length >= g.group.maxSelect;
      inputs.forEach(function (i) { i.disabled = atMax && !i.checked; });
    }
    var fs = itemBodyEl.querySelector('fieldset[data-gid="' + g.gid + '"]');
    if (fs) fs.classList.remove('cart-modal-invalid');
    updateAskedGroups();
    updateHalfFieldVisibility();
    updateItemModalPrice();
  }

  function setModalQty(q) {
    modalQty = Math.max(1, Math.min(20, q));
    var el = $('#vv-item-qty-val');
    if (el) el.textContent = String(modalQty);
    updateItemModalPrice();
  }

  function updateItemModalPrice() {
    if (!modalItem) return;
    var unit = lineUnitPrice(modalItem, modalSizeId);
    var allSelectedIds = modalChosenIds();
    var mods = resolveModifiers(modalItem, allSelectedIds);
    var modsSum = mods.reduce(function (sum, m) { return sum + Number(m.price); }, 0);
    itemPriceEl.textContent = formatPrice(round2((unit + modsSum) * modalQty));
  }

  function closeItemModal() {
    if (!itemOverlayEl.classList.contains('open')) return;
    itemOverlayEl.classList.remove('open');
    modalItem = null;
    unlockScroll();
  }

  function onAddItemToCart() {
    if (!modalItem) return;
    var invalidGroup = groupsForItem(modalItem).filter(function (g) {
      return g.group.required && isAsked(g, modalChosenIds()) && (modalModifiers[g.gid] || []).length === 0;
    })[0];
    if (invalidGroup) {
      var fs = itemBodyEl.querySelector('fieldset[data-gid="' + invalidGroup.gid + '"]');
      if (fs) { fs.classList.add('cart-modal-invalid'); fs.scrollIntoView({ block: 'center' }); }
      return;
    }
    var halfField = $('#vv-half-field');
    if (halfField && !halfField.hidden && !modalHalfId) {
      halfField.classList.add('cart-modal-invalid');
      halfField.scrollIntoView({ block: 'center' });
      return;
    }
    var allSelectedIds = modalChosenIds();
    var notesEl = $('#vv-item-notes');
    var line = {
      itemId: modalItem.id,
      modifierIds: allSelectedIds,
      qty: modalQty,
      notes: notesEl ? notesEl.value.trim().slice(0, 200) : '',
    };
    if (modalSizeId) line.sizeId = modalSizeId;
    if (modalHalfId) line.halfItemId = modalHalfId;
    cart.push(line);
    saveCart();
    updateBadge();
    closeItemModal();
    fabEl.focus({ preventScroll: true });
  }

  /* ── Init ─────────────────────────────────────────────────────────────
     main.js fetches /api/menu + /api/ordering/config and dispatches
     'vv:menu-ready' once both are available on window.VV; ordering being
     disabled or unavailable means there is nothing this file can safely
     price, so it stays fully inert (no button, no fab). ── */
  function onMenuReady() {
    menuItems = VV.menuItems || [];
    orderingConfig = VV.orderingConfig || null;
    if (!orderingConfig || orderingConfig.enabled === false) return;
    sanitizeCartAgainstMenu();
    if (orderingConfig.testMode && !$('.test-mode')) {
      document.body.insertAdjacentHTML('afterbegin', '<p class="test-mode">Web de prueba: los pedidos no son reales</p>');
    }
    updateBadge();
  }

  initDom();
  document.addEventListener('vv:menu-ready', onMenuReady);
  if (VV.menuItems && VV.menuItems.length) onMenuReady(); // defensive: event already fired
})();
