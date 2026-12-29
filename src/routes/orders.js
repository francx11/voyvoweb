// Online orders: public creation/status plus the admin list and state
// changes. Prices are never taken from the client (see order-pricing.js).
const crypto = require('crypto');
const { Router } = require('express');
const { FEATURES, ORDERING_FILE, ORDER_CANCEL_WINDOW } = require('../config');
const { readJSON } = require('../lib/json-store');
const { cleanText } = require('../lib/clean-text');
const requireAuth = require('../middleware/require-auth');
const { priceOrder } = require('../services/order-pricing');
const { isOpenNow, madridParts } = require('../services/ordering-schedule');
const orders = require('../services/orders-store');
const guard = require('../services/order-guard');
const online = require('../services/online-state');
const orderLimiter = require('../services/order-limiter');
const botCheck = require('../services/bot-check');
const stripeClient = require('../services/stripe-client');
const actions = require('../services/order-actions');
const tillPresence = require('../services/till-presence');

const router = Router();

const { bad } = actions;

const holdsToken = (order, sent) =>
  crypto.timingSafeEqual(
    crypto.createHash('sha256').update(order.publicToken).digest(),
    crypto.createHash('sha256').update(String(sent)).digest()
  );

// Until the shop accepts it nobody has cooked anything: the customer can always
// back out. Orders paid online keep a short window after paying.
function isCancellable(order) {
  if (order.status === 'to_confirm') return true;
  return (
    order.payment.method === 'stripe' &&
    ['pending_payment', 'confirmed'].includes(order.status) &&
    Date.now() - Date.parse(order.createdAt) <= ORDER_CANCEL_WINDOW
  );
}

