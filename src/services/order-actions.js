// What the shop can do with an online order: accept it with a time, ask for
// more time, reject it or report it as fake. Shared by the admin panel
// (routes/orders.js) and the till (routes/tpv.js).
const { ORDER_WAIT } = require('../config');
const orders = require('./orders-store');
const guard = require('./order-guard');
const stripeClient = require('./stripe-client');
const mailer = require('./mailer');

const bad = (status, message) => {
  const err = new Error(message);
  err.status = status;
  err.expose = true; // readable by construction
  return err;
};

const MINUTES = { min: 5, max: 180 };
const minutesOf = (raw, fallback) => {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Math.round(Number(raw));
  if (!(n >= MINUTES.min && n <= MINUTES.max)) throw bad(400, 'Minutos no válidos');
  return n;
};
const inMinutes = (n, from = Date.now()) => new Date(from + n * 60 * 1000).toISOString();

function find(id) {
  const order = orders.getOrder(id);
  if (!order) throw bad(404, 'Pedido no encontrado');
  return order;
}

// The kitchen starts here. `minutes` is what the customer is told to wait.
function accept(id, rawMinutes) {
  const minutes = minutesOf(rawMinutes, ORDER_WAIT.max);
  const order = find(id);
  // Asked again because the first answer got lost: same order, same time.
  if (order.status === 'confirmed' && order.acceptedAt) return order;
  // An unpaid card order can only be confirmed by Stripe.
  if (order.status !== 'to_confirm') throw bad(409, 'Este pedido ya no está esperando');
  return orders.applyTransition(id, 'confirmed', (o) => {
    o.acceptedAt = new Date().toISOString();
    o.readyAt = inMinutes(minutes);
  });
}

// Adds minutes to the promised time (or to now, if it has already passed).
// `from` is the promised time the caller was looking at: if it has changed since,
// the minutes were already added (a repeated request) and are not added again.
function delay(id, rawMinutes, from) {
  const minutes = minutesOf(rawMinutes, 10);
  const order = find(id);
  if (!['confirmed', 'preparing', 'ready', 'out_for_delivery'].includes(order.status)) {
    throw bad(409, 'Este pedido ya no está en marcha');
  }
  if (from !== undefined && (from || null) !== (order.readyAt || null)) return order;
  return orders.updateOrder(id, (o) => {
    o.readyAt = inMinutes(minutes, Math.max(Date.now(), Date.parse(o.readyAt) || 0));
    o.delayed = true;
  });
}

// Shared by the customer and staff cancel routes. Refunds (or expires the
// Checkout session) BEFORE any order mutation happens — network-before-mutate,
// same rule as everywhere else. Throws 502 when the money cannot be accounted
// for, so the order is left untouched rather than "cancelled" with a charge
// still standing.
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

// Cancels and tells the customer. Idempotent; `reason` is shown to them.
async function cancel(id, rawReason) {
  const reason = String(rawReason || '')
    .trim()
    .slice(0, 200);
  const existing = find(id);
  const already = existing.status === 'cancelled';
  const refunded = already ? false : await refundOrExpire(existing);
  const order = orders.applyTransition(id, 'cancelled', (o) => {
    if (refunded) o.payment.status = 'refunded';
    if (reason) o.cancelReason = reason;
  });
  if (!already) {
    mailer
      .sendCancellationEmail(order, { refunded, reason })
      .catch((e) => console.error('Cancellation email failed:', e.message));
  }
  return order;
}

// The order was a prank or nobody opened the door. Cancels it without emailing
// anyone and refuses further web orders from that phone.
function reportFake(id) {
  const existing = find(id);
  if (existing.payment.method !== 'on_receipt') {
    throw bad(409, 'Este pedido se pagó por la web: cancélalo para devolver el dinero');
  }
  const order = orders.applyTransition(id, 'cancelled', (o) => {
    o.fake = true;
  });
  guard.blockPhone(existing.customer.phone, existing.code);
  return order;
}

module.exports = { bad, accept, delay, cancel, reportFake };
