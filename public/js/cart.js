/* Voy Volando — the order being put together: what is in it and what it costs.
   No screens here (pedir.js) and no sending (checkout.js).
   Only references (itemId/sizeId/modifierIds/qty) are kept in localStorage;
   every price is a mirror of src/services/order-pricing.js for display only:
   the server is the sole authority on what gets charged. */
(function () {
  'use strict';

  var VV = window.VV = window.VV || {};
  var CART_KEY = 'vv_cart';
  var MODE_KEY = 'vv_mode';
  var MAX_QTY = 20;
  // Where orders go: another address when the website is published as static files.
  VV.ordersApi = (window.VV_ORDERS_API || '') + '/api/';

  VV.esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  VV.formatPrice = function (n) { return Number(n).toFixed(2).replace('.', ',') + ' €'; };

  var config = {};
  var items = [];
  var lines = [];
  var mode = 'delivery';
  var zone = ''; // the town, once chosen: each one may have its own terms
  var out = {}; // what has run out, by key (src/services/online-state.js)
  var listeners = [];

  function read(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* storage blocked */ }
  }
  function changed() {
    write(CART_KEY, JSON.stringify(lines));
    listeners.forEach(function (fn) { fn(); });
  }
  function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
  function cents(n) { return Math.round(Number(n) * 100); }

  /* ── The menu ────────────────────────────────────────── */
  function getItem(id) {
    return items.filter(function (m) { return m.id === id && m.active !== false; })[0] || null;
  }
  function tierOf(item) { return (item.pricing || {}).tierId; }
  // null: a single price. Sizes that only make sense inside a dish are left out.
  function sizesOf(item) {
    var pricing = item.pricing || {};
    var sizes = null;
    if (pricing.mode === 'tier') sizes = ((config.tiers || {})[pricing.tierId] || {}).sizes || [];
    else if (pricing.mode === 'sizes') sizes = pricing.sizes || [];
    return sizes && sizes.filter(function (s) { return !s.addOn; });
  }
  function findSize(item, sizeId) {
    return (sizesOf(item) || []).filter(function (s) { return s.id === sizeId; })[0] || null;
  }
  // `when`: the option that opens the question (the menu of a taco asks for the
  // drink). It only counts while that option is chosen.
  function groupsOf(item) {
    var all = config.modifierGroups || {};
    var result = [];
    (item.modifierGroupIds || []).forEach(function (gid) {
      if (!all[gid] || !all[gid].options.length) return;
      result.push({ gid: gid, group: all[gid] });
      all[gid].options.forEach(function (o) {
        if (o.asks && all[o.asks]) result.push({ gid: o.asks, group: all[o.asks], when: o.id });
      });
    });
    return result;
  }
  function isAsked(g, chosenIds) { return !g.when || chosenIds.indexOf(g.when) !== -1; }
  function optionsOf(item, modifierIds) {
    var groups = groupsOf(item);
    return (modifierIds || []).map(function (id) {
      for (var i = 0; i < groups.length; i++) {
        var found = groups[i].group.options.filter(function (o) { return o.id === id; })[0];
        if (found) return found;
      }
      return null;
    }).filter(Boolean);
  }
  function canBeHalved(item) {
    return groupsOf(item).some(function (g) {
      return g.group.options.some(function (o) { return o.id === 'mitad'; });
    });
  }
  function offerOf(itemId) {
    return (config.offers || []).filter(function (o) { return o.id === itemId && o.tiers; })[0] || null;
  }
  function isOrderable(item) {
    if (item.active === false || item.addOn || offerOf(item.id)) return false;
    var sizes = sizesOf(item);
    return sizes ? sizes.length > 0 : item.price != null;
  }

  /* ── What has run out ────────────────────────────────── */
  function useConfig(cfg) {
    config = cfg;
    out = {};
    (cfg.soldOut || []).forEach(function (key) { out[key] = true; });
  }
  function sizeOut(item, size) { return !!(out['size:' + item.id + ':' + size.id] || out['tier:' + tierOf(item) + ':' + size.id]); }
  function optionOut(id) { return !!(out['option:' + id] || out['item:' + id]); }
  // Also when nothing is left of something it needs: a menu without drinks.
  function isSoldOut(item) {
    var sizes = sizesOf(item);
    return !!out['item:' + item.id] || !!(sizes && sizes.length && sizes.every(function (s) { return sizeOut(item, s); })) ||
      groupsOf(item).some(function (g) {
        return g.group.required && !g.when && g.group.options.every(function (o) { return optionOut(o.id); });
      });
  }
  function lineOut(line) {
    var item = getItem(line.itemId);
    var size = item && findSize(item, line.sizeId);
    return !item || isSoldOut(item) || !!(size && sizeOut(item, size)) || (line.modifierIds || []).some(optionOut) ||
      !!(line.halfItemId && optionOut(line.halfItemId));
  }

  /* ── Prices ──────────────────────────────────────────── */
  function unitPrice(line) {
    var item = getItem(line.itemId);
    if (!item) return 0;
    if (!sizesOf(item)) return Number(item.price || 0);
    var size = findSize(item, line.sizeId);
    return size ? Number(size.price) : 0;
  }
  function lineTotal(line) {
    var item = getItem(line.itemId);
    if (!item) return 0;
    return round2(optionsOf(item, line.modifierIds).reduce(function (sum, o) {
      return sum + Number(o.price);
    }, unitPrice(line)) * line.qty);
  }
  function subtotal() {
    return round2(lines.reduce(function (sum, l) { return sum + lineTotal(l); }, 0));
  }
  // Same rules as the server (order-offers.js).
  function discounts(type, ofLines) {
    return VV.offerDiscounts((ofLines || lines).map(function (line) {
      var item = getItem(line.itemId) || {};
      var half = optionsOf(item, line.modifierIds).filter(function (o) { return o.id === 'mitad'; })[0];
      return {
        itemId: line.itemId, tierId: tierOf(item), sizeId: line.sizeId, qty: line.qty,
        unitCents: cents(unitPrice(line)), halfCents: half ? cents(half.price) : 0,
      };
    }), config.offers, type || mode);
  }
  function saved(type, ofLines) {
    return discounts(type, ofLines).reduce(function (sum, d) { return sum + d.cents; }, 0) / 100;
  }
  // Delivery fee and minimum of the chosen town. Before choosing, the lowest ones,
  // and `from` says whether they change with the town.
  function terms() {
    var d = config.delivery || {};
    var of = function (z, what) {
      var own = ((d.zoneTerms || {})[z] || {})[what];
      return Number(own != null ? own : d[what] || 0);
    };
    if (zone || !(d.zones || []).length) return { fee: of(zone, 'fee'), minimum: of(zone, 'minimum'), from: {} };
    var range = function (what) { return d.zones.map(function (z) { return of(z, what); }).sort(function (a, b) { return a - b; }); };
    var fees = range('fee');
    var minimums = range('minimum');
    return { fee: fees[0], minimum: minimums[0], from: { fee: fees[0] !== fees[fees.length - 1], minimum: minimums[0] !== minimums[minimums.length - 1] } };
  }
  function deliveryFee(type) { return (type || mode) === 'delivery' ? terms().fee : 0; }
  function total(type) { return round2(subtotal() - saved(type) + deliveryFee(type)); }
  // Price of one pizza of this size when picked up, if there is an offer for it.
  function pickupPrice(item, size) {
    var offer = (config.offers || []).filter(function (o) {
      return o.count === 1 && o.sizeId === size.id && o.tiers.indexOf(tierOf(item)) !== -1;
    })[0];
    return offer && offer.cents < cents(size.price) ? offer.cents / 100 : null;
  }

  /* ── What cannot be ordered as it is ─────────────────── */
  function blockedReason(line) {
    if (lineOut(line)) return 'Se nos ha acabado: cámbialo o quítalo';
    var item = getItem(line.itemId);
    var size = item && findSize(item, line.sizeId);
    var only = (item && item.fulfillment === 'pickup_only') ? 'pickup' : size && size.fulfillment;
    if (!only || only === mode) return '';
    return only === 'pickup' ? 'Solo para recoger' : 'Solo a domicilio';
  }
  // Why the order cannot go ahead, or ''. A grey button always says why.
  function problem() {
    var minimum = terms().minimum;
    if (config.open === false) return 'Ahora mismo estamos cerrados';
    if (config.pause) return 'Hemos parado un rato los pedidos por la web';
    if (config.tillMissing) {
      return 'Ahora mismo no podemos recibir pedidos por la web: llámanos al ' + (VV.phone || '');
    }
    if (!lines.length) return 'Tu pedido está vacío';
    if (lines.some(blockedReason)) return 'Hay algo en tu pedido que no se puede pedir así';
    if (mode === 'delivery' && subtotal() < minimum) {
      return 'Te faltan ' + VV.formatPrice(round2(minimum - subtotal())) + ' para el mínimo ' + (zone ? 'en ' + zone : 'a domicilio') + ' (' +
        VV.formatPrice(minimum) + ')';
    }
    return '';
  }

  // What was saved another day may no longer be on the menu, or ask for something
  // it did not ask then: that line goes, rather than send the kitchen a guess.
  function stillValid(line) {
    var item = getItem(line.itemId);
    if (!item || !isOrderable(item) || !(line.qty > 0)) return false;
    if (sizesOf(item) && !findSize(item, line.sizeId)) return false;
    var ids = line.modifierIds || [];
    if (optionsOf(item, ids).length !== ids.length) return false;
    if (ids.indexOf('mitad') !== -1 && !getItem(line.halfItemId)) return false;
    return groupsOf(item).every(function (g) {
      return !g.group.required || !isAsked(g, ids) || g.group.options.some(function (o) {
        return ids.indexOf(o.id) !== -1;
      });
    });
  }

  function sameDish(a, b) {
    var key = function (l) {
      return JSON.stringify([l.itemId, l.sizeId || '', l.halfItemId || '', (l.modifierIds || []).slice().sort(), l.notes || '']);
    };
    return key(a) === key(b);
  }
  function put(line, at) {
    var twin = -1;
    lines.forEach(function (l, i) { if (i !== at && sameDish(l, line)) twin = i; });
    if (twin !== -1) {
      lines[twin].qty = Math.min(MAX_QTY, lines[twin].qty + line.qty);
      if (at != null) lines.splice(at, 1);
    } else if (at != null) lines[at] = line;
    else lines.push(line);
  }

  VV.cart = {
    MAX_QTY: MAX_QTY,
    start: function (cfg, menu) {
      useConfig(cfg);
      items = menu;
      mode = read(MODE_KEY) === 'pickup' ? 'pickup' : 'delivery';
      try { lines = JSON.parse(read(CART_KEY) || '[]'); } catch (e) { lines = []; }
      lines = (Array.isArray(lines) ? lines : []).filter(function (l) { return l && stillValid(l); });
      changed();
    },
    // What the shop changes while the page is open (pause, sold out…).
    update: function (cfg) { useConfig(cfg); listeners.forEach(function (fn) { fn(); }); },
    setZone: function (z) { zone = z; listeners.forEach(function (fn) { fn(); }); },
    onChange: function (fn) { listeners.push(fn); },
    config: function () { return config; },
    items: function () { return items; },
    lines: function () { return lines; },
    count: function () { return lines.reduce(function (n, l) { return n + l.qty; }, 0); },
    add: function (newLines) { newLines.forEach(function (l) { put(l); }); changed(); },
    replace: function (i, line) { put(line, i); changed(); },
    setQty: function (i, qty) {
      if (qty < 1) lines.splice(i, 1);
      else lines[i].qty = Math.min(MAX_QTY, qty);
      changed();
    },
    clear: function () { lines = []; try { localStorage.removeItem(CART_KEY); } catch (e) { /* storage blocked */ } },
    mode: function () { return mode; },
    setMode: function (m) { mode = m === 'pickup' ? 'pickup' : 'delivery'; write(MODE_KEY, mode); changed(); },
    getItem: getItem, tierOf: tierOf, sizesOf: sizesOf, findSize: findSize, groupsOf: groupsOf, isAsked: isAsked,
    optionsOf: optionsOf, canBeHalved: canBeHalved, offerOf: offerOf, isOrderable: isOrderable,
    unitPrice: unitPrice, lineTotal: lineTotal, subtotal: subtotal, discounts: discounts, saved: saved,
    deliveryFee: deliveryFee, total: total, pickupPrice: pickupPrice, blockedReason: blockedReason,
    isSoldOut: isSoldOut, sizeOut: sizeOut, optionOut: optionOut, terms: terms,
    problem: problem, round2: round2,
  };
})();
