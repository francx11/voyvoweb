/* Voy Volando — last step of an order: where, who and how they pay, and sending
   it. The server validates and prices everything again. */
(function () {
  'use strict';

  var VV = window.VV;
  var cart = VV.cart;
  var esc = VV.esc;
  var euros = VV.formatPrice;
  var $ = function (id) { return document.getElementById(id); };
  var submitting = false;
  var drawn = false;

  function field(id, label, control) {
    return '<div class="od-field"><label for="' + id + '">' + label + '</label>' + control + '<p class="od-err" id="' + id + '-error" hidden></p></div>';
  }
  function choice(name, value, title, hint, on, icon) {
    return '<label class="od-choice"><input type="radio" name="' + name + '" value="' + value + '"' + (on ? ' checked' : '') + '>' + (icon || '') +
      '<b>' + title + '</b>' + (hint === null ? '' : '<small data-hint="' + value + '">' + hint + '</small>') + '</label>';
  }
  var CASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/></svg>';
  var CARD = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M9 6.5h6v4H9zM9.5 14.5h5M9.5 17.5h5"/></svg>';

  // Drawn once: going back to the menu must not wipe what was typed.
  function draw() {
    prepareProof(); // done in the background while the form is filled in
    if (drawn) { refresh(); return; }
    drawn = true;
    var cfg = cart.config();
    var zones = (cfg.delivery && cfg.delivery.zones) || [];
    $('od-checkout').innerHTML = '<form class="od-form" id="od-order" novalidate>' +
      '<header class="od-title"><button type="button" class="od-ic" data-act="back" aria-label="Volver"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button><h2 id="od-checkout-title">Entrega y pago</h2></header>' +
      '<div class="od-body">' +
      '<section class="od-sec" id="od-where"><h3 class="od-h">¿Dónde te lo llevamos?</h3>' +
        field('od-zone', 'Pueblo', '<select id="od-zone"><option value="">Elige tu pueblo</option>' + zones.map(function (z) {
          return '<option value="' + esc(z) + '">' + esc(z) + '</option>';
        }).join('') + '</select>') +
        field('od-address', 'Calle y número', '<div class="od-address"><input type="text" id="od-address" autocomplete="street-address" maxlength="150"><ul id="od-address-list" hidden></ul></div>') +
        field('od-door', 'Piso y puerta (opcional)', '<input type="text" id="od-door" autocomplete="off" maxlength="40" placeholder="Ej.: 2.º B">') +
      '</section>' +
      '<section class="od-sec"><h3 class="od-h" id="od-who"></h3><p class="od-desc" id="od-shop"></p>' +
        field('od-customer', 'Nombre', '<input type="text" id="od-customer" autocomplete="name" autocapitalize="words" maxlength="80">') +
        field('od-phone', 'Teléfono', '<input type="tel" id="od-phone" autocomplete="tel" inputmode="tel" maxlength="20" aria-describedby="od-phone-note"><p class="od-desc" id="od-phone-note">Si es tu primer pedido, te llamaremos para confirmarlo.</p>') +
        '<details class="od-note"><summary>Añadir una nota</summary><label class="visually-hidden" for="od-notes">Nota para la entrega</label><textarea id="od-notes" maxlength="300" rows="2" placeholder="Ej.: el telefonillo no funciona"></textarea></details>' +
      '</section>' +
      '<section class="od-sec"><fieldset><legend class="od-h" id="od-pay-title"></legend><div class="od-choices">' +
        choice('payment', 'cash', 'Efectivo', '', true, CASH) + choice('payment', 'card', 'Tarjeta', '', false, CARD) +
        (cfg.stripeEnabled ? choice('payment', 'stripe', 'Pagar ahora', 'Con tarjeta, en la web', false, CARD) : '') + '</div></fieldset>' +
        '<fieldset id="od-cash"><legend class="od-label">¿Con cuánto pagas?</legend><div class="od-choices od-choices--small" id="od-notes-list"></div></fieldset></section>' +
      // First layer of the privacy information (art. 13 RGPD, art. 11 LOPDGDD).
      // No tick box: the order itself is the legal basis and there is no advertising.
      '<section class="od-legal" aria-label="Protección de datos">' +
        '<p><strong>Tus datos.</strong> Los trata VORTEX MASA Y FUEGO, S.L. para preparar, entregar y cobrar tu pedido y para evitar pedidos falsos. ' +
        'No los usamos para publicidad. Puedes pedir verlos, corregirlos o borrarlos: <a href="/privacidad/#pedidos" target="_blank" rel="noopener">más información</a>.</p>' +
        '<p>¿Alergias? No las escribas aquí: llámanos al <a href="tel:' + VV.phone.replace(/\D/g, '') + '">' + esc(VV.phone) + '</a> antes de pedir.</p></section>' +
      // Trap for form-filling programs: out of sight and out of the tab order.
      '<div class="od-trap" aria-hidden="true"><label for="od-website">No rellenar</label><input type="text" id="od-website" name="vv_website" tabindex="-1" autocomplete="off"></div>' +
      '</div><div class="od-foot"><div id="od-order-sums"></div><p class="od-why" id="od-order-why" role="status" hidden></p><p class="od-err" id="od-order-error" role="alert" hidden></p>' +
      '<button type="submit" class="od-cta od-cta--legal" id="od-send"><span id="od-send-label">Pedir con obligación de pago</span><b id="od-send-total"></b></button>' +
      '<p class="od-small"><span id="od-when"></span> Al pedir aceptas las <a href="/aviso-legal/#pedidos" target="_blank" rel="noopener">condiciones</a>.</p></div></form>';
    $('od-order').addEventListener('submit', onSubmit);
    $('od-order').addEventListener('input', function (e) { setError(e.target.id, ''); });
    $('od-order').addEventListener('change', function (e) {
      if (e.target.name === 'payment') refresh();
      if (e.target.id === 'od-zone') cart.setZone(e.target.value);
    });
    wireAddressAutocomplete();
    refresh();
  }

  function picked(name) {
    var el = $('od-order').querySelector('[name="' + name + '"]:checked');
    return el ? el.value : '';
  }
  // Only banknotes that cover the total, so the courier leaves with change.
  function drawBanknotes(total) {
    $('od-cash').hidden = picked('payment') !== 'cash' || cart.mode() !== 'delivery';
    var current = picked('cash');
    var notes = [10, 20, 50, 100].filter(function (n) { return n > total; }).slice(0, 3).map(String);
    if (notes.indexOf(current) === -1) current = '';
    $('od-notes-list').innerHTML = [''].concat(notes).map(function (n) {
      return choice('cash', n, n ? 'Con ' + n + ' €' : 'Justo', null, n === current);
    }).join('');
  }
  function refresh() {
    if (!drawn) return;
    var delivery = cart.mode() === 'delivery';
    var wait = cart.config().wait;
    $('od-where').hidden = !delivery;
    $('od-checkout-title').textContent = delivery ? 'Entrega y pago' : 'Recogida y pago';
    $('od-who').textContent = delivery ? '¿Quién lo recibe?' : '¿Quién lo recoge?';
    $('od-shop').textContent = delivery ? '' : 'Lo recoges en ' + VV.address + '.';
    $('od-pay-title').textContent = delivery ? '¿Cómo pagas en la puerta?' : '¿Cómo pagas al recogerlo?';
    $('od-order').querySelector('[data-hint="cash"]').textContent = delivery ? 'Llevamos cambio' : 'En el local';
    $('od-order').querySelector('[data-hint="card"]').textContent = delivery ? 'Llevamos datáfono' : 'En el local';
    $('od-when').textContent = (wait ? (delivery ? 'Llega' : 'Listo') + ' en unos ' + wait.min + '-' + wait.max + ' min. ' : '') +
      (picked('payment') === 'stripe' ? '' : 'No pagas ahora.');
    drawBanknotes(cart.total());
    $('od-order-sums').innerHTML = VV.sumsHtml();
    $('od-send-total').textContent = euros(cart.total());
    var why = cart.problem();
    $('od-order-why').textContent = why;
    $('od-order-why').hidden = !why;
    $('od-send').disabled = !!why || submitting;
  }

  function setError(id, message) {
    var el = id && $(id + '-error');
    if (!el) return;
    el.innerHTML = message ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/></svg><span>' + message + '</span>' : '';
    el.hidden = !message;
    var input = $(id);
    var note = $(id + '-note') ? id + '-note' : '';
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    var described = [message ? id + '-error' : '', note].filter(Boolean).join(' ');
    if (described) input.setAttribute('aria-describedby', described);
    else input.removeAttribute('aria-describedby');
  }
  // Says what is missing next to each field and goes to the first one.
  function validate() {
    var value = function (id) { return $(id).value.trim(); };
    var delivery = cart.mode() === 'delivery';
    var digits = value('od-phone').replace(/\D/g, '').length;
    var errors = {
      'od-zone': delivery && !value('od-zone') ? 'Elige tu pueblo' : '',
      'od-address': delivery && value('od-address').length < 5 ? 'Escribe la calle y el número' : '',
      'od-customer': value('od-customer').length < 2 ? 'Escribe tu nombre' : '',
      'od-phone': digits < 9 ? (digits ? 'Faltan cifras: tiene que tener 9' : 'Escribe tu teléfono') : '',
    };
    var first = null;
    Object.keys(errors).forEach(function (id) {
      setError(id, errors[id]);
      if (errors[id] && !first) first = id;
    });
    if (first) $(first).focus();
    return !first;
  }

  /* ── Address autocomplete (server-proxied Google Places; degrades to a
     plain text field when unconfigured or offline) ─────────────────── */
  var addressDebounceTimer = null;
  var addressAbortController = null;

  function wireAddressAutocomplete() {
    var input = $('od-address');
    var list = $('od-address-list');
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
    var list = $('od-address-list');
    if (list) { list.hidden = true; list.innerHTML = ''; }
  }

  function fetchAddressSuggestions(q) {
    if (addressAbortController) addressAbortController.abort();
    addressAbortController = ('AbortController' in window) ? new AbortController() : null;
    fetch(VV.ordersApi + 'places/autocomplete?input=' + encodeURIComponent(q), {
      signal: addressAbortController ? addressAbortController.signal : undefined,
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var list = $('od-address-list');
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
    proofPromise = fetch(VV.ordersApi + 'orders/challenge')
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
        return fetch(VV.ordersApi + 'orders', {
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

  function orderBody() {
    var delivery = cart.mode() === 'delivery';
    var payment = picked('payment');
    var fulfillment = { type: cart.mode(), notes: $('od-notes').value.trim() };
    if (delivery) {
      fulfillment.zone = $('od-zone').value;
      fulfillment.address = [$('od-address').value.trim(), $('od-door').value.trim()].filter(Boolean).join(', ');
    }
    var body = {
      customer: { name: $('od-customer').value.trim(), phone: $('od-phone').value.trim() },
      fulfillment: fulfillment,
      paymentMethod: payment === 'stripe' ? 'stripe' : 'on_receipt',
      items: cart.lines().map(function (line) {
        var out = { itemId: line.itemId, modifierIds: line.modifierIds || [], qty: line.qty, notes: line.notes || '' };
        if (line.sizeId) out.sizeId = line.sizeId;
        if (line.halfItemId) out.halfItemId = line.halfItemId;
        return out;
      }),
      website: $('od-website').value,
      total: cart.total(), // the server refuses to charge a different one
    };
    if (payment !== 'stripe') body.payAtDoor = payment;
    if (payment === 'cash' && delivery) body.cashWith = Number(picked('cash')) || null;
    return body;
  }

  function onSubmit(e) {
    e.preventDefault();
    if (submitting || cart.problem() || !validate()) return;
    var error = $('od-order-error');
    var label = $('od-send-label').textContent;
    var stop = function (message) {
      submitting = false;
      $('od-send-label').textContent = label;
      error.textContent = message;
      error.hidden = false;
      refresh();
    };
    error.hidden = true;
    submitting = true;
    $('od-send').disabled = true;
    $('od-send-label').textContent = 'Enviando…';
    sendOrder(orderBody()).then(function (res) {
      if (!res.ok) VV.reload(); // paused, sold out…: show it now
      if (!res.ok) { stop((res.json && res.json.error) || 'No se pudo enviar el pedido.'); return; }
      if (res.json.checkoutUrl) { window.location.href = res.json.checkoutUrl; return; }
      forgetRequestKey();
      cart.clear();
      // In place of this page: «back» must not return to an order already sent.
      window.location.replace('/pedido.html?id=' + encodeURIComponent(res.json.orderId) + '&t=' + encodeURIComponent(res.json.token));
    }).catch(function () {
      stop('No sabemos si tu pedido ha llegado. Comprueba tu conexión y pulsa otra vez: no se hará dos veces.');
    });
  }

  VV.checkout = { draw: draw, refresh: refresh };
})();
