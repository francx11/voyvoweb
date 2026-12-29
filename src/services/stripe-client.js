// Thin wrapper around the Stripe SDK. Keys live only in env (same policy as
// GOOGLE_API_KEY): the admin panel sees configured/mode flags, never values.
const { PUBLIC_BASE_URL } = require('../config');

let client = null;
function stripe() {
  if (!client) client = new (require('stripe'))(process.env.STRIPE_SECRET_KEY);
  return client;
}

const isConfigured = () =>
  Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET);

const mode = () => ((process.env.STRIPE_SECRET_KEY || '').startsWith('sk_live_') ? 'live' : 'test');

// Hosted Checkout session built from the server-priced snapshot; amounts in
// cents. metadata.orderId is how the webhook finds its way back.
function createCheckoutSession(order) {
  const itemized = order.items.map((li) => {
    const modsCents = li.modifiers.reduce((sum, m) => sum + Math.round(m.price * 100), 0);
    const label =
      li.name +
      (li.sizeLabel ? ' — ' + li.sizeLabel : '') +
      (li.modifiers.length ? ' (' + li.modifiers.map((m) => m.label).join(', ') + ')' : '');
    return {
      price_data: {
        currency: 'eur',
        product_data: { name: label },
        unit_amount: Math.round(li.unitPrice * 100) + modsCents,
      },
      quantity: li.qty,
    };
  });
  // Stripe takes no negative lines: with an offer, the whole order is one line.
  const discounted = (order.discounts || []).length > 0;
  const whole = {
    price_data: {
      currency: 'eur',
      product_data: { name: `Pedido ${order.code}` },
      unit_amount: Math.round(order.total * 100),
    },
    quantity: 1,
  };
  const lineItems = discounted ? [whole] : itemized;
  if (order.deliveryFee > 0 && !discounted) {
    lineItems.push({
      price_data: {
        currency: 'eur',
        product_data: { name: 'Gastos de envío' },
        unit_amount: Math.round(order.deliveryFee * 100),
      },
      quantity: 1,
    });
  }
  // The idempotency keys make a repeated call return the first result instead of
  // charging or refunding twice.
  const session = {
    mode: 'payment',
    line_items: lineItems,
    metadata: { orderId: order.id },
    success_url: `${PUBLIC_BASE_URL}/pedido.html?id=${order.id}&t=${order.publicToken}`,
    cancel_url: `${PUBLIC_BASE_URL}/carta/`,
    expires_at: Math.floor(Date.parse(order.createdAt) / 1000) + 31 * 60,
  };
  return stripe().checkout.sessions.create(session, { idempotencyKey: `session-${order.id}` });
}

// Throws if the signature doesn't match; body must be the raw Buffer.
function verifyWebhook(rawBody, signature) {
  return stripe().webhooks.constructEvent(rawBody, signature, process.env.STRIPE_WEBHOOK_SECRET);
}

const retrieveSession = (id) => stripe().checkout.sessions.retrieve(id);

const refundPayment = (paymentIntentId) =>
  stripe().refunds.create(
    { payment_intent: paymentIntentId },
    { idempotencyKey: `refund-${paymentIntentId}` }
  );

// Best-effort: stops a stale Checkout link from still being payable after
// the order was cancelled locally. Session may already be expired/paid.
const expireCheckoutSession = (id) => stripe().checkout.sessions.expire(id);

module.exports = {
  isConfigured,
  mode,
  createCheckoutSession,
  verifyWebhook,
  retrieveSession,
  refundPayment,
  expireCheckoutSession,
};
