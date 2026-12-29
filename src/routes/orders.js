// Online orders: public creation/status plus the admin list and state
// changes. Prices are never taken from the client (see order-pricing.js).
const { Router } = require('express');
const { FEATURES, ORDERING_FILE, ORDER_CANCEL_WINDOW } = require('../config');
const { readJSON } = require('../lib/json-store');
const requireAuth = require('../middleware/require-auth');
const { priceOrder } = require('../services/order-pricing');
const { isOpenNow, madridParts } = require('../services/ordering-schedule');
const orders = require('../services/orders-store');
const guard = require('../services/order-guard');
const orderLimiter = require('../services/order-limiter');
const stripeClient = require('../services/stripe-client');
const mailer = require('../services/mailer');

const router = Router();

const bad = (status, message) => {
  const err = new Error(message);
  err.status = status;
  err.expose = true; // customer-readable by construction
  return err;
};

const CANCELLABLE_STATUSES = ['pending_payment', 'to_confirm', 'confirmed'];

function isCancellable(order) {
  return (
    CANCELLABLE_STATUSES.includes(order.status) &&
    Date.now() - Date.parse(order.createdAt) <= ORDER_CANCEL_WINDOW
  );
}

// Shared by the customer and admin cancel routes. Refunds (or expires the
// Checkout session) BEFORE any order mutation happens — network-before-mutate,
// same rule as everywhere else in this file. Throws 502 when the money cannot
// be accounted for, so the order is left untouched rather than "cancelled"
// with a charge still standing.
async function refundOrExpire(order) {
  if (order.payment.method !== 'stripe') return false;
  let intent = order.payment.status === 'paid' ? order.payment.stripePaymentIntentId : null;
  if (!intent) {
    if (!order.payment.stripeSessionId) return false;
    intent = await closeSession(order.payment.stripeSessionId);
    if (!intent) return false;
  }
  try {
    await stripeClient.refundPayment(intent);
    return true;
  } catch (e) {
    console.error('Stripe refund failed:', e.message);
    throw bad(502, 'No se pudo procesar el reembolso');
  }
}

// Makes a Checkout link unpayable. Stripe refuses to expire a session that was
// just paid (our webhook may not have arrived yet): in that case returns the
// payment to refund. Returns null when nothing was charged.
async function closeSession(sessionId) {
  try {
    await stripeClient.expireCheckoutSession(sessionId);
    return null;
  } catch {
    /* already paid, already expired, or Stripe unreachable: ask which */
  }
  let session;
  try {
    session = await stripeClient.retrieveSession(sessionId);
  } catch (e) {
    console.error('Stripe session check failed:', e.message);
  }
  if (session && session.payment_status === 'paid' && session.payment_intent) {
    return session.payment_intent;
  }
  if (session && session.status === 'expired') return null;
  throw bad(502, 'No se pudo comprobar el pago, inténtalo de nuevo');
}