function sanitizeCustomer(body, zones) {
  const c = body.customer || {};
  const name = cleanText(c.name, 80);
  const phone = String(c.phone || '')
    .replace(/[^\d+ ]/g, '')
    .trim()
    .slice(0, 20);
  if (name.length < 2) throw bad(400, 'Nombre requerido');
  if (!guard.isPlausiblePhone(phone)) throw bad(400, 'Teléfono no válido');
  const email = cleanText(c.email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad(400, 'Email no válido');

  const f = body.fulfillment || {};
  const type = f.type === 'delivery' ? 'delivery' : f.type === 'pickup' ? 'pickup' : null;
  if (!type) throw bad(400, 'Tipo de pedido no válido');
  const fulfillment = { type, notes: cleanText(f.notes, 300) };
  if (type === 'delivery') {
    fulfillment.zone = String(f.zone || '');
    if (!zones.includes(fulfillment.zone)) throw bad(422, 'Zona de reparto no disponible');
    fulfillment.address = cleanText(f.address, 200);
    if (fulfillment.address.length < 5) throw bad(400, 'Dirección requerida');
    fulfillment.needsCardTerminal = payAtDoorOf(body) === 'card';
  }
  return { customer: { name, phone, email }, fulfillment };
}

function payAtDoorOf(body) {
  if (body.payAtDoor === 'card' || body.payAtDoor === 'cash') return body.payAtDoor;
  return body.fulfillment && body.fulfillment.needsCardTerminal ? 'card' : 'cash';
}

// Note the customer will pay with, so the courier carries change. Anything
// that does not cover the total is ignored: it only means "exact amount".
const BANKNOTES = [10, 20, 50, 100];
function cashWithOf(body, total) {
  const note = Number(body.cashWith);
  return BANKNOTES.includes(note) && note > total ? note : null;
}

// The refusal points to the phone so a mistaken block always has a way out.
function refuse(kind) {
  const phone = (readJSON('config.json', {}).site || {}).phone;
  const call = phone ? `Llámanos al ${phone}` : 'Llámanos por teléfono';
  if (kind === 'paused') {
    return bad(503, `Hemos parado un rato los pedidos por la web. ${call} y te atendemos`);
  }
  if (kind === 'no_till') {
    return bad(503, `Ahora mismo no podemos recibir pedidos por la web. ${call} y te atendemos`);
  }
  if (kind === 'flood') {
    return bad(503, `Tenemos demasiados pedidos esperando en la web. ${call} y te atendemos`);
  }
  if (kind === 'too_many') return bad(409, `Ya tienes pedidos en marcha. ${call} para añadir algo`);
  return bad(403, `No podemos aceptar este pedido por la web. ${call} y te atendemos`);
}

// ── Same request, same order ───────────────────────────────────────────────
// The page makes up a key for each order and repeats it if it has to send it
// again (double tap, lost connection). The same key never creates a second one.
const REQUEST_KEY = /^[\w-]{20,80}$/;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function requestOf(req) {
  const key = String(req.headers['idempotency-key'] || '');
  if (!REQUEST_KEY.test(key)) throw bad(400, 'Falta la clave del pedido. Recarga la página');
  const body = { ...req.body };
  delete body.proof;
  return { key: sha256(key), body: sha256(JSON.stringify(body)) };
}

const created = (order) => ({
  orderId: order.id,
  code: order.code,
  token: order.publicToken,
  total: order.total,
  ...(order.payment.checkoutUrl ? { checkoutUrl: order.payment.checkoutUrl } : {}),
});

// Without this work done no order is taken (services/bot-check.js).
router.get('/challenge', (_req, res) => {
  res.set('Cache-Control', 'no-store').json(botCheck.issue());
});

// Public: create an order. Persists before any Stripe call so a crash can
// never lose a paid-for order.
router.post('/', async (req, res, next) => {
  try {
    const request = requestOf(req);
    // Before any other check: the order exists, whatever has changed since.
    const earlier = orders.findByRequestKey(request.key);
    if (earlier) {
      if (earlier.request.body !== request.body) {
        throw bad(422, 'Ese pedido ya se envió con otros datos. Recarga la página');
      }
      if (earlier.status === 'pending_payment' && !earlier.payment.checkoutUrl) {
        throw bad(409, 'Tu pedido se está enviando. Espera unos segundos');
      }
      return res.status(200).json(created(earlier));
    }
    const ordering = readJSON(ORDERING_FILE, {});
    if (ordering.enabled === false) throw bad(503, 'Los pedidos online están desactivados');
    if (orderLimiter.isLimited(req.ip)) {
      throw bad(429, 'Demasiados pedidos seguidos, inténtalo más tarde');
    }
    if (!isOpenNow(ordering)) {
      throw bad(422, 'Ahora mismo estamos cerrados. Consulta el horario de pedidos');
    }

    if (online.pause()) throw refuse('paused');
    if (tillPresence.isMissing()) throw refuse('no_till');

    const paymentMethod = req.body.paymentMethod === 'stripe' ? 'stripe' : 'on_receipt';
    if (paymentMethod === 'stripe' && !(FEATURES.onlinePayment && stripeClient.isConfigured())) {
      throw bad(503, 'El pago con tarjeta no está disponible ahora mismo');
    }

    const zones = (ordering.delivery && ordering.delivery.zones) || [];
    const { customer, fulfillment } = sanitizeCustomer(req.body, zones);
    const pricing = priceOrder(req.body.items, fulfillment.type, fulfillment.zone);
    // Nobody is charged a total they have not seen: prices may have changed while
    // the page was open.
    const shown = req.body.total;
    if (typeof shown === 'number' && Math.abs(shown - pricing.total) > 0.005) {
      throw bad(422, 'Los precios han cambiado. Recarga la página para ver el total de ahora');
    }

    orderLimiter.register(req.ip);
    if (!botCheck.isSolved(req.body.proof)) {
      throw bad(428, 'No hemos podido comprobar tu pedido. Inténtalo de nuevo');
    }
    const review =
      paymentMethod === 'stripe'
        ? { reasons: [] } // already paid: nothing to fake
        : guard.assess(
            {
              customer,
              fulfillment,
              items: pricing.items,
              total: pricing.total,
              // Hidden field no person can see or fill (checkout.js).
              looksAutomated: Boolean(req.body.website),
            },
            orders.listOrders(),
            orders.history()
          );
    if (review.refuse) throw refuse(review.refuse);

    const atDoor = paymentMethod === 'on_receipt';
    const payAtDoor = atDoor ? payAtDoorOf(req.body) : undefined;
    botCheck.spend(req.body.proof);
    const order = orders.createOrder({
      request,
      customer,
      fulfillment,
      paymentMethod,
      payAtDoor,
      cashWith: payAtDoor === 'cash' ? cashWithOf(req.body, pricing.total) : null,
      pricing,
      reviewReasons: review.reasons,
    });

    if (paymentMethod === 'stripe') {
      let session;
      try {
        session = await stripeClient.createCheckoutSession(order);
      } catch (e) {
        console.error('Stripe session failed:', e.message);
        orders.applyTransition(order.id, 'cancelled');
        throw bad(502, 'No se pudo iniciar el pago, inténtalo de nuevo');
      }
      order.payment.checkoutUrl = session.url;
      orders.updateOrder(order.id, (o) => {
        o.payment.stripeSessionId = session.id;
        o.payment.checkoutUrl = session.url;
      });
    }

    res.status(201).json(created(order));
  } catch (err) {
    next(err);
  }
});

// Admin list — registered before '/:id/status' params can shadow it.
router.get('/', requireAuth, (req, res) => {
  const date =
    typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : madridParts(new Date()).isoDate;
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  res.json({ orders: orders.listOrders({ status, date }), date });
});

// Admin: phones reported as fake. The number itself is not stored.
router.get('/blocked', requireAuth, (req, res) => {
  res.json({ phones: guard.listBlocked() });
});

router.delete('/blocked/:key', requireAuth, (req, res, next) => {
  if (!guard.unblockPhone(req.params.key)) return next(bad(404, 'Teléfono no encontrado'));
  res.json({ ok: true });
});

// Admin: the order was a prank or nobody opened the door.
router.post('/:id/fake', requireAuth, (req, res, next) => {
  try {
    res.json(actions.reportFake(req.params.id));
  } catch (err) {
    next(err);
  }
});

// Admin: tell the customer it will take longer.
router.post('/:id/delay', requireAuth, (req, res, next) => {
  try {
    res.json(actions.delay(req.params.id, (req.body || {}).minutes, (req.body || {}).from));
  } catch (err) {
    next(err);
  }
});

// Public: order status for the confirmation page. The token gates access;
// ids alone reveal nothing. Lazily reconciles against Stripe so a missed
// webhook cannot strand a paid order (also lets local dev skip webhooks).
router.get('/:id/status', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    let order = orders.getOrder(req.params.id);
    if (!order || !holdsToken(order, req.query.t)) throw bad(404, 'Pedido no encontrado');

    if (
      order.status === 'pending_payment' &&
      order.payment.stripeSessionId &&
      stripeClient.isConfigured()
    ) {
      try {
        const session = await stripeClient.retrieveSession(order.payment.stripeSessionId);
        if (session.payment_status === 'paid') {
          order = orders.applyTransition(order.id, 'confirmed', (o) => {
            o.payment.status = 'paid';
            o.payment.paidAt = new Date().toISOString();
            if (session.payment_intent) o.payment.stripePaymentIntentId = session.payment_intent;
          });
        }
      } catch {
        /* Stripe unreachable: report the stored state */
      }
    }

    res.json({
      code: order.code,
      status: order.status,
      paymentMethod: order.payment.method,
      paymentStatus: order.payment.status,
      payAtDoor: order.payment.payAtDoor,
      cashWith: order.payment.cashWith,
      total: order.total,
      discounts: order.discounts || [],
      deliveryFee: order.deliveryFee,
      fulfillmentType: order.fulfillment.type,
      items: order.items,
      createdAt: order.createdAt,
      cancellable: isCancellable(order),
      ...(order.status === 'to_confirm'
        ? { willCall: Boolean((order.reviewReasons || []).length) }
        : { cancelDeadline: new Date(Date.parse(order.createdAt) + ORDER_CANCEL_WINDOW) }),
      ...(order.readyAt ? { readyAt: order.readyAt, delayed: Boolean(order.delayed) } : {}),
      ...(order.cancelReason ? { cancelReason: order.cancelReason } : {}),
    });
  } catch (err) {
    next(err);
  }
});

