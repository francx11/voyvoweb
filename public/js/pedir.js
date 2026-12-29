/* Voy Volando — /pedir/: the menu, choosing a dish, the offers and the cart.
   What is in the order and its prices: cart.js. Sending it: checkout.js. */
(function () {
  'use strict';

  var VV = window.VV;
  var cart = VV.cart;
  var esc = VV.esc;
  var euros = VV.formatPrice;
  var $ = function (id) { return document.getElementById(id); };
  var all = function (sel, scope) { return Array.prototype.slice.call((scope || document).querySelectorAll(sel)); };

  var ICONS = {
    menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    bin: '<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
    warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
  };
  function icon(name) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[name] + '</svg>'; }
  function plain(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  function slug(s) { return plain(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
  function say(text) { $('od-status').textContent = text; }

  /* ── Screens ─────────────────────────────────────────────
     Each one is a <dialog>: the browser keeps the focus inside and gives it
     back on closing. Each adds a step to the history, so the phone's own
     «back» closes it instead of leaving the page. */
  var stack = [];
  function open(id) {
    $(id).showModal();
    $(id).scrollTop = 0;
    stack.push(id);
    document.body.classList.add('od-locked');
    history.pushState({ vv: stack.length }, '');
  }
  function goBack() { if (stack.length) history.back(); }
  function closeAll() { if (stack.length) history.go(-stack.length); }
  window.addEventListener('popstate', function (e) {
    var depth = (e.state && e.state.vv) || 0;
    while (stack.length > depth) $(stack.pop()).close();
    document.body.classList.toggle('od-locked', stack.length > 0);
  });
  all('.od-dialog').forEach(function (d) {
    d.addEventListener('cancel', function (e) { e.preventDefault(); goBack(); });
    d.addEventListener('close', function () { if (stack.indexOf(d.id) !== -1) goBack(); });
    d.addEventListener('click', function (e) { if (e.target === d) goBack(); });
  });

  function titleBar(id, title) {
    return '<header class="od-title"><button type="button" class="od-ic" data-act="back" aria-label="Volver">' + icon('back') +
      '</button><h2 id="' + id + '">' + esc(title) + '</h2></header>';
  }
  function coverHtml(item) {
    return '<div class="od-cover' + (item.image ? '' : ' od-cover--none') + '">' +
      (item.image ? '<img src="' + esc(item.image) + '" alt="' + esc(item.imageAlt || '') + '" width="960" height="960">' : '') +
      '<button type="button" class="od-ic" data-act="back" aria-label="Cerrar">' + icon('close') + '</button></div>' +
      '<div class="airmail-rule" aria-hidden="true"></div>';
  }
  function qtyHtml(n, attrs, name) {
    return '<div class="od-qty"><button type="button" class="od-ic" data-act="less"' + attrs + ' aria-label="' +
      (name && n === 1 ? 'Quitar ' + esc(name) : 'Una unidad menos') + '">' + icon(name && n === 1 ? 'bin' : 'minus') +
      '</button><span aria-live="polite">' + n + '</span><button type="button" class="od-ic" data-act="more"' + attrs +
      ' aria-label="Una unidad más">' + icon('plus') + '</button></div>';
  }

  /* ── A domicilio o para recoger ──────────────────────── */
  function drawMode() {
    all('[data-mode-box]').forEach(function (box) {
      var name = 'modo-' + box.getAttribute('data-mode-box');
      if (!box.firstChild) {
        box.innerHTML = '<fieldset class="od-mode"><legend class="visually-hidden">¿A domicilio o para recoger?</legend>' +
          [['delivery', 'A domicilio'], ['pickup', 'Recoger']].map(function (m) {
            return '<label><input type="radio" data-mode name="' + name + '" value="' + m[0] + '"><span>' + m[1] + '</span></label>';
          }).join('') + '</fieldset>';
      }
      box.querySelector('[value="' + cart.mode() + '"]').checked = true;
    });
    var cfg = cart.config();
    var terms = cart.terms();
    var from = function (what) { return terms.from[what] ? 'desde ' : ''; };
    $('od-terms').innerHTML = icon('clock') + '<span>' + (cfg.wait ? '<b>' + cfg.wait.min + '-' + cfg.wait.max + ' min</b> · ' : '') +
      (cart.mode() === 'delivery'
        ? (terms.fee || terms.from.fee ? 'Envío ' + from('fee') + euros(terms.fee) : 'Envío gratis') + (terms.minimum ? ' · Mínimo ' + from('minimum') + euros(terms.minimum) : '')
        : esc(VV.address)) + '</span>';
  }

  /* ── La carta ────────────────────────────────────────── */
  var without = []; // allergens the customer wants out
  var promos = [];

  function priceFrom(item) {
    var sizes = cart.sizesOf(item);
    if (!sizes) return euros(item.price);
    var min = Math.min.apply(null, sizes.map(function (s) { return Number(s.price); }));
    return (sizes.length > 1 ? 'Desde ' : '') + euros(min);
  }
  // A dish with no allergens written down is left out too: missing data does
  // not mean it has none.
  function isSafe(item) {
    if (!without.length) return true;
    var has = (item.allergens || []).concat(item.traces || []);
    return has.length > 0 && !without.some(function (a) { return has.indexOf(a) !== -1; });
  }
  function categories() {
    var order = [];
    var by = {};
    cart.items().filter(function (p) { return cart.isOrderable(p) && isSafe(p); }).forEach(function (p) {
      if (!by[p.category]) { by[p.category] = []; order.push(p.category); }
      by[p.category].push(p);
    });
    return order.map(function (c) { return { name: c, id: 'cat-' + slug(c), items: by[c] }; });
  }
  function dishHtml(p) {
    var gone = cart.isSoldOut(p);
    return '<li><button type="button" class="od-dish' + (gone ? ' is-out' : '') + '"' + (gone ? ' disabled' : '') + ' data-act="dish" data-id="' + esc(p.id) + '" data-text="' +
      esc(plain(p.name + ' ' + p.description + ' ' + p.category)) + '"><span class="od-dish-text"><span class="od-name">' + esc(p.name) + '</span>' +
      (p.description ? '<span class="od-desc">' + esc(p.description) + '</span>' : '') +
      (gone ? '<span class="od-tag">Agotado</span>' : '<span class="od-price">' + priceFrom(p) + '</span>') + '</span>' +
      (p.image ? '<img src="' + esc(p.imageThumb || p.image) + '" alt="" width="104" height="104" loading="lazy" decoding="async">' : '') +
      (gone ? '' : '<span class="od-ic od-plus" aria-hidden="true">' + icon('plus') + '</span>') + '</button></li>';
  }
  function offerCards() {
    return (cart.config().offers || []).filter(function (o) { return o.tiers && offerDishes(o).length; }).map(function (o) {
      var promo = promos.filter(function (p) { return p.itemId === o.id; })[0] || {};
      return { offer: o, image: promo.image, thumb: promo.imageThumb || promo.image, alt: promo.imageAlt };
    });
  }
  // The pizzas that can be chosen for it, without the ones that have run out.
  function offerDishes(o) {
    return cart.items().filter(function (p) {
      return cart.isOrderable(p) && o.tiers.indexOf(cart.tierOf(p)) !== -1 && !cart.isSoldOut(p) && !cart.sizeOut(p, { id: o.sizeId });
    });
  }
  function offerName(o) { return o.label.replace(/ (a|por) \d+([.,]\d+)? €$/, ''); }
  function shortPrice(cents) { return euros(cents / 100).replace(',00', ''); }

  function drawMenu() {
    var cats = categories();
    var cards = without.length ? [] : offerCards();
    $('od-offers').innerHTML = !cards.length ? '' :
      '<section id="cat-ofertas" class="od-cat"><h2>Ofertas para recoger</h2><ul class="od-offers">' + cards.map(function (c) {
        return '<li><button type="button" data-act="offer" data-id="' + esc(c.offer.id) + '">' +
          (c.thumb ? '<img src="' + esc(c.thumb) + '" alt="" width="600" height="450" loading="lazy">' : '') +
          '<span><b>' + esc(offerName(c.offer)) + '</b><span class="od-offer-price">' + shortPrice(c.offer.cents) + '</span></span></button></li>';
      }).join('') + '</ul></section>';
    $('od-menu').innerHTML = cats.map(function (c) {
      return '<section id="' + c.id + '" class="od-cat"><h2>' + esc(c.name) + '</h2><ul class="od-dishes">' +
        c.items.map(dishHtml).join('') + '</ul></section>';
    }).join('') + '<p class="od-none" id="od-none" role="status"' + (cats.length ? ' hidden' : '') + '>' +
      (cats.length ? '' : 'Ningún plato cumple ese filtro. Llámanos y lo vemos contigo.') + '</p>';

    var links = (cards.length ? [{ id: 'cat-ofertas', name: 'Ofertas' }] : []).concat(cats);
    $('od-nav').innerHTML = '<button type="button" class="od-ic" data-act="cats" aria-label="Ver todas las categorías">' + icon('menu') +
      '</button><ul>' + links.map(function (c) {
        return '<li><a href="#' + c.id + '" data-act="jump">' + esc(c.name.replace(/^Pizzas /, '')) + '</a></li>';
      }).join('') + '</ul>';
    drawCats(links);
    watchCategories();
    filter();
  }

  function drawCats(links) {
    var known = [];
    cart.items().forEach(function (p) {
      if (cart.isOrderable(p)) (p.allergens || []).concat(p.traces || []).forEach(function (a) { if (known.indexOf(a) === -1) known.push(a); });
    });
    $('od-cats').innerHTML = titleBar('od-cats-title', 'La carta') + '<div class="od-body"><ul class="od-cat-list">' +
      links.map(function (c) {
        return '<li><a href="#' + c.id + '" data-act="jump">' + esc(c.name) + (c.items ? '<span>' + c.items.length + '</span>' : '') + '</a></li>';
      }).join('') + '</ul>' + (known.length ? '<fieldset class="od-allergens"><legend>Quitar platos con</legend>' + known.map(function (a) {
        return '<label><input type="checkbox" data-allergen value="' + esc(a) + '"' + (without.indexOf(a) !== -1 ? ' checked' : '') + '><span>' + esc(a) + '</span></label>';
      }).join('') + '<p>También quita los que pueden llevar trazas. Si tienes una alergia, llámanos antes de pedir.</p></fieldset>' : '') + '</div>';
  }

  var spy = null;
  function watchCategories() {
    if (spy) spy.disconnect();
    if (!('IntersectionObserver' in window)) return;
    spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        all('#od-nav a').forEach(function (a) {
          var here = a.getAttribute('href') === '#' + en.target.id;
          if (!here) { a.removeAttribute('aria-current'); return; }
          a.setAttribute('aria-current', 'true');
          var list = a.parentNode.parentNode;
          list.scrollLeft += a.getBoundingClientRect().left - list.getBoundingClientRect().left - 16;
        });
      });
    }, { rootMargin: '-20% 0px -75% 0px' });
    all('.od-cat').forEach(function (s) { spy.observe(s); });
  }
  function jump(hash) {
    var target = document.querySelector(hash);
    if (!target) return;
    var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }

  function filter() {
    var words = plain($('od-q').value).split(/\s+/).filter(Boolean);
    var found = 0;
    $('od-offers').hidden = words.length > 0;
    all('#od-menu .od-cat').forEach(function (cat) {
      var left = 0;
      all('.od-dish', cat).forEach(function (d) {
        var text = d.getAttribute('data-text');
        var ok = words.every(function (w) { return text.indexOf(w) !== -1; });
        d.parentNode.hidden = !ok;
        if (ok) left++;
      });
      cat.hidden = !left;
      found += left;
    });
    if (!words.length) { if (found) $('od-none').hidden = true; return; }
    $('od-none').textContent = found ? '' : 'No hemos encontrado «' + $('od-q').value.trim() + '» en la carta.';
    $('od-none').hidden = found > 0;
  }

  /* ── Elegir un plato ─────────────────────────────────── */
  var dish = null; // { item, sizeId, chosen: {gid: [ids]}, halfId, qty, notes, at, offer }

  function chosenIds() {
    return Object.keys(dish.chosen).reduce(function (acc, gid) { return acc.concat(dish.chosen[gid]); }, []);
  }
  function openDish(id, opts) {
    var item = cart.getItem(id);
    opts = opts || {};
    if (!item || !cart.isOrderable(item) || (opts.at == null && cart.isSoldOut(item))) return;
    var line = opts.at != null ? cart.lines()[opts.at] : { qty: 1, modifierIds: [] };
    var sizes = cart.sizesOf(item);
    dish = {
      item: item, at: opts.at, offer: opts.offer, chosen: {}, halfId: line.halfItemId || '', qty: line.qty, notes: line.notes || '',
      sizeId: line.sizeId || opts.sizeId || (sizes && sizes.length === 1 ? sizes[0].id : null),
    };
    // Nothing is chosen for the customer: the kitchen would cook it.
    cart.groupsOf(item).forEach(function (g) {
      dish.chosen[g.gid] = g.group.options.map(function (o) { return o.id; })
        .filter(function (oid) { return (line.modifierIds || []).indexOf(oid) !== -1 && !cart.optionOut(oid); });
    });
    // Editing something that has run out since: it has to be chosen again.
    if (dish.sizeId && cart.sizeOut(item, { id: dish.sizeId })) dish.sizeId = null;
    if (dish.halfId && cart.optionOut(dish.halfId)) dish.halfId = '';
    drawDish();
    open('od-product');
  }

  function tag(kind) {
    return { need: '<span class="od-tag">Elige 1</span>', done: '<span class="od-tag od-tag--ok">Hecho</span>', free: '<span class="od-tag od-tag--free">Opcional</span>' }[kind];
  }
  function optionHtml(type, name, value, label, price, on, small) {
    var gone = value && cart.optionOut(value);
    if (gone) { small = 'Agotado'; on = false; }
    return '<label class="od-opt' + (gone ? ' is-out' : '') + '"><input type="' + type + '" name="' + esc(name) + '" value="' + esc(value) + '"' + (on ? ' checked' : '') + (gone ? ' disabled data-out' : '') +
      '><span>' + esc(label) + (small ? '<small>' + small + '</small>' : '') + '</span>' + (price ? '<b>+' + euros(price) + '</b>' : '') + '</label>';
  }
  function sizeName(label) {
    var parts = String(label).split(' · ');
    var cm = (parts[0].match(/\d+(?:[.,]\d+)?\s*cm\b/i) || [''])[0];
    return { name: parts[0].replace(cm, '').trim() || parts[0], cm: cm, people: parts[1] || '' };
  }
  function sizesHtml(item, sizes) {
    if (!sizes || sizes.length < 2) return '';
    var tier = cart.tierOf(item);
    return '<fieldset class="od-sec" data-gid="size"><legend>Tamaño</legend>' + tag(dish.sizeId ? 'done' : 'need') +
      '<div class="' + (tier ? 'od-sizes' : 'od-list') + '">' + sizes.map(function (s, i) {
        var gone = cart.sizeOut(item, s);
        var on = gone ? ' disabled' : s.id === dish.sizeId ? ' checked' : '';
        var cls = gone ? ' is-out' : '';
        var input = '<input type="radio" name="size" value="' + esc(s.id) + '"' + on + '>';
        if (!tier) return '<label class="od-opt' + cls + '">' + input + '<span>' + esc(s.label) + (gone ? '<small>Agotado</small>' : '') + '</span><b>' + euros(s.price) + '</b></label>';
        var n = sizeName(s.label);
        var atShop = cart.pickupPrice(item, s);
        return '<label class="od-size' + cls + '">' + input + '<i style="--n:' + i + '" aria-hidden="true"></i><b>' + esc(n.name) + '</b><small>' + esc(n.cm) +
          (n.people ? '<br>' + esc(n.people) : '') + '</small><strong>' + (gone ? 'Agotado' : euros(s.price)) + '</strong>' +
          (atShop && !gone ? '<em>' + euros(atShop) + ' si lo recoges tú</em>' : '') + '</label>';
      }).join('') + '</div><p class="od-err" hidden></p></fieldset>';
  }
  function groupHtml(g) {
    var group = g.group;
    var name = 'g-' + g.gid;
    var picked = dish.chosen[g.gid];
    var one = group.required || group.none ? 'radio' : 'checkbox';
    if (group.required && group.maxSelect > 1) one = 'checkbox';
    var options = (group.none ? optionHtml('radio', name, '', group.none, 0, !picked.length) : '') + group.options.map(function (o) {
      var other = cart.getItem(o.id);
      var alg = other && (other.allergens || []).length ? 'Alérgenos: ' + other.allergens.map(esc).join(', ') : '';
      return optionHtml(one, name, o.id, o.label, o.price, picked.indexOf(o.id) !== -1, alg);
    }).join('');
    // A long list nobody has to answer stays folded, so the button is close.
    if (!group.required && group.options.length > 5) {
      options = '<details' + (picked.length ? ' open' : '') + '><summary>Ver opciones</summary>' + options + '</details>';
    }
    return '<fieldset class="od-sec' + (g.when ? ' od-sec--in' : '') + '" data-gid="' + esc(g.gid) + '"' +
      (cart.isAsked(g, chosenIds()) ? '' : ' hidden') + '><legend>' + esc(group.label) + '</legend>' +
      tag(!group.required ? 'free' : picked.length ? 'done' : 'need') + '<div class="od-list">' + options + '</div>' +
      (group.options.some(function (o) { return o.id === 'mitad'; }) ? halfHtml() : '') + '<p class="od-err" hidden></p></fieldset>';
  }
  function halfHtml() {
    return '<div class="od-half" id="od-half"' + (chosenIds().indexOf('mitad') === -1 ? ' hidden' : '') + '><label for="od-half-sel">¿Qué pizza va en la otra mitad?</label>' +
      '<select id="od-half-sel"><option value="">Elige una pizza</option>' + cart.items().filter(function (p) {
        return p.id !== dish.item.id && cart.isOrderable(p) && cart.canBeHalved(p) && !cart.optionOut(p.id);
      }).map(function (p) {
        return '<option value="' + esc(p.id) + '"' + (p.id === dish.halfId ? ' selected' : '') + '>' + esc(p.name) + '</option>';
      }).join('') + '</select></div>';
  }
  function allergensHtml(item) {
    var has = item.allergens || [];
    return '<p class="od-alg"><b>Alérgenos:</b> ' + (has.length
      ? has.map(esc).join(', ') + ((item.traces || []).length ? '. Puede tener trazas de ' + item.traces.map(esc).join(', ') : '') + '. Los extras pueden añadir otros.'
      : 'pregúntanos en el ' + esc(VV.phone) + '.') + '</p>';
  }
  function pickupNotice() {
    return cart.mode() === 'pickup' ? '' : '<p class="od-notice">' + icon('warn') + '<span>Es solo para recoger. Si la añades, tu pedido pasa de «A domicilio» a <b>recoger en ' + esc(VV.address) + '</b>.</span></p>';
  }

  function drawDish() {
    var item = dish.item;
    var sizes = cart.sizesOf(item);
    $('od-product').innerHTML = '<form class="od-form" novalidate><div class="od-body">' + coverHtml(item) +
      '<div class="od-intro"><h2 id="od-product-title">' + esc(item.name) + '</h2>' + (item.description ? '<p class="od-desc">' + esc(item.description) + '</p>' : '') +
      allergensHtml(item) + (dish.offer ? pickupNotice() : '') + '</div>' + sizesHtml(item, sizes) + cart.groupsOf(item).map(groupHtml).join('') +
      '<details class="od-note"' + (dish.notes ? ' open' : '') + '><summary>Añadir una nota para cocina</summary><label class="visually-hidden" for="od-note">Nota para cocina</label>' +
      '<textarea id="od-note" maxlength="200" rows="2" placeholder="Ej.: sin cebolla">' + esc(dish.notes) + '</textarea></details></div>' +
      '<div class="od-foot od-foot--row"><div id="od-dish-qty"></div><button type="submit" class="od-cta"><span>' + (dish.at != null ? 'Guardar' : 'Añadir') +
      '</span><b id="od-dish-total"></b></button></div></form>';
    drawDishTotal();
  }
  function dishLine() {
    var ids = chosenIds();
    var line = { itemId: dish.item.id, modifierIds: ids, qty: dish.qty, notes: dish.notes };
    if (dish.sizeId) line.sizeId = dish.sizeId;
    if (ids.indexOf('mitad') !== -1 && dish.halfId) line.halfItemId = dish.halfId;
    return line;
  }
  function drawDishTotal() {
    var line = dishLine();
    var missing = cart.sizesOf(dish.item) && !dish.sizeId;
    var type = dish.offer ? 'pickup' : cart.mode();
    $('od-dish-qty').innerHTML = qtyHtml(dish.qty, ' data-dish');
    $('od-dish-total').textContent = missing ? '' : euros(cart.round2(cart.lineTotal(line) - cart.saved(type, [line])));
  }
  function setTag(box, kind) { box.querySelector('.od-tag').outerHTML = tag(kind); }

  $('od-product').addEventListener('change', function (e) {
    var box = e.target.closest('[data-gid]');
    if (e.target.id === 'od-half-sel') dish.halfId = e.target.value;
    else if (box && box.getAttribute('data-gid') === 'size') { dish.sizeId = e.target.value; setTag(box, 'done'); }
    else if (box) chooseOption(box);
    if (box) showError(box, '');
    drawDishTotal();
  });
  $('od-product').addEventListener('input', function (e) { if (e.target.id === 'od-note') dish.notes = e.target.value.trim().slice(0, 200); });

  function chooseOption(box) {
    var gid = box.getAttribute('data-gid');
    var g = cart.groupsOf(dish.item).filter(function (x) { return x.gid === gid; })[0];
    var inputs = all('.od-list input', box);
    dish.chosen[gid] = inputs.filter(function (i) { return i.checked && i.value; }).map(function (i) { return i.value; });
    var full = g.group.maxSelect > 1 && dish.chosen[gid].length >= g.group.maxSelect;
    inputs.forEach(function (i) { if (i.type === 'checkbox') i.disabled = i.hasAttribute('data-out') || (full && !i.checked); });
    if (g.group.required) setTag(box, dish.chosen[gid].length ? 'done' : 'need');
    // Questions that depend on this answer appear or go, with what they had.
    cart.groupsOf(dish.item).forEach(function (other) {
      if (!other.when) return;
      var asked = cart.isAsked(other, chosenIds());
      var el = $('od-product').querySelector('[data-gid="' + other.gid + '"]');
      el.hidden = !asked;
      if (asked || !dish.chosen[other.gid].length) return;
      dish.chosen[other.gid] = [];
      all('input', el).forEach(function (i) { i.checked = false; });
      setTag(el, 'need');
    });
    if ($('od-half')) $('od-half').hidden = chosenIds().indexOf('mitad') === -1;
  }
  function showError(box, text) {
    var p = box.querySelector('.od-err');
    p.innerHTML = text ? icon('warn') + '<span>' + text + '</span>' : '';
    p.hidden = !text;
    box.classList.toggle('is-wrong', !!text);
    if (!text) return;
    box.scrollIntoView({ block: 'center' });
    var first = box.querySelector(chosenIds().indexOf('mitad') !== -1 && box.querySelector('select') ? 'select' : 'input');
    if (first) first.focus({ preventScroll: true });
  }
  $('od-product').addEventListener('submit', function (e) {
    e.preventDefault();
    var box = function (gid) { return $('od-product').querySelector('[data-gid="' + gid + '"]'); };
    if (cart.sizesOf(dish.item) && !dish.sizeId) return showError(box('size'), 'Elige el tamaño');
    var missing = cart.groupsOf(dish.item).filter(function (g) {
      return g.group.required && cart.isAsked(g, chosenIds()) && !dish.chosen[g.gid].length;
    })[0];
    if (missing) return showError(box(missing.gid), 'Elige una opción');
    if (chosenIds().indexOf('mitad') !== -1 && !dish.halfId) {
      return showError($('od-half').closest('[data-gid]'), 'Elige la pizza de la otra mitad');
    }
    var line = dishLine();
    if (dish.at != null) { cart.replace(dish.at, line); goBack(); return; }
    if (dish.offer) cart.setMode('pickup');
    cart.add([line]);
    announceAdded(dish.item.name);
    closeAll();
  });
  function announceAdded(name) {
    var n = cart.count();
    say(name + ', añadido. Llevas ' + n + (n === 1 ? ' producto' : ' productos') + ', ' + euros(cart.total()) + '.');
  }

  /* ── Ofertas: qué pizzas son ─────────────────────────────
     The offer is not a product: the real pizzas go into the order and the price
     comes from order-offers.js, so the kitchen knows what to cook. */
  var deal = null; // { offer, picks: [itemId], q }

  function openOffer(id) {
    var offer = cart.offerOf(id);
    if (!offer) return;
    deal = { offer: offer, picks: [], q: '' };
    drawOffer();
    open('od-offer');
  }
  function tierName(t) { return ((cart.config().tiers || {})[t] || {}).label || t; }
  function atMax(tier) {
    var max = (deal.offer.max || {})[tier];
    return max != null && deal.picks.filter(function (id) { return cart.tierOf(cart.getItem(id)) === tier; }).length >= max;
  }
  function drawOffer() {
    var o = deal.offer;
    var card = offerCards().filter(function (c) { return c.offer.id === o.id; })[0];
    var left = o.count - deal.picks.length;
    var dishes = offerDishes(o);
    var limits = Object.keys(o.max || {}).map(function (t) {
      return 'Como máximo ' + o.max[t] + ' de ' + tierName(t).replace(/^Pizzas /, '').toLowerCase() + '.';
    }).join(' ');
    var name = sizeName(((cart.config().tiers[o.tiers[0]].sizes).filter(function (s) { return s.id === o.sizeId; })[0] || {}).label);
    $('od-offer').innerHTML = '<div class="od-form"><div class="od-body">' + coverHtml({ image: card && card.image, imageAlt: card && card.alt }) +
      '<div class="od-intro"><div class="od-split"><h2 id="od-offer-title">' + esc(offerName(o)) + '</h2><span class="od-big">' + shortPrice(o.cents) + '</span></div>' +
      '<p class="od-desc">Solo para recoger. Tamaño ' + esc(name.name.toLowerCase()) + (name.cm ? ', ' + esc(name.cm) : '') + '. ' + esc(limits) + '</p>' + pickupNotice() + '</div>' +
      (o.count > 1 ? '<ol class="od-slots">' + deal.picks.map(function (id, i) {
        var p = cart.getItem(id);
        return '<li>' + (p.image ? '<img src="' + esc(p.imageThumb || p.image) + '" alt="" width="60" height="60">' : '') +
          '<span><small>Pizza ' + (i + 1) + '</small><b class="od-name">' + esc(p.name) + '</b></span><button type="button" class="od-link" data-act="unpick" data-i="' + i +
          '" aria-label="Cambiar la pizza ' + (i + 1) + ', ' + esc(p.name) + '">Cambiar</button></li>';
      }).join('') + '</ol>' : '') +
      (left ? '<section class="od-sec"><h3 class="od-h" id="od-pick" tabindex="-1">' + (o.count > 1 ? 'Elige la pizza ' + (deal.picks.length + 1) : 'Elige tu pizza') + '</h3>' +
        '<span class="od-tag">' + (left === 1 ? 'Falta 1' : 'Faltan ' + left) + '</span>' +
        '<label class="visually-hidden" for="od-offer-q">Buscar pizza</label><input type="search" class="od-search" id="od-offer-q" placeholder="Buscar pizza" autocomplete="off" value="' + esc(deal.q) + '">' +
        o.tiers.map(function (t) {
          var full = atMax(t);
          return '<h4 class="od-pick-h">' + esc(tierName(t)) + '</h4>' + (full ? '<p class="od-desc">Ya llevas ' + o.max[t] + ': para elegir otra, cambia la que tienes.</p>'
            : '<ul class="od-picks">' + dishes.filter(function (p) { return cart.tierOf(p) === t; }).map(function (p) {
              return '<li data-text="' + esc(plain(p.name + ' ' + p.description)) + '"><button type="button" data-act="pick" data-id="' + esc(p.id) + '"><span><b>' + esc(p.name) + '</b><small>' + esc(p.description) + '</small></span><span class="od-ic od-plus" aria-hidden="true">' + icon('plus') + '</span></button></li>';
            }).join('') + '</ul>');
        }).join('') + '</section>' : '') + '</div>' +
      (o.count > 1 ? '<div class="od-foot"><button type="button" class="od-cta' + (left ? ' od-cta--wait' : '') + '" data-act="add-offer"><span>' +
        (left ? (left === 1 ? 'Te falta 1 pizza' : 'Te faltan ' + left + ' pizzas') : 'Añadir') + '</span><b>' + shortPrice(o.cents) + '</b></button></div>' : '') + '</div>';
    filterPicks();
  }
  function filterPicks() {
    var q = plain(deal.q);
    all('.od-picks li', $('od-offer')).forEach(function (li) { li.hidden = li.getAttribute('data-text').indexOf(q) === -1; });
  }
  $('od-offer').addEventListener('input', function (e) {
    if (e.target.id === 'od-offer-q') { deal.q = e.target.value.trim(); filterPicks(); }
  });
  function focusPick() {
    var el = $('od-pick') || $('od-offer').querySelector('[data-act="add-offer"]');
    if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'center' }); }
  }
  function pick(id) {
    if (deal.offer.count === 1) { openDish(id, { sizeId: deal.offer.sizeId, offer: true }); return; }
    if (deal.picks.length >= deal.offer.count) return;
    deal.picks.push(id);
    deal.q = '';
    drawOffer();
    focusPick();
  }
  function addOffer() {
    if (deal.picks.length < deal.offer.count) { focusPick(); return; }
    cart.setMode('pickup');
    cart.add(deal.picks.map(function (id) { return { itemId: id, sizeId: deal.offer.sizeId, modifierIds: [], qty: 1, notes: '' }; }));
    announceAdded(offerName(deal.offer));
    closeAll();
  }

  /* ── Tu pedido ───────────────────────────────────────── */
  function lineHtml(line, i) {
    var item = cart.getItem(line.itemId);
    var size = cart.findSize(item, line.sizeId);
    var half = line.halfItemId && cart.getItem(line.halfItemId);
    var parts = (size ? [size.label.split(' · ')[0]] : []).concat(cart.optionsOf(item, line.modifierIds).map(function (o) {
      return o.id === 'mitad' && half ? 'La otra mitad, ' + half.name : o.label;
    }));
    var why = cart.blockedReason(line);
    return '<li class="od-line"><div class="od-line-top">' + (item.image ? '<img src="' + esc(item.imageThumb || item.image) + '" alt="" width="64" height="64">' : '') +
      '<div><div class="od-split"><h3 class="od-name">' + esc(item.name) + '</h3><b>' + euros(cart.lineTotal(line)) + '</b></div>' +
      (parts.length ? '<p class="od-desc">' + parts.map(esc).join(' · ') + '</p>' : '') + (line.notes ? '<p class="od-desc">«' + esc(line.notes) + '»</p>' : '') +
      (why ? '<p class="od-err">' + icon('warn') + '<span>' + why + '</span></p>' : '') + '</div></div>' +
      '<div class="od-split"><button type="button" class="od-link" data-act="edit" data-i="' + i + '" aria-label="Cambiar ' + esc(item.name) + '">Cambiar</button>' +
      qtyHtml(line.qty, ' data-i="' + i + '"', item.name) + '</div></li>';
  }
  // First what comes cheaper with what is already chosen, then the shop's list.
  function suggestions() {
    var lines = cart.lines();
    var qty = function (fn) { return lines.reduce(function (n, l) { return n + (fn(l) ? l.qty : 0); }, 0); };
    var out = (cart.config().offers || []).filter(function (o) {
      return o.itemId && (o.delivery || cart.mode() === 'pickup') &&
        qty(function (l) { return l.sizeId === o.withSize && cart.tierOf(cart.getItem(l.itemId)); }) > qty(function (l) { return l.itemId === o.itemId; });
    }).map(function (o) { return { item: cart.getItem(o.itemId), price: o.cents / 100 }; });
    (cart.config().suggestions || []).forEach(function (id) {
      if (!qty(function (l) { return l.itemId === id; })) out.push({ item: cart.getItem(id) });
    });
    return out.filter(function (s) { return s.item && cart.isOrderable(s.item) && !cart.isSoldOut(s.item); }).slice(0, 2);
  }
  function suggestionsHtml() {
    var list = suggestions();
    if (!list.length) return '';
    return '<section class="od-more"><h3 class="od-h">¿Algo más?</h3><ul>' + list.map(function (s) {
      var p = s.item;
      return '<li>' + (p.image ? '<img src="' + esc(p.image) + '" alt="" width="160" height="90" loading="lazy">' : '') + '<b>' + esc(p.name) + '</b><div class="od-split"><span class="od-price">' +
        (s.price ? euros(s.price) + ' <s>' + euros(p.price) + '</s>' : priceFrom(p)) + '</span><button type="button" class="od-ic od-plus" data-act="suggest" data-id="' +
        esc(p.id) + '" aria-label="Añadir ' + esc(p.name) + '">' + icon('plus') + '</button></div></li>';
    }).join('') + '</ul></section>';
  }
  VV.sumsHtml = function () {
    var row = function (a, b, cls) { return '<div' + (cls ? ' class="' + cls + '"' : '') + '><dt>' + a + '</dt><dd>' + b + '</dd></div>'; };
    var off = cart.discounts();
    var fee = cart.deliveryFee();
    var atShop = cart.mode() === 'delivery' && cart.saved('pickup') > cart.saved() ? cart.total('pickup') : 0;
    return '<dl class="od-sums">' + (off.length || fee ? row('Productos', euros(cart.subtotal())) : '') + off.map(function (d) {
      return row('Oferta: ' + esc(d.label), '−' + euros(d.cents / 100), 'od-sums-off');
    }).join('') + (fee ? row(cart.terms().from.fee ? 'Envío, desde' : 'Envío', euros(fee)) : '') + (atShop ? row('Si lo recoges tú', euros(atShop), 'od-sums-off') : '') + '</dl>';
  };
  function cartHtml() {
    if (!cart.lines().length) return '<p class="od-empty">Aún no has elegido nada. Toca un plato de la carta para añadirlo.</p>';
    var why = cart.problem();
    return '<div class="od-body"><ul class="od-lines">' + cart.lines().map(lineHtml).join('') + '</ul>' + suggestionsHtml() + '</div>' +
      '<div class="od-foot">' + VV.sumsHtml() + (why ? '<p class="od-why">' + esc(why) + '</p>' : '') +
      '<button type="button" class="od-cta" data-act="checkout"' + (why ? ' disabled' : '') + '><span>Continuar</span><b>' + euros(cart.total()) + '</b></button></div>';
  }
  function drawCart() {
    // Redrawing must not lose the place of whoever moves with the keyboard.
    var el = document.activeElement;
    var act = el && el.getAttribute && el.getAttribute('data-act');
    var spot = el && el.closest && el.closest('#od-aside, #od-cart');
    $('od-aside').innerHTML = '<h2>Tu pedido</h2>' + cartHtml();
    if (!$('od-cart').firstChild) {
      $('od-cart').innerHTML = '<div class="od-form">' + titleBar('od-cart-title', 'Tu pedido') + '<div class="od-band section-navy" data-mode-box="cart"></div><div class="od-form" id="od-cart-in"></div></div>';
      drawMode();
    }
    var body = $('od-cart').querySelector('.od-body');
    var y = body ? body.scrollTop : 0;
    $('od-cart-in').innerHTML = cartHtml();
    body = $('od-cart').querySelector('.od-body');
    if (body) body.scrollTop = y;
    if (spot && act) {
      var i = el.getAttribute('data-i');
      var again = spot.querySelector('[data-act="' + act + '"]' + (i == null ? '' : '[data-i="' + i + '"]')) || spot.querySelector('button');
      if (again) again.focus({ preventScroll: true });
    }
  }
  function drawBar() {
    var n = cart.count();
    $('od-bar').hidden = !n;
    document.body.classList.toggle('od-has-bar', n > 0);
    $('od-bar-label').textContent = 'Ver pedido · ' + n;
    $('od-bar-total').textContent = euros(cart.total());
  }

  function changeQty(btn, by) {
    if (btn.hasAttribute('data-dish')) {
      dish.qty = Math.max(1, Math.min(cart.MAX_QTY, dish.qty + by));
      drawDishTotal();
      $('od-dish-qty').querySelector('[data-act="' + (by > 0 ? 'more' : 'less') + '"]').focus();
      return;
    }
    var i = Number(btn.getAttribute('data-i'));
    cart.setQty(i, cart.lines()[i].qty + by);
  }
  function suggest(id) {
    var item = cart.getItem(id);
    var asks = cart.sizesOf(item) || cart.groupsOf(item).some(function (g) { return g.group.required && !g.when; });
    if (asks) openDish(id);
    else cart.add([{ itemId: id, modifierIds: [], qty: 1, notes: '' }]);
  }

  var ACTIONS = {
    back: goBack,
    cats: function () { open('od-cats'); },
    dish: function (b) { openDish(b.getAttribute('data-id')); },
    offer: function (b) { openOffer(b.getAttribute('data-id')); },
    pick: function (b) { pick(b.getAttribute('data-id')); },
    unpick: function (b) { deal.picks.splice(Number(b.getAttribute('data-i')), 1); drawOffer(); focusPick(); },
    'add-offer': addOffer,
    edit: function (b) { var i = Number(b.getAttribute('data-i')); openDish(cart.lines()[i].itemId, { at: i }); },
    less: function (b) { changeQty(b, -1); },
    more: function (b) { changeQty(b, 1); },
    suggest: function (b) { suggest(b.getAttribute('data-id')); },
    checkout: function () { VV.checkout.draw(); open('od-checkout'); },
  };
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-act]');
    if (!b) return;
    var act = b.getAttribute('data-act');
    if (act === 'jump') {
      e.preventDefault();
      var hash = b.getAttribute('href');
      if (!stack.length) { jump(hash); return; }
      window.addEventListener('popstate', function () { jump(hash); }, { once: true });
      goBack();
    } else if (ACTIONS[act]) ACTIONS[act](b);
  });
  document.addEventListener('change', function (e) {
    if (e.target.hasAttribute('data-mode')) cart.setMode(e.target.value);
    if (e.target.hasAttribute('data-allergen')) {
      without = all('[data-allergen]').filter(function (i) { return i.checked; }).map(function (i) { return i.value; });
      var value = e.target.value;
      drawMenu();
      all('[data-allergen]').forEach(function (i) { if (i.value === value) i.focus(); });
    }
  });
  $('od-bar').addEventListener('click', function () { open('od-cart'); });
  $('od-q').addEventListener('input', filter);
  $('od-find-btn').addEventListener('click', function () {
    var show = $('od-find').hidden;
    $('od-find').hidden = !show;
    $('od-find-btn').setAttribute('aria-expanded', String(show));
    if (show) $('od-q').focus();
    else { $('od-q').value = ''; filter(); }
  });

  /* ── Inicio ──────────────────────────────────────────── */
  function drawOpen() {
    var cfg = cart.config();
    var status = VV.openStatus(cfg, new Date());
    var text = cfg.open ? (status && status.open ? status.text : 'Abierto ahora') : (status && !status.open ? status.text : 'Cerrado ahora');
    $('od-open').textContent = text;
    $('od-open').classList.toggle('is-open', !!cfg.open);
    var pause = cfg.open && cfg.pause;
    $('od-closed').hidden = cfg.open && !cfg.tillMissing && !pause;
    $('od-closed').textContent = !cfg.open ? 'Ahora estamos cerrados. ' + (status && !status.open ? status.text + '. ' : '') + 'Mientras, puedes mirar la carta.'
      : pause ? 'Hemos parado los pedidos por la web ' + (pause.until ? 'hasta las ' + new Date(pause.until).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : 'por hoy') + '. Si tienes prisa, llámanos al ' + VV.phone + '.'
      : 'Ahora mismo no podemos recibir pedidos por la web. Llámanos al ' + VV.phone + '.';
  }
  function getJson(name) {
    // Frozen next to the page, except what only the orders server knows.
    var url = name === 'ordering/config' ? VV.ordersApi + name : '/api/' + name + (window.VV_STATIC ? '.json' : '');
    return fetch(url, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(name); return r.json(); });
  }
  // The shop may pause or run out of something while the page is open.
  var LIVE_MS = 60000;
  var live = '';
  var liveAt = Date.now();
  function liveOf(cfg) { return JSON.stringify([cfg.open, cfg.pause, cfg.soldOut, cfg.tillMissing, cfg.wait, cfg.delivery]); }
  VV.reload = function () {
    liveAt = Date.now();
    return getJson('ordering/config').then(function (cfg) {
      if (liveOf(cfg) === live) return;
      live = liveOf(cfg);
      cart.update(cfg);
      drawOpen();
      drawMenu();
    }).catch(function () { /* offline: what is on screen stays */ });
  };
  function keepLive() { if (!document.hidden && Date.now() - liveAt >= LIVE_MS) VV.reload(); }

  Promise.all([getJson('ordering/config'), getJson('menu'), getJson('site'), getJson('offers').catch(function () { return {}; })]).then(function (r) {
    VV.phone = r[2].phone || document.querySelector('.js-phone').textContent;
    VV.address = r[2].address || document.querySelector('.js-address').textContent;
    promos = r[3].items || [];
    if (r[0].testMode) document.body.insertAdjacentHTML('afterbegin', '<p class="test-mode">Web de prueba: los pedidos no son reales</p>');
    live = liveOf(r[0]);
    cart.start(r[0], r[1]);
    setInterval(keepLive, 15000);
    document.addEventListener('visibilitychange', keepLive);
    drawOpen();
    drawMenu();
    // From the delivery page: /pedir/?modo=recoger.
    var query = new URLSearchParams(location.search);
    var mode = { recoger: 'pickup', domicilio: 'delivery' }[query.get('modo')];
    if (mode) cart.setMode(mode);
    var redraw = function () { drawMode(); drawCart(); drawBar(); VV.checkout.refresh(); };
    redraw();
    cart.onChange(redraw);
    // From the home page: /pedir/?plato=… opens that dish or offer.
    var wanted = query.get('plato');
    history.replaceState(null, '', location.pathname + location.hash);
    if (wanted) { if (cart.offerOf(wanted)) openOffer(wanted); else openDish(wanted); }
  }).catch(function () {
    $('od-menu').innerHTML = '<p class="od-loading">No se ha podido cargar la carta. Recarga la página o llámanos al ' +
      esc(document.querySelector('.js-phone').textContent) + '.</p>';
  });
})();
