/* Voy Volando — order confirmation page (pedido.html). Standalone: this
   page doesn't load main.js, so esc()/formatPrice() are duplicated here
   rather than shared through window.VV. */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function formatPrice(n) { return Number(n).toFixed(2).replace('.', ',') + ' €'; }

  var CART_KEY = 'vv_cart';
  var API = (window.VV_ORDERS_API || '') + '/api/orders/'; // as in cart.js
  var POLL_MS = 5000;

  // `d` is a delivery order, `p` one to pick up.
  var STATUS_LABELS = {
    pending_payment: { d: 'Esperando el pago', p: 'Esperando el pago' },
    to_confirm: { d: 'Lo estamos mirando', p: 'Lo estamos mirando' },
    confirmed: { d: '¡Aceptado! En cocina', p: '¡Aceptado! En cocina' },
    preparing: { d: 'En el horno', p: 'En el horno' },
    ready: { d: 'Listo para salir', p: 'Listo, ven a por él' },
    out_for_delivery: { d: 'Va volando a tu casa', p: 'Listo, ven a por él' },
    delivered: { d: '¡Que aproveche!', p: '¡Que aproveche!' },
    expired: { d: 'No hemos podido aceptarlo', p: 'No hemos podido aceptarlo' },
    cancelled: { d: 'Pedido cancelado', p: 'Pedido cancelado' },
  };
  var STEPS = {
    d: ['Pedido recibido', 'En cocina', 'De camino', 'Entregado'],
    p: ['Pedido recibido', 'En cocina', 'Listo', 'Recogido'],
  };
  var STEP_OF = { pending_payment: 0, to_confirm: 0, confirmed: 1, preparing: 1, ready: 2, out_for_delivery: 2, delivered: 3 };
  // Phone and address as the footer shows them, not written down here again.
  function onPage(selector) {
    var el = document.querySelector(selector);
    return el ? el.textContent.trim() : '';
  }
  var phone = onPage('.js-phone');
  var PHONE_LINK = '<a href="tel:' + phone.replace(/\D/g, '') + '">' + esc(phone) + '</a>';
  // Statuses reached once payment/confirmation has gone through: the
  // customer's cart is spent and should be emptied (mirrors what checkout.js
  // already does immediately for pay-on-receipt orders).
  var POST_PAYMENT_STATUSES = ['to_confirm', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered'];
  // Nothing left to wait for: the page stops asking the server.
  var FINAL_STATUSES = ['delivered', 'expired', 'cancelled'];
  var ACTIVE_POLL_MS = 15000;

  // [what the customer has to know, the detail]
  function paymentLabel(order) {
    if (order.paymentMethod !== 'stripe') {
      var place = order.fulfillmentType === 'delivery' ? 'En la puerta' : 'En el local';
      return ['Pagas ' + formatPrice(order.total) + (order.payAtDoor === 'card' ? ' con tarjeta' : ' en efectivo'),
        order.cashWith ? 'Llevamos cambio de ' + order.cashWith + ' €' : place];
    }
    if (order.paymentStatus === 'paid') return ['Pagado con tarjeta', formatPrice(order.total)];
    if (order.paymentStatus === 'refunded') return ['Pago devuelto a tu tarjeta', formatPrice(order.total)];
    return ['Pago con tarjeta sin completar', formatPrice(order.total)];
  }

  function factHtml(title, detail) {
    return '<p><strong>' + esc(title) + '</strong><small>' + esc(detail) + '</small></p>';
  }
  function itemsHtml(order) {
    var row = function (label, amount, cls) {
      return '<div' + (cls ? ' class="' + cls + '"' : '') + '><dt>' + esc(label) + '</dt><dd>' + amount + '</dd></div>';
    };
    var n = order.items.reduce(function (sum, i) { return sum + i.qty; }, 0);
    return '<details' + (itemsOpen ? ' open' : '') + ' id="order-items"><summary>' + n + (n === 1 ? ' producto' : ' productos') + '</summary>' +
      '<ul class="order-items">' + order.items.map(itemLineHtml).join('') + '</ul><dl class="order-sums">' +
      (order.discounts || []).map(function (d) { return row('Oferta: ' + d.label, '−' + formatPrice(d.amount), 'order-sums-off'); }).join('') +
      (order.deliveryFee ? row('Envío', formatPrice(order.deliveryFee)) : '') +
      row('Total', formatPrice(order.total), 'order-sums-total') + '</dl></details>';
  }

  function cancelSectionHtml(order) {
    if (!order.cancellable) return '';
    return '<div id="order-cancel-box">' +
      '<button type="button" class="btn btn-outline" id="order-cancel-btn">Cancelar pedido</button>' +
      '<p>Puedes cancelarlo sin coste hasta que lo aceptemos.</p>' +
      '<p class="order-error" id="order-cancel-error" role="alert" hidden></p>' +
    '</div>';
  }

  function wireCancel(id, token) {
    var btn = document.getElementById('order-cancel-btn');
    if (!btn) return;
    var errEl = document.getElementById('order-cancel-error');

    btn.addEventListener('click', function () {
      if (!window.confirm('¿Seguro que quieres cancelar este pedido?')) return;
      btn.disabled = true;
      errEl.hidden = true;
      fetch(API + encodeURIComponent(id) + '/cancel?t=' + encodeURIComponent(token), {
        method: 'POST',
      })
        .then(function (r) { return r.json().then(function (j) { return { status: r.status, json: j }; }); })
        .then(function (res) {
          if (res.status >= 400) {
            errEl.textContent = (res.json && res.json.error) || 'No se pudo cancelar el pedido';
            errEl.hidden = false;
            btn.disabled = false;
            return;
          }
          poll(id, token);
        })
        .catch(function () {
          errEl.textContent = 'No se pudo cancelar el pedido, inténtalo de nuevo';
          errEl.hidden = false;
          btn.disabled = false;
        });
    });
  }

  function itemLineHtml(item) {
    var mods = (item.modifiers || []).map(function (m) {
      return esc(m.label) + (m.price ? ' (+' + formatPrice(m.price) + ')' : '');
    });
    return '<li class="order-item">' +
      '<div class="order-item-main">' +
        '<span class="order-item-name">' + item.qty + ' × ' + esc(item.name) + '</span>' +
        '<span class="order-item-price">' + formatPrice(item.lineTotal) + '</span>' +
      '</div>' +
      (item.sizeLabel ? '<p class="order-item-mods">' + esc(item.sizeLabel) + '</p>' : '') +
      (mods.length ? '<p class="order-item-mods">+ ' + mods.join(', ') + '</p>' : '') +
      (item.half ? '<p class="order-item-mods">La otra mitad, ' + esc(item.half.name) + '</p>' : '') +
      (item.notes ? '<p class="order-item-mods">«' + esc(item.notes) + '»</p>' : '') +
    '</li>';
  }

  function hour(iso) {
    return new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  }

  // The one thing the customer comes to look at: when. Before the shop accepts
  // it there is no time to promise, only what happens next.
  function timeHtml(order) {
    if (!order.readyAt || ['confirmed', 'preparing', 'ready', 'out_for_delivery'].indexOf(order.status) === -1) return '';
    return '<p class="order-time">' + (order.fulfillmentType === 'delivery' ? 'Llega sobre las' : 'Listo sobre las') +
      '<strong>' + hour(order.readyAt) + '</strong>' +
      (order.delayed ? 'Vamos con algo de retraso, perdona la espera.' : '') + '</p>';
  }

  function helpHtml(order) {
    var text = '';
    if (order.status === 'to_confirm') {
      text = order.willCall
        ? 'Te llamamos enseguida para confirmarlo: ten el teléfono a mano. Si tienes prisa, ' + PHONE_LINK + '.'
        : 'En un momento te decimos a qué hora lo tienes. No cierres esta página.';
    } else if (order.status === 'expired') {
      text = 'No hemos preparado nada y no tienes que pagar. Si aún lo quieres, llámanos al ' + PHONE_LINK + '.';
    } else if (order.status === 'cancelled') {
      text = (order.cancelReason ? esc(order.cancelReason) + '. ' : '') + 'No tienes que pagar nada. ¿Dudas? ' + PHONE_LINK + '.';
    } else if (order.status !== 'delivered') {
      text = '¿Algún cambio? Llámanos al ' + PHONE_LINK + '.';
    }
    return text ? '<p class="order-help">' + text + '</p>' : '';
  }

  function stepsHtml(order, kind) {
    var at = STEP_OF[order.status];
    if (at === undefined) return '';
    return '<ol class="order-steps">' + STEPS[kind].map(function (label, i) {
      return '<li' + (i <= at ? ' class="is-done"' : '') + (i === at ? ' aria-current="step"' : '') + '>' + label + '</li>';
    }).join('') + '</ol>';
  }

  var itemsOpen = false;
  var lastHtml = '';
  function renderOrder(order, id, token) {
    var kind = order.fulfillmentType === 'delivery' ? 'd' : 'p';
    var label = (STATUS_LABELS[order.status] || {})[kind] || order.status;
    var pay = paymentLabel(order);
    var box = document.getElementById('order-box');
    itemsOpen = !!box.querySelector('#order-items[open]');
    var html =
      '<div class="order-ticket">' +
        '<div class="order-poster section-navy" role="status">' +
          '<p class="order-code">Pedido ' + esc(order.code) + '</p>' + timeHtml(order) +
          '<h1 class="order-status-line" id="order-title">' + esc(label) + '</h1>' + helpHtml(order) +
        '</div>' +
        '<div class="airmail-rule" aria-hidden="true"></div>' +
        stepsHtml(order, kind) +
        '<div class="order-facts">' +
          factHtml(kind === 'd' ? 'A domicilio' : 'Para recoger', kind === 'd' ? 'En la dirección que nos has dado' : onPage('.js-address')) +
          factHtml(pay[0], pay[1]) + itemsHtml(order) +
        '</div>' +
        '<div class="order-end">' +
          '<a class="btn btn-outline" href="tel:' + phone.replace(/\D/g, '') + '">Llamar · ' + esc(phone) + '</a>' +
          cancelSectionHtml(order) +
        '</div>' +
      '</div>';
    // Same answer as last time: leave the page alone (focus, screen readers).
    if (html === lastHtml) return;
    lastHtml = html;
    box.innerHTML = html;
    document.title = label + ' — Voy Volando';

    if (POST_PAYMENT_STATUSES.indexOf(order.status) !== -1) {
      try { localStorage.removeItem(CART_KEY); } catch (e) { /* storage blocked */ }
    }
    wireCancel(id, token);
  }

  function renderNotFound() {
    document.getElementById('order-box').innerHTML =
      '<p class="menu-empty">Pedido no encontrado. Comprueba el enlace o llámanos si necesitas ayuda.</p>';
  }

  function renderError() {
    document.getElementById('order-box').innerHTML =
      '<p class="menu-empty">No se pudo cargar tu pedido ahora mismo. Recarga la página en unos segundos.</p>';
  }

  function params() {
    var p = new URLSearchParams(window.location.search);
    return { id: p.get('id'), token: p.get('t') };
  }

  var pollTimer = null;
  function poll(id, token) {
    fetch(API + encodeURIComponent(id) + '/status?t=' + encodeURIComponent(token))
      .then(function (r) {
        if (r.status === 404) { renderNotFound(); return null; }
        if (!r.ok) { renderError(); return null; }
        return r.json();
      })
      .then(function (order) {
        if (!order) return;
        renderOrder(order, id, token);
        clearTimeout(pollTimer);
        if (FINAL_STATUSES.indexOf(order.status) !== -1) return;
        pollTimer = setTimeout(function () { poll(id, token); },
          ['pending_payment', 'to_confirm'].indexOf(order.status) !== -1 ? POLL_MS : ACTIVE_POLL_MS);
      })
      .catch(function () {
        // A hiccup while following an order must not wipe it off the screen.
        if (!lastHtml) renderError();
        clearTimeout(pollTimer);
        pollTimer = setTimeout(function () { poll(id, token); }, ACTIVE_POLL_MS);
      });
  }

  var ids = params();
  if (!ids.id || !ids.token) renderNotFound();
  else poll(ids.id, ids.token);
})();