function sanitizeCustomer(body, zones) {
  const c = body.customer || {};
  const name = String(c.name || '')
    .trim()
    .slice(0, 80);
  const phone = String(c.phone || '')
    .replace(/[^\d+ ]/g, '')
    .trim()
    .slice(0, 20);
  if (name.length < 2) throw bad(400, 'Nombre requerido');
  if (!guard.isPlausiblePhone(phone)) throw bad(400, 'Teléfono no válido');
  const email = String(c.email || '')
    .trim()
    .slice(0, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad(400, 'Email no válido');

  const f = body.fulfillment || {};
  const type = f.type === 'delivery' ? 'delivery' : f.type === 'pickup' ? 'pickup' : null;
  if (!type) throw bad(400, 'Tipo de pedido no válido');
  const fulfillment = { type, notes: String(f.notes || '').slice(0, 300) };
  if (type === 'delivery') {
    fulfillment.zone = String(f.zone || '');
    if (!zones.includes(fulfillment.zone)) throw bad(422, 'Zona de reparto no disponible');
    fulfillment.address = String(f.address || '')
      .trim()
      .slice(0, 200);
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
  if (kind === 'too_many') return bad(409, `Ya tienes pedidos en marcha. ${call} para añadir algo`);
  return bad(403, `No podemos aceptar este pedido por la web. ${call} y te atendemos`);
}

// Public: create an order. Persists before any Stripe call so a crash can
// never lose a paid-for order.
router.post('/', async (req, res, next) => {
  try {
    const ordering = readJSON(ORDERING_FILE, {});
    if (ordering.enabled === false) throw bad(503, 'Los pedidos online están desactivados');
    if (orderLimiter.isLimited(req.ip)) {
      throw bad(429, 'Demasiados pedidos seguidos, inténtalo más tarde');
    }
    if (!isOpenNow(ordering)) {
      throw bad(422, 'Ahora mismo estamos cerrados. Consulta el horario de pedidos');
    }

    const paymentMethod = req.body.paymentMethod === 'stripe' ? 'stripe' : 'on_receipt';
    if (paymentMethod === 'stripe' && !(FEATURES.onlinePayment && stripeClient.isConfigured())) {
      throw bad(503, 'El pago con tarjeta no está disponible ahora mismo');
    }

    const zones = (ordering.delivery && ordering.delivery.zones) || [];
    const { customer, fulfillment } = sanitizeCustomer(req.body, zones);
    const pricing = priceOrder(req.body.items, fulfillment.type);

    orderLimiter.register(req.ip);
    const review =
      paymentMethod === 'stripe'
        ? { reasons: [] } // already paid: nothing to fake
        : guard.assess(
            {
              customer,
              fulfillment,
              total: pricing.total,
              // Hidden field no person can see or fill (cart.js).
              looksAutomated: Boolean(req.body.website),
            },
            orders.listOrders()
          );
    if (review.refuse) throw refuse(review.refuse);

    const atDoor = paymentMethod === 'on_receipt';
    const payAtDoor = atDoor ? payAtDoorOf(req.body) : undefined;
    const order = orders.createOrder({
      customer,
      fulfillment,
      paymentMethod,
      payAtDoor,
      cashWith: payAtDoor === 'cash' ? cashWithOf(req.body, pricing.total) : null,
      pricing,
      reviewReasons: review.reasons,
    });

    let checkoutUrl;
    if (paymentMethod === 'stripe') {
      let session;
      try {
        session = await stripeClient.createCheckoutSession(order);
      } catch (e) {
        console.error('Stripe session failed:', e.message);
        orders.applyTransition(order.id, 'cancelled');
        throw bad(502, 'No se pudo iniciar el pago, inténtalo de nuevo');
      }
      orders.updateOrder(order.id, (o) => {
        o.payment.stripeSessionId = session.id;
      });
      checkoutUrl = session.url;
    }

    res.status(201).json({
      orderId: order.id,
      code: order.code,
      token: order.publicToken,
      total: order.total,
      ...(checkoutUrl ? { checkoutUrl } : {}),
    });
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

// Admin: the order was a prank or nobody opened the door. Cancels it without
// emailing anyone and refuses further web orders from that phone.
router.post('/:id/fake', requireAuth, (req, res, next) => {
  try {
    const existing = orders.getOrder(req.params.id);
    if (!existing) throw bad(404, 'Pedido no encontrado');
    if (existing.payment.method !== 'on_receipt') {
      throw bad(409, 'Este pedido se pagó por la web: cancélalo para devolver el dinero');
    }
    const order = orders.applyTransition(existing.id, 'cancelled', (o) => {
      o.fake = true;
    });
    guard.blockPhone(existing.customer.phone, existing.code);
    res.json(order);
  } catch (err) {
    next(err);
  }
});

// Public: order status for the confirmation page. The token gates access;
// ids alone reveal nothing. Lazily reconciles against Stripe so a missed
// webhook cannot strand a paid order (also lets local dev skip webhooks).
router.get('/:id/status', async (req, res, next) => {
  try {
    let order = orders.getOrder(req.params.id);
    if (!order || order.publicToken !== req.query.t) throw bad(404, 'Pedido no encontrado');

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
      fulfillmentType: order.fulfillment.type,
      items: order.items,
      createdAt: order.createdAt,
      cancellable: isCancellable(order),
      cancelDeadline: new Date(Date.parse(order.createdAt) + ORDER_CANCEL_WINDOW).toISOString(),
      ...(order.cancelReason ? { cancelReason: order.cancelReason } : {}),
    });
  } catch (err) {
    next(err);
  }
});

// Public: customer self-cancel within the no-questions-asked window.
router.post('/:id/cancel', async (req, res, next) => {
  try {
    const order = orders.getOrder(req.params.id);
    if (!order || order.publicToken !== req.query.t) throw bad(404, 'Pedido no encontrado');
    if (!isCancellable(order)) {
      throw bad(409, 'Ya no se puede cancelar este pedido, llámanos si necesitas ayuda');
    }

    const refunded = await refundOrExpire(order);
    const updated = orders.applyTransition(order.id, 'cancelled', (o) => {
      if (refunded) o.payment.status = 'refunded';
    });
    mailer
      .sendCancellationEmail(updated, { refunded })
      .catch((e) => console.error('Cancellation email failed:', e.message));
    res.json({ status: updated.status, paymentStatus: updated.payment.status });
  } catch (err) {
    next(err);
  }
});

// Admin: validated state change (409 on an illegal transition). Cancelling a
// paid order refunds it and emails the customer; `reason` (e.g. "sin stock")
// is optional but stored and included in that email.
router.put('/:id/status', requireAuth, async (req, res, next) => {
  try {
    const status = String(req.body.status || '');
    if (!orders.ADMIN_STATUSES.includes(status)) throw bad(400, 'Estado no válido');
    const reason = String(req.body.reason || '')
      .trim()
      .slice(0, 200);

    // Confirming by hand means "I called them": an unpaid card order can
    // only be confirmed by Stripe.
    if (status === 'confirmed') {
      const existing = orders.getOrder(req.params.id);
      if (existing && !['to_confirm', 'confirmed'].includes(existing.status)) {
        throw bad(409, 'Este pedido no está pendiente de confirmar');
      }
    }

    let refunded = false;
    let wasAlreadyCancelled = false;
    if (status === 'cancelled') {
      const existing = orders.getOrder(req.params.id);
      if (!existing) throw bad(404, 'Pedido no encontrado');
      wasAlreadyCancelled = existing.status === 'cancelled';
      if (!wasAlreadyCancelled) refunded = await refundOrExpire(existing);
    }

    const order = orders.applyTransition(req.params.id, status, (o) => {
      if (refunded) o.payment.status = 'refunded';
      if (status === 'cancelled' && reason) o.cancelReason = reason;
    });
    if (!order) throw bad(404, 'Pedido no encontrado');

    if (status === 'cancelled' && !wasAlreadyCancelled) {
      mailer
        .sendCancellationEmail(order, { refunded, reason })
        .catch((e) => console.error('Cancellation email failed:', e.message));
    }
    res.json(order);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