// Public: customer self-cancel (see isCancellable).
router.post('/:id/cancel', async (req, res, next) => {
  try {
    const order = orders.getOrder(req.params.id);
    if (!order || !holdsToken(order, req.query.t)) throw bad(404, 'Pedido no encontrado');
    // Sent twice: it is cancelled, which is what the customer wants to know.
    if (order.status === 'cancelled') {
      return res.json({ status: order.status, paymentStatus: order.payment.status });
    }
    if (!isCancellable(order)) {
      throw bad(409, 'Ya no se puede cancelar este pedido, llámanos si necesitas ayuda');
    }
    const updated = await actions.cancel(order.id);
    res.json({ status: updated.status, paymentStatus: updated.payment.status });
  } catch (err) {
    next(err);
  }
});

// Admin: validated state change (409 on an illegal transition). Confirming
// means accepting it, with the `minutes` the customer will wait. Cancelling a
// paid order refunds it and emails the customer; `reason` (e.g. "sin stock")
// is optional but stored and shown to them.
router.put('/:id/status', requireAuth, async (req, res, next) => {
  try {
    const { status, reason, minutes } = req.body;
    if (!orders.ADMIN_STATUSES.includes(status)) throw bad(400, 'Estado no válido');
    let order;
    if (status === 'confirmed') order = actions.accept(req.params.id, minutes);
    else if (status === 'cancelled') order = await actions.cancel(req.params.id, reason);
    else order = orders.applyTransition(req.params.id, status);
    if (!order) throw bad(404, 'Pedido no encontrado');
    res.json(order);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
